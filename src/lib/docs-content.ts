import { readFileSync } from "fs";
import path from "path";

export const DOC_PAGES = [
  { slug: "architecture", title: "Architecture", file: "architecture.md" },
  { slug: "api", title: "API", file: "api.md" },
  { slug: "operations", title: "Operations", file: "operations.md" },
  { slug: "security", title: "Security", file: "security.md" },
] as const;

export type DocSlug = (typeof DOC_PAGES)[number]["slug"];

const ROOT = path.join(process.cwd(), "docs");

export function readDocFile(file: string): string {
  return readFileSync(path.join(ROOT, file), "utf8");
}

export function readDoc(slug: string): { title: string; markdown: string } | null {
  const page = DOC_PAGES.find((p) => p.slug === slug);
  if (!page) return null;
  return { title: page.title, markdown: readDocFile(page.file) };
}
