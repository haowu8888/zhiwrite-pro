# 智写无忧 Pro 登录、积分、充值正式运营版设计

## 背景

当前项目是单个 HTML 页面，浏览器直接保存 API Key，并直接请求 AI 接口。该结构无法可靠支持登录、积分、充值和订单审核，因为用户侧数据可被篡改，密钥也会暴露在前端。

本设计将项目升级为“前端页面 + 后端服务 + SQLite 数据库”的轻量正式运营架构。充值方式采用个人微信/支付宝收款码，用户上传付款截图，管理员人工审核后入账。

## 目标

- 支持邮箱验证码登录。
- 支持用户积分余额、积分扣减、积分流水。
- 支持充值套餐、充值订单、付款截图上传、后台审核入账。
- AI Key 只保存在后端环境变量中，不再暴露给浏览器。
- 支持管理员后台审核订单和查看流水。

## 非目标

- 不接入微信/支付宝官方自动支付接口。
- 不做个人收款码监听、免签支付、通知监听或伪回调。
- 不做短信验证码登录。
- 不做复杂营销系统、分销系统、优惠券系统。

## 技术栈

- 前端：保留现有 HTML 页面作为基础，逐步拆分交互逻辑。
- 后端：Node.js + Express。
- 数据库：SQLite。
- 登录：邮箱验证码 + SMTP 发信。
- 文件：本地目录保存付款截图。
- 配置：通过环境变量配置 SMTP、AI Key、管理员邮箱、文件目录等。

## 主要流程

### 邮箱验证码登录

1. 用户输入邮箱。
2. 后端生成 6 位验证码。
3. 后端通过 SMTP 发送验证码。
4. 用户提交验证码。
5. 后端校验验证码是否存在、未过期、未使用。
6. 首次登录自动创建用户，并赠送 2 积分。
7. 登录成功后签发 token。

### AI 处理与积分扣费

1. 用户提交待处理文本。
2. 后端按输入字数计算扣费：每 1000 字扣 1 积分，不足 1000 字按 1000 字算。
3. 余额不足时拒绝处理。
4. 后端调用 AI 接口并流式返回结果。
5. 成功处理后扣除积分并写入积分流水。
6. 失败不扣积分。
7. 部分成功时按已完成段落对应字数扣费。

### 充值订单

1. 用户选择套餐。
2. 后端创建充值订单并返回订单号。
3. 前端展示微信和支付宝个人收款码。
4. 用户扫码付款，备注订单号，并上传付款截图。
5. 后台管理员审核订单。
6. 审核通过后增加用户积分，写入积分流水。
7. 审核拒绝时记录拒绝原因。

## 充值套餐

- 9.9 元 = 10 积分
- 29.9 元 = 35 积分
- 59.9 元 = 80 积分

新用户赠送 2 积分。

## 数据模型

### users

- id
- email
- role: user/admin
- points_balance
- created_at
- updated_at

### email_codes

- id
- email
- code_hash
- expires_at
- used_at
- created_at

### point_ledger

- id
- user_id
- type: grant/recharge/consume/refund/adjust
- points
- balance_after
- related_id
- note
- created_at

### recharge_orders

- id
- order_no
- user_id
- package_name
- amount_cents
- points
- payment_method: wechat/alipay/unknown
- proof_file_path
- status: pending/approved/rejected
- reject_reason
- reviewed_by
- reviewed_at
- created_at
- updated_at

### process_jobs

- id
- user_id
- input_chars
- charged_points
- status: processing/succeeded/failed/partial
- error_message
- created_at
- completed_at

## API 设计

### 认证

- `POST /api/auth/send-code`
- `POST /api/auth/verify-code`
- `GET /api/me`

### AI 处理

- `POST /api/process/estimate`
- `POST /api/process`

### 充值

- `GET /api/recharge/packages`
- `POST /api/recharge/orders`
- `POST /api/recharge/orders/:id/proof`
- `GET /api/recharge/orders`

### 管理后台

- `GET /api/admin/users`
- `GET /api/admin/recharge-orders`
- `POST /api/admin/recharge-orders/:id/approve`
- `POST /api/admin/recharge-orders/:id/reject`
- `GET /api/admin/point-ledger`

## 安全要求

- AI Key、SMTP 密码不得写入前端或源码。
- 所有外部输入必须在后端校验。
- 上传文件限制类型和大小，只允许图片。
- 管理接口必须校验管理员角色。
- 验证码只保存哈希，不保存明文。
- 充值审核必须幂等，已审核订单不能重复入账。
- 积分变动必须通过流水记录，禁止只改余额不记账。

## 前端改造

- 顶部增加登录状态、用户邮箱、积分余额、充值入口。
- 未登录时禁止处理文本，引导登录。
- 处理前展示预计扣费。
- 余额不足时引导充值。
- 充值弹窗显示套餐、订单号、微信/支付宝收款码、截图上传入口。
- 管理员登录后显示后台入口。

## 验证标准

- 未登录用户无法处理文本。
- 新用户首次登录后获得 2 积分。
- 余额不足时无法发起 AI 处理。
- 成功处理后积分减少且流水正确。
- 创建充值订单后可上传截图。
- 管理员审核通过后积分到账且不能重复到账。
- 管理员拒绝订单后用户能看到拒绝原因。
- 前端不再保存或展示 AI API Key。
