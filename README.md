# 智写无忧 Pro 运营版

面向中文写作的 AI 改写与润色平台，支持学术降重、商务润色、通俗改写，以及多用户账号、积分计费、人工充值审核和运营后台。可在本地运行，也可通过 Docker 自托管部署。

AI 模型由管理员在网页后台配置，API Key 只保存在服务器数据库里，浏览器只能看到尾号，也不直接调用 AI 服务。
<img width="2505" height="1446" alt="截图 2026-12-02 062027" src="https://github.com/user-attachments/assets/40aad135-4b72-4582-a603-e92ee65e41b9" />

<img width="2520" height="1427" alt="82504de3-3814-4c47-883d-09404d59fff5" src="https://github.com/user-attachments/assets/a9669403-5199-417a-b5bf-cbefba6061ae" />
<img width="1964" height="933" alt="截图 2026-12-01 214837" src="https://github.com/user-attachments/assets/3450ec6e-6af9-458b-b7c8-30186125307c" />


## 技术栈

| 层级 | 实现 |
| --- | --- |
| 运行时 | Node.js 24，使用内置 `node:sqlite` |
| 后端 | Express 4，SQLite 持久化，服务端 Cookie 会话 |
| 前端 | 原生 HTML / CSS / JavaScript，ES Modules |
| AI 接口 | 兼容 OpenAI Chat Completions，通过后端调用 |
| 部署与验证 | Docker Compose、Node.js Test Runner、Playwright |

```text
public/       写作工作区、账号入口、充值与管理后台
server/src/   认证、积分、AI 处理、充值、设置与数据库迁移
server/test/  后端自动化测试
test/         浏览器回归测试与端到端流程
scripts/      备份、维护、订单过期与管理员密码重置
docs/         设计文档、实施记录与界面截图
```

## 功能

- 多用户：邮箱 + 密码注册登录，会话保存在服务端 `sessions` 表，浏览器只持有 HttpOnly Cookie（30 天有效，退出即作废）。
- 新用户注册赠送 2 积分；每个用户只能看到自己的处理历史、积分和充值订单。
- 登录失败按账号限流（15 分钟 10 次），注册按 IP 限流（每小时 5 次）。限流在进程内存中，重启清零。
- 不做邮件验证码和找回密码；用户忘记密码由管理员在后台「重置密码」，重置后该用户所有会话失效。
- 每 1000 字扣 1 积分，不足 1000 字按 1000 字计算。
- 支持学术降重、商务润色、通俗改写，以及语气、长度、保护词设置。提示词要求 AI 只输出纯文本正文（不带 Markdown 和开场白）；结果里缺少的保护词会在完成后提示。
- 支持处理历史、结果复制、对比视图和 Word 导出。
- 微信/支付宝个人收款码人工充值：
  - 用户创建订单。
  - 用户扫码付款并备注订单号。
  - 用户上传付款截图。
  - 管理员审核后积分到账。
- 管理后台：
  - 充值订单审核。
  - 用户列表与账户筛选、积分调账、重置密码。
  - 积分流水筛选。
  - 审计日志。
  - 运营概要统计。
  - CSV 导出（沿用当前筛选条件；文本单元格以 `= + - @` 开头时加 `'` 前缀，防止 Excel 公式注入）。

## 不做的事

- 不接微信/支付宝官方自动支付接口。
- 不做个人收款码监听、免签支付、通知监听或伪回调。
- 没有上传付款截图的订单不能审核通过。
- 过期充值订单不能上传截图，也不能审核通过。

## 安装

需要 Node.js 24 和 npm。下载仓库后，在项目根目录安装锁文件中的依赖：

```powershell
npm.cmd ci
Copy-Item -LiteralPath .env.example -Destination .env
```

## 配置

复制 `.env.example` 为 `.env`。`.env` 只放运行环境配置，AI 模型不在这里配置。

```text
PORT=3000
HOST=127.0.0.1
APP_ORIGIN=http://localhost:3000
DATABASE_PATH=./data/app.sqlite
UPLOAD_DIR=./data/uploads
BACKUP_DIR=./backups
BACKUP_RETENTION_DAYS=30
TRUST_PROXY=0
```

不需要 `JWT_SECRET` 或 `SMTP_*` 配置。`APP_ORIGIN` 是 `https://` 时，会话 Cookie 自动带 `Secure`。

`HOST` 默认是 `127.0.0.1`，不会监听局域网或公网网卡；对外提供服务时用反向代理转发到本机端口，并把 `APP_ORIGIN` 设为对外域名。来源校验允许相同协议、端口的回环地址别名，并拒绝未配置的请求主机。

`TRUST_PROXY`：前面有几层反向代理就填几（默认 `0`）。限流按客户端 IP 计数，经过反向代理却不设置时，所有用户会共用代理 IP 的限流额度。

## AI 模型配置

![管理员后台：AI 模型配置、充值审核及运营管理](docs/images/admin.png)

管理员登录后打开「后台」，在最上方「AI 模型」里填写：

- 接口地址：兼容 OpenAI Chat Completions 的地址，例如 `https://api.deepseek.com/v1`（会自动补 `/chat/completions`）。
- 模型名称、API Key、超时（1-300 秒）。

填写接口地址与 API Key 后，可点击「获取模型」，从接口返回的模型列表中选择；也可以直接填写模型名称。模型列表通过服务器请求上游的 `/models` 接口获取。

先点「测试连接」（用表单里的值试调一次，不保存），再点「保存设置」，新的处理任务立即使用新配置。API Key 留空表示沿用已保存的 Key。每次保存都写审计日志（不记录 Key）。

没有配置时，用户提交改写会直接返回 `AI_NOT_CONFIGURED`，不会创建任务、不扣积分。

API Key 以明文保存在数据库 `app_settings` 表中，数据库备份同样包含它，请妥善保管备份文件。`.env` 中旧的 `AI_*` 变量已不再读取，可以删除。

## 管理员

第一个在网页上注册的账号自动成为管理员，全站只有这一个管理员（数据库唯一索引保证），之后注册的都是普通用户。部署后请第一时间自己注册。

管理员忘记密码时，在服务器上执行（原有登录会全部失效）：

```powershell
npm.cmd run admin:reset-password -- 新密码
```

升级前的本地单账户 `local@zhiwrite.local` 没有密码，无法登录；迁移时降为普通用户，让出管理员名额，它的历史记录和积分保留在数据库里。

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

容器内通过 `HOST=0.0.0.0` 接收端口转发，宿主机仅发布 `127.0.0.1:3000`，对外访问走宿主机上的反向代理（HTTPS）。单独使用 `docker run` 时同样需使用 `-p 127.0.0.1:3000:3000`。经过反向代理时设置 `TRUST_PROXY=1`。

## 测试

```powershell
npm.cmd run check:frontend
npm.cmd test
npm.cmd run test:frontend
```

首次在新环境跑前端测试需要先安装浏览器：`npx playwright install chromium-headless-shell`。

`test:frontend` 使用已有 Playwright 在 Chromium 中验证注册/登录/退出、会话失效、历史重试、旧订单续传、失败后的原文与结果、后台余额刷新及中文对比显示。测试自动启动临时服务与数据库，AI 响应使用符合 Chat Completions 协议的测试数据。后端与前端回归测试均设置 60 秒超时。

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
- 管理员审核、拒绝、调账、重置密码会写入审计日志（不记录密码）。
- 密码使用 scrypt 加盐哈希存储，会话令牌只存 SHA-256 摘要。
- CSP 只允许同源脚本；样式允许内联，否则浏览器用户脚本（如油猴）注入的控件会丢失样式。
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

## 升级与回滚

升级前执行 `npm.cmd run backup`，保存数据库和上传文件的一致性备份，并记录当前代码版本。更新后运行 `npm.cmd run migrate` 并重启服务；Docker 部署执行 `docker compose up -d --build`。验证 `/health`、登录、AI 配置、文本处理与充值审核后再恢复访问。

需要回滚时先停止服务，切回升级前的代码版本，并使用对应备份恢复数据库及上传目录，再启动并验证。数据库迁移和代码应一起回滚，避免旧代码读取新结构。
