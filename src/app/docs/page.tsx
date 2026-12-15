import type { Metadata } from "next";
import { DocsArticle } from "@/components/DocsArticle";
import { DocsShell } from "@/components/DocsShell";
import { readDocFile } from "@/lib/docs-content";

export const metadata: Metadata = {
  title: "Docs — Crab",
  description: "Architecture, API, operations, and security for the Crab desk.",
};

export default function DocsIndexPage() {
  const markdown = readDocFile("README.md");
  return (
    <DocsShell>
      <DocsArticle markdown={markdown} />
    </DocsShell>
  );
}
