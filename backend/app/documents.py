import io
import uuid
from datetime import datetime, timezone
from pathlib import Path

import filetype
from flask import (
    Blueprint,
    current_app,
    g,
    jsonify,
    make_response,
    request,
    send_file,
)
from sqlalchemy.exc import SQLAlchemyError
from werkzeug.utils import secure_filename

from . import db
from .audit import log_event, serialize_audit_entry
from .decorators import login_required
from .models import AuditLog, Document, DocumentShare, User

documents_bp = Blueprint(
    "documents",
    __name__,
    url_prefix="/api/documents",
)


def _is_owner_or_admin(document, user):
    return document.owner_id == user.id or user.role == "admin"


def _get_active_document(document_id):
    return Document.query.filter_by(id=document_id, is_deleted=False).first()


def _require_owner_or_admin(document_id):
    document = _get_active_document(document_id)
    if not document:
        return None, (jsonify({"error": "Document not found"}), 404)
    if not _is_owner_or_admin(document, g.current_user):
        return None, (jsonify({
            "error": "Permission denied: only the document owner can perform this action"
        }), 403)
    return document, None


def _serve_document_response(document, as_attachment):
    upload_folder = Path(current_app.config["UPLOAD_FOLDER"])
    file_path = upload_folder / document.stored_filename

    if file_path.is_file():
        response = make_response(
            send_file(
                file_path,
                mimetype=document.file_type,
                as_attachment=as_attachment,
                download_name=document.original_filename,
            )
        )
    elif document.file_data is not None:
        response = make_response(
            send_file(
                io.BytesIO(document.file_data),
                mimetype=document.file_type,
                as_attachment=as_attachment,
                download_name=document.original_filename,
            )
        )
    else:
        return jsonify({"error": "File not found on server"}), 404

    # Prevent browser/proxy caching so revoked access takes effect immediately
    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, private"
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


def _validate_upload(uploaded_file):
    if not uploaded_file or not uploaded_file.filename:
        return None, (jsonify({"error": "No file selected"}), 400)

    original_filename = secure_filename(uploaded_file.filename)
    if not original_filename:
        return None, (jsonify({"error": "Invalid filename"}), 400)

    extension = Path(original_filename).suffix.lower().lstrip(".")
    allowed_extensions = {"pdf", "png", "jpg", "jpeg", "txt"}

    if extension not in allowed_extensions:
        return None, (jsonify({
            "error": "Only PDF, PNG, JPG, and TXT files are supported"
        }), 400)

    file_data = uploaded_file.read()
    if not file_data:
        return None, (jsonify({"error": "The uploaded file is empty"}), 400)

    detected_type = filetype.guess(file_data)

    if extension == "txt":
        if detected_type is not None or b"\x00" in file_data:
            return None, (jsonify({
                "error": "File content does not match its extension"
            }), 400)
        try:
            file_data.decode("utf-8")
        except UnicodeDecodeError:
            return None, (jsonify({
                "error": "Text file must be valid UTF-8 plain text"
            }), 400)
        return (original_filename, "text/plain", "txt", file_data), None

    if detected_type is None:
        return None, (jsonify({"error": "Unable to verify file type"}), 400)

    allowed_types = {
        "pdf": ("application/pdf", "pdf"),
        "png": ("image/png", "png"),
        "jpg": ("image/jpeg", "jpg"),
        "jpeg": ("image/jpeg", "jpg"),
    }
    expected_mime, stored_extension = allowed_types[extension]

    if detected_type.mime != expected_mime:
        return None, (jsonify({
            "error": "File content does not match its extension"
        }), 400)

    return (original_filename, detected_type.mime, stored_extension, file_data), None


# 1. GET ALL DOCUMENTS OWNED BY LOGGED-IN USER
@documents_bp.route("/", methods=["GET"])
@login_required
def get_documents():
    user = g.current_user

    documents = (
        Document.query
        .filter_by(owner_id=user.id, is_deleted=False)
        .order_by(Document.uploaded_at.desc())
        .all()
    )

    result = []
    for document in documents:
        active_shares_count = DocumentShare.query.filter_by(
            document_id=document.id,
            is_active=True,
        ).count()
        result.append({
            "id": document.id,
            "filename": document.original_filename,
            "file_size": document.file_size,
            "file_type": document.file_type,
            "uploaded_at": document.uploaded_at.isoformat(),
            "active_shares_count": active_shares_count,
        })

    return jsonify({
        "message": "Documents retrieved successfully",
        "documents": result,
    }), 200


# 2. UPLOAD DOCUMENT
@documents_bp.route("/", methods=["POST"])
@login_required
def upload_document():
    if "file" not in request.files:
        return jsonify({"error": "No file provided"}), 400

    validated, error_response = _validate_upload(request.files["file"])
    if error_response:
        return error_response

    original_filename, mime_type, stored_extension, file_data = validated
    stored_filename = f"{uuid.uuid4().hex}.{stored_extension}"

    upload_folder = Path(current_app.config["UPLOAD_FOLDER"])
    upload_folder.mkdir(parents=True, exist_ok=True)
    file_path = upload_folder / stored_filename

    user = g.current_user

    try:
        with open(file_path, "wb") as f:
            f.write(file_data)

        document = Document(
            original_filename=original_filename,
            stored_filename=stored_filename,
            file_size=len(file_data),
            file_type=mime_type,
            file_data=file_data,
            owner_id=user.id,
        )

        db.session.add(document)
        db.session.flush()

        log_event(
            user_id=user.id,
            document_id=document.id,
            action="UPLOAD",
            details=f"Uploaded file: {document.original_filename}",
        )

        db.session.commit()

    except (OSError, SQLAlchemyError):
        db.session.rollback()
        if file_path.exists():
            file_path.unlink()
        current_app.logger.exception("Document upload failed")
        return jsonify({"error": "Document upload failed"}), 500

    return jsonify({
        "message": "Document uploaded successfully",
        "document": {
            "id": document.id,
            "filename": document.original_filename,
            "file_size": document.file_size,
            "file_type": document.file_type,
            "uploaded_at": document.uploaded_at.isoformat(),
            "active_shares_count": 0,
        },
    }), 201


# 3. DOWNLOAD DOCUMENT SECURELY (OWNER OR ADMIN)
@documents_bp.route("/<int:document_id>/download", methods=["GET"])
@login_required
def download_document(document_id):
    document, error_response = _require_owner_or_admin(document_id)
    if error_response:
        return error_response

    user = g.current_user

    try:
        log_event(
            user_id=user.id,
            document_id=document.id,
            action="DOWNLOAD",
            details=f"Owner downloaded file: {document.original_filename}",
        )
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Download audit logging failed")
        return jsonify({"error": "Unable to record download"}), 500

    return _serve_document_response(document, as_attachment=True)


# 4. SHARE DOCUMENT WITH ANOTHER USER (OWNER OR ADMIN)
@documents_bp.route("/<int:document_id>/share", methods=["POST"])
@login_required
def share_document(document_id):
    document, error_response = _require_owner_or_admin(document_id)
    if error_response:
        return error_response

    user = g.current_user
    data = request.get_json(silent=True) or {}

    recipient_email = data.get("email", "").strip().lower()
    permission = data.get("permission", "").strip().lower()

    if not recipient_email or permission not in ("view", "download"):
        return jsonify({
            "error": "Valid email and permission ('view' or 'download') are required"
        }), 400

    recipient = User.query.filter_by(email=recipient_email).first()
    if not recipient:
        return jsonify({"error": "Recipient user does not exist"}), 404

    if recipient.id == document.owner_id:
        return jsonify({"error": "You cannot share a document with its owner"}), 400

    existing_share = DocumentShare.query.filter_by(
        document_id=document.id,
        shared_with_id=recipient.id,
        is_active=True,
    ).first()

    if existing_share:
        return jsonify({
            "error": "Document is already shared with this user"
        }), 409

    share = DocumentShare(
        document_id=document.id,
        shared_by_id=user.id,
        shared_with_id=recipient.id,
        permission=permission,
    )

    try:
        db.session.add(share)
        db.session.flush()
        log_event(
            user_id=user.id,
            document_id=document.id,
            action="SHARE",
            details=f"Shared with {recipient.email} using {permission} permission",
        )
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Document sharing failed")
        return jsonify({"error": "Unable to share document"}), 500

    return jsonify({
        "message": "Document shared successfully",
        "share": {
            "id": share.id,
            "document_id": share.document_id,
            "shared_with": recipient.email,
            "shared_with_name": recipient.username,
            "permission": share.permission,
            "is_active": share.is_active,
            "created_at": share.created_at.isoformat(),
        },
    }), 201


# 4b. LIST SHARES FOR A DOCUMENT (OWNER OR ADMIN)
@documents_bp.route("/<int:document_id>/shares", methods=["GET"])
@login_required
def list_document_shares(document_id):
    document, error_response = _require_owner_or_admin(document_id)
    if error_response:
        return error_response

    shares = (
        DocumentShare.query
        .filter_by(document_id=document.id)
        .order_by(DocumentShare.is_active.desc(), DocumentShare.created_at.desc())
        .all()
    )

    result = []
    for share in shares:
        result.append({
            "id": share.id,
            "document_id": share.document_id,
            "shared_with": share.shared_with.email if share.shared_with else None,
            "shared_with_name": share.shared_with.username if share.shared_with else None,
            "permission": share.permission,
            "is_active": share.is_active,
            "created_at": share.created_at.isoformat(),
            "revoked_at": share.revoked_at.isoformat() if share.revoked_at else None,
        })

    return jsonify({"shares": result}), 200


# 4c. UPDATE SHARE PERMISSION (OWNER OR ADMIN)
@documents_bp.route("/<int:document_id>/shares/<int:share_id>", methods=["PATCH"])
@login_required
def update_share_permission(document_id, share_id):
    document, error_response = _require_owner_or_admin(document_id)
    if error_response:
        return error_response

    data = request.get_json(silent=True) or {}
    permission = data.get("permission", "").strip().lower()
    if permission not in ("view", "download"):
        return jsonify({"error": "Permission must be 'view' or 'download'"}), 400

    share = DocumentShare.query.filter_by(
        id=share_id,
        document_id=document.id,
        is_active=True,
    ).first()

    if not share:
        return jsonify({"error": "Active share not found"}), 404

    old_permission = share.permission
    share.permission = permission

    try:
        log_event(
            user_id=g.current_user.id,
            document_id=document.id,
            action="SHARE_UPDATE",
            details=(
                f"Updated permission for {share.shared_with.email} "
                f"from {old_permission} to {permission}"
            ),
        )
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Share permission update failed")
        return jsonify({"error": "Unable to update share permission"}), 500

    return jsonify({
        "message": "Share permission updated",
        "share": {
            "id": share.id,
            "document_id": share.document_id,
            "shared_with": share.shared_with.email if share.shared_with else None,
            "permission": share.permission,
            "is_active": share.is_active,
        },
    }), 200


# 5. GET DOCUMENTS SHARED WITH LOGGED-IN USER
@documents_bp.route("/shared", methods=["GET"])
@login_required
def get_shared_documents():
    user = g.current_user

    shares = (
        DocumentShare.query
        .join(Document, DocumentShare.document_id == Document.id)
        .filter(
            DocumentShare.shared_with_id == user.id,
            DocumentShare.is_active.is_(True),
            Document.is_deleted.is_(False),
        )
        .order_by(DocumentShare.created_at.desc())
        .all()
    )

    result = []
    for share in shares:
        document = share.document
        result.append({
            "id": document.id,
            "share_id": share.id,
            "filename": document.original_filename,
            "file_size": document.file_size,
            "file_type": document.file_type,
            "permission": share.permission,
            "shared_at": share.created_at.isoformat(),
            "owner_username": document.owner.username if document.owner else None,
            "owner_email": document.owner.email if document.owner else None,
        })

    return jsonify({
        "message": "Shared documents retrieved successfully",
        "shared_documents": result,
    }), 200


# 6. VIEW A DOCUMENT (OWNER/ADMIN OR ACTIVE SHARE WITH VIEW/DOWNLOAD PERMISSION)
@documents_bp.route("/<int:document_id>/view", methods=["GET"])
@login_required
def view_shared_document(document_id):
    user = g.current_user
    document = _get_active_document(document_id)

    if not document:
        return jsonify({"error": "Document not found"}), 404

    is_owner = _is_owner_or_admin(document, user)
    if not is_owner:
        share = DocumentShare.query.filter(
            DocumentShare.document_id == document_id,
            DocumentShare.shared_with_id == user.id,
            DocumentShare.is_active.is_(True),
            DocumentShare.permission.in_(["view", "download"]),
        ).first()
        if not share:
            return jsonify({"error": "View permission denied"}), 403

    try:
        log_event(
            user_id=user.id,
            document_id=document.id,
            action="VIEW",
            details=(
                f"Owner viewed file: {document.original_filename}"
                if is_owner
                else f"Viewed shared file: {document.original_filename}"
            ),
        )
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("View audit logging failed")
        return jsonify({"error": "Unable to record document view"}), 500

    return _serve_document_response(document, as_attachment=False)


# 7. DOWNLOAD A SHARED DOCUMENT (REQUIRES DOWNLOAD PERMISSION OR OWNER/ADMIN)
@documents_bp.route("/<int:document_id>/shared-download", methods=["GET"])
@login_required
def download_shared_document(document_id):
    user = g.current_user
    document = _get_active_document(document_id)

    if not document:
        return jsonify({"error": "Document not found"}), 404

    is_owner = _is_owner_or_admin(document, user)
    if not is_owner:
        share = DocumentShare.query.filter_by(
            document_id=document_id,
            shared_with_id=user.id,
            is_active=True,
            permission="download",
        ).first()
        if not share:
            return jsonify({"error": "Download permission denied"}), 403

    try:
        log_event(
            user_id=user.id,
            document_id=document.id,
            action="DOWNLOAD",
            details=(
                f"Owner downloaded file: {document.original_filename}"
                if is_owner
                else f"Downloaded shared file: {document.original_filename}"
            ),
        )
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Shared download audit logging failed")
        return jsonify({"error": "Unable to record document download"}), 500

    return _serve_document_response(document, as_attachment=True)


# 8. REVOKE ACCESS TO A SHARED DOCUMENT (OWNER OR ADMIN)
@documents_bp.route("/<int:document_id>/revoke/<int:share_id>", methods=["DELETE"])
@login_required
def revoke_document_access(document_id, share_id):
    document, error_response = _require_owner_or_admin(document_id)
    if error_response:
        return error_response

    share = DocumentShare.query.filter_by(
        id=share_id,
        document_id=document.id,
        is_active=True,
    ).first()

    if not share:
        return jsonify({"error": "Active share not found"}), 404

    share.is_active = False
    share.revoked_at = datetime.now(timezone.utc)

    try:
        log_event(
            user_id=g.current_user.id,
            document_id=document.id,
            action="REVOKE",
            details=f"Revoked access for {share.shared_with.email}",
        )
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Document revocation failed")
        return jsonify({"error": "Unable to revoke document access"}), 500

    return jsonify({
        "message": "Document access revoked successfully",
        "share_id": share.id,
    }), 200


# 9. DELETE A DOCUMENT (OWNER OR ADMIN)
@documents_bp.route("/<int:document_id>", methods=["DELETE"])
@login_required
def delete_document(document_id):
    document, error_response = _require_owner_or_admin(document_id)
    if error_response:
        return error_response

    now = datetime.now(timezone.utc)
    document.is_deleted = True
    document.deleted_at = now
    document.file_data = None

    active_shares = DocumentShare.query.filter_by(
        document_id=document.id,
        is_active=True,
    ).all()
    for share in active_shares:
        share.is_active = False
        share.revoked_at = now

    file_path = Path(current_app.config["UPLOAD_FOLDER"]) / document.stored_filename

    try:
        log_event(
            user_id=g.current_user.id,
            document_id=document.id,
            action="DELETE",
            details=f"Deleted document: {document.original_filename}",
        )
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Document deletion failed")
        return jsonify({"error": "Unable to delete document"}), 500

    if file_path.is_file():
        try:
            file_path.unlink()
        except OSError:
            current_app.logger.warning("Failed to remove deleted file %s from disk", file_path)

    return jsonify({
        "message": "Document deleted successfully",
        "document_id": document.id,
    }), 200


# 10. VIEW DOCUMENT AUDIT TRAIL (OWNER OR ADMIN ONLY)
@documents_bp.route("/<int:document_id>/audit", methods=["GET"])
@login_required
def get_document_audit(document_id):
    document = db.session.get(Document, document_id)
    if not document:
        return jsonify({"error": "Document not found"}), 404

    if not _is_owner_or_admin(document, g.current_user):
        return jsonify({
            "error": "Permission denied: only the document owner can view its audit trail"
        }), 403

    entries = (
        AuditLog.query
        .filter_by(document_id=document.id)
        .order_by(AuditLog.id.desc())
        .all()
    )

    return jsonify({
        "document": {
            "id": document.id,
            "filename": document.original_filename,
            "is_deleted": document.is_deleted,
        },
        "audit_logs": [serialize_audit_entry(entry) for entry in entries],
    }), 200
