# DeepSeek Harness 飞牛 Docker 版

这是 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的非官方 Docker 封装，提供飞牛 fnOS 可用的 Compose 配置。镜像安装固定的 npm 发布版 `@deepseek-ai/dsh@0.4.0-rc.1`，包含上游 Web 界面；它不编译本仓库的 monorepo，也不会运行 NAS 本地的大语言模型。

镜像地址：`ghcr.io/hetun925/deepseek-harness-fnos:latest`。支持 `linux/amd64`（Intel/AMD）和 `linux/arm64`，默认网页端口 `3080`。每次 Docker 相关改动会在 [fnOS Docker Actions](https://github.com/hetun925/deepseek-harness-fnos/actions/workflows/fnos-docker.yml) 中构建、测试并发布；实际可用版本以成功的运行记录为准。[English](docker/fnos/README.md)

## 飞牛使用教程

前提：已安装飞牛 Docker 应用，有 DeepSeek API Key，NAS 可访问 GHCR 和 DeepSeek API。API Key 也可以稍后通过上游支持的凭据设置配置。

1. 下载此仓库到飞牛的一个独立目录，例如 `/vol1/1000/docker/deepseek-harness-fnos`。也可在仓库页面使用 **Code → Download ZIP** 后解压。保留 `compose.yaml`，将 `.env.example` 复制为同目录的 `.env`。
2. 编辑 `.env`，把 `DSH_PUBLIC_URL` 改成实际的飞牛访问地址，例如 `http://192.168.1.50:3080`，填入自己的 `DEEPSEEK_API_KEY`。不要保留示例 IP。改网页端口时，同时修改 `WEB_PORT` 和 URL 中的端口。
3. 在 **飞牛 → Docker → Compose → 新增项目** 中选择该项目目录和 `compose.yaml`，确认 `.env` 位于项目工作目录并被加载，再创建并启动。不同 fnOS 版本的按钮名称可能略有差异。
4. 查看该容器日志，复制上游输出的带登录 token 的完整访问链接，在浏览器中打开。这个链接包含登录凭据，请妥善保管。服务保留上游登录校验，首次只打开裸 IP 地址可能需要登录。

使用 SSH 终端时，第 3 步也可在项目目录执行：

```sh
docker compose up -d
docker compose logs --tail=100 deepseek-harness
```

Compose 通过 NAS 端口映射提供访问；容器启动器自动选择具体容器 IPv4，并将 `DSH_PUBLIC_URL` 的主机加入可信列表。上游不支持监听 `0.0.0.0`，无需手动修改上游配置。

## 配置参考

| 变量 | 默认值 | 含义 |
| --- | --- | --- |
| `DSH_PUBLIC_URL` | 必填 | 浏览器实际访问的完整 URL，包含协议和映射端口 |
| `DEEPSEEK_API_KEY` | 空 | DeepSeek API Key；保存在本地 `.env`，不提交到仓库 |
| `DEEPSEEK_BASE_URL` | `https://api.deepseek.com` | 上游支持的 API 地址 |
| `WEB_PORT` | `3080` | NAS 侧端口 |
| `BIND_IP` | `0.0.0.0` | NAS 侧绑定地址，容器内部由启动器另行选择 |
| `DSH_TRUSTED_HOSTS` | 空 | 额外允许的访问主机，逗号分隔，如 `nas.local,192.168.1.50`；不含协议或路径 |
| `DATA_DIR` | `./data` | 挂载到 `/data`，保存 `/data/.dsh` 中的配置、会话和凭据 |
| `WORKSPACE_DIR` | `./workspace` | 挂载到 `/workspace`，作为智能体默认工作目录 |
| `PUID` / `PGID` | `1000` / `1000` | 应用运行用户与组，按 NAS 目录权限调整 |
| `TZ` | `Asia/Shanghai` | 容器时区 |
| `DSH_IMAGE` | GHCR 的 `latest` | 可换成 Actions 发布的 `sha-<提交号>` 标签，固定镜像版本 |

容器首先以 root 初始化挂载目录，然后切换到指定的普通用户运行应用。启动时只调整 `/data`、`/data/.dsh`、`/workspace` 三个目录本身的所有者，不递归修改已有文件。之后改变 PUID/PGID 时，需要先让已有数据对新用户可读写。NAS ACL 也必须允许该用户访问。不要把整个 NAS 根目录作为工作目录挂载。

备份 `DATA_DIR` 和 `WORKSPACE_DIR` 即可保留应用状态和工作文件；凭据可能位于数据目录中，应按私有数据保管。上游 Bash 沙箱能力取决于 NAS 内核和容器环境，不能保证每台设备都支持；本配置不要求特权容器或 Docker socket。

## 拉取、构建和更新

如果 GHCR 提示 `denied` 或 `unauthorized`，仓库维护者应先确认镜像已成功发布。新建的 GHCR Package 可能默认私有；可在 **GitHub 个人主页 → Packages → deepseek-harness-fnos → Package settings → Change visibility → Public** 手动设为公开。保留私有时，需在 NAS 配置对 GHCR 的登录凭据，使用有 `read:packages` 权限的凭据；不要把 GitHub token 写入 Compose 或提交到 Git。

无法访问 GHCR 时，可以在支持 Docker 构建的 Linux 主机上从 npm 构建，不依赖已发布镜像：

```sh
docker compose -f compose.yaml -f compose.build.yaml build --pull
docker compose -f compose.yaml -f compose.build.yaml up -d
```

该方式仍需访问 Docker Hub、Debian 软件源和 npm。`DSH_VERSION` 只控制本地构建安装的 npm 版本；源码修改不会自动进入镜像。修改版本后必须重新构建并测试。

使用预构建镜像更新时，在项目目录运行以下命令，或使用飞牛 Compose 的拉取和重新创建功能：

```sh
docker compose pull
docker compose up -d
```

镜像内置健康检查，不调用模型 API。Docker Actions 在两个原生架构分别验证入口参数、HTTP、健康检查、普通用户运行、停止信号和重建后的文件持久化；两个架构均成功后才更新 `latest`。

## 反向代理

将 `DSH_PUBLIC_URL` 设置为实际的外部 HTTPS URL。代理需保留 `Host`，并支持 WebSocket 的 `Upgrade` / `Connection` 头。优先使用独立域名的根路径；使用子路径还需剥离转发前缀并调整 Cookie Path，具体见[上游公开部署指南](docs/user/guide/public-deployments.zh.md)。

本仓库保留上游许可和源码，Docker 封装属于社区维护，非 DeepSeek 或飞牛官方发行版。原有 CLI、桌面端及开发说明仍见[上游说明](README.zh.md)。
