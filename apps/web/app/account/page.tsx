"use client";

import Link from "next/link";
import OrganizationCard from "@/components/OrganizationCard";
import ReferralCard from "@/components/ReferralCard";
import SubscriptionStatus from "@/components/SubscriptionStatus";
import { useAuth } from "@/lib/auth";

/** Signed-in home for everything that isn't a tool: credits, invites, team, subscription. */
export default function AccountPage() {
  const { token, ready, balance, openAuth, signOut, pendingInviteToken, clearInvite } = useAuth();

  if (!ready) return <main className="container page-head">Loading…</main>;

  if (!token) {
    return (
      <main className="container" style={{ padding: "64px 20px", textAlign: "center" }}>
        <h1 style={{ marginBottom: 8 }}>Your account</h1>
        <p style={{ color: "var(--text-muted)" }}>Sign in to see your credits, invites and team.</p>
        {pendingInviteToken && (
          <p className="alert alert--info" style={{ maxWidth: 520, margin: "12px auto" }}>
            You&apos;ve been invited to join a team — sign in (or create an account) with the email the invite was sent to,
            and it&apos;ll be accepted automatically.
          </p>
        )}
        <button className="btn btn-primary btn-lg" onClick={() => openAuth("login")} style={{ marginTop: 12 }}>
          Sign in
        </button>
      </main>
    );
  }

  return (
    <main>
      <div className="container page-head">
        <h1>Your account</h1>
        <p>Credits, invites, team and subscription.</p>
      </div>
      <div className="container stack" style={{ paddingBottom: 20 }}>
        <div className="card" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
          <div>
            <div className="panel__title" style={{ marginBottom: 4 }}>
              Credit balance
            </div>
            <div style={{ fontSize: 32, fontWeight: 800 }}>
              {balance ? (balance.unlimited ? "Unlimited" : balance.credits.toLocaleString()) : "…"}
            </div>
            {balance?.unlimited && <div className="field__help">Internal test account — tools don&apos;t use credits.</div>}
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <Link href="/pricing" className="btn btn-primary">
              Buy credits
            </Link>
            <Link href="/tools" className="btn btn-secondary">
              Browse tools
            </Link>
          </div>
        </div>
        <div className="card">
          <h2 style={{ margin: "0 0 12px", fontSize: 18 }}>Subscription</h2>
          <SubscriptionStatus token={token} />
          <Link href="/pricing" className="link">
            See plans
          </Link>
        </div>
        <div className="card">
          <h2 style={{ margin: "0 0 12px", fontSize: 18 }}>Invite friends</h2>
          <ReferralCard token={token} />
        </div>
        <div className="card">
          <h2 style={{ margin: "0 0 12px", fontSize: 18 }}>Team</h2>
          <OrganizationCard token={token} pendingInviteToken={pendingInviteToken} onInviteHandled={clearInvite} />
        </div>
        <button className="btn btn-secondary" onClick={signOut}>
          Sign out
        </button>
      </div>
    </main>
  );
}
