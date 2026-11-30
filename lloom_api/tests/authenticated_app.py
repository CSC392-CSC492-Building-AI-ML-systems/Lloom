"""Dependency override for existing resource regression tests.

Authentication behavior itself is covered by test_auth.py; these regressions are
intentionally scoped to resource endpoint behavior under an authenticated user.
"""


def create_resource_test_app(*args, **kwargs):
    from app.auth import require_authenticated
    from app.main import create_app

    app = create_app(*args, **kwargs)
    app.dependency_overrides[require_authenticated] = lambda: {
        "id": "test-user", "identity_provider": "development", "provider_sub": "resource-test",
        "email": "test@localhost", "email_verified": 1, "name": "Test User", "picture_url": None,
    }
    return app


from app.main import get_models
