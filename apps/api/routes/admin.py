"""
app/routes/admin.py

Minimal internal admin surface. Today it exists for exactly one job:
confirming a direct bank-transfer payment (services/payment_service.py's
create_bank_transfer_attempt()) once the deposit has actually landed in
TweakHub's Standard Bank account — a plain EFT has no webhook to tell us
that automatically, unlike the DPO-routed methods (routes/payments.py's
callback).

Gated by User.is_admin (deps.require_admin). There's no signup flow or
promotion endpoint for that flag on purpose — set it directly in the
database for whoever should have access to this.
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel
from sqlalchemy.orm import Session

from db import get_db
from deps import require_admin
from models import (
    MembershipStatus,
    PaymentAttempt,
    PaymentMethod,
    PaymentStatus,
    Review,
    Subscriber,
    SubscriberList,
    SubscriberListMembership,
    SubscriberSource,
    User,
)
from services import bank_reconciliation, credit_service, review_service, subscriber_service
from services.payment_service import payment_service

router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.get("/bank-transfers/pending")
def list_pending_bank_transfers(
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    attempts = (
        db.query(PaymentAttempt)
        .filter(PaymentAttempt.method == PaymentMethod.BANK_TRANSFER)
        .filter(PaymentAttempt.status == PaymentStatus.PENDING)
        .order_by(PaymentAttempt.created_at.asc())
        .all()
    )
    results = []
    for attempt in attempts:
        user = db.get(User, attempt.user_id)
        results.append(
            {
                "id": attempt.id,
                "user_email": user.email if user else None,
                "package_key": attempt.package_key,
                "amount_usd": float(attempt.amount_usd),
                "amount_zar": payment_service.bank_transfer_amount_zar(attempt.package_key),
                "credits": attempt.credits,
                "bank_reference": attempt.bank_reference,
                "created_at": attempt.created_at.isoformat() if attempt.created_at else None,
            }
        )
    return {"pending": results}


def _confirm_bank_transfer_attempt(db: Session, attempt: PaymentAttempt) -> dict:
    """Marks the attempt SUCCEEDED and grants credits — idempotent, same
    "only grant once" guard as routes/payments.py's DPO callback
    (credit_service.grant_purchased_credits checks credits_granted), so a
    double-click, a retried request, or the same statement uploaded twice
    can't double-credit the account. Shared by the one-row "Mark received"
    button and the statement-upload batch confirm below."""
    if attempt.status == PaymentStatus.SUCCEEDED:
        return {"status": attempt.status.value, "credits_granted": attempt.credits_granted}

    attempt.status = PaymentStatus.SUCCEEDED
    db.add(attempt)
    db.commit()
    db.refresh(attempt)

    user = db.get(User, attempt.user_id)
    if user is not None and not attempt.credits_granted:
        try:
            credit_service.grant_purchased_credits(db, user, attempt)
        except ValueError:
            # Lost the race to a concurrent confirm for the same attempt
            # (a double-click, or two admins confirming at once) — the
            # other request already granted the credits; benign no-op.
            pass

    return {"status": attempt.status.value, "credits_granted": True}


@router.post("/bank-transfers/{attempt_id}/confirm")
def confirm_bank_transfer(
    attempt_id: str,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    attempt = db.get(PaymentAttempt, attempt_id)
    if attempt is None or attempt.method != PaymentMethod.BANK_TRANSFER:
        raise HTTPException(status_code=404, detail="Unknown bank-transfer payment")
    return _confirm_bank_transfer_attempt(db, attempt)


# -- Statement reconciliation (services/bank_reconciliation.py) -------------
# Upload the bank's CSV export -> preview proposed matches (read-only) ->
# admin ticks the rows they agree with -> batch confirm. Two steps on
# purpose: the parser is heuristic (bank CSV layouts vary), so a human
# sees every parsed amount before any credits move.

MAX_STATEMENT_BYTES = 5 * 1024 * 1024


class ConfirmBatchRequest(BaseModel):
    attempt_ids: list[str]


@router.post("/bank-statements/preview")
async def preview_bank_statement(
    statement: UploadFile = File(...),
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    raw = await statement.read(MAX_STATEMENT_BYTES + 1)
    if len(raw) > MAX_STATEMENT_BYTES:
        raise HTTPException(status_code=413, detail="Statement file is larger than 5 MB.")
    try:
        return bank_reconciliation.preview_statement(db, raw)
    except bank_reconciliation.StatementParseError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/bank-statements/confirm")
def confirm_bank_transfers_batch(
    payload: ConfirmBatchRequest,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Confirms each listed attempt through the same idempotent path as the
    single-row button. Unknown ids or non-bank-transfer attempts are
    reported, not raised, so one bad id doesn't block the rest."""
    confirmed: list[str] = []
    skipped: list[dict] = []
    for attempt_id in dict.fromkeys(payload.attempt_ids):
        attempt = db.get(PaymentAttempt, attempt_id)
        if attempt is None or attempt.method != PaymentMethod.BANK_TRANSFER:
            skipped.append({"attempt_id": attempt_id, "reason": "unknown bank-transfer payment"})
            continue
        if attempt.status not in (PaymentStatus.PENDING, PaymentStatus.SUCCEEDED):
            skipped.append({"attempt_id": attempt_id, "reason": f"payment is {attempt.status.value}"})
            continue
        _confirm_bank_transfer_attempt(db, attempt)
        confirmed.append(attempt_id)
    return {"confirmed": confirmed, "skipped": skipped}


# -- Subscriber lists (services/subscriber_service.py) -----------------------
# No dedicated admin UI yet (see docs/TODO.md-equivalent note in this
# session's plan) -- these are callable today via curl/Postman, wired up
# to a screen in a later pass.


class CreateSubscriberListRequest(BaseModel):
    name: str
    description: str | None = None


class AddSubscribersRequest(BaseModel):
    emails: list[str]


@router.get("/subscriber-lists")
def list_subscriber_lists(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    lists = db.query(SubscriberList).order_by(SubscriberList.created_at.asc()).all()
    return {
        "lists": [
            {
                "id": lst.id,
                "name": lst.name,
                "description": lst.description,
                "is_default": lst.is_default,
                "member_count": (
                    db.query(SubscriberListMembership)
                    .filter(
                        SubscriberListMembership.subscriber_list_id == lst.id,
                        SubscriberListMembership.status == MembershipStatus.ACTIVE,
                    )
                    .count()
                ),
            }
            for lst in lists
        ]
    }


@router.post("/subscriber-lists", status_code=201)
def create_subscriber_list(
    payload: CreateSubscriberListRequest,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    subscriber_list = SubscriberList(name=payload.name, description=payload.description)
    db.add(subscriber_list)
    db.commit()
    db.refresh(subscriber_list)
    return {"id": subscriber_list.id, "name": subscriber_list.name}


@router.get("/subscriber-lists/{list_id}/subscribers")
def list_subscribers_in_list(
    list_id: str,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    subscriber_list = db.get(SubscriberList, list_id)
    if subscriber_list is None:
        raise HTTPException(status_code=404, detail="Unknown subscriber list")

    memberships = (
        db.query(SubscriberListMembership)
        .filter(
            SubscriberListMembership.subscriber_list_id == list_id,
            SubscriberListMembership.status == MembershipStatus.ACTIVE,
        )
        .all()
    )
    subscribers = []
    for membership in memberships:
        subscriber = db.get(Subscriber, membership.subscriber_id)
        if subscriber is None:
            continue
        subscribers.append(
            {
                "id": subscriber.id,
                "email": subscriber.email,
                "full_name": subscriber.full_name,
                "status": subscriber.status.value,
                "source": subscriber.source.value,
                "marketing_consent": subscriber.marketing_consent,
            }
        )
    return {"subscribers": subscribers}


@router.post("/subscriber-lists/{list_id}/subscribers", status_code=201)
def add_subscribers_to_list(
    list_id: str,
    payload: AddSubscribersRequest,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Manual/bulk add by email (one-per-line on the frontend, once that
    screen exists) -- admin-added contacts are consented by construction
    (an admin adding a known contact to a list is the consent_source),
    same trust level as source=MANUAL/IMPORT elsewhere in this module's
    design."""
    subscriber_list = db.get(SubscriberList, list_id)
    if subscriber_list is None:
        raise HTTPException(status_code=404, detail="Unknown subscriber list")

    added = 0
    for email in payload.emails:
        email = email.strip()
        if not email:
            continue
        subscriber = subscriber_service.create_or_update_subscriber(
            db, email, source=SubscriberSource.MANUAL, marketing_consent=True,
            consent_source="admin_manual_add",
        )
        subscriber_service.add_to_list(db, subscriber_list, subscriber)
        added += 1
    return {"added": added}


@router.delete("/subscriber-lists/{list_id}/subscribers/{subscriber_id}")
def remove_subscriber_from_list(
    list_id: str,
    subscriber_id: str,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    subscriber_list = db.get(SubscriberList, list_id)
    subscriber = db.get(Subscriber, subscriber_id)
    if subscriber_list is None or subscriber is None:
        raise HTTPException(status_code=404, detail="Unknown list or subscriber")
    subscriber_service.remove_from_list(db, subscriber_list, subscriber)
    return {"message": "Removed from list"}


# -- Review moderation (services/review_service.py) --------------------
# Nothing a site visitor submits through POST /api/reviews is publicly
# visible until an admin approves it here -- see models/review.py's
# docstring for why.


@router.get("/reviews/pending")
def list_pending_reviews(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    return {"pending": review_service.get_pending_reviews(db)}


@router.post("/reviews/{review_id}/approve")
def approve_review(review_id: str, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    review = db.get(Review, review_id)
    if review is None:
        raise HTTPException(status_code=404, detail="Unknown review")
    review = review_service.approve_review(db, review)
    return {"id": review.id, "is_approved": review.is_approved}


@router.delete("/reviews/{review_id}")
def reject_review(review_id: str, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    review = db.get(Review, review_id)
    if review is None:
        raise HTTPException(status_code=404, detail="Unknown review")
    review_service.delete_review(db, review)
    return {"message": "Review deleted"}
