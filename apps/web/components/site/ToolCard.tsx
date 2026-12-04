import Link from "next/link";
import { describe, Tool } from "@/lib/catalog";
import ToolIcon from "./ToolIcon";

/** The whole card is the link — same pattern as every major tool site. */
export default function ToolCard({ tool }: { tool: Tool }) {
  return (
    <Link href={`/tools/${tool.slug}`} className={`tool-card${tool.available ? "" : " is-soon"}`}>
      <ToolIcon tool={tool} />
      <span>
        <h3>{tool.label}</h3>
        <p>{describe(tool)}</p>
      </span>
      {!tool.available && <span className="badge badge--soon">Soon</span>}
    </Link>
  );
}
