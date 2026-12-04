import Link from "next/link";
import Logo from "./Logo";
import NewsletterSignupForm from "./NewsletterSignupForm";
import { CATEGORIES, getTool, Tool } from "@/lib/catalog";

/**
 * Site-wide footer (rendered once from app/layout.tsx): popular tools per
 * category — like every major tool site, this doubles as navigation and
 * as internal links search engines follow — plus the legal pages and the
 * newsletter opt-in.
 */
export default function Footer() {
  const year = new Date().getFullYear();
  const cols = CATEGORIES.filter((c) => c.key !== "audio").map((c) => ({
    ...c,
    tools: c.featured.map(getTool).filter((t): t is Tool => !!t && t.available).slice(0, 6),
  }));
  return (
    <footer className="site-footer">
      <div className="container">
        <div className="site-footer__grid">
          <div className="site-footer__brand">
            <div className="footer-logo">
              <Logo size={32} />
            </div>
            <p>
              200+ simple online tools for PDFs, images, video, audio and documents — built in South Africa for Africa.
              Uploaded files are deleted automatically within 48 hours.
            </p>
            <NewsletterSignupForm />
          </div>
          {cols.map((c) => (
            <div key={c.key}>
              <h4>{c.label}</h4>
              {c.tools.map((t) => (
                <Link key={t.name} href={`/tools/${t.slug}`}>
                  {t.label}
                </Link>
              ))}
              <Link href={`/tools?category=${c.key}`} style={{ color: "#fdba8c" }}>
                See all →
              </Link>
            </div>
          ))}
        </div>
        <div className="site-footer__bottom">
          <span>© {year} TweakHub, a subsidiary of OnPoint CRM. All rights reserved.</span>
          <nav aria-label="Legal">
            <Link href="/pricing">Pricing</Link>
            <Link href="/terms">Terms of Service</Link>
            <Link href="/privacy">Privacy Policy</Link>
            <Link href="/refund-policy">Refund Policy</Link>
            <Link href="/acceptable-use">Acceptable Use</Link>
          </nav>
        </div>
      </div>
    </footer>
  );
}
