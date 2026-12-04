"""
app/services/review_service.py

Public star ratings + optional comment (models/review.py) -- one row per
user, upserted rather than appended, and held back from public display
(is_approved=False) until an admin approves it (routes/admin.py's
/reviews/pending + /reviews/{id}/approve). See models/review.py's
docstring for why: this is the one place on an otherwise fully
auth-gated app where a signed-in user's own words get shown to every
future visitor, which is exactly the kind of content worth a human
glance before it goes live.

Plain module-level functions, not a class -- same shape as
bank_reconciliation.py and subscriber_service.py, this project's most
recent service modules.
"""
from __future__ import annotations

from sqlalchemy.orm import Session

from models import Review, User


class InvalidRatingError(ValueError):
    """Raised for a rating outside 1-5 -- the same range the database's
    own ck_reviews_rating_range CHECK constraint enforces, caught here
    first so the API can return a clean 400 instead of surfacing a raw
    IntegrityError from the DB round-trip."""


def submit_review(db: Session, user: User, rating: int, comment: str | None) -> Review:
    """Create-or-update the signed-in user's own review. A second
    submission replaces the first (same rating/comment, re-approval
    required -- see below) rather than creating a second row, enforced
    at the DB level by Review.user_id's unique index as well as this
    query-then-write.

    Resetting is_approved to False on every resubmission, including an
    edit of an already-approved review, is deliberate: an approved
    5-star "works great!" could otherwise be silently edited into
    something else entirely (abusive text, a different rating) while
    still showing the admin's original approval. Re-review on every
    change costs a shown review a few hours of not appearing while
    someone approves it again, which is a trade this codebase has made
    the same way elsewhere (bank-transfer confirmation re-checks every
    time rather than trusting a prior state).
    """
    if not isinstance(rating, int) or rating < 1 or rating > 5:
        raise InvalidRatingError("rating must be an integer from 1 to 5")

    comment = comment.strip() if comment else None
    # Treat whitespace-only as "no comment" rather than storing an empty
    # string that would render as a blank line in the public list.
    comment = comment or None

    review = db.query(Review).filter(Review.user_id == user.id).first()
    if review is None:
        review = Review(user_id=user.id, rating=rating, comment=comment, is_approved=False)
        db.add(review)
    else:
        review.rating = rating
        review.comment = comment
        review.is_approved = False

    db.commit()
    db.refresh(review)
    return review


def get_my_review(db: Session, user: User) -> Review | None:
    return db.query(Review).filter(Review.user_id == user.id).first()


def _display_name(reviewer: User | None) -> str:
    """Never surfaces an email address publicly. Falls back to a
    generic label rather than, say, the email's local-part -- several
    users share recognizable email prefixes (firstname.lastname@...)
    that would be just as identifying as the address itself."""
    if reviewer is not None and reviewer.full_name:
        return reviewer.full_name
    return "A TweakHub user"


def get_public_reviews(db: Session, limit: int = 50) -> dict:
    """Approved reviews only, newest first, plus a rating summary
    computed from that same approved set (an unapproved review
    shouldn't move the average any more than it should be visible
    itself)."""
    reviews = (
        db.query(Review)
        .filter(Review.is_approved.is_(True))
        .order_by(Review.updated_at.desc())
        .limit(limit)
        .all()
    )
    results = []
    for review in reviews:
        reviewer = db.get(User, review.user_id)
        results.append(
            {
                "id": review.id,
                "rating": review.rating,
                "comment": review.comment,
                "reviewer_name": _display_name(reviewer),
                "created_at": review.created_at.isoformat() if review.created_at else None,
            }
        )

    count = len(results)
    average = round(sum(r["rating"] for r in results) / count, 1) if count else None
    return {"reviews": results, "average_rating": average, "count": count}


def get_pending_reviews(db: Session) -> list[dict]:
    """Admin queue (routes/admin.py) -- oldest first, same as
    list_pending_bank_transfers, so the longest-waiting review gets
    looked at first."""
    reviews = (
        db.query(Review)
        .filter(Review.is_approved.is_(False))
        .order_by(Review.created_at.asc())
        .all()
    )
    results = []
    for review in reviews:
        reviewer = db.get(User, review.user_id)
        results.append(
            {
                "id": review.id,
                "rating": review.rating,
                "comment": review.comment,
                "user_email": reviewer.email if reviewer else None,
                "created_at": review.created_at.isoformat() if review.created_at else None,
            }
        )
    return results


def approve_review(db: Session, review: Review) -> Review:
    review.is_approved = True
    db.add(review)
    db.commit()
    db.refresh(review)
    return review


def delete_review(db: Session, review: Review) -> None:
    """Admin-only rejection path (routes/admin.py) -- used for spam or
    abusive submissions. Hard delete rather than a soft "rejected"
    state: unlike a payment attempt, there's no audit trail value in
    keeping a rejected review around, and the user can always submit a
    fresh one (submit_review's upsert has no memory of a deleted row to
    conflict with)."""
    db.delete(review)
    db.commit()
