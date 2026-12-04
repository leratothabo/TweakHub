import type { Metadata } from "next";
import { Suspense } from "react";
import AllTools from "@/components/site/AllTools";

export const metadata: Metadata = {
  title: "All tools — PDF, image, video, audio & document converters",
  description: "Browse every TweakHub tool: merge, split and compress PDFs, convert images, trim and compress videos, convert audio and documents.",
};

export default function ToolsPage() {
  return (
    <main>
      <Suspense fallback={null}>
        <AllTools />
      </Suspense>
    </main>
  );
}
