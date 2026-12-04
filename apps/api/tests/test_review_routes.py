"""
Tests for routes/reviews.py and the review-moderation endpoints added to
routes/admin.py -- the public GET needs no auth, everything else needs a
signed-in user, and moderation needs an admin (same 403-for-non-admin
shape as test_admin_campaign_routes.py).
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from models import User  # noqa: E402


def _signup_and_login(client, email: str) -> str:
    client.post("/api/auth/signup", json={"email": email, "password": "correct horse battery"})
    res = client.post("/api/auth/login", json={"email": email, "password": "correct horse battery"})
    return res.json()["access_token"]


def _make_admin_token(client, db_session, email: str) -> str:
    token = _signup_and_login(client, email)
    user = db_session.query(User).filter(User.email == email).first()
    user.is_admin = True
    db_session.add(user)
    db_session.commit()
    return token


def test_get_reviews_is_public_and_starts_empty(client):
    res = client.get("/api/reviews")
    assert res.status_code == 200
    assert res.json() == {"reviews": [], "average_rating": None, "count": 0}


def test_submit_review_requires_auth(client):
    res = client.post("/api/reviews", json={"rating": 5, "comment": "Great"})
    assert res.status_code == 401


def test_submit_review_rejects_out_of_range_rating_with_422(client):
    token = _signup_and_login(client, "route1@example.com")
    res = client.post(
        "/api/reviews", json={"rating": 6, "comment": "too high"}, headers={"Authorization": f"Bearer {token}"}
    )
    assert res.status_code == 422


def test_submit_review_then_me_shows_pending(client):
    token = _signup_and_login(client, "route2@example.com")
    headers = {"Authorization": f"Bearer {token}"}

    submit_res = client.post("/api/reviews", json={"rating": 4, "comment": "Solid."}, headers=headers)
    assert submit_res.status_code == 200
    assert submit_res.json()["is_approved"] is False

    me_res = client.get("/api/reviews/me", headers=headers)
    assert me_res.json()["rating"] == 4
    assert me_res.json()["is_approved"] is False


def test_me_requires_auth(client):
    assert client.get("/api/reviews/me").status_code == 401


def test_unapproved_review_is_not_in_public_list(client):
    token = _signup_and_login(client, "route3@example.com")
    client.post(
        "/api/reviews", json={"rating": 5, "comment": "hi"}, headers={"Authorization": f"Bearer {token}"}
    )

    res = client.get("/api/reviews")

    assert res.json()["count"] == 0


def test_non_admin_gets_403_on_review_moderation_routes(client):
    token = _signup_and_login(client, "nonadmin@example.com")
    headers = {"Authorization": f"Bearer {token}"}

    assert client.get("/api/admin/reviews/pending", headers=headers).status_code == 403
    assert client.post("/api/admin/reviews/some-id/approve", headers=headers).status_code == 403
    assert client.delete("/api/admin/reviews/some-id", headers=headers).status_code == 403


def test_admin_can_approve_a_review_and_it_appears_publicly(client, db_session):
    reviewer_token = _signup_and_login(client, "reviewer@example.com")
    submit_res = client.post(
        "/api/reviews",
        json={"rating": 5, "comment": "Would recommend."},
        headers={"Authorization": f"Bearer {reviewer_token}"},
    )
    review_id = submit_res.json()["id"]

    admin_token = _make_admin_token(client, db_session, "admin1@example.com")
    admin_headers = {"Authorization": f"Bearer {admin_token}"}

    pending_res = client.get("/api/admin/reviews/pending", headers=admin_headers)
    assert len(pending_res.json()["pending"]) == 1
    assert pending_res.json()["pending"][0]["user_email"] == "reviewer@example.com"

    approve_res = client.post(f"/api/admin/reviews/{review_id}/approve", headers=admin_headers)
    assert approve_res.status_code == 200
    assert approve_res.json()["is_approved"] is True

    public_res = client.get("/api/reviews")
    assert public_res.json()["count"] == 1
    assert public_res.json()["average_rating"] == 5.0


def test_admin_can_delete_a_review(client, db_session):
    reviewer_token = _signup_and_login(client, "spammer@example.com")
    submit_res = client.post(
        "/api/reviews", json={"rating": 1, "comment": "spam"}, headers={"Authorization": f"Bearer {reviewer_token}"}
    )
    review_id = submit_res.json()["id"]

    admin_token = _make_admin_token(client, db_session, "admin2@example.com")
    admin_headers = {"Authorization": f"Bearer {admin_token}"}

    delete_res = client.delete(f"/api/admin/reviews/{review_id}", headers=admin_headers)
    assert delete_res.status_code == 200

    assert client.get("/api/admin/reviews/pending", headers=admin_headers).json()["pending"] == []


def test_approving_unknown_review_is_404(client, db_session):
    admin_token = _make_admin_token(client, db_session, "admin3@example.com")
    res = client.post(
        "/api/admin/reviews/does-not-exist/approve", headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert res.status_code == 404
