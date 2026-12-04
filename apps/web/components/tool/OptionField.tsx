"use client";

import { OptionField as Field } from "@/lib/toolOptions";

/** One setting control: segmented buttons for short choice lists, slider+box for bounded numbers. */
export default function OptionField({ field, value, onChange }: { field: Field; value: string; onChange: (v: string) => void }) {
  const label = (
    <span className="field__label">
      {field.label}
      {field.required ? " *" : ""}
    </span>
  );

  let input: React.ReactNode;
  if (field.type === "select" && field.choices && field.choices.length <= 5) {
    input = (
      <div className="segmented" role="radiogroup" aria-label={field.label}>
        {field.choices.map((c) => (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={value === c.value}
            className={value === c.value ? "is-active" : ""}
            onClick={() => onChange(c.value)}
          >
            {c.label}
          </button>
        ))}
      </div>
    );
  } else if (field.type === "select") {
    input = (
      <select className="select" value={value} onChange={(e) => onChange(e.target.value)} aria-label={field.label}>
        {field.choices?.map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
          </option>
        ))}
      </select>
    );
  } else if (field.type === "number" && field.min != null && field.max != null) {
    input = (
      <div className="range-row">
        <input
          type="range"
          min={field.min}
          max={field.max}
          step={field.step ?? 1}
          value={value === "" ? String(field.default ?? field.min) : value}
          onChange={(e) => onChange(e.target.value)}
          aria-label={field.label}
        />
        <input
          className="input"
          type="number"
          min={field.min}
          max={field.max}
          step={field.step ?? 1}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-label={`${field.label} value`}
        />
      </div>
    );
  } else {
    input = (
      <input
        className="input"
        type={field.type === "number" ? "number" : field.type === "password" ? "password" : "text"}
        value={value}
        min={field.min}
        max={field.max}
        step={field.step}
        placeholder={field.placeholder}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={field.type === "password" ? "new-password" : undefined}
      />
    );
  }

  // Segmented controls aren't labelable inputs, so wrap in a div there.
  const Wrapper = field.type === "select" && field.choices && field.choices.length <= 5 ? "div" : "label";
  return (
    <Wrapper className="field">
      {label}
      {input}
      {field.help && <span className="field__help">{field.help}</span>}
    </Wrapper>
  );
}
