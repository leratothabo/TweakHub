"""
app/routes/reviews.py

Public star ratings + optional comment (services/review_service.py).
GET /api/reviews is the one public (no auth) route here -- it's what the
homepage's review section reads -- everything else needs a signed-in
user, matching the rest of this app's auth-gating. Moderation
(approve/reject) lives in routes/admin.py alongside every other
human-in-the-loop confirmation step, not here.
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from db import get_db
from deps import get_current_user
from models import User
from services import review_service
from services.review_service import InvalidRatingError

router = APIRouter(prefix="/api/reviews", tags=["reviews"])


@router.get("")
def list_public_reviews(db: Session = Depends(get_db)):
    return review_service.get_public_reviews(db)


def _serialize_own(review) -> dict:
    return {
        "id": review.id,
        "rating": review.rating,
        "comment": review.comment,
        "is_approved": review.is_approved,
        "created_at": review.created_at.isoformat() if review.created_at else None,
    }


@router.get("/me")
def get_my_review(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    review = review_service.get_my_review(db, user)
    return _serialize_own(review) if review is not None else None


class SubmitReviewRequest(BaseModel):
    rating: int = Field(ge=1, le=5)
    comment: str | None = None


@router.post("")
def submit_review(
    payload: SubmitReviewRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        review = review_service.submit_review(db, user, payload.rating, payload.comment)
    except InvalidRatingError as exc:
        # Pydantic's Field(ge=1, le=5) already rejects this at the request
        # layer for a normal client -- this is defense-in-depth against
        # whatever review_service.submit_review ends up called with
        # directly (e.g. a future admin tool or script), same as the
        # DB-level CHECK constraint one layer further down.
        raise HTTPException(status_code=400, detail=str(exc))
    return _serialize_own(review)
