"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import Logo from "@/components/Logo";
import { useAuth } from "@/lib/auth";
import { CATEGORIES, getTool, toolsIn, Tool } from "@/lib/catalog";
import ToolIcon from "./ToolIcon";
import SearchBox from "./SearchBox";
import AuthDialog from "./AuthDialog";
import { IconChevronDown, IconMenu, IconSearch, IconUser, IconX } from "./Icons";

/** Site header: category mega-menus, search, credits and account. */
export default function Header() {
  const { token, ready, balance, openAuth, signOut, oauthError } = useAuth();
  const pathname = usePathname();
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);

  // Close everything on navigation.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset UI on route change
    setOpenMenu(null);
    setMobileOpen(false);
    setSearchOpen(false);
    setAccountOpen(false);
  }, [pathname]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) setOpenMenu(null);
      if (accountRef.current && !accountRef.current.contains(e.target as Node)) setAccountOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenMenu(null);
        setAccountOpen(false);
        setSearchOpen(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const menuTools = (key: (typeof CATEGORIES)[number]) =>
    [...key.featured.map(getTool), ...toolsIn(key.key).filter((t) => !key.featured.includes(t.name) && !t.name.includes("_to_"))]
      .filter((t): t is Tool => !!t && t.available)
      .slice(0, 10);

  return (
    <>
      <header className="site-header">
        <div className="container site-header__bar">
          <Link href="/" className="site-header__logo" aria-label="TweakHub home">
            <Logo size={34} />
          </Link>

          <nav className="site-nav" ref={navRef} aria-label="Tool categories">
            {CATEGORIES.map((c) => (
              <div
                key={c.key}
                className={`site-nav__item${openMenu === c.key ? " is-open" : ""}`}
                onMouseEnter={() => setOpenMenu(c.key)}
                onMouseLeave={() => setOpenMenu(null)}
              >
                <button
                  className="site-nav__trigger"
                  aria-expanded={openMenu === c.key}
                  onClick={() => setOpenMenu(openMenu === c.key ? null : c.key)}
                >
                  {c.short} <IconChevronDown size={14} />
                </button>
                {openMenu === c.key && (
                  <div className="mega" role="menu">
                    <div className="mega__head">
                      <span className="mega__title">{c.label}</span>
                      <Link href={`/tools?category=${c.key}`} className="link" style={{ fontSize: 13 }}>
                        All {toolsIn(c.key).length} tools →
                      </Link>
                    </div>
                    {menuTools(c).map((t) => (
                      <Link key={t.name} href={`/tools/${t.slug}`} className="mega__link" role="menuitem">
                        <ToolIcon tool={t} size={30} />
                        {t.label}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            ))}
            <Link href="/pricing" className="site-nav__trigger">
              Pricing
            </Link>
          </nav>

          <div className="site-header__spacer" />

          <div className="site-header__actions">
            <button className="icon-btn" aria-label="Open search" onClick={() => setSearchOpen((s) => !s)}>
              <IconSearch />
            </button>
            {ready && token && (
              <Link
                href="/account"
                className={`credit-pill desktop-only${balance?.unlimited ? " credit-pill--unlimited" : ""}`}
                title={balance?.unlimited ? "Internal test account — tools don't use credits" : "Your credits"}
              >
                <span className="credit-pill__dot" />
                {balance ? (balance.unlimited ? "Unlimited (test account)" : `${balance.credits.toLocaleString()} credits`) : "…"}
              </Link>
            )}
            {ready && !token && (
              <>
                <button className="btn btn-ghost btn-sm desktop-only" onClick={() => openAuth("login")}>
                  Sign in
                </button>
                <button className="btn btn-primary btn-sm" onClick={() => openAuth("signup")}>
                  Sign up free
                </button>
              </>
            )}
            {ready && token && (
              <div style={{ position: "relative" }} ref={accountRef}>
                <button className="icon-btn" aria-label="Account menu" aria-expanded={accountOpen} onClick={() => setAccountOpen((o) => !o)}>
                  <IconUser />
                </button>
                {accountOpen && (
                  <div className="menu" role="menu">
                    <div style={{ padding: "8px 12px", fontSize: 13, color: "var(--text-muted)" }}>
                      {balance ? (balance.unlimited ? "Unlimited test account" : `${balance.credits.toLocaleString()} credits left`) : ""}
                    </div>
                    <Link href="/account" role="menuitem">My account</Link>
                    <Link href="/pricing" role="menuitem">Buy credits</Link>
                    <hr />
                    <button role="menuitem" onClick={signOut}>Sign out</button>
                  </div>
                )}
              </div>
            )}
            <button className="icon-btn mobile-only" aria-label="Menu" aria-expanded={mobileOpen} onClick={() => setMobileOpen((o) => !o)}>
              {mobileOpen ? <IconX /> : <IconMenu />}
            </button>
          </div>
        </div>
        {searchOpen && (
          <div style={{ borderTop: "1px solid var(--border)", padding: "12px 0", background: "var(--surface)" }}>
            <div className="container">
              <SearchBox autoFocus onNavigate={() => setSearchOpen(false)} />
            </div>
          </div>
        )}
        {oauthError && (
          <div className="alert alert--error" style={{ margin: 0, borderRadius: 0, textAlign: "center" }}>
            Google sign-in didn&apos;t go through — please try again.
          </div>
        )}
      </header>

      {mobileOpen && (
        <div className="mobile-drawer">
          {CATEGORIES.map((c) => (
            <details key={c.key}>
              <summary>
                {c.label} <IconChevronDown size={16} />
              </summary>
              {menuTools(c).map((t) => (
                <Link key={t.name} href={`/tools/${t.slug}`}>
                  {t.label}
                </Link>
              ))}
              <Link href={`/tools?category=${c.key}`} style={{ color: "var(--accent)", fontWeight: 600 }}>
                All {c.short.toLowerCase()} tools →
              </Link>
            </details>
          ))}
          <Link href="/pricing" style={{ padding: "14px 4px", fontWeight: 600 }}>Pricing</Link>
          {token ? (
            <>
              <Link href="/account" style={{ padding: "14px 4px", fontWeight: 600 }}>
                My account {balance && `· ${balance.unlimited ? "Unlimited" : `${balance.credits} credits`}`}
              </Link>
              <button className="btn btn-secondary btn-block" style={{ marginTop: 12 }} onClick={signOut}>
                Sign out
              </button>
            </>
          ) : (
            <button className="btn btn-secondary btn-block" style={{ marginTop: 16 }} onClick={() => openAuth("login")}>
              Sign in
            </button>
          )}
        </div>
      )}
      <AuthDialog />
    </>
  );
}
