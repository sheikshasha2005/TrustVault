import os
from pathlib import Path

from dotenv import load_dotenv

# Load environment variables before reading Config
load_dotenv(Path(__file__).resolve().parents[1] / ".env")

import click
from flask import Flask, jsonify, send_from_directory
from flask_migrate import Migrate
from flask_session import Session
from flask_sqlalchemy import SQLAlchemy
from flask_wtf.csrf import CSRFProtect, generate_csrf
from sqlalchemy import text
from werkzeug.middleware.proxy_fix import ProxyFix

from config import Config


db = SQLAlchemy()
migrate = Migrate()
server_session = Session()
csrf = CSRFProtect()


def create_app(test_config=None):
    frontend_dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"
    has_frontend_build = (frontend_dist / "index.html").is_file()

    app = Flask(
        __name__,
        static_folder=str(frontend_dist) if has_frontend_build else None,
        static_url_path="",
    )

    if test_config is None:
        app.config.from_object(Config)
    else:
        app.config.from_mapping(test_config)

    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1, x_prefix=1)

    # Import models before db initialization and migrations
    from . import models
    from .audit import audit_bp
    from .auth import auth_bp
    from .documents import documents_bp

    db.init_app(app)
    migrate.init_app(app, db)

    if app.config.get("SESSION_TYPE") == "sqlalchemy":
        app.config["SESSION_SQLALCHEMY"] = db

    server_session.init_app(app)
    csrf.init_app(app)

    app.register_blueprint(auth_bp)
    app.register_blueprint(documents_bp)
    app.register_blueprint(audit_bp)

    @app.after_request
    def add_security_headers(response):
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        return response

    @app.errorhandler(413)
    def file_too_large(_error):
        return jsonify({"error": "File exceeds the 10 MB maximum upload limit"}), 413

    @app.route("/api/health")
    def health():
        try:
            with db.engine.connect() as connection:
                connection.execute(text("SELECT 1"))
            return jsonify({
                "status": "healthy",
                "database": "connected",
            }), 200
        except Exception:
            app.logger.exception("Database connection failed")
            return jsonify({
                "status": "error",
                "database": "unavailable",
            }), 503

    @app.route("/api/auth/csrf", methods=["GET"])
    def get_csrf_token():
        return jsonify({
            "csrf_token": generate_csrf()
        }), 200

    @app.route("/")
    def home():
        if has_frontend_build:
            return send_from_directory(frontend_dist, "index.html")
        return jsonify({
            "message": "Welcome to TrustVault API",
            "status": "running",
        })

    if has_frontend_build:
        @app.errorhandler(404)
        def spa_fallback(error):
            from flask import request
            if request.path.startswith("/api/"):
                return jsonify({"error": "Endpoint not found"}), 404
            candidate = frontend_dist / request.path.lstrip("/")
            if candidate.is_file():
                return send_from_directory(frontend_dist, request.path.lstrip("/"))
            return send_from_directory(frontend_dist, "index.html")

    @app.cli.command("create-admin")
    @click.option("--email", prompt=True)
    @click.option("--username", prompt=True)
    @click.option("--password", prompt=True, hide_input=True, confirmation_prompt=True)
    def create_admin(email, username, password):
        """Create an admin account via CLI."""
        from .models import User

        clean_email = email.strip().lower()
        if len(password) < 12:
            raise click.ClickException("Password must be at least 12 characters.")
        existing = User.query.filter_by(email=clean_email).first()
        if existing:
            existing.role = "admin"
            db.session.commit()
            click.echo(f"Promoted {clean_email} to admin.")
            return
        admin = User(username=username.strip(), email=clean_email, role="admin")
        admin.set_password(password)
        db.session.add(admin)
        db.session.commit()
        click.echo(f"Created admin user {clean_email}.")

    return app
