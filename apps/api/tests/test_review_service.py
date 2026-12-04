"""
Tests for services/review_service.py: the one-review-per-user upsert,
rating validation, the approval gate's effect on the public list, and
the display-name fallback for a reviewer with no full_name set.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import pytest  # noqa: E402

from services.auth_service import auth_service  # noqa: E402
from services.review_service import (  # noqa: E402
    InvalidRatingError,
    approve_review,
    delete_review,
    get_my_review,
    get_pending_reviews,
    get_public_reviews,
    submit_review,
)


def _signup(db_session, email: str, full_name=None):
    return auth_service.signup(db_session, email, "correct horse battery", full_name)


def test_submit_review_creates_a_row(db_session):
    user = _signup(db_session, "reviewer1@example.com", "Thandi N.")

    review = submit_review(db_session, user, 5, "Fast and easy to use.")

    assert review.rating == 5
    assert review.comment == "Fast and easy to use."
    assert review.is_approved is False
    assert review.user_id == user.id


def test_resubmitting_updates_the_same_row_not_a_second_one(db_session):
    user = _signup(db_session, "reviewer2@example.com")

    first = submit_review(db_session, user, 3, "It's okay.")
    second = submit_review(db_session, user, 5, "Actually great once I figured it out.")

    assert first.id == second.id
    assert second.rating == 5
    assert second.comment == "Actually great once I figured it out."
    assert get_my_review(db_session, user) is not None


def test_resubmitting_an_approved_review_resets_approval(db_session):
    user = _signup(db_session, "reviewer3@example.com")
    review = submit_review(db_session, user, 4, "Good.")
    approve_review(db_session, review)
    assert get_my_review(db_session, user).is_approved is True

    submit_review(db_session, user, 1, "Changed my mind.")

    assert get_my_review(db_session, user).is_approved is False


@pytest.mark.parametrize("bad_rating", [0, 6, -1, 100])
def test_submit_review_rejects_out_of_range_rating(db_session, bad_rating):
    user = _signup(db_session, "reviewer4@example.com")

    with pytest.raises(InvalidRatingError):
        submit_review(db_session, user, bad_rating, None)


def test_whitespace_only_comment_is_stored_as_none(db_session):
    user = _signup(db_session, "reviewer5@example.com")

    review = submit_review(db_session, user, 4, "   ")

    assert review.comment is None


def test_public_reviews_excludes_unapproved_and_computes_average(db_session):
    approved_user = _signup(db_session, "approved@example.com", "Sipho M.")
    pending_user = _signup(db_session, "pending@example.com")

    approved_review = submit_review(db_session, approved_user, 5, "Great!")
    approve_review(db_session, approved_review)
    submit_review(db_session, pending_user, 1, "Not approved yet, shouldn't count.")

    result = get_public_reviews(db_session)

    assert result["count"] == 1
    assert result["average_rating"] == 5.0
    assert result["reviews"][0]["reviewer_name"] == "Sipho M."
    assert result["reviews"][0]["comment"] == "Great!"


def test_public_reviews_falls_back_to_generic_name_without_full_name(db_session):
    user = _signup(db_session, "noname@example.com", full_name=None)
    review = submit_review(db_session, user, 4, "Nice tools.")
    approve_review(db_session, review)

    result = get_public_reviews(db_session)

    assert result["reviews"][0]["reviewer_name"] == "A TweakHub user"
    # Never leaks the email as a stand-in for a display name.
    assert "noname@example.com" not in str(result["reviews"][0])


def test_public_reviews_average_is_rounded_to_one_decimal(db_session):
    u1 = _signup(db_session, "avg1@example.com")
    u2 = _signup(db_session, "avg2@example.com")
    u3 = _signup(db_session, "avg3@example.com")
    for user, rating in ((u1, 5), (u2, 4), (u3, 4)):
        approve_review(db_session, submit_review(db_session, user, rating, None))

    result = get_public_reviews(db_session)

    assert result["average_rating"] == 4.3  # (5+4+4)/3 = 4.333...


def test_public_reviews_empty_state_has_no_average(db_session):
    result = get_public_reviews(db_session)

    assert result["count"] == 0
    assert result["average_rating"] is None
    assert result["reviews"] == []


def test_get_pending_reviews_only_lists_unapproved(db_session):
    user1 = _signup(db_session, "pend1@example.com")
    user2 = _signup(db_session, "pend2@example.com")
    approve_review(db_session, submit_review(db_session, user1, 5, None))
    submit_review(db_session, user2, 2, "still waiting")

    pending = get_pending_reviews(db_session)

    assert len(pending) == 1
    assert pending[0]["user_email"] == "pend2@example.com"


def test_delete_review_removes_it_entirely(db_session):
    user = _signup(db_session, "deleteme@example.com")
    review = submit_review(db_session, user, 1, "spam")

    delete_review(db_session, review)

    assert get_my_review(db_session, user) is None
    assert get_pending_reviews(db_session) == []
