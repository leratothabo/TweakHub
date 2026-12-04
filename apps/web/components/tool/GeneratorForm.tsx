"use client";

import { IconPlus, IconTrash } from "@/components/site/Icons";

/**
 * Fill-in forms for the three PDF generators. The backend engine
 * (apps/api/services/engines/pdf_generate.py) takes a JSON document as its
 * "file" — these forms build exactly that JSON (same keys) so nobody has to
 * write JSON by hand, and show a live sketch of the document as they type.
 */

export interface LineItem {
  description: string;
  quantity: number;
  unitPrice: number;
}
export interface Section {
  heading: string;
  body: string;
}
export type GenData = Record<string, unknown>;

const today = () => new Date().toISOString().slice(0, 10);

export function initialGenData(tool: string): GenData {
  if (tool === "invoice_generator") {
    return {
      invoiceNumber: "INV-001",
      issueDate: today(),
      dueDate: "",
      currency: "ZAR",
      lineItems: [{ description: "Website design", quantity: 1, unitPrice: 2500 }] as LineItem[],
    };
  }
  if (tool === "certificate_generator") {
    return {
      recipientName: "",
      title: "Certificate of Completion",
      body: "has successfully completed the requirements.",
      issuedBy: "",
      date: today(),
    };
  }
  return { title: "Report", subtitle: "", sections: [{ heading: "Summary", body: "" }] as Section[] };
}

/** Problem to show before running, or null if the data is usable. */
export function genDataProblem(tool: string, d: GenData): string | null {
  if (tool === "invoice_generator") {
    const items = d.lineItems as LineItem[];
    if (!items.length) return "Add at least one line item.";
    if (items.some((i) => !i.description.trim())) return "Every line item needs a description.";
  }
  if (tool === "certificate_generator" && !String(d.recipientName ?? "").trim()) return "Enter the recipient's name.";
  if (tool === "report_generator" && !(d.sections as Section[]).some((s) => s.heading.trim() || s.body.trim())) {
    return "Add at least one section.";
  }
  return null;
}

export function genDataToFile(d: GenData): File {
  return new File([JSON.stringify(d)], "document-data.json", { type: "application/json" });
}

export function GeneratorFields({ tool, data, onChange }: { tool: string; data: GenData; onChange: (d: GenData) => void }) {
  const set = (k: string, v: unknown) => onChange({ ...data, [k]: v });
  const text = (k: string, label: string, opts: { type?: string; placeholder?: string } = {}) => (
    <label className="field">
      <span className="field__label">{label}</span>
      <input
        className="input"
        type={opts.type ?? "text"}
        value={String(data[k] ?? "")}
        placeholder={opts.placeholder}
        onChange={(e) => set(k, e.target.value)}
      />
    </label>
  );

  if (tool === "invoice_generator") {
    const items = data.lineItems as LineItem[];
    const setItem = (i: number, patch: Partial<LineItem>) => set("lineItems", items.map((it, j) => (j === i ? { ...it, ...patch } : it)));
    return (
      <>
        {text("invoiceNumber", "Invoice number")}
        <div>
          {text("issueDate", "Issue date", { type: "date" })}
          {text("dueDate", "Due date", { type: "date" })}
        </div>
        <label className="field">
          <span className="field__label">Currency</span>
          <select className="select" value={String(data.currency)} onChange={(e) => set("currency", e.target.value)}>
            {["ZAR", "USD", "KES", "NGN", "GHS", "BWP", "NAD", "EUR", "GBP"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <div className="field__label" style={{ marginBottom: 6 }}>
          Line items
        </div>
        {items.map((it, i) => (
          <div key={i} className="panel" style={{ padding: 10, marginBottom: 8 }}>
            <input
              className="input"
              placeholder="Description"
              value={it.description}
              onChange={(e) => setItem(i, { description: e.target.value })}
              style={{ marginBottom: 6 }}
            />
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input
                className="input"
                type="number"
                min={0}
                step="any"
                aria-label="Quantity"
                value={it.quantity}
                onChange={(e) => setItem(i, { quantity: Number(e.target.value) })}
              />
              <span style={{ color: "var(--text-muted)" }}>×</span>
              <input
                className="input"
                type="number"
                min={0}
                step="any"
                aria-label="Unit price"
                value={it.unitPrice}
                onChange={(e) => setItem(i, { unitPrice: Number(e.target.value) })}
              />
              <button
                type="button"
                className="icon-btn"
                aria-label="Remove line"
                disabled={items.length === 1}
                onClick={() => set("lineItems", items.filter((_, j) => j !== i))}
              >
                <IconTrash size={16} />
              </button>
            </div>
          </div>
        ))}
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => set("lineItems", [...items, { description: "", quantity: 1, unitPrice: 0 }])}
        >
          <IconPlus size={16} /> Add line
        </button>
      </>
    );
  }

  if (tool === "certificate_generator") {
    return (
      <>
        {text("recipientName", "Recipient's name", { placeholder: "e.g. Thandi Nkosi" })}
        {text("title", "Certificate title")}
        <label className="field">
          <span className="field__label">Wording</span>
          <textarea className="textarea" rows={2} value={String(data.body)} onChange={(e) => set("body", e.target.value)} />
        </label>
        {text("issuedBy", "Issued by", { placeholder: "Your organisation" })}
        {text("date", "Date", { type: "date" })}
      </>
    );
  }

  const sections = data.sections as Section[];
  const setSec = (i: number, patch: Partial<Section>) => set("sections", sections.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  return (
    <>
      {text("title", "Report title")}
      {text("subtitle", "Subtitle (optional)")}
      <div className="field__label" style={{ marginBottom: 6 }}>
        Sections
      </div>
      {sections.map((s, i) => (
        <div key={i} className="panel" style={{ padding: 10, marginBottom: 8 }}>
          <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
            <input className="input" placeholder="Heading" value={s.heading} onChange={(e) => setSec(i, { heading: e.target.value })} />
            <button
              type="button"
              className="icon-btn"
              aria-label="Remove section"
              disabled={sections.length === 1}
              onClick={() => set("sections", sections.filter((_, j) => j !== i))}
            >
              <IconTrash size={16} />
            </button>
          </div>
          <textarea className="textarea" rows={4} placeholder="Text" value={s.body} onChange={(e) => setSec(i, { body: e.target.value })} />
        </div>
      ))}
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => set("sections", [...sections, { heading: "", body: "" }])}>
        <IconPlus size={16} /> Add section
      </button>
    </>
  );
}

/** A quick on-screen sketch of the document (the PDF itself comes from the server). */
export function GeneratorPreview({ tool, data }: { tool: string; data: GenData }) {
  const page: React.CSSProperties = {
    background: "#fff",
    color: "#111",
    aspectRatio: "8.5 / 11",
    maxWidth: 520,
    margin: "0 auto",
    boxShadow: "0 4px 18px rgba(0,0,0,.12)",
    padding: "7% 9%",
    fontFamily: "Helvetica, Arial, sans-serif",
    fontSize: 12,
    overflow: "hidden",
  };
  if (tool === "invoice_generator") {
    const items = data.lineItems as LineItem[];
    const total = items.reduce((s, i) => s + (Number(i.quantity) || 0) * (Number(i.unitPrice) || 0), 0);
    return (
      <div style={page}>
        <div style={{ fontSize: 24, fontWeight: 700, marginBottom: 10 }}>INVOICE</div>
        <div>Invoice #: {String(data.invoiceNumber || "—")}</div>
        <div>Issue date: {String(data.issueDate || "—")}</div>
        <div style={{ marginBottom: 18 }}>Due date: {String(data.dueDate || "—")}</div>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ borderBottom: "1px solid #111", textAlign: "left" }}>
              <th>Description</th>
              <th style={{ textAlign: "right" }}>Qty</th>
              <th style={{ textAlign: "right" }}>Unit price</th>
              <th style={{ textAlign: "right" }}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i, k) => (
              <tr key={k}>
                <td>{i.description}</td>
                <td style={{ textAlign: "right" }}>{i.quantity}</td>
                <td style={{ textAlign: "right" }}>{(Number(i.unitPrice) || 0).toFixed(2)}</td>
                <td style={{ textAlign: "right" }}>{((Number(i.quantity) || 0) * (Number(i.unitPrice) || 0)).toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ borderTop: "1px solid #111", marginTop: 6, paddingTop: 8, textAlign: "right", fontWeight: 700 }}>
          Total: {total.toFixed(2)} {String(data.currency)}
        </div>
      </div>
    );
  }
  if (tool === "certificate_generator") {
    return (
      <div style={{ ...page, aspectRatio: "8.5 / 11", border: "2px solid #111", textAlign: "center", display: "flex", flexDirection: "column", gap: 14, paddingTop: "18%" }}>
        <div style={{ fontSize: 22, fontWeight: 700 }}>{String(data.title || "Certificate")}</div>
        <div>This certifies that</div>
        <div style={{ fontSize: 20, fontWeight: 700 }}>{String(data.recipientName || "Recipient name")}</div>
        <div>{String(data.body)}</div>
        <div style={{ marginTop: "auto", marginBottom: "10%" }}>
          Issued by {String(data.issuedBy || "TweakHub")} — {String(data.date || "")}
        </div>
      </div>
    );
  }
  const sections = data.sections as Section[];
  return (
    <div style={page}>
      <div style={{ fontSize: 20, fontWeight: 700 }}>{String(data.title || "Report")}</div>
      {Boolean(data.subtitle) && <div style={{ color: "#555", marginBottom: 6 }}>{String(data.subtitle)}</div>}
      {sections.map((s, i) => (
        <div key={i} style={{ marginTop: 14 }}>
          <div style={{ fontWeight: 700, fontSize: 14 }}>{s.heading}</div>
          <div style={{ whiteSpace: "pre-wrap" }}>{s.body}</div>
        </div>
      ))}
    </div>
  );
}
