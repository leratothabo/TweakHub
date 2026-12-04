"use client";

import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CATEGORIES, Category, searchTools, toolsIn, TOOLS } from "@/lib/catalog";
import ToolCard from "./ToolCard";
import { IconSearch } from "./Icons";

/** /tools — every tool, filterable by category and instant search (?category=&q=). */
export default function AllTools() {
  const params = useSearchParams();
  const router = useRouter();
  const initialCat = params.get("category") as Category | null;
  const [q, setQ] = useState(params.get("q") ?? "");
  const cat: Category | "all" = initialCat && CATEGORIES.some((c) => c.key === initialCat) ? initialCat : "all";

  const setCat = (c: Category | "all") => {
    const sp = new URLSearchParams();
    if (c !== "all") sp.set("category", c);
    if (q) sp.set("q", q);
    router.replace(`/tools${sp.toString() ? `?${sp}` : ""}`, { scroll: false });
  };

  const results = useMemo(() => {
    const base = q.trim() ? searchTools(q, 500) : TOOLS;
    const inCat = cat === "all" ? base : base.filter((t) => t.category === cat);
    // Working tools first, "coming soon" last.
    return [...inCat].sort((a, b) => Number(b.available) - Number(a.available));
  }, [q, cat]);

  const grouped = !q.trim() && cat === "all";

  return (
    <>
      <section className="tool-hero" style={{ paddingBottom: 24 }}>
        <div className="container">
          <h1>All tools</h1>
          <p>{TOOLS.length} tools for PDFs, images, video, audio and documents.</p>
          <div className="search" style={{ maxWidth: 560, margin: "22px auto 0" }}>
            <div className="search__field">
              <IconSearch />
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Filter tools — e.g. mp4, compress, merge"
                aria-label="Filter tools"
              />
            </div>
          </div>
        </div>
      </section>
      <section className="section" style={{ paddingTop: 24 }}>
        <div className="container">
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={cat === "all"} className={`tab${cat === "all" ? " is-active" : ""}`} onClick={() => setCat("all")}>
              All ({TOOLS.length})
            </button>
            {CATEGORIES.map((c) => (
              <button
                key={c.key}
                role="tab"
                aria-selected={cat === c.key}
                className={`tab${cat === c.key ? " is-active" : ""}`}
                onClick={() => setCat(c.key)}
              >
                {c.short} ({toolsIn(c.key).length})
              </button>
            ))}
          </div>
          {results.length === 0 && (
            <p style={{ textAlign: "center", color: "var(--text-muted)" }}>No tools match “{q}”.</p>
          )}
          {grouped ? (
            CATEGORIES.map((c) => (
              <div key={c.key} style={{ marginBottom: 40 }}>
                <h2 style={{ fontSize: 22, margin: "0 0 6px" }}>{c.label}</h2>
                <p style={{ margin: "0 0 16px", color: "var(--text-muted)" }}>{c.tagline}</p>
                <div className="tool-grid">
                  {results
                    .filter((t) => t.category === c.key)
                    .map((t) => (
                      <ToolCard key={t.name} tool={t} />
                    ))}
                </div>
              </div>
            ))
          ) : (
            <div className="tool-grid">
              {results.map((t) => (
                <ToolCard key={t.name} tool={t} />
              ))}
            </div>
          )}
        </div>
      </section>
    </>
  );
}
