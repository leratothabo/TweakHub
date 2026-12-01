"""scripts/setup_paystack_plans.py must create rand (ZAR) plans whose name
carries the price, so an old USD plan (or an old price) is never reused."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from scripts import setup_paystack_plans as sp  # noqa: E402
from services.subscription_service import SUBSCRIPTION_PLANS  # noqa: E402


def test_creates_zar_plans_named_with_price(monkeypatch, override_settings):
    override_settings(paystack_secret_key="sk_test_dummy")
    created = []
    # An old USD plan exists under the previous naming scheme — must NOT be reused.
    monkeypatch.setattr(sp, "_find_existing_plan", lambda base, headers, name: "plan_old_usd" if name == "TweakHub Pro (monthly)" else None)

    def fake_create(base_url, headers, name, amount_kobo, currency):
        created.append((name, amount_kobo, currency))
        return f"plan_{len(created)}"

    monkeypatch.setattr(sp, "_create_plan", fake_create)
    codes = sp.setup_paystack_plans()

    assert "plan_old_usd" not in codes.values()
    assert ("TweakHub Pro (monthly, ZAR 370)", 37000, "ZAR") in created
    assert ("TweakHub Business (monthly, ZAR 1110)", 111000, "ZAR") in created
    assert len(created) == len(SUBSCRIPTION_PLANS)
