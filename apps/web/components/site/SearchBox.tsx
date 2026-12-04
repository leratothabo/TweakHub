"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { categoryMeta, searchTools } from "@/lib/catalog";
import ToolIcon from "./ToolIcon";
import { IconSearch } from "./Icons";

/** Instant tool search with keyboard navigation; Enter opens the top hit. */
export default function SearchBox({
  size = "md",
  placeholder = "Search 200+ tools, e.g. compress PDF",
  autoFocus = false,
  onNavigate,
}: {
  size?: "md" | "lg";
  placeholder?: string;
  autoFocus?: boolean;
  onNavigate?: () => void;
}) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const results = useMemo(() => searchTools(q, 8), [q]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const go = (slug: string) => {
    setOpen(false);
    setQ("");
    onNavigate?.();
    router.push(`/tools/${slug}`);
  };

  return (
    <div ref={wrap} className={`search search--${size}`}>
      <form
        className="search__field"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (results[active]) go(results[active].slug);
          else if (q.trim()) {
            setOpen(false);
            onNavigate?.();
            router.push(`/tools?q=${encodeURIComponent(q.trim())}`);
          }
        }}
      >
        <IconSearch size={size === "lg" ? 22 : 18} />
        <input
          type="search"
          role="combobox"
          aria-autocomplete="list"
          value={q}
          autoFocus={autoFocus}
          placeholder={placeholder}
          aria-label="Search tools"
          aria-expanded={open && q.length > 0}
          aria-controls="search-results"
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, results.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Escape") setOpen(false);
          }}
        />
        {size === "lg" && (
          <button type="submit" className="btn btn-primary">
            Search
          </button>
        )}
      </form>
      {open && q.trim() && (
        <div className="search__results" id="search-results" role="listbox">
          {results.length === 0 ? (
            <div className="search__empty">No tools match “{q}”. Try a format like PDF, JPG or MP4.</div>
          ) : (
            results.map((t, i) => (
              <Link
                key={t.name}
                href={`/tools/${t.slug}`}
                className={`search__result${i === active ? " is-active" : ""}`}
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                onClick={(e) => {
                  e.preventDefault();
                  go(t.slug);
                }}
              >
                <ToolIcon tool={t} size={34} />
                <span style={{ flex: 1 }}>
                  <span style={{ display: "block", fontWeight: 600, fontSize: 14 }}>{t.label}</span>
                  <span style={{ display: "block", fontSize: 12, color: "var(--text-muted)" }}>
                    {categoryMeta(t.category).label}
                    {!t.available && " · coming soon"}
                  </span>
                </span>
              </Link>
            ))
          )}
        </div>
      )}
    </div>
  );
}
