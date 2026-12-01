"""
apps/api/scripts/create_test_user.py

Create (or update) an internal test login with unlimited access:
no credits spent on any tool, no per-plan upload-size cap, no hourly rate
limit (see models/user.py's `is_unlimited`). For testing features — not
for customers. There is deliberately no API or UI path that sets this
flag; this script (run on the server, against the real DB) is the way.

Usage (locally):
    cd apps/api && source .venv/bin/activate
    python -m scripts.create_test_user tester@tweakhub.co.za --name "QA Tester"

Usage (on the VPS, inside the running stack):
    cd infrastructure/docker
    docker compose --env-file ../../.env.production exec api \
        python -m scripts.create_test_user tester@tweakhub.co.za

The password is prompted for (hidden input, asked twice) — it is never
taken as a command-line argument, so it doesn't land in shell history or
the process list. For non-interactive use set TEST_USER_PASSWORD in the
environment instead.

If the email already exists, that account is switched to unlimited (and
its password is only changed if you pass --reset-password). The account
is marked email-verified so it can sign in straight away.

Other commands:
    python -m scripts.create_test_user --list
        Show every unlimited account.
    python -m scripts.create_test_user tester@tweakhub.co.za --revoke
        Turn unlimited off again (account kept, back to normal credits).
"""
from __future__ import annotations

import argparse
import getpass
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))


def _read_password() -> str:
    env_pw = os.environ.get("TEST_USER_PASSWORD")
    if env_pw:
        return env_pw
    pw = getpass.getpass("Password for this test login (min 8 chars): ")
    if pw != getpass.getpass("Repeat password: "):
        raise SystemExit("Passwords don't match — nothing changed.")
    return pw


def create_or_update_test_user(
    email: str,
    password: str | None,
    full_name: str | None = None,
    reset_password: bool = False,
) -> tuple[object, bool]:
    """Returns (user, created). Importable so tests can call it directly."""
    from db import SessionLocal
    from models import User
    from services.auth_service import AuthError, auth_service, generate_referral_code

    email = email.strip().lower()
    db = SessionLocal()
    try:
        user = db.query(User).filter(User.email == email).first()
        created = user is None
        if created:
            if not password or len(password) < 8:
                raise AuthError("Password must be at least 8 characters")
            user = User(
                email=email,
                full_name=full_name or "Test account",
                password_hash=auth_service.hash_password(password),
                credit_balance=0,
                is_email_verified=True,
                referral_code=generate_referral_code(db),
            )
        else:
            if reset_password:
                if not password or len(password) < 8:
                    raise AuthError("Password must be at least 8 characters")
                user.password_hash = auth_service.hash_password(password)
            if full_name:
                user.full_name = full_name
            user.is_email_verified = True
        user.is_unlimited = True
        db.add(user)
        db.commit()
        db.refresh(user)
        db.expunge(user)
        return user, created
    finally:
        db.close()


def revoke_unlimited(email: str) -> bool:
    from db import SessionLocal
    from models import User

    db = SessionLocal()
    try:
        user = db.query(User).filter(User.email == email.strip().lower()).first()
        if user is None:
            return False
        user.is_unlimited = False
        db.add(user)
        db.commit()
        return True
    finally:
        db.close()


def list_unlimited() -> list[str]:
    from db import SessionLocal
    from models import User

    db = SessionLocal()
    try:
        return [u.email for u in db.query(User).filter(User.is_unlimited.is_(True)).order_by(User.email)]
    finally:
        db.close()


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Create or manage unlimited TweakHub test logins.")
    parser.add_argument("email", nargs="?", help="Email address for the test login")
    parser.add_argument("--name", help="Display name (default: 'Test account')")
    parser.add_argument("--reset-password", action="store_true", help="Also set a new password on an existing account")
    parser.add_argument("--revoke", action="store_true", help="Turn unlimited access off for this email")
    parser.add_argument("--list", action="store_true", help="List all unlimited accounts")
    args = parser.parse_args(argv)

    if args.list:
        emails = list_unlimited()
        print("\n".join(emails) if emails else "No unlimited accounts.")
        return
    if not args.email:
        parser.error("email is required (or use --list)")

    if args.revoke:
        if revoke_unlimited(args.email):
            print(f"Unlimited access removed for {args.email}.")
        else:
            raise SystemExit(f"No account with email {args.email}.")
        return

    from db import SessionLocal
    from models import User

    db = SessionLocal()
    try:
        exists = db.query(User).filter(User.email == args.email.strip().lower()).first() is not None
    finally:
        db.close()

    password = _read_password() if (not exists or args.reset_password) else None

    from services.auth_service import AuthError

    try:
        user, created = create_or_update_test_user(args.email, password, args.name, args.reset_password)
    except AuthError as exc:
        raise SystemExit(f"Not created: {exc}")
    print(f"{'Created' if created else 'Updated'} unlimited test login: {user.email}")


if __name__ == "__main__":
    main()
