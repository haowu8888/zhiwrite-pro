# Staged Product Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Improve production readiness, business consistency, frontend error handling, code quality, and admin operations without changing the product architecture.

**Architecture:** Keep the existing Express + SQLite + static frontend shape. Add focused admin summary/query helpers and frontend display improvements. Use tests first for observable behavior.

**Tech Stack:** Node.js ESM, Express, node:sqlite, node:test, supertest, vanilla browser JS, Docker.

---

### Task 1: Production start command
**Files:** `package.json`, `Dockerfile`, `docker-compose.yml`, `server/test/platform.test.js`
- [ ] Write test asserting Docker uses `npm run start` and compose has a healthcheck.
- [ ] Run targeted test and confirm failure.
- [ ] Add `start` script and update Docker/compose.
- [ ] Run targeted test and confirm pass.

### Task 2: Admin expired order consistency and summary
**Files:** `server/src/features/admin/admin.service.js`, `server/src/features/admin/admin.routes.js`, `server/test/admin-operations.test.js`
- [ ] Write tests for virtual expired filtering and `/api/admin/summary`.
- [ ] Run tests and confirm failure.
- [ ] Add SQL status expression, filter helper, summary query, and route.
- [ ] Run tests and confirm pass.

### Task 3: Frontend API error handling and admin summary UI
**Files:** `public/assets/js/api.js`, `public/assets/js/admin.js`, `public/index.html`, `server/test/frontend-api.test.js`, `scripts/check-frontend.mjs`
- [ ] Write frontend module test for `{ code, message, requestId }` error propagation.
- [ ] Run test and confirm failure.
- [ ] Update API error parsing.
- [ ] Add admin summary container and render logic.
- [ ] Run frontend test and syntax check.

### Task 4: Documentation
**Files:** `README.md`
- [ ] Update deployment/startup section with `npm run start` and healthcheck note.
- [ ] Run full tests and frontend check.
