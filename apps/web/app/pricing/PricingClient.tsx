"use client";

import Link from "next/link";
import CreditPackages from "@/components/CreditPackages";
import SubscriptionStatus from "@/components/SubscriptionStatus";
import ToolIcon from "@/components/site/ToolIcon";
import { useAuth } from "@/lib/auth";
import { POPULAR } from "@/lib/catalog";

export default function PricingClient() {
  const { token, balance, openAuth } = useAuth();
  const examples = POPULAR.slice(0, 8);
  return (
    <main>
      <section className="tool-hero" style={{ paddingBottom: 24 }}>
        <div className="container">
          <h1>Simple, pay-as-you-go pricing</h1>
          <p>
            Buy credits once and spend them on any tool — they don&apos;t expire each month. New accounts start with 25 free
            credits.
          </p>
          {token && balance && (
            <p style={{ marginTop: 12, fontWeight: 600, color: "var(--text)" }}>
              {balance.unlimited ? "You're on an unlimited test account." : `You have ${balance.credits.toLocaleString()} credits.`}
            </p>
          )}
        </div>
      </section>

      <section className="section" style={{ paddingTop: 16 }}>
        <div className="container stack">
          {!token && (
            <div className="alert alert--info" style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between" }}>
              <span>Sign in or create a free account to buy credits.</span>
              <button className="btn btn-primary btn-sm" onClick={() => openAuth("signup")}>
                Create free account
              </button>
            </div>
          )}
          <div className="card">
            <SubscriptionStatus token={token} />
            <CreditPackages token={token} currency="zar" />
          </div>

          <div className="card">
            <h2 style={{ margin: "0 0 6px", fontSize: 20 }}>What does a credit get me?</h2>
            <p style={{ margin: "0 0 16px", color: "var(--text-muted)" }}>
              Each tool costs a few credits per file. Files over 50 MB cost 1.5×, over 100 MB 2×. If a run fails on our side,
              the credits come straight back.
            </p>
            <div className="tool-grid">
              {examples.map((t) => (
                <Link key={t.name} href={`/tools/${t.slug}`} className="tool-card">
                  <ToolIcon tool={t} size={38} />
                  <span>
                    <h3>{t.label}</h3>
                    <p>
                      {t.base_credits} credits per file
                    </p>
                  </span>
                </Link>
              ))}
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
