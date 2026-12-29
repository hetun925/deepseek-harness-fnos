#!/bin/sh
set -eu

export HOME=/data
export DSH_HOME=/data/.dsh

PUID=${PUID-1000}
PGID=${PGID-1000}

validate_id() {
  case "$2" in
    ''|0*|*[!0-9]*)
      printf '%s must be a positive decimal integer without leading zeros.\n' "$1" >&2
      exit 1
      ;;
  esac
}

validate_id PUID "$PUID"
validate_id PGID "$PGID"

if [ "$(id -u)" = 0 ]; then
  node_uid=$(id -u node)
  node_gid=$(id -g node)

  if [ "$node_gid" != "$PGID" ]; then
    groupmod -o -g "$PGID" node
  fi
  if [ "$node_uid" != "$PUID" ] || [ "$node_gid" != "$PGID" ]; then
    usermod -o -u "$PUID" -g "$PGID" -d /data node
  fi

  mkdir -p /data/.dsh /workspace
  chown "$PUID:$PGID" /data /data/.dsh /workspace
  exec gosu node node /opt/fnos/entrypoint.mjs "$@"
fi

for directory in /data /data/.dsh /workspace; do
  if [ ! -d "$directory" ] || [ ! -w "$directory" ] || [ ! -x "$directory" ]; then
    printf 'Cannot write to %s as UID %s. Create the directory and grant this container user write and search access.\n' \
      "$directory" "$(id -u)" >&2
    exit 1
  fi
done

exec node /opt/fnos/entrypoint.mjs "$@"
