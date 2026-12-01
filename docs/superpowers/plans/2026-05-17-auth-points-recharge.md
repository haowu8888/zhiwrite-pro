# Auth Points Recharge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade 智写无忧 Pro from a single local HTML tool into a login-gated, points-billed, manually reviewed recharge product.

**Architecture:** Add an Express backend that owns auth, points, recharge orders, file uploads, AI proxying, and admin review. Split the existing frontend into static assets served by the backend, with browser code calling `/api/*` instead of storing API keys locally.

**Tech Stack:** Node.js, Express, SQLite, Nodemailer SMTP, JWT, Multer, vanilla HTML/CSS/JS, Node test runner.

---

## Scope Notes

- Current project is not a Git repository. Commit steps are included for a future Git repo, but must be skipped until `git init` exists.
- No official WeChat/Alipay payment API is used.
- No personal QR-code listener,免签支付, notification scraping, fake callback, or silent recharge automation is allowed.
- Payment flow is manual: create order, show two QR code images, upload proof screenshot, admin approves or rejects.

## File Structure

- Create `package.json`: root scripts for install, dev, migrate, test.
- Create `.env.example`: documented config keys, no real secrets.
- Create `server/src/server.js`: process entrypoint and graceful startup.
- Create `server/src/app.js`: Express app composition.
- Create `server/src/config/env.js`: required environment validation.
- Create `server/src/shared/errors.js`: typed app errors and HTTP mapping.
- Create `server/src/shared/http.js`: async handler and response helpers.
- Create `server/src/shared/auth.js`: JWT issuing and auth middleware.
- Create `server/src/db/connection.js`: SQLite connection wrapper.
- Create `server/src/db/migrate.js`: database schema setup.
- Create `server/src/features/auth/*`: email code login.
- Create `server/src/features/points/*`: balance and ledger rules.
- Create `server/src/features/recharge/*`: packages, orders, proof upload.
- Create `server/src/features/process/*`: AI proxy and points charging.
- Create `server/src/features/admin/*`: admin review endpoints.
- Create `server/test/*`: focused backend tests.
- Create `public/index.html`: cleaned app shell based on existing page.
- Create `public/assets/styles.css`: extracted CSS.
- Create `public/assets/js/api.js`: API wrapper and token handling.
- Create `public/assets/js/auth.js`: email login UI logic.
- Create `public/assets/js/points.js`: balance and estimation UI.
- Create `public/assets/js/recharge.js`: recharge order and proof upload UI.
- Create `public/assets/js/process.js`: AI processing UI.
- Create `public/assets/js/admin.js`: admin review UI.
- Create `public/assets/payments/wechat.png`: placeholder payment QR image.
- Create `public/assets/payments/alipay.png`: placeholder payment QR image.
- Modify `智写无忧-Pro-安全沉浸版.html`: replace with a redirect or note pointing to the served app, after `public/index.html` is working.

## Task 1: Project Skeleton

**Files:**
- Create: `package.json`
- Create: `.env.example`
- Create: `server/src/app.js`
- Create: `server/src/server.js`
- Create: `server/src/config/env.js`
- Create: `server/src/shared/errors.js`
- Create: `server/src/shared/http.js`

- [ ] **Step 1: Create package scripts**

Add scripts:

```json
{
  "type": "module",
  "scripts": {
    "dev": "node server/src/server.js",
    "migrate": "node server/src/db/migrate.js",
    "test": "node --test server/test/**/*.test.js"
  }
}
```

Dependencies: `express`, `better-sqlite3`, `jsonwebtoken`, `nodemailer`, `multer`, `dotenv`. Dev dependency: `supertest`.

- [ ] **Step 2: Add environment contract**

Add `.env.example` with:

```text
PORT=3000
APP_ORIGIN=http://localhost:3000
JWT_SECRET=change-me
ADMIN_EMAIL=admin@example.com
DATABASE_PATH=./data/app.sqlite
UPLOAD_DIR=./data/uploads
AI_BASE_URL=https://api.lhyb.dpdns.org/v1
AI_MODEL=deepseek-chat
AI_API_KEY=sk-your-key
SMTP_HOST=smtp.example.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=your-email@example.com
SMTP_PASS=your-smtp-password
```

- [ ] **Step 3: Validate config at startup**

`env.js` must throw a clear error if required keys are missing. Do not add defaults for secrets.

- [ ] **Step 4: Add Express app and health endpoint**

`app.js` should configure JSON body parsing, static `public`, and `GET /health` returning `{ "ok": true }`.

- [ ] **Step 5: Verify skeleton**

Run: `npm install`

Run: `npm run dev`

Expected: server starts and `GET http://localhost:3000/health` returns `200`.

## Task 2: Database Schema

**Files:**
- Create: `server/src/db/connection.js`
- Create: `server/src/db/migrate.js`
- Test: `server/test/db-schema.test.js`

- [ ] **Step 1: Write schema test**

Test that migration creates these tables: `users`, `email_codes`, `point_ledger`, `recharge_orders`, `process_jobs`.

- [ ] **Step 2: Implement SQLite connection**

Use `better-sqlite3`. Enable foreign keys with `PRAGMA foreign_keys = ON`.

- [ ] **Step 3: Implement migration**

Create tables with explicit constraints:

- `users.email` unique and lowercased by service code.
- `users.role` limited to `user` or `admin`.
- `recharge_orders.status` limited to `pending`, `approved`, `rejected`.
- `point_ledger.points` stores signed integer deltas.

- [ ] **Step 4: Run migration and tests**

Run: `npm run migrate`

Run: `npm test -- server/test/db-schema.test.js`

Expected: all schema checks pass.

## Task 3: Email Code Auth

**Files:**
- Create: `server/src/features/auth/auth.repository.js`
- Create: `server/src/features/auth/auth.service.js`
- Create: `server/src/features/auth/auth.routes.js`
- Create: `server/src/features/auth/mailer.js`
- Modify: `server/src/app.js`
- Test: `server/test/auth.test.js`

- [ ] **Step 1: Write tests for send and verify**

Cases:

- `POST /api/auth/send-code` accepts a valid email.
- Invalid email returns `400`.
- `POST /api/auth/verify-code` creates first-time user.
- First-time user receives 2 points exactly once.
- Used or expired code is rejected.

- [ ] **Step 2: Implement code generation**

Generate 6 digits with `crypto.randomInt(100000, 1000000)`. Store only a SHA-256 hash plus expiry.

- [ ] **Step 3: Implement SMTP mailer**

Use Nodemailer. In `NODE_ENV=test`, inject a fake mailer from tests instead of sending real email.

- [ ] **Step 4: Implement JWT**

JWT payload: `{ sub: userId, email, role }`. Use `JWT_SECRET` from env.

- [ ] **Step 5: Register auth routes**

Expose:

- `POST /api/auth/send-code`
- `POST /api/auth/verify-code`
- `GET /api/me`

- [ ] **Step 6: Verify**

Run: `npm test -- server/test/auth.test.js`

Expected: auth tests pass without real SMTP traffic.

## Task 4: Points Ledger

**Files:**
- Create: `server/src/features/points/points.repository.js`
- Create: `server/src/features/points/points.service.js`
- Create: `server/src/features/points/points.routes.js`
- Modify: `server/src/app.js`
- Test: `server/test/points.test.js`

- [ ] **Step 1: Write ledger tests**

Cases:

- New user grant creates `grant` ledger row.
- Recharge creates positive ledger row.
- Consumption creates negative ledger row.
- Balance never goes below zero.
- Balance and ledger are updated in the same SQLite transaction.

- [ ] **Step 2: Implement points service**

Expose:

- `grantWelcomePoints(userId)`
- `getBalance(userId)`
- `creditPoints({ userId, points, type, relatedId, note })`
- `consumePoints({ userId, points, relatedId, note })`

- [ ] **Step 3: Add user balance endpoint**

Expose `GET /api/points/balance`.

- [ ] **Step 4: Verify**

Run: `npm test -- server/test/points.test.js`

Expected: ledger and balance tests pass.

## Task 5: Recharge Orders And Proof Uploads

**Files:**
- Create: `server/src/features/recharge/recharge.packages.js`
- Create: `server/src/features/recharge/recharge.repository.js`
- Create: `server/src/features/recharge/recharge.service.js`
- Create: `server/src/features/recharge/recharge.routes.js`
- Modify: `server/src/app.js`
- Test: `server/test/recharge.test.js`

- [ ] **Step 1: Write recharge tests**

Cases:

- Packages return 9.9/29.9/59.9 yuan options.
- Authenticated user can create a pending order.
- Proof upload accepts only image MIME types.
- Proof upload rejects oversized files.
- User can list own orders only.

- [ ] **Step 2: Implement packages**

Use immutable package constants:

```js
export const RECHARGE_PACKAGES = Object.freeze([
  { id: 'starter', name: '入门包', amountCents: 990, points: 10 },
  { id: 'standard', name: '标准包', amountCents: 2990, points: 35 },
  { id: 'pro', name: '专业包', amountCents: 5990, points: 80 }
]);
```

- [ ] **Step 3: Implement order creation**

Generate order numbers with timestamp plus random suffix. Store package snapshot values on the order.

- [ ] **Step 4: Implement proof upload**

Use Multer. Store files under `UPLOAD_DIR/recharge-proofs`. Return explicit errors for unsupported files.

- [ ] **Step 5: Verify**

Run: `npm test -- server/test/recharge.test.js`

Expected: recharge tests pass.

## Task 6: Admin Review

**Files:**
- Create: `server/src/features/admin/admin.routes.js`
- Create: `server/src/features/admin/admin.service.js`
- Modify: `server/src/features/recharge/recharge.repository.js`
- Modify: `server/src/app.js`
- Test: `server/test/admin-recharge.test.js`

- [ ] **Step 1: Write admin tests**

Cases:

- Normal user cannot access admin endpoints.
- Admin can list pending orders.
- Admin approval credits points and writes ledger.
- Re-approving an approved order does not credit twice.
- Rejection requires a reason.

- [ ] **Step 2: Implement role middleware**

Add `requireAdmin` middleware that checks authenticated `role === 'admin'`.

- [ ] **Step 3: Implement approval transaction**

Inside one transaction:

- Load pending order.
- Mark it `approved`.
- Credit user points.
- Write ledger with related order id.

- [ ] **Step 4: Implement rejection**

Reject only pending orders. Store reason and reviewer.

- [ ] **Step 5: Verify**

Run: `npm test -- server/test/admin-recharge.test.js`

Expected: admin review tests pass and duplicate approval is blocked.

## Task 7: AI Process Proxy And Billing

**Files:**
- Create: `server/src/features/process/process.repository.js`
- Create: `server/src/features/process/process.service.js`
- Create: `server/src/features/process/process.routes.js`
- Modify: `server/src/app.js`
- Test: `server/test/process-billing.test.js`

- [ ] **Step 1: Write estimate tests**

Cases:

- 1 to 1000 chars costs 1 point.
- 1001 to 2000 chars costs 2 points.
- Empty text is rejected.

- [ ] **Step 2: Write billing tests**

Cases:

- Balance below estimate rejects before AI call.
- Successful processing consumes points.
- Failed AI call does not consume points.
- Partial success charges only completed input character range.

- [ ] **Step 3: Implement estimate endpoint**

Expose `POST /api/process/estimate` returning `{ chars, pointsRequired, balance }`.

- [ ] **Step 4: Implement process endpoint**

Expose `POST /api/process`. Backend calls `${AI_BASE_URL}/chat/completions` with server-side `AI_API_KEY`.

- [ ] **Step 5: Preserve streaming**

Return streamed model output to the browser. Do not put API key in any response.

- [ ] **Step 6: Verify**

Run: `npm test -- server/test/process-billing.test.js`

Expected: process billing tests pass with mocked AI fetch.

## Task 8: Frontend Split And Auth UI

**Files:**
- Create: `public/index.html`
- Create: `public/assets/styles.css`
- Create: `public/assets/js/api.js`
- Create: `public/assets/js/auth.js`
- Modify: `智写无忧-Pro-安全沉浸版.html`

- [ ] **Step 1: Copy current app shell into `public/index.html`**

Keep the main two-pane writing interface, history drawer, controls, and export button.

- [ ] **Step 2: Extract CSS**

Move styles into `public/assets/styles.css`. Keep components under 300 lines per file; split if needed.

- [ ] **Step 3: Remove API key config modal**

Replace it with email login modal:

- Email input.
- Send code button.
- Code input.
- Login button.

- [ ] **Step 4: Implement API wrapper**

`api.js` stores auth token in `localStorage` and sends `Authorization: Bearer <token>`.

- [ ] **Step 5: Verify manually**

Run: `npm run dev`

Open: `http://localhost:3000`

Expected: login modal appears when no token exists.

## Task 9: Frontend Points And Processing

**Files:**
- Create: `public/assets/js/points.js`
- Create: `public/assets/js/process.js`
- Modify: `public/index.html`

- [ ] **Step 1: Add account bar**

Show:

- User email.
- Current points.
- Recharge button.
- Admin button only for admins.

- [ ] **Step 2: Add estimate before processing**

When input changes or before start, call `/api/process/estimate` and display required points.

- [ ] **Step 3: Block processing when logged out**

If no valid token, open login modal.

- [ ] **Step 4: Route AI calls through backend**

Replace direct browser `fetch(API_CONFIG.baseURL)` with `POST /api/process`.

- [ ] **Step 5: Refresh balance after success**

After processing completes, call `/api/points/balance`.

## Task 10: Frontend Recharge Flow

**Files:**
- Create: `public/assets/js/recharge.js`
- Create: `public/assets/payments/wechat.png`
- Create: `public/assets/payments/alipay.png`
- Modify: `public/index.html`
- Modify: `public/assets/styles.css`

- [ ] **Step 1: Add recharge modal**

Show package cards for 9.9/29.9/59.9 yuan.

- [ ] **Step 2: Create order**

Clicking a package calls `POST /api/recharge/orders`.

- [ ] **Step 3: Show payment instructions**

Display order number and both QR code images. Instruct user to remark order number.

- [ ] **Step 4: Upload proof screenshot**

Use `FormData` to upload image to `POST /api/recharge/orders/:id/proof`.

- [ ] **Step 5: Show order status**

List the user's recent recharge orders with pending/approved/rejected state.

## Task 11: Frontend Admin Review

**Files:**
- Create: `public/assets/js/admin.js`
- Modify: `public/index.html`
- Modify: `public/assets/styles.css`

- [ ] **Step 1: Add admin panel**

Admin panel shows pending recharge orders with email, package, amount, points, proof link, and created time.

- [ ] **Step 2: Implement approve**

Approve button calls `POST /api/admin/recharge-orders/:id/approve`.

- [ ] **Step 3: Implement reject**

Reject button asks for a reason and calls `POST /api/admin/recharge-orders/:id/reject`.

- [ ] **Step 4: Refresh lists after action**

After approval or rejection, reload pending orders.

## Task 12: Full Verification

**Files:**
- All files above.

- [ ] **Step 1: Run backend tests**

Run with timeout no longer than 60 seconds:

```powershell
npm test
```

Expected: all Node tests pass.

- [ ] **Step 2: Run migration on a fresh database**

```powershell
npm run migrate
```

Expected: migration completes without errors.

- [ ] **Step 3: Smoke test critical flow**

Manual flow:

1. Start app with `npm run dev`.
2. Send email code in test/dev SMTP mode.
3. Verify code and log in.
4. Confirm 2 welcome points.
5. Estimate a short text.
6. Process text and confirm points are deducted.
7. Create recharge order.
8. Upload proof image.
9. Log in as admin.
10. Approve order.
11. Confirm user balance increases.

- [ ] **Step 4: Security scan by inspection**

Confirm:

- No `AI_API_KEY` in frontend files.
- No SMTP password in source files.
- Admin routes require admin role.
- Approved recharge order cannot be approved twice.

## Execution Order

1. Project skeleton.
2. Database schema.
3. Auth.
4. Points.
5. Recharge orders.
6. Admin review.
7. AI processing and billing.
8. Frontend auth.
9. Frontend points and process.
10. Frontend recharge.
11. Frontend admin.
12. Full verification.
