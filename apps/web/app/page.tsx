import Link from "next/link";
import SearchBox from "@/components/site/SearchBox";
import PopularTools from "@/components/site/PopularTools";
import { CategoryIcon } from "@/components/site/ToolIcon";
import { IconClock, IconLock, IconPhone, IconShield, IconWallet, IconZap } from "@/components/site/Icons";
import Reviews from "@/components/Reviews";
import { CATEGORIES, getTool, toolsIn, Tool, TOOLS } from "@/lib/catalog";

const QUICK = ["pdf_merge", "pdf_compress", "pdf_to_word", "image_bg_remove", "heic_to_jpg", "video_compress", "mp4_to_mp3"]
  .map(getTool)
  .filter((t): t is Tool => !!t);

export default function Home() {
  const liveCount = TOOLS.filter((t) => t.available).length;
  return (
    <main>
      {/* ---------- Hero ---------- */}
      <section className="hero">
        <div className="container">
          <h1>
            Every file tool you need, <em>in one place</em>
          </h1>
          <p className="lead">
            Merge and compress PDFs, remove photo backgrounds, shrink videos for WhatsApp and convert any format — right in your
            browser. No software to install.
          </p>
          <SearchBox size="lg" />
          <div className="hero__chips">
            {QUICK.map((t) => (
              <Link key={t.name} href={`/tools/${t.slug}`} className="chip">
                {t.label}
              </Link>
            ))}
          </div>
          <div className="trust">
            <span>
              <IconZap size={16} /> {liveCount} ready-to-use tools
            </span>
            <span>
              <IconClock size={16} /> Files deleted within 48 hours
            </span>
            <span>
              <IconWallet size={16} /> Pay by card, mobile money or EFT
            </span>
          </div>
        </div>
      </section>

      {/* ---------- Categories ---------- */}
      <section className="section">
        <div className="container">
          <div className="section__head">
            <h2>What do you want to do?</h2>
            <p>Pick a category to see every tool in it.</p>
          </div>
          <div className="cat-grid">
            {CATEGORIES.map((c) => (
              <Link key={c.key} href={`/tools?category=${c.key}`} className="cat-card">
                <CategoryIcon category={c.key} size={48} />
                <h3>{c.label}</h3>
                <p>{c.tagline}</p>
                <span className="cat-card__count" style={{ color: c.color }}>
                  {toolsIn(c.key).length} tools →
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- Popular tools ---------- */}
      <section className="section section--soft">
        <div className="container">
          <div className="section__head">
            <h2>Most popular tools</h2>
            <p>The tools people use every day.</p>
          </div>
          <PopularTools />
        </div>
      </section>

      {/* ---------- How it works ---------- */}
      <section className="section">
        <div className="container">
          <div className="section__head">
            <h2>Done in three steps</h2>
            <p>Every tool works the same way.</p>
          </div>
          <div className="steps3">
            <div className="step3">
              <div className="step3__num">1</div>
              <h3>Upload your file</h3>
              <p>Choose a tool, then drag your file in or tap to pick it from your phone or computer.</p>
            </div>
            <div className="step3">
              <div className="step3__num">2</div>
              <h3>Preview and adjust</h3>
              <p>See the result before you commit — rotate, crop, watermark or reorder and watch it change live.</p>
            </div>
            <div className="step3">
              <div className="step3__num">3</div>
              <h3>Download</h3>
              <p>Get your file in seconds, compare it with the original, and carry on with another tool if you need to.</p>
            </div>
          </div>
        </div>
      </section>

      {/* ---------- Why ---------- */}
      <section className="section section--soft">
        <div className="container">
          <div className="section__head">
            <h2>Why people choose TweakHub</h2>
          </div>
          <div className="features">
            <div className="feature">
              <span className="feature__icon">
                <IconWallet />
              </span>
              <div>
                <h3>Pay the way you already pay</h3>
                <p>Card, mobile money or a plain EFT — with prices in rand. Pay only for what you use with credits.</p>
              </div>
            </div>
            <div className="feature">
              <span className="feature__icon">
                <IconShield />
              </span>
              <div>
                <h3>Private by default</h3>
                <p>Your files are only used to run the tool you chose, and they&apos;re deleted automatically within 48 hours.</p>
              </div>
            </div>
            <div className="feature">
              <span className="feature__icon">
                <IconPhone />
              </span>
              <div>
                <h3>Made for your phone</h3>
                <p>Works in any browser on any device — no app, no installs, light on data.</p>
              </div>
            </div>
            <div className="feature">
              <span className="feature__icon">
                <IconLock />
              </span>
              <div>
                <h3>Fair if something fails</h3>
                <p>If a conversion fails on our side, your credits go straight back to your account.</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ---------- What people are saying ---------- */}
      <section className="section">
        <div className="container">
          <div className="section__head">
            <h2>What people are saying</h2>
            <p>Real ratings from signed-in TweakHub accounts.</p>
          </div>
          <Reviews />
        </div>
      </section>

      {/* ---------- CTA ---------- */}
      <section className="section section--soft">
        <div className="container">
          <div className="cta-band">
            <div>
              <h2>Start with 25 free credits</h2>
              <p>New accounts get 25 credits to try any tool — no card needed.</p>
            </div>
            <Link href="/tools" className="btn btn-primary btn-lg">
              Browse all tools
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
