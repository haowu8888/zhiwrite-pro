# 智写无忧 Pro 运营版

这是带后端的本地账户积分版。AI API Key 只放在服务端环境变量里，前端不保存也不直接调用 AI 服务。

## 功能

- 本地单账户模式，无邮箱登录、无验证码、无退出流程。
- 首次访问自动创建本地管理员账户，并赠送 2 积分。
- 每 1000 字扣 1 积分，不足 1000 字按 1000 字计算。
- 支持学术降重、商务润色、通俗改写，以及语气、长度、保护词设置。
- 支持处理历史、结果复制、对比视图和 Word 导出。
- 微信/支付宝个人收款码人工充值：
  - 用户创建订单。
  - 用户扫码付款并备注订单号。
  - 用户上传付款截图。
  - 管理员审核后积分到账。
- 管理后台：
  - 充值订单审核。
  - 用户列表与账户筛选。
  - 积分流水筛选。
  - 审计日志。
  - 运营概要统计。
  - CSV 导出。

## 不做的事

- 不接微信/支付宝官方自动支付接口。
- 不做个人收款码监听、免签支付、通知监听或伪回调。
- 没有上传付款截图的订单不能审核通过。
- 过期充值订单不能上传截图，也不能审核通过。

## 安装

```powershell
npm.cmd install
```

## 配置

复制 `.env.example` 为 `.env`，然后填写真实 AI 配置。

```text
PORT=3000
HOST=127.0.0.1
APP_ORIGIN=http://localhost:3000
DATABASE_PATH=./data/app.sqlite
UPLOAD_DIR=./data/uploads
BACKUP_DIR=./backups
BACKUP_RETENTION_DAYS=30
AI_BASE_URL=https://api.example.com/v1
AI_MODEL=deepseek-chat
AI_API_KEY=sk-your-key
AI_TIMEOUT_MS=300000
```

本地账户固定由服务端自动创建，不需要 `JWT_SECRET`、`ADMIN_EMAIL` 或 `SMTP_*` 配置。

当前模式的访问者共用管理员账户，因此仅供可信本机使用。`HOST` 默认是 `127.0.0.1`，不会监听局域网或公网网卡；浏览器可使用 `localhost`、`127.0.0.1` 或 IPv6 回环地址，但必须与监听地址匹配。来源校验允许相同协议、端口的回环地址别名，并拒绝未配置的请求主机，避免通过恶意域名访问本机接口。

## 收款码

替换这两个文件为你的真实收款码图片：

- `public/assets/payments/wechat.svg`
- `public/assets/payments/alipay.svg`

可以继续使用 `.svg` 文件名，也可以改成 `.png` 后同步修改 `public/index.html` 中的图片路径。

## 启动

项目根目录已经提供 `start-local.cmd`。双击或在 PowerShell 中执行：

```powershell
.\start-local.cmd
```

脚本会检查 `.env`、依赖、数据库迁移，然后启动服务。

服务成功绑定端口后，会将上次运行遗留的处理中任务标记为中断失败，并保留原文和处理参数。可以从历史记录重新提交任务。正常退出会等待已提交任务结束，再关闭数据库。

手动启动也可以：

```powershell
npm.cmd run migrate
npm.cmd run dev
```

打开：

```text
http://127.0.0.1:3000
```

健康检查：

```text
http://127.0.0.1:3000/health
```

## Docker 部署

复制生产环境模板：

```powershell
copy .env.production.example .env
```

填好 `.env` 后启动：

```powershell
docker compose up -d --build
```

容器通过 `/health` 做健康检查。`docker-compose.yml` 已挂载：

- `./data:/app/data`
- `./backups:/app/backups`
- `./public/assets/payments:/app/public/assets/payments`

数据库、上传截图、备份文件和收款码不会因为容器重建丢失。

`.dockerignore` 过滤本地环境配置、数据库、备份和 `node_modules`。镜像通过锁文件安装运行依赖，运行配置由 Compose 的 `env_file` 注入。

容器内通过 `HOST=0.0.0.0` 接收端口转发，宿主机仅发布 `127.0.0.1:3000`。单独使用 `docker run` 时同样需使用 `-p 127.0.0.1:3000:3000`。不要将此单账户服务通过反向代理或公网端口公开；修改 `HOST` 或端口映射会改变访问范围，回滚时恢复上述本机绑定即可。

## 测试

```powershell
npm.cmd run check:frontend
npm.cmd test
npm.cmd run test:frontend
```

`test:frontend` 使用已有 Playwright 在 Chromium 中验证历史重试、旧订单续传、失败后的原文与结果、后台余额刷新及中文对比显示。测试自动启动临时服务与数据库，AI 响应使用符合 Chat Completions 协议的测试数据。后端与前端回归测试均设置 60 秒超时。

## 备份

备份通过 SQLite 在线备份接口生成数据库一致性快照，包含已经提交的 WAL 数据，并复制上传截图目录。数据库和截图写入临时备份目录，全部完成后再发布为正式备份。失败时保留原始错误并清理未完成目录。代码调用 `backupData` 时需要使用 `await`。

```powershell
npm.cmd run backup
```

默认备份目录是 `./backups`，可通过 `BACKUP_DIR` 修改。
`BACKUP_RETENTION_DAYS` 大于 0 时，会自动清理超过保留天数的旧备份目录。

## 运维命令

数据库迁移在事务内完成。此前中断迁移留下的新旧订单表会合并恢复，内容完全相同的订单副本会去重。相同订单在两张表中内容不同会返回明确错误，并保留两张表供核对后重试。

落库过期充值订单：

```powershell
npm.cmd run expire-orders
```

数据库维护会执行完整性检查、WAL checkpoint 和 `VACUUM`：

```powershell
npm.cmd run db:maintenance
```

建议用系统计划任务定期执行：

- 每小时执行 `npm.cmd run expire-orders`
- 每天低峰期执行 `npm.cmd run backup`
- 每周低峰期执行 `npm.cmd run db:maintenance`

## 防误用规则

- 同一用户同一时间只能有一个 AI 处理任务。
- AI 调用默认 300 秒超时。
- 充值订单默认 24 小时过期。
- 付款截图最大 5MB，会校验 PNG/JPG/WEBP 文件头，不只看浏览器传来的 MIME。
- 付款方式只允许微信、支付宝或未知，非法值会返回稳定错误码。
- 后台查看付款截图时会限制在上传目录内，避免读取服务器其他文件。
- 管理员审核、拒绝、调账会写入审计日志。
- API 错误格式统一为 `{ code, message, requestId }`。
- 未匹配的 `/api/*` 路由返回统一 JSON 404，不返回 HTML。
- 服务会输出结构化 JSON 请求日志。
- 环境变量会做强校验，URL 和数字配置不合法会拒绝启动。
- AI 上游错误会分类为 `AI_AUTH_FAILED`、`AI_RATE_LIMITED`、`AI_TIMEOUT`、`AI_UPSTREAM_ERROR` 等错误码。
- AI 成功响应必须包含有效的 Chat Completions 文本结果，格式错误或空内容返回 `AI_INVALID_RESPONSE`，任务失败并保留积分余额。
- 非法 JSON 请求返回 `400 INVALID_JSON`，请求体超限返回 `413 PAYLOAD_TOO_LARGE`。服务端异常日志包含请求标识和脱敏后的根因与堆栈。

## 运营注意

个人收款码没有官方支付回调，所以必须人工审核。付款时必须备注订单号，否则只能靠截图和收款记录对账，别给自己找不痛快。

管理员调账入口可以补积分，也可以扣回积分。每次调账都必须填写原因，并写入积分流水和审计日志。
