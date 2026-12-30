#!/usr/bin/env python3
"""Wrap the upstream entrypoint and capture its launch token for ds-auth.

The upstream app prints a startup URL carrying a per-process launch token.
We tee its output unchanged, extract the token, and write it to a shared
file (mode 600) that only the ds-auth container reads, so ds-auth can
exchange it server-side after its own login. The token never reaches the
browser. Mount this file into the app container and set it as entrypoint;
the original /opt/fnos/start.sh still does all real startup work.
"""
import os
import re
import signal
import subprocess
import sys
import threading
import time

TOKEN_FILE = os.environ.get("UPSTREAM_TOKEN_FILE", "/auth-data/upstream-token")
TOKEN_RE = re.compile(r"[?&]token=([A-Za-z0-9_-]{16,})")


def write_token(token: str) -> None:
    try:
        os.makedirs(os.path.dirname(TOKEN_FILE), exist_ok=True)
        tmp = TOKEN_FILE + ".tmp"
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as fh:
            fh.write(token + "\n")
        os.chmod(tmp, 0o600)
        os.replace(tmp, TOKEN_FILE)
    except OSError:
        pass  # ds-auth falls back to the upstream connect page


def keep_credentials_private() -> None:
    # fnOS ACLs keep resetting .credentials.yaml to mode 705; the upstream
    # credentials plugin refuses to load unless it is owner-only (600),
    # which leaves browser login returning 503. Pin it back continuously.
    path = os.path.join(os.environ.get("DSH_HOME", "/data/.dsh"), ".credentials.yaml")
    while True:
        try:
            if os.path.exists(path) and (os.stat(path).st_mode & 0o777) != 0o600:
                os.chmod(path, 0o600)
        except OSError:
            pass
        time.sleep(0.2)


def main() -> int:
    os.umask(0o077)  # credentials file must stay owner-only after app writes
    try:
        os.unlink(TOKEN_FILE)  # stale token from a previous process
    except OSError:
        pass
    threading.Thread(target=keep_credentials_private, daemon=True).start()
    time.sleep(0.1)
    child = subprocess.Popen(
        ["/opt/fnos/start.sh", *sys.argv[1:]],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        bufsize=1,
    )

    def forward(signum, _frame):
        if child.poll() is None:
            child.send_signal(signum)

    signal.signal(signal.SIGTERM, forward)
    signal.signal(signal.SIGINT, forward)

    assert child.stdout is not None
    for line in child.stdout:
        sys.stdout.write(line)
        sys.stdout.flush()
        match = TOKEN_RE.search(line)
        if match:
            write_token(match.group(1))
    return child.wait()


if __name__ == "__main__":
    sys.exit(main())
