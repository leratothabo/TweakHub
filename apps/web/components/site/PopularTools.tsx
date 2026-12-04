"use client";

import { useState } from "react";
import Link from "next/link";
import { CATEGORIES, Category, getTool, POPULAR, Tool } from "@/lib/catalog";
import ToolCard from "./ToolCard";

/** "Most popular tools" grid with category filter tabs (homepage). */
export default function PopularTools() {
  const [tab, setTab] = useState<"all" | Category>("all");
  const tools: Tool[] =
    tab === "all"
      ? POPULAR
      : CATEGORIES.find((c) => c.key === tab)!
          .featured.map(getTool)
          .filter((t): t is Tool => !!t);
  return (
    <>
      <div className="tabs" role="tablist" aria-label="Filter tools">
        <button role="tab" aria-selected={tab === "all"} className={`tab${tab === "all" ? " is-active" : ""}`} onClick={() => setTab("all")}>
          All tools
        </button>
        {CATEGORIES.map((c) => (
          <button
            key={c.key}
            role="tab"
            aria-selected={tab === c.key}
            className={`tab${tab === c.key ? " is-active" : ""}`}
            onClick={() => setTab(c.key)}
          >
            {c.short}
          </button>
        ))}
      </div>
      <div className="tool-grid">
        {tools.map((t) => (
          <ToolCard key={t.name} tool={t} />
        ))}
      </div>
      <div style={{ textAlign: "center", marginTop: 26 }}>
        <Link href={tab === "all" ? "/tools" : `/tools?category=${tab}`} className="btn btn-secondary">
          See all {tab === "all" ? "200+" : ""} tools →
        </Link>
      </div>
    </>
  );
}
