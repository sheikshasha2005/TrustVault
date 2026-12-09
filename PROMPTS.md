# TrustVault – AI Usage and Prompt Documentation

## AI Tools Used
- **ChatGPT & Antigravity Coding Assistant**
- **Purpose:** Architecture planning, Flask/React implementation, security review, pytest verification, and deployment configuration.

---

## Entry 1 – Project Setup & Database Configuration
- **Date:** 2026-12-04
- **What I asked for:** Set up a secure document-sharing application named TrustVault using Python Flask, SQLAlchemy, Flask-Migrate, and PostgreSQL.
- **What the tool produced:** Initial `config.py`, `run.py`, `app/__init__.py`, and `User` model with `DB_USER`/`DB_PASSWORD` environment variables.
- **What was wrong with it:** `config.py` required `DB_USER` and `DB_PASSWORD` via `os.environ[...]` and crashed if a cloud provider supplied a single `DATABASE_URL` (`postgres://...`), and `SESSION_COOKIE_SECURE` was hardcoded to `False`.
- **What I did instead:** Updated `backend/config.py` to normalize `DATABASE_URL` (`postgres://` / `postgresql://` -> `postgresql+psycopg://`) with fallback to individual DB variables, and enabled `SESSION_COOKIE_SECURE` automatically in production/Render environments (`ProxyFix` added in `backend/app/__init__.py`).
- **Commit:** https://github.com/sheikshasha2005/TrustVault/commit/c08377b

## Entry 2 – Authentication, Session Fixation & CSRF Token Rotation
- **Date:** 2026-12-05
- **What I asked for:** Implement user registration, login, logout, password hashing, server-side sessions, and CSRF protection in Flask.
- **What the tool produced:** `/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, and `/api/auth/csrf`, plus `@login_required`.
- **What was wrong with it:**
  1. There was no `GET /api/auth/me` endpoint, so refreshing the browser logged the user out of the React UI even though their server session remained valid.
  2. `login()` did not record a `LOGIN` event in `audit_logs`, and `session.clear()` followed by `generate_csrf()` could reuse a cached `g.csrf_token` within the request context without popping `g.csrf_token`.
  3. `@login_required` only checked `session.get("user_id")` without verifying the user still existed in the database.
- **What I did instead:** Added `/api/auth/me`, updated `login()` in `backend/app/auth.py` to log `LOGIN` and call `g.pop("csrf_token", None)` before `generate_csrf()`, forced `role="user"` on registration to prevent role mass-assignment, and updated `backend/app/decorators.py` to load `g.current_user` from the database.
- **Commit:** https://github.com/sheikshasha2005/TrustVault/commit/9b79271

## Entry 3 – Document Authorization & Permission Enforcement (G1, G2, G3, G4)
- **Date:** 2026-12-06
- **What I asked for:** Implement server-side document sharing (`view` vs `download`), immediate revocation, owner-only controls, and document deletion.
- **What the tool produced:** `/api/documents/<id>/view`, `/api/documents/<id>/shared-download`, `/api/documents/<id>/share`, and `/api/documents/<id>/revoke/<share_id>`.
- **What was wrong with it:**
  1. `view_shared_document()` filtered strictly by `permission="view"`, which accidentally locked out users who were granted the higher `permission="download"` level from viewing documents inline.
  2. There were no endpoints to list active shares (`GET /shares`), update share permissions (`PATCH /shares/<share_id>`), or delete a document (`DELETE /<id>`), and hard-deleting a `Document` row would violate foreign-key constraints on `audit_logs`.
  3. Served files lacked `Cache-Control: no-store` headers, risking stale browser-cached copies remaining accessible after revocation (violating G2).
- **What I did instead:** Fixed `view_shared_document()` in `backend/app/documents.py` to allow `permission.in_(["view", "download"])` (plus owner/admin), added `GET /shares`, `PATCH /shares/<share_id>`, and soft-delete `DELETE /<id>` (which revokes all active shares, clears `file_data`/disk file, and logs `DELETE` while preserving audit referential integrity), and added `Cache-Control: no-store, no-cache, must-revalidate, private` to `_serve_document_response()`.
- **Commit:** https://github.com/sheikshasha2005/TrustVault/commit/9b79271

## Entry 4 – Tamper-Evident Audit Trail, Concurrency & Scoping (G5)
- **Date:** 2026-12-06 / 2026-12-08
- **What I asked for:** Implement a SHA-256 hash-linked audit log and an API/UI to inspect it without allowing edits or deletions.
- **What the tool produced:** `AuditLog` model and `log_event()` / `verify_audit_chain()` in `backend/app/audit.py`.
- **What was wrong with it:**
  1. `log_event()` read `AuditLog.query.order_by(AuditLog.id.desc()).first()` without a lock, creating a race condition where concurrent requests could link to the same `previous_hash` and break the chain.
  2. `calculate_hash()` failed when verifying naive timestamps returned by SQLite during testing vs timezone-aware timestamps from PostgreSQL.
  3. No `/api/audit/` or `/api/documents/<id>/audit` read endpoints existed, and ORM-level `before_update`/`before_delete` guards were missing.
- **What I did instead:** Added `pg_advisory_xact_lock` (for PostgreSQL) plus a Python threading lock in `backend/app/audit.py`, normalized UTC timestamps in `_normalize_utc()`, added SQLAlchemy `before_update`/`before_delete` listeners on `AuditLog` in `backend/app/models.py`, and implemented scoped read-only `GET /api/audit/` and owner-only `GET /api/documents/<id>/audit` endpoints.
- **Commit:** https://github.com/sheikshasha2005/TrustVault/commit/9b79271

## Entry 5 – Frontend Sharing/Audit Flows & Pytest Security Verification
- **Date:** 2026-12-08
- **What I asked for:** Complete the React dashboard (Shared With Me, Share/Revoke modal, inline Document Viewer, Audit Trail UI) and build an automated pytest security suite for THREATS.md.
- **What the tool produced:** Updated `frontend/src/App.jsx` and `backend/tests/conftest.py` + `backend/tests/test_security.py`.
- **What was wrong with it:**
  1. The initial `conftest.py` yielded `app` inside `with app.app_context():`, pinning `flask.g.csrf_token` across separate test clients and causing CSRF failures on the second user's requests.
  2. Using `SESSION_TYPE="sqlalchemy"` across multiple pytest app instances triggered `InvalidRequestError: Table 'sessions' is already defined` on the shared SQLAlchemy `db` metadata.
- **What I did instead:** Closed the setup `app_context()` before yielding `app` in `backend/tests/conftest.py`, used `cachelib.FileSystemCache` in the isolated test fixture while keeping `sqlalchemy` sessions for production multi-worker gunicorn, and verified all 10 security tests pass.
- **Commits:** https://github.com/sheikshasha2005/TrustVault/commit/f3551b1 and https://github.com/sheikshasha2005/TrustVault/commit/5331ff8
