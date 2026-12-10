# 智写无忧 Pro 运营版

面向中文写作的 AI 改写与润色平台，支持学术降重、商务润色、通俗改写，以及多用户账号、积分计费（可接入 Haowu 通行证统一账号和积分）和运营后台。可在本地运行，也可通过 Docker 自托管部署。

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
public/       写作工作区、账号入口与管理后台
server/src/   认证、积分、AI 处理、通行证接入、设置与数据库迁移
server/test/  后端自动化测试
test/         浏览器回归测试与端到端流程
scripts/      备份、维护与管理员密码重置
docs/         设计文档、实施记录与界面截图
```

## 功能

- 多用户：邮箱 + 密码注册登录，会话保存在服务端 `sessions` 表，浏览器只持有 HttpOnly Cookie（30 天有效，退出即作废）。
- 新用户注册赠送 2 积分；每个用户只能看到自己的处理历史和积分。
- 登录失败按账号限流（15 分钟 10 次），注册按 IP 限流（每小时 5 次）。限流在进程内存中，重启清零。
- 不做邮件验证码和找回密码；用户忘记密码由管理员在后台「重置密码」，重置后该用户所有会话失效。
- 每 1000 字扣 1 积分，不足 1000 字按 1000 字计算。
- 支持学术降重、商务润色、通俗改写，以及语气、长度、保护词设置。提示词要求 AI 只输出纯文本正文（不带 Markdown 和开场白）；结果里缺少的保护词会在完成后提示。
- 自定义改写模式：管理员在后台「改写模式」分栏添加（最多 10 个，名称 + 提示词），用户在「模式」下拉框的「自定义」分组里选择。自定义提示词替换内置模式的改写目标、写法要求和示例；语气、篇幅、保护词、多版本、再次改稿和输出规则照常生效。提示词只存在服务器，用户端只拿到名称。模式删除后，用它的历史记录不能再重新处理或再次改稿。
- 学术降重单独一套写法规则：保持学术书面语体，专业术语原样保留，成语和四字格默认保留（替换也只能换成同义成语），降重靠改句子结构而不是把用词改成口语；要求避开与原文连续 10 字以上相同的片段（知网按连续 13 字判重）。商务润色、通俗改写沿用去“AI 味”的通用规则。
- 多版本：工具栏「版本」选 1–3 个，同时生成不同改法的版本（综合改写 / 重新论述 / 句式重组），结果区上方标签切换；每个版本各按字数扣一次积分，失败的版本不扣。同一用户同时只能有一批任务在跑。
- 再次改稿：有结果后，在改稿栏下方写修改要求（最多 500 字，如“第二段再精简、术语别动”），AI 以当前版本为基础按要求重改，替换该版本；按上一版的字数扣积分，失败时保留原版本。历史里“重新处理”再次改稿的记录，会按同样的要求重来一次。
- 支持处理历史、结果复制、对比视图和 Word 导出。
- 写论文：填题目、学科、类型、目标字数（3000-15000）→ 免费生成大纲 → 在页面上改大纲 → 逐章生成正文，可导出 Word。
- 买积分：本站不收款、不卖兑换码。接入 [Haowu 通行证](#接入-haowu-通行证) 时，顶部「充值」在新标签页打开通行证账号中心（购买积分、输入兑换码都在那里），回到本站页面时自动刷新余额；本站账号模式没有充值入口，由管理员在后台调账补积分。
- 管理后台（独立页面，顶部「后台」标签进入；左侧分栏：概况、用户、积分流水、AI 模型、改写模式、审计日志，当前分栏记在地址栏 `#admin/<分栏>`，刷新后保持）：
  - 用户列表与账户筛选、积分调账、重置密码。
  - 积分流水筛选。
  - 审计日志。
  - 运营概要统计。
  - CSV 导出（在用户、流水各自分栏里，沿用当前筛选条件；文本单元格以 `= + - @` 开头时加 `'` 前缀，防止 Excel 公式注入）。

## 不做的事

- 本站不收款：没有在线支付、收款码和兑换码，买积分只在 Haowu 通行证。
- 早期的充值订单（`recharge_orders`）、兑换码（`redeem_codes`）和 `point_ledger` 里类型为 `recharge` 的流水保留在数据库里，迁移照常建表，不再有页面和接口读写。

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
EXPORT_TIME_ZONE=Asia/Shanghai
```

不需要 `JWT_SECRET` 或 `SMTP_*` 配置。`APP_ORIGIN` 是 `https://` 时，会话 Cookie 自动带 `Secure`。

`HOST` 默认是 `127.0.0.1`，不会监听局域网或公网网卡；对外提供服务时用反向代理转发到本机端口，并把 `APP_ORIGIN` 设为对外域名。来源校验允许相同协议、端口的回环地址别名，并拒绝未配置的请求主机。

`TRUST_PROXY`：前面有几层反向代理就填几（默认 `0`）。限流按客户端 IP 计数，经过反向代理却不设置时，所有用户会共用代理 IP 的限流额度。

`EXPORT_TIME_ZONE`：后台导出 CSV（用户、积分流水）里 `createdAt` 的时区，IANA 时区名，默认 `Asia/Shanghai`，格式 `2026-12-09 14:30:00`。库里存的是 UTC；后台页面上的时间按浏览器所在时区显示。填错时启动失败。

## 写论文

流程：新建论文时只生成大纲（不扣积分，但余额需要够写完目标字数）→ 大纲可增删、改标题和要点、调整每章字数、调整顺序 → 点「开始写正文」后后台逐章生成，页面自动刷新进度。

- 计费：按**累计**实际生成字数，每 1000 字 1 积分；每章写完补扣「累计应扣 − 已扣」的差额，失败的章节不扣。
- 写下一章前会先检查余额，不够就暂停并提示去哪补积分（通行证模式到通行证购买或兑换，本站账号模式找管理员），补好后点「继续生成」从暂停处接着写；AI 报错也是暂停，可继续。
- 参考文献来自 [OpenAlex](https://openalex.org) 学术数据库的真实文献（作者、题名、年份、期刊、DOI 都取自数据库，不由 AI 生成）：大纲生成后按题目和关键词检索带摘要的文献（课程论文最多 10 篇，毕业论文和期刊论文 20 篇，文献综述 30 篇），用户可以移除或重新检索。
- 正文只允许引用列表里的文献，按摘要内容引用并标 `[n]`；列表外的需要引用处写「[待补充文献]」，需要数据处写「[待补充数据]」。写完后按首次引用顺序重新编号，文末按 GB/T 7714-2015 只列出实际引用的文献。
- 文献检索失败（网络、额度用完）不影响大纲，页面会显示原因，可点「重新检索」。OpenAlex 自 2026-02-13 起建议使用 API Key：不填也能检索但每日额度很小，管理员可在后台「AI 模型」分栏的「文献检索」里填写免费 Key（openalex.org/settings/api）。
- 正文边生成边显示（流式）。四种论文类型（课程论文、本科毕业论文、期刊论文、文献综述）各自有大纲结构、章节写法、引用密度和文献数量配置，见 `server/src/features/papers/paper.types.js`；正文统一用学术写法规则（学术语体、句式有变化、不机械堆衔接词和套话）。
- 改写同样是流式输出（`GET /api/process/jobs/:id/stream`，SSE）；连接中断时前端改为轮询取最终结果。
- 改写接口：`POST /api/process/jobs`（body 可带 `versions`: 1–3）返回 `{ jobs: [...] }`，每个版本一个任务，各自用上面的流式接口跟踪；`POST /api/process/jobs/:id/refine`（body `{ instruction }`）返回 `{ job }`；`POST /api/process/estimate` 也接受 `versions`，`pointsRequired` 为全部版本合计。
- 每个用户同一时间只能有一篇论文在生成；服务重启时，生成中的大纲标为失败（可重新生成），写作中的论文转为暂停（可继续）。

## AI 模型配置

![管理员后台：AI 模型配置及运营管理](docs/images/admin.png)

管理员登录后打开「后台」，在左侧「AI 模型」分栏里填写：

- 接口地址：兼容 OpenAI Chat Completions 的地址，例如 `https://api.deepseek.com/v1`（会自动补 `/chat/completions`）。
- 模型名称、API Key、超时（1-300 秒）。

填写接口地址与 API Key 后，可点击「获取模型」，从接口返回的模型列表中选择；也可以直接填写模型名称。模型列表通过服务器请求上游的 `/models` 接口获取。

先点「测试连接」（用表单里的值试调一次，不保存），再点「保存设置」，新的处理任务立即使用新配置。API Key 留空表示沿用已保存的 Key。每次保存都写审计日志（不记录 Key）。

没有配置时，用户提交改写会直接返回 `AI_NOT_CONFIGURED`，不会创建任务、不扣积分。

API Key 以明文保存在数据库 `app_settings` 表中，数据库备份同样包含它，请妥善保管备份文件。`.env` 中旧的 `AI_*` 变量已不再读取，可以删除。

## 接入 Haowu 通行证

设置下面三个环境变量后，账号和积分改由 [Haowu 通行证](https://pass.haowu.fun) 管理（三个要么都填，要么都不填，只填一部分会启动失败）：

```text
PASS_URL=https://pass.haowu.fun
PASS_CLIENT_ID=zhiwrite
PASS_CLIENT_SECRET=<通行证后台「应用」里生成的应用密钥>
```

通行证后台要先接入应用 `zhiwrite`（类型网站，登录回调填 `<APP_ORIGIN>/auth/callback`，新用户赠送 2）。接入后：

- **登录**：点「登录 / 注册」跳到通行证（`/auth/login` → 通行证 → `/auth/callback`），本站的注册、登录、后台重置密码接口返回 410。退出只退出本站。
- **老账号迁移**：每次启动时把还没关联、有密码的本地账号迁过去：通行证按原 scrypt 密码哈希建号（用户用原来的邮箱和密码登录），本地积分按 `migrate:zhiwrite:<用户ID>` 一次性转入。迁移失败的账号会清掉本站会话，下次用通行证登录时再迁。没有密码的老账号（`local@zhiwrite.local`）不迁；如果有人用同一邮箱在通行证注册，第一次登录时把余额转过去。
- **积分**：余额以通行证为准，`users.points_balance` 只是缓存，`point_ledger` 继续记本站流水，后台统计、导出照常。改写、写论文还是成功后才扣费：先在通行证扣（`idemKey` 幂等），再在本地事务里记流水、保存结果；本地保存失败或扣费结果不确定（超时、通行证 5xx）时按 `idemKey` 退回。余额不足时任务失败，和原来一样。
- **余额刷新**：打开页面（`/api/me`）、查余额、所有会扣积分的提交（`/api/process`、`/api/papers` 的 POST）前都会先读通行证余额。`/api/me` 读不到时记日志 `pass_balance_refresh_failed` 并显示本地缓存；提交前读不到直接返回 502，不开始调用 AI。
- **充值和兑换码**：都在通行证账号中心（`/#shop`，页面里也有兑换码输入框）。顶部「充值」在新标签页打开它，用户回到本站页面时刷新一次余额；本站没有下单、支付回调和兑换码接口。积分套餐和价格在通行证后台「商品」里配置。

## 管理员

第一个在网页上注册的账号自动成为管理员，全站只有这一个管理员（数据库唯一索引保证），之后注册的都是普通用户。部署后请第一时间自己注册。

管理员忘记密码时，在服务器上执行（原有登录会全部失效）：

```powershell
npm.cmd run admin:reset-password -- 新密码
```

升级前的本地单账户 `local@zhiwrite.local` 没有密码，无法登录；迁移时降为普通用户，让出管理员名额，它的历史记录和积分保留在数据库里。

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

数据库、上传目录和备份文件不会因为容器重建丢失。

`.dockerignore` 过滤本地环境配置、数据库、备份和 `node_modules`。镜像通过锁文件安装运行依赖，运行配置由 Compose 的 `env_file` 注入。

容器内通过 `HOST=0.0.0.0` 接收端口转发，宿主机仅发布 `127.0.0.1:3000`，对外访问走宿主机上的反向代理（HTTPS）。单独使用 `docker run` 时同样需使用 `-p 127.0.0.1:3000:3000`。经过反向代理时设置 `TRUST_PROXY=1`。

## Flow 自动发布

`deploy/flow.yaml` 是 Flow 流水线 `zhiwrite` 的配置：在旧服务器（主机组 `outline-server`）上拉取 `master`，先跑后端测试，再构建镜像 `zhiwrite:<运行号>`。发布前用 `npm run backup` 备份运行中的旧版本，然后用 Compose 发布到 `/opt/zhiwrite`，最后检查 `/health`。

部署环境需要两个变量：

- `ZHIWRITE_PUBLIC_URL`：对外访问地址。通行证登录回调地址由它拼出。
- `ZHIWRITE_PORT`：宿主机端口，只绑定 `127.0.0.1`，由 1Panel 反向代理转发。

接入通行证：流水线 `env` 里的 `PASS_URL`、`PASS_CLIENT_ID`，加部署环境的机密 `ZHIWRITE_PASS_SECRET`（应用密钥，只写进服务器上权限 600 的 `app.env`）。删掉这两个 `env` 就回到本站账号模式。

反向代理需要关掉缓冲（`proxy_buffering off`），并把读写超时放到 600 秒以上，因为改写和写论文都是 SSE 流式输出。

数据库和上传文件在服务器的 `/opt/zhiwrite/data`，备份在 `/opt/zhiwrite/backups`。服务器上保留最近 3 个镜像，回滚时在 Flow 里对旧的运行记录执行回滚；如果新版本已经迁移过数据库，需要同时用 `backups/` 里的备份恢复数据库。

## 测试

```powershell
npm.cmd run check:frontend
npm.cmd test
npm.cmd run test:frontend
```

首次在新环境跑前端测试需要先安装浏览器：`npx playwright install chromium-headless-shell`。

前端浏览器测试逐个文件串行运行，单个文件超时 120 秒（每个用例另有 30-40 秒超时）；后端测试保持 60 秒硬超时。

`test:frontend` 使用已有 Playwright 在 Chromium 中验证写论文（大纲编辑、暂停续写、删除确认）、注册/登录/退出、会话失效、历史重试、通行证充值入口、失败后的原文与结果、后台余额刷新及中文对比显示。测试自动启动临时服务与数据库，AI 响应使用符合 Chat Completions 协议的测试数据。后端与前端回归测试均设置 60 秒超时。

## 备份

备份通过 SQLite 在线备份接口生成数据库一致性快照，包含已经提交的 WAL 数据，并复制上传目录（里面只有旧版付款截图）。数据库和上传目录写入临时备份目录，全部完成后再发布为正式备份。失败时保留原始错误并清理未完成目录。代码调用 `backupData` 时需要使用 `await`。

```powershell
npm.cmd run backup
```

默认备份目录是 `./backups`，可通过 `BACKUP_DIR` 修改。
`BACKUP_RETENTION_DAYS` 大于 0 时，会自动清理超过保留天数的旧备份目录。

## 运维命令

数据库迁移在事务内完成。此前中断迁移留下的新旧充值订单表会合并恢复，内容完全相同的订单副本会去重。相同订单在两张表中内容不同会返回明确错误，并保留两张表供核对后重试。

数据库维护会执行完整性检查、WAL checkpoint 和 `VACUUM`：

```powershell
npm.cmd run db:maintenance
```

建议用系统计划任务定期执行：

- 每天低峰期执行 `npm.cmd run backup`
- 每周低峰期执行 `npm.cmd run db:maintenance`

## 防误用规则

- 同一用户同一时间只能有一个 AI 处理任务。
- AI 调用默认 300 秒超时。
- 管理员调账、重置密码、修改设置会写入审计日志（不记录密码和密钥）。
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

管理员调账入口可以补积分，也可以扣回积分。每次调账都必须填写原因，并写入积分流水和审计日志。

## 升级与回滚

升级前执行 `npm.cmd run backup`，保存数据库和上传文件的一致性备份，并记录当前代码版本。更新后运行 `npm.cmd run migrate` 并重启服务；Docker 部署执行 `docker compose up -d --build`。验证 `/health`、登录、AI 配置、文本处理与积分扣费后再恢复访问。

需要回滚时先停止服务，切回升级前的代码版本，并使用对应备份恢复数据库及上传目录，再启动并验证。数据库迁移和代码应一起回滚，避免旧代码读取新结构。
