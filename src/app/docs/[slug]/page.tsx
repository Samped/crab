import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DocsArticle } from "@/components/DocsArticle";
import { DocsShell } from "@/components/DocsShell";
import { DOC_PAGES, readDoc } from "@/lib/docs-content";

export function generateStaticParams() {
  return DOC_PAGES.map((page) => ({ slug: page.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const doc = readDoc(slug);
  if (!doc) return { title: "Docs — Crab" };
  return { title: `${doc.title} — Crab docs` };
}

export default async function DocPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const doc = readDoc(slug);
  if (!doc) notFound();
  return (
    <DocsShell current={slug}>
      <DocsArticle markdown={doc.markdown} />
    </DocsShell>
  );
}
