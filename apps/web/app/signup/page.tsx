"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth";

/**
 * Landing page for referral links — the API builds them as
 * `${BASE_URL}/signup?ref=CODE` (routes/auth.py), and this page didn't
 * exist before, so every shared invite link was a 404. Opens the
 * create-account dialog straight away; AuthDialog reads ?ref= itself.
 */
export default function SignupPage() {
  const { token, ready, openAuth } = useAuth();

  useEffect(() => {
    if (ready && !token) openAuth("signup");
  }, [ready, token, openAuth]);

  return (
    <main className="container" style={{ padding: "64px 20px", textAlign: "center" }}>
      <h1 style={{ marginBottom: 8 }}>Join TweakHub</h1>
      <p style={{ color: "var(--text-muted)", maxWidth: 520, margin: "0 auto 20px" }}>
        Create a free account to get 25 credits for any of our 200+ tools. If a friend invited you, you&apos;ll both get bonus
        credits once you verify your email.
      </p>
      {token ? (
        <Link href="/tools" className="btn btn-primary btn-lg">
          You&apos;re signed in — browse tools
        </Link>
      ) : (
        <button className="btn btn-primary btn-lg" onClick={() => openAuth("signup")}>
          Create free account
        </button>
      )}
    </main>
  );
}
