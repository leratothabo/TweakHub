"""
app/models/review.py

Public-facing star ratings + optional comment, one per user (same "at
most one row per user" pattern as models/subscription.py's Subscription
and 2a4f2a066ede's one-Organization-per-user constraint) -- resubmitting
updates the existing review rather than creating a second one, both to
stop one person stacking multiple 5-star reviews for themselves and
because there's no real meaning to "the same user's second review."

New reviews default to is_approved=False: nothing a site visitor writes
appears publicly until an admin approves it (services/review_service.py,
routes/admin.py's /reviews/pending + /reviews/{id}/approve), the same
manual-human-gate philosophy this codebase already applies to anything
public-facing or money-adjacent (bank-transfer confirmation, subscriber
list adds). A public review form is also the single easiest place for
spam/abuse to land on an otherwise auth-gated app, so unmoderated
auto-publish was never on the table here.
"""
import uuid
from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from db import Base


class Review(Base):
    __tablename__ = "reviews"
    __table_args__ = (
        # Belt-and-suspenders alongside review_service.submit_review()'s
        # own validation -- a CheckConstraint here means a bug or a
        # future direct-DB write can't silently create a 0-star or
        # 11-star review, the same reasoning pdf_rotate's angle
        # validation documents for why service-layer checks alone
        # aren't trusted as the only guard.
        CheckConstraint("rating >= 1 AND rating <= 5", name="ck_reviews_rating_range"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    # unique=True enforces "at most one review per user" at the database
    # level, not just in review_service's upsert logic -- same
    # defense-in-depth reason Subscription.user_id is unique.
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), unique=True, index=True, nullable=False)
    rating: Mapped[int] = mapped_column(nullable=False)
    comment: Mapped[str] = mapped_column(Text, nullable=True)
    is_approved: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    def __repr__(self) -> str:
        return f"<Review user={self.user_id} rating={self.rating} approved={self.is_approved}>"
