# ds-auth 登录外壳

给 deepseek-harness 加一层登录保护，发布公网前必备。

- 第一个注册的账号自动成为管理员，之后公开注册关闭（`/register` 变为登录页，注册接口返回 403）。
- 密码 scrypt 哈希存储，会话 cookie HttpOnly + SameSite=Lax，HTTPS 下带 Secure，有效期 30 天。
- 未登录访问任何页面/API/WebSocket 都被挡（页面跳登录，API 返回 401）。
- 登录尝试限流：同一 IP 10 分钟内最多 20 次。
- 账号与会话保存在数据卷 `/auth-data`（`users.json` / `sessions.json`，权限 600）。
- Node 标准库实现，无第三方依赖。

## 用法

见仓库根目录 `docker-compose.auth.yml`：应用容器不映射端口，只在 compose 网络内暴露；
`ds-auth` 映射对外端口并反代到应用。局域网和公网都必须先过登录层，无法绕过。

环境变量：`AUTH_PORT`（默认 3080）、`UPSTREAM_HOST`（默认 deepseek-harness）、
`UPSTREAM_PORT`（默认 3080）、`AUTH_DATA_DIR`（默认 /auth-data）、
`UPSTREAM_TOKEN_FILE`（默认 `$AUTH_DATA_DIR/upstream-token`）。

## 免掉应用自带 token 页

应用本身还有一层启动 token（「连接到此 Host」页）。`app-entrypoint.py` 作为应用容器入口
包装原启动脚本，捕获日志里的启动 token 写到共享卷（权限 600）；ds-auth 登录后在服务端
用它换应用会话 cookie 并下发浏览器，登录后直接进应用，token 不进浏览器。
换取失败时回退到应用原连接页，不影响 ds-auth 本身的拦截。

## 注意

部署后请立刻打开站点注册管理员账号——在你注册之前，任何人打开页面都能抢注管理员。
忘记密码时删除数据卷里的 `users.json` 并重启 ds-auth，即可重新注册（原账号失效）。
