import io

import pytest
from sqlalchemy import text

from app import db
from app.audit import verify_audit_chain
from app.models import AuditLog, Document, DocumentShare, User
from conftest import create_admin_user, get_csrf, register_and_login

VALID_PDF = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF"
# Minimal valid 1x1 PNG
VALID_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc`\x00\x00"
    b"\x00\x02\x00\x01H\xaf\xa4q\x00\x00\x00\x00IEND\xaeB`\x82"
)


def _upload_sample_pdf(client, filename="secret.pdf"):
    csrf = get_csrf(client)
    return client.post(
        "/api/documents/",
        data={"file": (io.BytesIO(VALID_PDF), filename)},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf},
    )


# ---------------------------------------------------------------------------
# Auth, Session, CSRF, and Mass-Assignment Defenses
# ---------------------------------------------------------------------------

def test_unauthenticated_access_blocked(make_client):
    client = make_client()
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/documents/").status_code == 401
    assert client.get("/api/documents/shared").status_code == 401
    assert client.get("/api/documents/1/view").status_code == 401
    assert client.get("/api/documents/1/download").status_code == 401
    assert client.get("/api/documents/1/shared-download").status_code == 401
    assert client.get("/api/audit/").status_code == 401


def test_csrf_protection_enforced(make_client):
    client = make_client()
    # Missing X-CSRFToken header on POST must be rejected by Flask-WTF
    res = client.post(
        "/api/auth/register",
        json={
            "username": "Alice",
            "email": "alice@example.com",
            "password": "StrongPassword123!",
        },
    )
    assert res.status_code == 400


def test_registration_ignores_role_mass_assignment(make_client):
    client = make_client()
    csrf = get_csrf(client)
    res = client.post(
        "/api/auth/register",
        json={
            "username": "Mallory",
            "email": "mallory@example.com",
            "password": "StrongPassword123!",
            "role": "admin",
        },
        headers={"X-CSRFToken": csrf},
    )
    assert res.status_code == 201
    assert res.get_json()["user"]["role"] == "user"


def test_logout_invalidates_session(make_client):
    client = make_client()
    register_and_login(client, "Alice", "alice@example.com")
    assert client.get("/api/auth/me").status_code == 200

    csrf = get_csrf(client)
    out = client.post("/api/auth/logout", headers={"X-CSRFToken": csrf})
    assert out.status_code == 200
    assert client.get("/api/auth/me").status_code == 401


# ---------------------------------------------------------------------------
# G1: No Unauthorised Access, Ever
# ---------------------------------------------------------------------------

def test_g1_private_document_unreachable_by_other_users(make_client):
    alice = make_client()
    bob = make_client()

    register_and_login(alice, "Alice", "alice@example.com")
    register_and_login(bob, "Bob", "bob@example.com")

    up = _upload_sample_pdf(alice, "alice_confidential.pdf")
    assert up.status_code == 201
    doc_id = up.get_json()["document"]["id"]

    # Bob should see 0 owned and 0 shared docs
    assert bob.get("/api/documents/").get_json()["documents"] == []
    assert bob.get("/api/documents/shared").get_json()["shared_documents"] == []

    # Bob tries every direct API path with Alice's document ID (IDOR attempts)
    assert bob.get(f"/api/documents/{doc_id}/view").status_code == 403
    assert bob.get(f"/api/documents/{doc_id}/download").status_code == 403
    assert bob.get(f"/api/documents/{doc_id}/shared-download").status_code == 403
    assert bob.get(f"/api/documents/{doc_id}/shares").status_code == 403
    assert bob.get(f"/api/documents/{doc_id}/audit").status_code == 403

    # Nonexistent ID
    assert bob.get("/api/documents/99999/view").status_code == 404


# ---------------------------------------------------------------------------
# G2: Immediate Revocation
# ---------------------------------------------------------------------------

def test_g2_revocation_blocks_access_immediately(make_client):
    alice = make_client()
    bob = make_client()

    register_and_login(alice, "Alice", "alice@example.com")
    register_and_login(bob, "Bob", "bob@example.com")

    doc_id = _upload_sample_pdf(alice, "contract.pdf").get_json()["document"]["id"]

    csrf_alice = get_csrf(alice)
    share_res = alice.post(
        f"/api/documents/{doc_id}/share",
        json={"email": "bob@example.com", "permission": "download"},
        headers={"X-CSRFToken": csrf_alice},
    )
    assert share_res.status_code == 201
    share_id = share_res.get_json()["share"]["id"]

    # Bob can view and download before revocation
    view_ok = bob.get(f"/api/documents/{doc_id}/view")
    assert view_ok.status_code == 200
    assert "no-store" in view_ok.headers.get("Cache-Control", "")

    dl_ok = bob.get(f"/api/documents/{doc_id}/shared-download")
    assert dl_ok.status_code == 200
    assert dl_ok.data == VALID_PDF

    # Alice revokes Bob's share
    csrf_alice = get_csrf(alice)
    rev = alice.delete(
        f"/api/documents/{doc_id}/revoke/{share_id}",
        headers={"X-CSRFToken": csrf_alice},
    )
    assert rev.status_code == 200

    # Immediately after revocation, every path for Bob is denied
    assert bob.get(f"/api/documents/{doc_id}/view").status_code == 403
    assert bob.get(f"/api/documents/{doc_id}/shared-download").status_code == 403
    assert bob.get("/api/documents/shared").get_json()["shared_documents"] == []


# ---------------------------------------------------------------------------
# G3: Permission Levels Enforced Server-Side
# ---------------------------------------------------------------------------

def test_g3_view_only_cannot_download_and_download_can_view_and_download(make_client):
    alice = make_client()
    bob = make_client()

    register_and_login(alice, "Alice", "alice@example.com")
    register_and_login(bob, "Bob", "bob@example.com")

    doc_id = _upload_sample_pdf(alice, "salary_sheet.pdf").get_json()["document"]["id"]

    # Share with view-only
    csrf_alice = get_csrf(alice)
    share_res = alice.post(
        f"/api/documents/{doc_id}/share",
        json={"email": "bob@example.com", "permission": "view"},
        headers={"X-CSRFToken": csrf_alice},
    )
    assert share_res.status_code == 201
    share_id = share_res.get_json()["share"]["id"]

    # Bob can view inline, but CANNOT download via any endpoint
    assert bob.get(f"/api/documents/{doc_id}/view").status_code == 200
    assert bob.get(f"/api/documents/{doc_id}/shared-download").status_code == 403
    assert bob.get(f"/api/documents/{doc_id}/download").status_code == 403

    # Alice upgrades permission to download
    csrf_alice = get_csrf(alice)
    patch_res = alice.patch(
        f"/api/documents/{doc_id}/shares/{share_id}",
        json={"permission": "download"},
        headers={"X-CSRFToken": csrf_alice},
    )
    assert patch_res.status_code == 200

    # Now Bob can both view and download
    assert bob.get(f"/api/documents/{doc_id}/view").status_code == 200
    assert bob.get(f"/api/documents/{doc_id}/shared-download").status_code == 200

    # Invalid permission rejected
    csrf_alice = get_csrf(alice)
    bad_perm = alice.patch(
        f"/api/documents/{doc_id}/shares/{share_id}",
        json={"permission": "admin"},
        headers={"X-CSRFToken": csrf_alice},
    )
    assert bad_perm.status_code == 400


# ---------------------------------------------------------------------------
# G4: Owners Only (Share, Revoke, Delete, Document Audit)
# ---------------------------------------------------------------------------

def test_g4_only_owner_or_admin_can_share_revoke_delete_and_read_audit(app, make_client):
    alice = make_client()
    bob = make_client()
    charlie = make_client()

    register_and_login(alice, "Alice", "alice@example.com")
    register_and_login(bob, "Bob", "bob@example.com")
    register_and_login(charlie, "Charlie", "charlie@example.com")

    doc_id = _upload_sample_pdf(alice, "roadmap.pdf").get_json()["document"]["id"]

    # Share with Bob at highest recipient permission ("download")
    csrf_alice = get_csrf(alice)
    share_res = alice.post(
        f"/api/documents/{doc_id}/share",
        json={"email": "bob@example.com", "permission": "download"},
        headers={"X-CSRFToken": csrf_alice},
    )
    share_id = share_res.get_json()["share"]["id"]

    # Even with download access, Bob CANNOT share with Charlie, revoke, delete, or read doc audit
    csrf_bob = get_csrf(bob)
    assert (
        bob.post(
            f"/api/documents/{doc_id}/share",
            json={"email": "charlie@example.com", "permission": "view"},
            headers={"X-CSRFToken": csrf_bob},
        ).status_code
        == 403
    )
    csrf_bob = get_csrf(bob)
    assert (
        bob.delete(
            f"/api/documents/{doc_id}/revoke/{share_id}",
            headers={"X-CSRFToken": csrf_bob},
        ).status_code
        == 403
    )
    csrf_bob = get_csrf(bob)
    assert (
        bob.delete(
            f"/api/documents/{doc_id}",
            headers={"X-CSRFToken": csrf_bob},
        ).status_code
        == 403
    )
    assert bob.get(f"/api/documents/{doc_id}/audit").status_code == 403

    # Owner deletes the document -> immediately removes all access, records DELETE audit
    csrf_alice = get_csrf(alice)
    del_res = alice.delete(
        f"/api/documents/{doc_id}",
        headers={"X-CSRFToken": csrf_alice},
    )
    assert del_res.status_code == 200
    assert bob.get(f"/api/documents/{doc_id}/view").status_code == 404
    assert bob.get(f"/api/documents/{doc_id}/shared-download").status_code == 404
    assert alice.get(f"/api/documents/{doc_id}/download").status_code == 404

    # Owner can still read audit history of the deleted document
    doc_audit = alice.get(f"/api/documents/{doc_id}/audit")
    assert doc_audit.status_code == 200
    actions = [entry["action"] for entry in doc_audit.get_json()["audit_logs"]]
    assert "UPLOAD" in actions
    assert "SHARE" in actions
    assert "DELETE" in actions

    # Admin can inspect audit trail across users
    create_admin_user(app, "SecAdmin", "admin@example.com")
    admin_client = make_client()
    csrf_admin = get_csrf(admin_client)
    assert (
        admin_client.post(
            "/api/auth/login",
            json={"email": "admin@example.com", "password": "AdminPassword123!"},
            headers={"X-CSRFToken": csrf_admin},
        ).status_code
        == 200
    )
    assert admin_client.get(f"/api/documents/{doc_id}/audit").status_code == 200


# ---------------------------------------------------------------------------
# G5: Complete & Tamper-Evident Audit Trail
# ---------------------------------------------------------------------------

def test_g5_audit_trail_complete_scoped_and_tamper_evident(app, make_client):
    alice = make_client()
    bob = make_client()

    register_and_login(alice, "Alice", "alice@example.com")
    register_and_login(bob, "Bob", "bob@example.com")

    doc_id = _upload_sample_pdf(alice, "audit_doc.pdf").get_json()["document"]["id"]

    csrf_alice = get_csrf(alice)
    share_id = alice.post(
        f"/api/documents/{doc_id}/share",
        json={"email": "bob@example.com", "permission": "download"},
        headers={"X-CSRFToken": csrf_alice},
    ).get_json()["share"]["id"]

    assert bob.get(f"/api/documents/{doc_id}/view").status_code == 200
    assert bob.get(f"/api/documents/{doc_id}/shared-download").status_code == 200

    csrf_alice = get_csrf(alice)
    assert (
        alice.delete(
            f"/api/documents/{doc_id}/revoke/{share_id}",
            headers={"X-CSRFToken": csrf_alice},
        ).status_code
        == 200
    )

    # Audit endpoint is strictly read-only (no PUT/PATCH/DELETE)
    csrf_alice = get_csrf(alice)
    assert alice.delete("/api/audit/", headers={"X-CSRFToken": csrf_alice}).status_code == 405
    assert alice.put("/api/audit/", headers={"X-CSRFToken": csrf_alice}).status_code == 405

    # Alice sees full lifecycle on her document + her LOGIN/REGISTER
    alice_audit = alice.get("/api/audit/").get_json()
    assert alice_audit["chain_valid"] is True
    alice_actions = {e["action"] for e in alice_audit["audit_logs"]}
    assert {"REGISTER", "LOGIN", "UPLOAD", "SHARE", "VIEW", "DOWNLOAD", "REVOKE"}.issubset(
        alice_actions
    )

    # Bob does NOT see Alice's document audit entries or Alice's LOGIN
    bob_audit = bob.get("/api/audit/").get_json()
    bob_doc_ids = {e["document_id"] for e in bob_audit["audit_logs"] if e["document_id"] is not None}
    assert doc_id not in bob_doc_ids

    # ORM-level update/delete on AuditLog must raise RuntimeError
    with app.app_context():
        assert verify_audit_chain() is True
        entry = AuditLog.query.first()
        entry.action = "TAMPERED"
        with pytest.raises(RuntimeError, match="append-only"):
            db.session.commit()
        db.session.rollback()

        db.session.delete(entry)
        with pytest.raises(RuntimeError, match="append-only"):
            db.session.commit()
        db.session.rollback()

        # Simulate raw database tampering -> verify_audit_chain() must detect it
        db.session.execute(
            text("UPDATE audit_logs SET details = 'forged details' WHERE id = :id"),
            {"id": entry.id},
        )
        db.session.commit()
        assert verify_audit_chain() is False


# ---------------------------------------------------------------------------
# File Upload Validation & Threat Defenses
# ---------------------------------------------------------------------------

def test_malicious_and_spoofed_uploads_rejected(make_client):
    alice = make_client()
    register_and_login(alice, "Alice", "alice@example.com")

    # 1. Disallowed extension (.html)
    csrf = get_csrf(alice)
    res_html = alice.post(
        "/api/documents/",
        data={"file": (io.BytesIO(b"<script>alert(1)</script>"), "xss.html")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf},
    )
    assert res_html.status_code == 400

    # 2. Extension spoofing (PNG bytes renamed to .pdf)
    csrf = get_csrf(alice)
    res_spoof = alice.post(
        "/api/documents/",
        data={"file": (io.BytesIO(VALID_PNG), "fake.pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf},
    )
    assert res_spoof.status_code == 400

    # 3. Empty file
    csrf = get_csrf(alice)
    res_empty = alice.post(
        "/api/documents/",
        data={"file": (io.BytesIO(b""), "empty.pdf")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf},
    )
    assert res_empty.status_code == 400

    # 4. Path traversal filename sanitized safely & valid PNG + TXT accepted
    csrf = get_csrf(alice)
    res_png = alice.post(
        "/api/documents/",
        data={"file": (io.BytesIO(VALID_PNG), "../../evil.png")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf},
    )
    assert res_png.status_code == 201
    assert "/" not in res_png.get_json()["document"]["filename"]
    assert "\\" not in res_png.get_json()["document"]["filename"]

    csrf = get_csrf(alice)
    res_txt = alice.post(
        "/api/documents/",
        data={"file": (io.BytesIO(b"Confidential meeting notes."), "notes.txt")},
        content_type="multipart/form-data",
        headers={"X-CSRFToken": csrf},
    )
    assert res_txt.status_code == 201
