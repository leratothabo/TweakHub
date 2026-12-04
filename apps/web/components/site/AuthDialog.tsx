"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { IconGoogle, IconX } from "./Icons";

/**
 * Sign in / create account dialog, opened from the header or from a tool
 * page when someone tries to run a tool while signed out (they keep their
 * uploaded file and settings — the tool continues after sign-in).
 * Uses the /api/auth endpoints, with the same referral (?ref=) and opt-in marketing consent behaviour as before.
 */
export default function AuthDialog() {
  const { authDialog, closeAuth, signIn } = useAuth();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [consent, setConsent] = useState(false);
  const [referral, setReferral] = useState<string | null>(null);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get("ref");
    // window.location only exists client-side.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (ref) setReferral(ref);
    api
      .getGoogleOAuthStatus()
      .then((r) => setGoogleEnabled(r.enabled))
      .catch(() => setGoogleEnabled(false));
  }, []);

  useEffect(() => {
    if (!authDialog) return;
    // Sync the requested mode each time the dialog opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMode(authDialog);
    setError(null);
    setNotice(null);
    setTimeout(() => first.current?.focus(), 30);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeAuth();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [authDialog, closeAuth]);

  if (!authDialog) return null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === "signup") {
        const res = await api.signup(email, password, fullName || undefined, referral || undefined, consent);
        setNotice(res.message || "Account created — check your email to verify it, then sign in.");
        setMode("login");
      } else {
        const res = await api.login(email, password);
        signIn(res.access_token);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeAuth()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="auth-title">
        <button className="icon-btn dialog__close" onClick={closeAuth} aria-label="Close">
          <IconX />
        </button>
        <h2 id="auth-title">{mode === "login" ? "Welcome back" : "Create your free account"}</h2>
        <p style={{ margin: "0 0 18px", color: "var(--text-muted)", fontSize: 14 }}>
          {mode === "login" ? "Sign in to run tools and download your files." : "New accounts get 25 free credits to try any tool."}
        </p>

        {googleEnabled && (
          <>
            <a href={api.googleLoginUrl()} className="google-btn">
              <IconGoogle /> Continue with Google
            </a>
            <div className="divider">or with email</div>
          </>
        )}

        <form onSubmit={submit}>
          {mode === "signup" && (
            <label className="field">
              <span className="field__label">Name (optional)</span>
              <input className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" />
            </label>
          )}
          <label className="field">
            <span className="field__label">Email</span>
            <input
              ref={first}
              className="input"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
            />
          </label>
          <label className="field">
            <span className="field__label">Password</span>
            <input
              className="input"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
            />
            {mode === "signup" && <span className="field__help">At least 8 characters.</span>}
          </label>
          {mode === "signup" && (
            <label style={{ display: "flex", gap: 8, fontSize: 13, color: "var(--text-muted)", marginBottom: 14 }}>
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              Email me product news and offers (optional)
            </label>
          )}
          {mode === "signup" && referral && (
            <div className="alert alert--info" style={{ marginBottom: 12 }}>
              Invited with code {referral} — you&apos;ll both get bonus credits once you verify your email.
            </div>
          )}
          <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
            {busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}
          </button>
          {error && <div className="alert alert--error">{error}</div>}
          {notice && (
            <div className="alert" style={{ background: "var(--success-soft)", color: "var(--success)" }}>
              {notice}
            </div>
          )}
        </form>

        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 16, fontSize: 14 }}>
          <button
            className="link"
            onClick={() => {
              setMode(mode === "login" ? "signup" : "login");
              setError(null);
              setNotice(null);
            }}
          >
            {mode === "login" ? "Create an account" : "I already have an account"}
          </button>
          {mode === "login" && (
            <Link href="/reset-password" className="link" onClick={closeAuth}>
              Forgot password?
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
