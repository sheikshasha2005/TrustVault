import sys
from pathlib import Path

import pytest
from cachelib import FileSystemCache

# Ensure backend package is importable
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app import create_app, db  # noqa: E402
from app.models import User  # noqa: E402


@pytest.fixture()
def app(tmp_path):
    upload_dir = tmp_path / "private_uploads"
    session_dir = tmp_path / "flask_sessions"
    session_dir.mkdir(parents=True, exist_ok=True)
    db_path = tmp_path / "test.db"

    app = create_app(
        {
            "TESTING": True,
            "SECRET_KEY": "pytest-secret-key-for-trustvault-tests",
            "SQLALCHEMY_DATABASE_URI": f"sqlite:///{db_path}",
            "SQLALCHEMY_TRACK_MODIFICATIONS": False,
            "UPLOAD_FOLDER": upload_dir,
            "MAX_CONTENT_LENGTH": 10 * 1024 * 1024,
            "SESSION_TYPE": "cachelib",
            "SESSION_CACHELIB": FileSystemCache(str(session_dir)),
            "SESSION_PERMANENT": False,
            "SESSION_COOKIE_HTTPONLY": True,
            "SESSION_COOKIE_SAMESITE": "Lax",
            "SESSION_COOKIE_SECURE": False,
            "WTF_CSRF_ENABLED": True,
            "WTF_CSRF_HEADERS": ["X-CSRFToken", "X-CSRF-Token"],
        }
    )

    with app.app_context():
        db.create_all()

    yield app

    with app.app_context():
        db.session.remove()
        db.drop_all()
        db.engine.dispose()


@pytest.fixture()
def make_client(app):
    def _make_client():
        return app.test_client()

    return _make_client


def get_csrf(client):
    res = client.get("/api/auth/csrf")
    assert res.status_code == 200
    return res.get_json()["csrf_token"]


def register_and_login(client, username, email, password="StrongPassword123!"):
    csrf = get_csrf(client)
    reg = client.post(
        "/api/auth/register",
        json={"username": username, "email": email, "password": password},
        headers={"X-CSRFToken": csrf},
    )
    assert reg.status_code == 201

    csrf = get_csrf(client)
    login = client.post(
        "/api/auth/login",
        json={"email": email, "password": password},
        headers={"X-CSRFToken": csrf},
    )
    assert login.status_code == 200
    return login.get_json()["user"]


def create_admin_user(app, username, email, password="AdminPassword123!"):
    with app.app_context():
        admin = User(username=username, email=email, role="admin")
        admin.set_password(password)
        db.session.add(admin)
        db.session.commit()
        return admin.id
