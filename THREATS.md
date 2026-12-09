# TrustVault – Security Threat Model

## 1. Project Overview

TrustVault is a confidential document-sharing application where document owners upload private files, grant colleague-specific `view` or `download` permissions, revoke access immediately, and inspect a tamper-evident audit trail.

## 2. Assets to Protect

- User credentials and server-side sessions
- Uploaded document contents and metadata
- Document sharing permissions (`DocumentShare` records)
- Append-only SHA-256 hash-linked `AuditLog` entries
- Secret keys and database credentials

## 3. Threat Vectors, Mitigations, and Verification

### Threat 1: Unauthenticated or Unauthorized Document Access / IDOR (G1)
- **Attack Vector:** An unauthenticated client or a logged-in non-owner guesses sequential document IDs (e.g., `/api/documents/2/view`, `/api/documents/2/download`, `/api/documents/2/shared-download`, `/api/documents/2/shares`, `/api/documents/2/audit`) or inspects other users' lists.
- **Mitigation in Code:**
  - `@login_required` (`backend/app/decorators.py`) validates `session["user_id"]` against the database on every protected route and clears invalid sessions.
  - All document endpoints query ownership (`Document.owner_id == g.current_user.id`) or active share records (`DocumentShare.is_active == True`, `Document.is_deleted == False`) server-side (`backend/app/documents.py`).
  - Uploaded files are stored outside web roots (`backend/private_uploads/` + deferred `LargeBinary` column in PostgreSQL), never exposed via static URLs.
- **Proof Tests:** `test_unauthenticated_access_blocked`, `test_g1_private_document_unreachable_by_other_users` in `backend/tests/test_security.py`.

### Threat 2: Continued Access After Revocation or Browser Caching (G2)
- **Attack Vector:** A previously authorized user retries a bookmarked `/view` or `/shared-download` URL, or reloads a cached copy after the owner revokes their access.
- **Mitigation in Code:**
  - `DELETE /api/documents/<id>/revoke/<share_id>` immediately sets `is_active = False` and `revoked_at = now` inside a database transaction (`backend/app/documents.py`).
  - Every `/view`, `/shared-download`, and `/shared` call queries `is_active = True` fresh from the database.
  - All file responses include `Cache-Control: no-store, no-cache, must-revalidate, private`, `Pragma: no-cache`, and `Expires: 0`, and the React viewer revokes temporary Blob object URLs on close (`frontend/src/App.jsx`).
- **Proof Tests:** `test_g2_revocation_blocks_access_immediately` in `backend/tests/test_security.py`.

### Threat 3: Permission Escalation by View-Only Recipients (G3)
- **Attack Vector:** A user granted `view` permission attempts to call `/api/documents/<id>/shared-download` or `/api/documents/<id>/download` directly via API, bypassing UI button hiding.
- **Mitigation in Code:**
  - `/view` permits `permission in ("view", "download")`, whereas `/shared-download` strictly requires `permission == "download"` (or ownership) on the server (`backend/app/documents.py`).
  - `/download` is strictly owner/admin only.
  - Permission values are validated against `("view", "download")`.
- **Proof Tests:** `test_g3_view_only_cannot_download_and_download_can_view_and_download` in `backend/tests/test_security.py`.

### Threat 4: Non-Owner Sharing, Revoking, Deleting, or Viewing Audit Logs (G4)
- **Attack Vector:** A recipient (even with `download` permission) or unrelated user attempts to share someone else's document, revoke existing shares, delete the document, or read its audit trail.
- **Mitigation in Code:**
  - `_require_owner_or_admin()` (`backend/app/documents.py`) enforces `document.owner_id == user.id or user.role == "admin"` on `POST /share`, `GET /shares`, `PATCH /shares/<share_id>`, `DELETE /revoke/<share_id>`, `DELETE /<id>`, and `GET /<id>/audit`.
  - Document deletion performs a soft delete (`is_deleted = True`, clears `file_data`, removes disk file, revokes all active shares) so access ends immediately while preserving `document_id` integrity in `audit_logs`.
- **Proof Tests:** `test_g4_only_owner_or_admin_can_share_revoke_delete_and_read_audit` in `backend/tests/test_security.py`.

### Threat 5: Privilege Escalation During Signup
- **Attack Vector:** An attacker includes `"role": "admin"` in the `POST /api/auth/register` JSON payload.
- **Mitigation in Code:** `register()` (`backend/app/auth.py`) explicitly ignores any client-supplied role and hardcodes `role="user"`. Admin accounts can only be provisioned via the server-side `flask create-admin` CLI command.
- **Proof Tests:** `test_registration_ignores_role_mass_assignment` in `backend/tests/test_security.py`.

### Threat 6: Audit Log Tampering, Deletion, or Concurrent Chain Forking (G5)
- **Attack Vector:** An attacker or rogue admin attempts to edit/delete audit rows via API, ORM, or raw database access, or triggers concurrent requests to fork the hash chain.
- **Mitigation in Code:**
  - `/api/audit/` and `/api/documents/<id>/audit` expose only `GET` routes; `PUT`, `PATCH`, and `DELETE` are rejected with `405`.
  - SQLAlchemy `before_update` and `before_delete` event listeners on `AuditLog` (`backend/app/models.py`) raise `RuntimeError` if any code path attempts to modify or remove an audit record.
  - `log_event()` (`backend/app/audit.py`) serializes chain appends using a threading lock and PostgreSQL `pg_advisory_xact_lock`, computing `SHA-256(user_id, document_id, action, details, timestamp, previous_hash)`.
  - `verify_audit_chain()` walks the full chain from `GENESIS` and detects modified fields or deleted rows.
  - Non-admin users reading `/api/audit/` only receive logs for documents they own and their own account events (`LOGIN`/`REGISTER`/`LOGOUT`).
- **Proof Tests:** `test_g5_audit_trail_complete_scoped_and_tamper_evident` in `backend/tests/test_security.py`.

### Threat 7: Malicious File Uploads, MIME Spoofing, and Path Traversal
- **Attack Vector:** An attacker uploads `.html`/`.exe` files, renames a PNG/executable to `.pdf`, uploads empty/oversized payloads, or supplies `../../evil.png` filenames.
- **Mitigation in Code:**
  - `_validate_upload()` (`backend/app/documents.py`) sanitizes filenames with `werkzeug.utils.secure_filename`, restricts extensions to `{pdf, png, jpg, jpeg, txt}`, verifies magic bytes with `filetype.guess` (and UTF-8 / no-null-byte / no-binary-signature validation for `.txt`), enforces `MAX_CONTENT_LENGTH = 10 MB`, and stores files under UUID filenames.
  - All responses include `X-Content-Type-Options: nosniff`.
- **Proof Tests:** `test_malicious_and_spoofed_uploads_rejected` in `backend/tests/test_security.py`.

### Threat 8: Cross-Site Request Forgery (CSRF) & Session Hijacking
- **Attack Vector:** A malicious third-party site triggers state-changing requests (`POST`, `PATCH`, `DELETE`) using the victim's session cookie, or reuses a pre-login session ID (session fixation).
- **Mitigation in Code:**
  - `CSRFProtect` (`backend/app/__init__.py`) enforces `X-CSRFToken` on all mutating endpoints.
  - `login()` (`backend/app/auth.py`) calls `session.clear()` before setting `session["user_id"]` and refreshes the CSRF token.
  - Session cookies use `HttpOnly=True`, `SameSite=Lax`, server-side session storage (`sqlalchemy` in production), and `Secure=True` in production HTTPS.
- **Proof Tests:** `test_csrf_protection_enforced`, `test_logout_invalidates_session` in `backend/tests/test_security.py`.

## 4. Residual Risks / Future Enhancements

- Add per-IP / per-account rate limiting (e.g., Flask-Limiter) on `/api/auth/login` to mitigate brute-force attempts.
- Anchor periodic audit chain root hashes to an external write-once store (e.g., S3 Object Lock) so even a compromised DB superuser cannot rewrite history undetected.
- Integrate ClamAV or cloud malware scanning on uploaded documents.
