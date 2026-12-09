from functools import wraps

from flask import g, jsonify, session

from . import db
from .models import User


def login_required(view_function):
    @wraps(view_function)
    def decorated_function(*args, **kwargs):
        user_id = session.get("user_id")

        if not user_id:
            return jsonify({
                "error": "Authentication required. Please log in."
            }), 401

        user = db.session.get(User, user_id)
        if not user:
            session.clear()
            return jsonify({
                "error": "Authentication required. Please log in."
            }), 401

        g.current_user = user
        return view_function(*args, **kwargs)

    return decorated_function
