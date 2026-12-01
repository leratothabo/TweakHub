"""
Internal unlimited test accounts (models/user.py's `is_unlimited`, created
via scripts/create_test_user.py): tools run without spending credits,
without the per-plan upload/rate limits, and nothing a normal user can do
over the API turns the flag on.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from models import CreditTransaction, CreditTransactionType, User  # noqa: E402

PASSWORD = "correct horse battery"


def _login(client, email):
    resp = client.post("/api/auth/login", json={"email": email, "password": PASSWORD})
    assert resp.status_code == 200, resp.text
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


def _make_unlimited(email="qa@tweakhub.co.za"):
    from scripts.create_test_user import create_or_update_test_user

    user, created = create_or_update_test_user(email, PASSWORD, "QA")
    assert created
    return user


# --- credit_service level -----------------------------------------------------

def test_spend_credits_does_not_debit_unlimited_user(db_session):
    from services import credit_service

    user = User(email="u@example.com", credit_balance=0, is_unlimited=True)
    db_session.add(user)
    db_session.commit()

    tx = credit_service.spend_credits(db_session, user, "pdf_merge", file_size_mb=500)

    db_session.refresh(user)
    assert user.credit_balance == 0
    assert tx.amount == 0
    assert tx.type == CreditTransactionType.SPEND
    assert "not charged" in tx.note


def test_spend_credits_still_charges_normal_user(db_session):
    from services import InsufficientCreditsError, credit_service

    user = User(email="n@example.com", credit_balance=0)
    db_session.add(user)
    db_session.commit()

    try:
        credit_service.spend_credits(db_session, user, "pdf_merge", file_size_mb=1)
    except InsufficientCreditsError:
        pass
    else:
        raise AssertionError("normal user with 0 credits should be refused")


# --- script -------------------------------------------------------------------

def test_script_creates_verified_unlimited_login(client, db_session):
    _make_unlimited("new-qa@tweakhub.co.za")
    user = db_session.query(User).filter_by(email="new-qa@tweakhub.co.za").one()
    assert user.is_unlimited and user.is_email_verified and not user.is_admin
    _login(client, "new-qa@tweakhub.co.za")


def test_script_upgrades_existing_account_and_revoke_turns_it_off(client, db_session):
    from scripts.create_test_user import create_or_update_test_user, list_unlimited, revoke_unlimited

    client.post("/api/auth/signup", json={"email": "existing@example.com", "password": PASSWORD})
    user, created = create_or_update_test_user("existing@example.com", None)
    assert not created and user.is_unlimited
    assert "existing@example.com" in list_unlimited()

    assert revoke_unlimited("existing@example.com")
    db_session.expire_all()
    assert db_session.query(User).filter_by(email="existing@example.com").one().is_unlimited is False
    _login(client, "existing@example.com")  # original password untouched


def test_script_rejects_short_password(db_session):
    import pytest

    from scripts.create_test_user import create_or_update_test_user
    from services.auth_service import AuthError

    with pytest.raises(AuthError):
        create_or_update_test_user("short@example.com", "abc")


# --- HTTP level ---------------------------------------------------------------

def test_unlimited_user_runs_tool_with_zero_balance(client, db_session, sample_png_bytes):
    _make_unlimited()
    headers = _login(client, "qa@tweakhub.co.za")

    bal = client.get("/api/credits/balance", headers=headers).json()
    assert bal["credit_balance"] == 0 and bal["is_unlimited"] is True

    for _ in range(3):
        resp = client.post(
            "/api/tools/image_convert/process",
            files={"file": ("in.png", sample_png_bytes, "image/png")},
            data={"options": '{"target_format": "webp"}'},
            headers=headers,
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["is_unlimited"] is True
        assert resp.json()["credit_balance"] == 0

    spends = db_session.query(CreditTransaction).filter_by(type=CreditTransactionType.SPEND).all()
    assert len(spends) == 3 and all(t.amount == 0 for t in spends)


def test_unlimited_user_skips_rate_limit_and_upload_cap(client, override_settings, sample_png_bytes):
    override_settings(rate_limit_free_per_hour=1, max_upload_mb_free=0)
    _make_unlimited()
    headers = _login(client, "qa@tweakhub.co.za")

    for _ in range(3):
        resp = client.post(
            "/api/tools/image_convert/process",
            files={"file": ("in.png", sample_png_bytes, "image/png")},
            data={"options": '{"target_format": "webp"}'},
            headers=headers,
        )
        assert resp.status_code == 200, resp.text


def test_normal_user_is_still_limited(client, override_settings, sample_png_bytes):
    override_settings(max_upload_mb_free=0)
    client.post("/api/auth/signup", json={"email": "normal@example.com", "password": PASSWORD})
    headers = _login(client, "normal@example.com")
    resp = client.post(
        "/api/tools/image_convert/process",
        files={"file": ("in.png", sample_png_bytes, "image/png")},
        data={"options": '{"target_format": "webp"}'},
        headers=headers,
    )
    assert resp.status_code == 413


def test_failed_run_for_unlimited_user_writes_no_refund(client, db_session):
    _make_unlimited()
    headers = _login(client, "qa@tweakhub.co.za")
    resp = client.post(
        "/api/tools/image_convert/process",
        files={"file": ("in.png", b"not an image", "image/png")},
        data={"options": '{"target_format": "webp"}'},
        headers=headers,
    )
    assert resp.status_code == 502
    assert db_session.query(CreditTransaction).filter_by(type=CreditTransactionType.REFUND).count() == 0


def test_signup_cannot_set_unlimited(client, db_session):
    resp = client.post(
        "/api/auth/signup",
        json={"email": "sneaky@example.com", "password": PASSWORD, "is_unlimited": True, "is_admin": True},
    )
    assert resp.status_code in (201, 422)
    user = db_session.query(User).filter_by(email="sneaky@example.com").first()
    if user is not None:
        assert user.is_unlimited is False and user.is_admin is False
