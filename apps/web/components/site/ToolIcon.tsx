import { categoryMeta, FORMATS, formatPair, Tool } from "@/lib/catalog";
import { IconDoc, IconFilm, IconImage, IconMusic, IconFile } from "./Icons";

/**
 * Coloured tile for a tool: format pairs show their target format
 * ("JPG", "MP3"), named tools show their category's icon. Colours come from
 * the category so a whole family reads as one group at a glance.
 */
export default function ToolIcon({ tool, size = 44 }: { tool: Tool; size?: number }) {
  const meta = categoryMeta(tool.category);
  const pair = formatPair(tool);
  const style: React.CSSProperties = {
    width: size,
    height: size,
    background: meta.tint,
    color: meta.color,
    fontSize: size * 0.27,
  };
  if (pair) {
    const label = FORMATS[pair[1]].label.replace("PowerPoint", "PPT").toUpperCase().slice(0, 4);
    return (
      <span className="tool-icon" style={style} aria-hidden="true">
        {label}
      </span>
    );
  }
  const Icon = { pdf: IconFile, image: IconImage, video: IconFilm, audio: IconMusic, document: IconDoc }[tool.category];
  return (
    <span className="tool-icon" style={style} aria-hidden="true">
      <Icon size={size * 0.5} />
    </span>
  );
}

export function CategoryIcon({ category, size = 44 }: { category: Tool["category"]; size?: number }) {
  const meta = categoryMeta(category);
  const Icon = { pdf: IconFile, image: IconImage, video: IconFilm, audio: IconMusic, document: IconDoc }[category];
  return (
    <span className="tool-icon" style={{ width: size, height: size, background: meta.tint, color: meta.color }} aria-hidden="true">
      <Icon size={size * 0.5} />
    </span>
  );
}
