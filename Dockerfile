# syntax=docker/dockerfile:1.7
ARG NODE_IMAGE=node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
FROM ${NODE_IMAGE}

ARG DSH_VERSION=0.4.0-rc.1
LABEL org.opencontainers.image.title="DeepSeek Harness for fnOS" \
      org.opencontainers.image.description="Unofficial fnOS Docker packaging of the published DeepSeek Harness Web application" \
      org.opencontainers.image.source="https://github.com/hetun925/deepseek-harness-fnos" \
      org.opencontainers.image.version="${DSH_VERSION}"

ENV NODE_ENV=production \
    HOME=/data \
    DSH_HOME=/data/.dsh \
    DSH_PORT=3080 \
    PUID=1000 \
    PGID=1000 \
    TZ=Asia/Shanghai

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       bash ca-certificates curl git gosu passwd python3 ripgrep tzdata \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global --omit=dev "@deepseek-ai/dsh@${DSH_VERSION}" \
    && npm cache clean --force

COPY --chmod=755 docker/fnos/start.sh /opt/fnos/start.sh
COPY docker/fnos/entrypoint.mjs docker/fnos/healthcheck.mjs /opt/fnos/
RUN mkdir -p /data/.dsh /workspace \
    && chown node:node /data /data/.dsh /workspace

WORKDIR /workspace
EXPOSE 3080
HEALTHCHECK --interval=30s --timeout=8s --start-period=60s --retries=3 \
    CMD ["node", "/opt/fnos/healthcheck.mjs"]
ENTRYPOINT ["/opt/fnos/start.sh"]
