import re

from flask import Blueprint, g, jsonify, request, session
from flask_wtf.csrf import generate_csrf
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from . import db
from .audit import log_event
from .decorators import login_required
from .models import User

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")


@auth_bp.route("/register", methods=["POST"])
def register():
    data = request.get_json(silent=True) or {}

    username = data.get("username", "").strip()
    email = data.get("email", "").strip().lower()
    password = data.get("password", "")

    if not username or not email or not password:
        return jsonify({"error": "All fields are required"}), 400

    if len(username) > 80:
        return jsonify({"error": "Username is too long"}), 400

    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        return jsonify({"error": "Enter a valid email address"}), 400

    if len(password) < 12:
        return jsonify({
            "error": "Password must contain at least 12 characters"
        }), 400

    # Always force ordinary user role on public signup
    user = User(username=username, email=email, role="user")
    user.set_password(password)

    try:
        db.session.add(user)
        db.session.flush()
        log_event(
            user_id=user.id,
            document_id=None,
            action="REGISTER",
            details=f"Registered account: {user.email}",
        )
        db.session.commit()

    except IntegrityError:
        db.session.rollback()
        return jsonify({"error": "Email is already registered"}), 409

    except SQLAlchemyError:
        db.session.rollback()
        return jsonify({"error": "Registration failed"}), 500

    return jsonify({
        "message": "Account created successfully",
        "user": {
            "id": user.id,
            "username": user.username,
            "email": user.email,
            "role": user.role,
        },
    }), 201


@auth_bp.route("/login", methods=["POST"])
def login():
    data = request.get_json(silent=True) or {}

    email = data.get("email", "").strip().lower()
    password = data.get("password", "")

    if not email or not password:
        return jsonify({"error": "Email and password are required"}), 400

    user = User.query.filter_by(email=email).first()

    if not user or not user.check_password(password):
        return jsonify({"error": "Invalid email or password"}), 401

    try:
        log_event(
            user_id=user.id,
            document_id=None,
            action="LOGIN",
            details=f"User signed in: {user.email}",
        )
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        return jsonify({"error": "Unable to complete login"}), 500

    # Clear old session before setting new authenticated identity
    session.clear()
    session["user_id"] = user.id
    g.pop("csrf_token", None)

    new_csrf_token = generate_csrf()

    return jsonify({
        "message": "Login successful",
        "user": {
            "id": user.id,
            "username": user.username,
            "email": user.email,
            "role": user.role,
        },
        "csrf_token": new_csrf_token,
    }), 200


@auth_bp.route("/me", methods=["GET"])
@login_required
def me():
    user = g.current_user
    return jsonify({
        "user": {
            "id": user.id,
            "username": user.username,
            "email": user.email,
            "role": user.role,
        }
    }), 200


@auth_bp.route("/logout", methods=["POST"])
def logout():
    user_id = session.get("user_id")
    if user_id:
        user = db.session.get(User, user_id)
        if user:
            try:
                log_event(
                    user_id=user.id,
                    document_id=None,
                    action="LOGOUT",
                    details=f"User signed out: {user.email}",
                )
                db.session.commit()
            except SQLAlchemyError:
                db.session.rollback()

    session.clear()

    return jsonify({
        "message": "Logged out successfully"
    }), 200
