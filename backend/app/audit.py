import hashlib
import json
import threading
from datetime import datetime, timezone

from flask import Blueprint, g, jsonify, request
from sqlalchemy import or_, text

from . import db
from .decorators import login_required
from .models import AuditLog, Document

_audit_lock = threading.Lock()

audit_bp = Blueprint("audit", __name__, url_prefix="/api/audit")


def _normalize_utc(ts):
    if ts.tzinfo is None:
        return ts.replace(tzinfo=timezone.utc)
    return ts.astimezone(timezone.utc)


def calculate_hash(
    user_id,
    document_id,
    action,
    details,
    timestamp,
    previous_hash,
):
    audit_data = {
        "user_id": user_id,
        "document_id": document_id,
        "action": action,
        "details": details,
        "timestamp": _normalize_utc(timestamp).isoformat(),
        "previous_hash": previous_hash,
    }

    serialized_data = json.dumps(
        audit_data,
        sort_keys=True,
        separators=(",", ":"),
    )

    return hashlib.sha256(serialized_data.encode("utf-8")).hexdigest()


def log_event(user_id, document_id, action, details=None):
    with _audit_lock:
        if db.engine.dialect.name == "postgresql":
            db.session.execute(text("SELECT pg_advisory_xact_lock(74829103)"))

        previous_entry = (
            AuditLog.query
            .order_by(AuditLog.id.desc())
            .first()
        )

        previous_hash = (
            previous_entry.entry_hash
            if previous_entry
            else "GENESIS"
        )

        timestamp = datetime.now(timezone.utc)

        entry_hash = calculate_hash(
            user_id,
            document_id,
            action,
            details,
            timestamp,
            previous_hash,
        )

        audit_entry = AuditLog(
            user_id=user_id,
            document_id=document_id,
            action=action,
            details=details,
            timestamp=timestamp,
            previous_hash=previous_hash,
            entry_hash=entry_hash,
        )

        db.session.add(audit_entry)
        db.session.flush()

        return audit_entry


def verify_audit_chain():
    entries = AuditLog.query.order_by(AuditLog.id.asc()).all()

    expected_previous_hash = "GENESIS"

    for entry in entries:
        if entry.previous_hash != expected_previous_hash:
            return False

        calculated_hash = calculate_hash(
            entry.user_id,
            entry.document_id,
            entry.action,
            entry.details,
            entry.timestamp,
            entry.previous_hash,
        )

        if calculated_hash != entry.entry_hash:
            return False

        expected_previous_hash = entry.entry_hash

    return True


def serialize_audit_entry(entry):
    return {
        "id": entry.id,
        "user_id": entry.user_id,
        "actor_username": entry.user.username if entry.user else None,
        "actor_email": entry.user.email if entry.user else None,
        "document_id": entry.document_id,
        "document_name": entry.document.original_filename if entry.document else None,
        "action": entry.action,
        "details": entry.details,
        "timestamp": _normalize_utc(entry.timestamp).isoformat(),
        "previous_hash": entry.previous_hash,
        "entry_hash": entry.entry_hash,
    }


@audit_bp.route("/", methods=["GET"])
@login_required
def get_audit_logs():
    user = g.current_user
    action_filter = request.args.get("action", "").strip().upper()
    doc_id_raw = request.args.get("document_id", "").strip()

    query = AuditLog.query

    if user.role != "admin":
        owned_doc_ids = db.session.query(Document.id).filter(
            Document.owner_id == user.id
        )
        query = query.filter(
            or_(
                AuditLog.document_id.in_(owned_doc_ids),
                (AuditLog.document_id.is_(None)) & (AuditLog.user_id == user.id),
            )
        )

    if action_filter:
        query = query.filter(AuditLog.action == action_filter)

    if doc_id_raw:
        try:
            doc_id = int(doc_id_raw)
        except ValueError:
            return jsonify({"error": "Invalid document_id"}), 400
        query = query.filter(AuditLog.document_id == doc_id)

    entries = query.order_by(AuditLog.id.desc()).limit(200).all()
    chain_valid = verify_audit_chain()

    return jsonify({
        "audit_logs": [serialize_audit_entry(entry) for entry in entries],
        "chain_valid": chain_valid,
    }), 200


@audit_bp.route("/verify", methods=["GET"])
@login_required
def verify_audit():
    chain_valid = verify_audit_chain()
    total_entries = AuditLog.query.count()
    return jsonify({
        "chain_valid": chain_valid,
        "total_entries": total_entries,
    }), 200
