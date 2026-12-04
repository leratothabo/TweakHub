import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import ToolWorkspace from "@/components/tool/ToolWorkspace";
import ToolCard from "@/components/site/ToolCard";
import ToolIcon from "@/components/site/ToolIcon";
import { acceptLabel, actionLabel, categoryMeta, describe, getToolBySlug, related, TOOLS } from "@/lib/catalog";
import { specFor } from "@/lib/toolOptions";

export const dynamicParams = false;

export function generateStaticParams() {
  return TOOLS.map((t) => ({ slug: t.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const tool = getToolBySlug(slug);
  if (!tool) return {};
  const title = `${tool.label} — free online tool`;
  return {
    title,
    description: describe(tool),
    alternates: { canonical: `/tools/${tool.slug}` },
    openGraph: { title: `${tool.label} | TweakHub`, description: describe(tool) },
  };
}

export default async function ToolPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const tool = getToolBySlug(slug);
  if (!tool) notFound();
  const meta = categoryMeta(tool.category);
  const isGenerator = tool.name.endsWith("_generator");
  const hasSettings = (specFor(tool.name).fields ?? []).length > 0 || tool.name === "image_crop";

  const faqs: { q: string; a: string }[] = [
    {
      q: `Is ${tool.label} free?`,
      a: `Every new account gets 25 free credits, and ${tool.label} uses ${tool.base_credits} credits per file (1.5× for files over 50 MB, 2× over 100 MB). After that you can buy credits from R55 for 100 — no subscription needed.`,
    },
    {
      q: "Are my files safe?",
      a: "Your files are only used to run the tool you chose. They're deleted automatically within 48 hours, and download links expire at the same time.",
    },
    {
      q: "How big can my file be?",
      a: "Up to 10 MB per file on the free plan, 100 MB on Pro and 500 MB on Business.",
    },
    {
      q: "What happens if it doesn't work?",
      a: "If a run fails because of a problem on our side, the credits go straight back to your account. Credits aren't refunded when the file itself is the problem — for example a damaged file or a wrong password.",
    },
    {
      q: "Does it work on my phone?",
      a: "Yes. TweakHub runs in any modern browser on Android, iPhone, tablets and computers — there's nothing to install.",
    },
  ];

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
  };

  return (
    <main>
      <section className="tool-hero">
        <div className="container">
          <nav className="crumbs" aria-label="Breadcrumb">
            <Link href="/">Home</Link> › <Link href={`/tools?category=${tool.category}`}>{meta.label}</Link> › {tool.label}
          </nav>
          <ToolIcon tool={tool} size={56} />
          <h1>{tool.label}</h1>
          <p>{describe(tool)}</p>
        </div>
      </section>

      <ToolWorkspace slug={tool.slug} />

      {tool.available && (
        <section className="section">
          <div className="container">
            <div className="section__head">
              <h2>How to use {tool.label}</h2>
            </div>
            <div className="steps3">
              <div className="step3">
                <div className="step3__num">1</div>
                <h3>{isGenerator ? "Fill in the details" : "Upload your file"}</h3>
                <p>
                  {isGenerator
                    ? "Type in your details — the preview updates as you go."
                    : `Click “Choose file” or drag it into the box. Works with ${acceptLabel(tool)}.`}
                </p>
              </div>
              <div className="step3">
                <div className="step3__num">2</div>
                <h3>{hasSettings ? "Adjust and preview" : `Press “${actionLabel(tool)}”`}</h3>
                <p>
                  {hasSettings
                    ? `Choose your settings and check the preview, then press “${actionLabel(tool)}”.`
                    : "We take care of the rest — most files are ready in a few seconds."}
                </p>
              </div>
              <div className="step3">
                <div className="step3__num">3</div>
                <h3>Download</h3>
                <p>Download your new file, compare it with the original, or carry on with another tool.</p>
              </div>
            </div>
          </div>
        </section>

      )}

      {tool.available && (
        <section className="section section--soft">
          <div className="container">
            <div className="section__head">
              <h2>Frequently asked questions</h2>
            </div>
            <div className="faq">
              {faqs.map((f) => (
                <details key={f.q}>
                  <summary>{f.q}</summary>
                  <p>{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="section">
        <div className="container">
          <div className="section__head">
            <h2>Related tools</h2>
          </div>
          <div className="tool-grid">
            {related(tool).map((t) => (
              <ToolCard key={t.name} tool={t} />
            ))}
          </div>
        </div>
      </section>

      {tool.available && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />}
    </main>
  );
}
