# TrustVault

TrustVault is a secure document-sharing web application built with **React + Vite**, **Python Flask**, **SQLAlchemy / Flask-Migrate**, and **PostgreSQL**. Every authorization decision is enforced server-side, access revocation takes effect immediately, and every security-relevant event is recorded in an append-only, SHA-256 hash-chained audit trail.

## Core Security Guarantees

- **G1 — Server-Side Authorization:** Uploaded documents are private by default. Every view, download, share, revoke, delete, and audit endpoint authenticates the session and verifies ownership or active share permissions on the server.
- **G2 — Immediate Revocation:** Revoking a share marks `is_active = false` immediately and serves document responses with `Cache-Control: no-store, no-cache, must-revalidate, private` so revoked links or IDs stop working on the very next request.
- **G3 — Granular Permission Enforcement:** Share recipients are granted either `view` (inline viewing only; download endpoints return `403`) or `download` (inline viewing and attachment download).
- **G4 — Owner-Only Control:** Only a document's owner (or an admin) can share, update share permissions, revoke access, delete the document, or read the document's audit trail.
- **G5 — Tamper-Evident Audit Trail:** Account (`REGISTER`, `LOGIN`, `LOGOUT`) and document (`UPLOAD`, `SHARE`, `SHARE_UPDATE`, `VIEW`, `DOWNLOAD`, `REVOKE`, `DELETE`) events are appended to `audit_logs`, where each row stores a SHA-256 hash over its payload and `previous_hash`. ORM updates/deletes are blocked, no mutation HTTP endpoints exist, and `/api/audit/verify` validates the entire hash chain.

## Tech Stack

- **Frontend:** React 19, Vite
- **Backend:** Python 3.11, Flask 3.1, Flask-WTF (CSRF), Flask-Session (server-side sessions), SQLAlchemy 2.1, Flask-Migrate (Alembic), `filetype`
- **Database:** PostgreSQL (`psycopg` v3)
- **Testing:** Pytest

## Project Structure

```text
TrustVault/
├── backend/
│   ├── app/
│   │   ├── __init__.py      # App factory, security headers, SPA serving, CLI
│   │   ├── audit.py         # Hash-chained audit logging & read-only API
│   │   ├── auth.py          # Register, login, logout, /me endpoints
│   │   ├── decorators.py    # @login_required session verification
│   │   ├── documents.py     # Upload, view, download, share, revoke, delete
│   │   └── models.py        # User, Document, DocumentShare, AuditLog
│   ├── migrations/          # Alembic database migrations
│   ├── tests/               # Pytest security & functional test suite
│   ├── config.py            # Environment-driven configuration
│   ├── requirements.txt
│   └── run.py
├── frontend/
│   ├── src/App.jsx          # Complete vault UI (Owned, Shared, Viewer, Audit)
│   └── vite.config.js       # Dev proxy for /api -> 127.0.0.1:5000
├── build.sh                 # Production build script (frontend + migrations)
├── render.yaml              # Render Blueprint (Web Service + PostgreSQL)
├── THREATS.md               # Threat model mapped to tests
└── PROMPTS.md               # Honest log of AI usage and fixes
```

## Running Locally

### Prerequisites

- Python 3.11+
- Node.js 20+
- PostgreSQL running locally with a database named `trustvault_db`

### 1. Backend Setup

```bash
cd backend
python -m venv ../.venv
# Windows PowerShell:
..\.venv\Scripts\Activate.ps1
# macOS / Linux:
# source ../.venv/bin/activate

pip install -r requirements.txt
cp .env.example .env
# Edit backend/.env with your SECRET_KEY and PostgreSQL credentials

flask --app run:app db upgrade
python run.py
```

The backend runs on `http://127.0.0.1:5000`.

### 2. Frontend Setup (Development)

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Vite proxies `/api/*` requests to `http://127.0.0.1:5000`.

### 3. Optional: Create an Admin User

Public registration always assigns `role="user"`. To create or promote an admin via CLI:

```bash
cd backend
flask --app run:app create-admin
```

## Running Tests

The Pytest security suite tests authentication, CSRF protection, G1–G5 guarantees, file upload spoofing defenses, and audit-log tamper detection against an isolated SQLite database:

```bash
# From repo root:
pytest backend/tests -v
```

## Deploying to Render

This repository includes `render.yaml` and `build.sh` for single-service deployment (Flask serves the compiled React bundle from `frontend/dist` so cookies remain same-origin):

1. Push the repository to GitHub (keep it private until the deadline as required).
2. In Render, choose **New + -> Blueprint** and connect your GitHub repository.
3. Render provisions the PostgreSQL database (`trustvault-db`) and web service (`trustvault`), runs `./build.sh` (builds frontend + executes `flask --app run:app db upgrade`), and starts `gunicorn --bind 0.0.0.0:$PORT --workers 2 run:app`.
4. Verify `/api/health` returns `{"status":"healthy","database":"connected"}` and test all flows in a private browser window.
