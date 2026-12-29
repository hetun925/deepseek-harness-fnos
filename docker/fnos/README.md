# DeepSeek Harness for fnOS

This unofficial Docker wrapper installs the published `@deepseek-ai/dsh@0.4.0-rc.1` npm package, including its Web UI. It does not build this monorepo or run a local language model. See the [Chinese guide](../../README.fnos.md) for fnOS instructions.

## Quick start

Use a dedicated project directory on the NAS with Docker Compose installed. Copy `.env.example` to `.env`, set `DSH_PUBLIC_URL` to the actual browser URL, and add your DeepSeek API key. For a different published port, update both `WEB_PORT` and the port in the public URL.

```sh
cp .env.example .env
# Edit .env before starting.
docker compose up -d
docker compose logs --tail=100 deepseek-harness
```

Open the complete login URL printed by the upstream application, including its token. Treat that URL as a credential. The wrapper automatically chooses a concrete container IPv4 and trusts the public URL's authority; upstream disallows wildcard listeners.

## Configuration reference

The image `ghcr.io/hetun925/deepseek-harness-fnos:latest` targets `linux/amd64` and `linux/arm64`. [Actions](https://github.com/hetun925/deepseek-harness-fnos/actions/workflows/fnos-docker.yml) builds and tests both native architectures before publishing a combined tag. Availability depends on a successful run. Set `DSH_IMAGE` to a published `sha-<commit>` tag to pin an image.

`DSH_PUBLIC_URL` is required. `WEB_PORT` defaults to `3080`, `BIND_IP` to `0.0.0.0` on the host, and `DSH_TRUSTED_HOSTS` accepts additional comma-separated authorities without a scheme or path. `DEEPSEEK_API_KEY` supplies the API credential; upstream credential settings can also supply it. `DEEPSEEK_BASE_URL` defaults to `https://api.deepseek.com`, and `TZ` to `Asia/Shanghai`. The internal application port is `3080` in Compose.

`DATA_DIR` defaults to `./data` and mounts at `/data`; `DSH_HOME=/data/.dsh` stores sessions, configuration and potentially credentials. `WORKSPACE_DIR` defaults to `./workspace` and mounts at the application's working directory, `/workspace`. Back up both directories and protect credential files. Keep `.env` out of Git.

Startup initializes directories as root, then runs the application as `PUID:PGID` (default `1000:1000`). It changes ownership of only `/data`, `/data/.dsh` and `/workspace`, without recursively changing existing files. Before changing UID/GID, grant that user access to existing data and NAS ACLs. A custom non-root container user needs all three directories created and writable in advance. Do not mount the NAS root as the workspace. Bash sandbox capabilities depend on the NAS kernel and container environment; the Compose file requests neither privileged mode nor the Docker socket.

## Build and update

New GHCR packages may be private initially. If anonymous pulling fails, the owner can open **GitHub profile → Packages → deepseek-harness-fnos → Package settings → Change visibility → Public**. Private packages require a GHCR login with `read:packages`; do not commit a GitHub token. Confirm a successful workflow run before attempting to pull.

To build from npm without pulling the published GHCR image:

```sh
docker compose -f compose.yaml -f compose.build.yaml build --pull
docker compose -f compose.yaml -f compose.build.yaml up -d
```

This needs Docker Hub, Debian and npm access. `DSH_VERSION` selects the npm version for local builds; checked-out source changes do not enter the image. Rebuild and test after changing it. To update a prebuilt installation, run `docker compose pull` followed by `docker compose up -d`.

The image health check makes no model API requests. CI verifies non-root execution, actual Web HTTP, Docker health, shutdown and file persistence after container recreation. To override the Web command, append a command, for example `docker run --rm IMAGE dsh --help`.

For HTTPS reverse proxies, set the public URL and preserve Host and WebSocket Upgrade/Connection headers. A dedicated hostname at the root path is simplest. Subpaths also need prefix stripping and Cookie Path changes; see the [upstream public-deployment guide](../../docs/user/guide/public-deployments.md). Upstream licenses and notices remain in this fork.
