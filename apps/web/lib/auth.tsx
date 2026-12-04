"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";

/**
 * Site-wide sign-in state. The token used to live in one page's React state,
 * so moving between pages (or refreshing) signed you out — fine for a
 * single-page app, not for a site with a page per tool. It's now kept in
 * localStorage (tokens expire server-side via JWT_EXPIRES_IN, see deps.py)
 * and shared through this context.
 *
 * Also handles the Google sign-in return (`?oauth_token=` / `?oauth_error=`
 * from routes/auth.py's google_callback) and team invites (`?invite_token=`)
 * on whatever page they land on.
 */

const STORAGE_KEY = "tweakhub.token";

interface Balance {
  credits: number;
  unlimited: boolean;
}

interface AuthState {
  token: string | null;
  /** False until localStorage has been read — avoids a signed-out flash. */
  ready: boolean;
  balance: Balance | null;
  signIn: (token: string) => void;
  signOut: () => void;
  refreshBalance: () => void;
  /** Opens the header's sign-in dialog (optionally straight to "create account"). */
  openAuth: (mode?: "login" | "signup") => void;
  authDialog: "login" | "signup" | null;
  closeAuth: () => void;
  oauthError: boolean;
  pendingInviteToken: string | null;
  clearInvite: () => void;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [balance, setBalance] = useState<Balance | null>(null);
  const [authDialog, setAuthDialog] = useState<"login" | "signup" | null>(null);
  const [oauthError, setOauthError] = useState(false);
  const [pendingInviteToken, setPendingInviteToken] = useState<string | null>(null);

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(STORAGE_KEY);
    } catch {
      /* storage blocked (private mode) — stay signed out */
    }
    const params = new URLSearchParams(window.location.search);
    const oauthToken = params.get("oauth_token");
    const invite = params.get("invite_token");
    if (oauthToken) {
      stored = oauthToken;
      try {
        window.localStorage.setItem(STORAGE_KEY, oauthToken);
      } catch {
        /* ignore */
      }
    }
    const hadOauthError = Boolean(params.get("oauth_error"));
    if (oauthToken || hadOauthError || invite) {
      params.delete("oauth_token");
      params.delete("oauth_error");
      params.delete("invite_token");
      const q = params.toString();
      window.history.replaceState({}, "", window.location.pathname + (q ? `?${q}` : ""));
    }
    // localStorage and the URL only exist in the browser, so this state can
    // only be set after mount (a lazy useState initializer would mismatch
    // the server render).
    /* eslint-disable react-hooks/set-state-in-effect */
    if (hadOauthError) setOauthError(true);
    if (invite) setPendingInviteToken(invite);
    setToken(stored);
    setReady(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  const signOut = useCallback(() => {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
    setToken(null);
    setBalance(null);
  }, []);

  const refreshBalance = useCallback(() => {
    if (!token) return;
    api
      .getBalance(token)
      .then((res) => setBalance({ credits: res.credit_balance, unlimited: Boolean(res.is_unlimited) }))
      .catch((err: unknown) => {
        // An expired/revoked token: sign out instead of showing a broken pill.
        const status = (err as { status?: number })?.status;
        if (status === 401 || /not authenticated/i.test(String((err as Error)?.message))) signOut();
      });
  }, [token, signOut]);

  useEffect(() => {
    refreshBalance();
  }, [refreshBalance]);

  const value = useMemo<AuthState>(
    () => ({
      token,
      ready,
      balance,
      signIn: (t: string) => {
        try {
          window.localStorage.setItem(STORAGE_KEY, t);
        } catch {
          /* ignore */
        }
        setToken(t);
        setAuthDialog(null);
      },
      signOut,
      refreshBalance,
      openAuth: (mode = "login") => setAuthDialog(mode),
      authDialog,
      closeAuth: () => setAuthDialog(null),
      oauthError,
      pendingInviteToken,
      clearInvite: () => setPendingInviteToken(null),
    }),
    [token, ready, balance, signOut, refreshBalance, authDialog, oauthError, pendingInviteToken]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth must be used inside <AuthProvider>");
  return v;
}
