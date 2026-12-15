import Link from "next/link";
import type { ReactNode } from "react";
import { DataAttribution } from "@/components/DataAttribution";
import { DOC_PAGES } from "@/lib/docs-content";

export function DocsShell({
  current,
  children,
}: {
  current?: string;
  children: ReactNode;
}) {
  return (
    <div className="docs">
      <header className="docs__bar">
        <Link href="/" className="docs__brand">
          Crab
        </Link>
        <nav className="docs__nav" aria-label="Docs">
          <Link href="/docs" className={current ? undefined : "on"}>
            Overview
          </Link>
          {DOC_PAGES.map((page) => (
            <Link
              key={page.slug}
              href={`/docs/${page.slug}`}
              className={current === page.slug ? "on" : undefined}
            >
              {page.title}
            </Link>
          ))}
        </nav>
        <div className="docs__end">
          <Link href="/app">Hunt desk</Link>
          <Link href="/app/dashboard">Dashboard</Link>
        </div>
      </header>
      <main className="docs__main">{children}</main>
      <footer className="docs__foot">
        <DataAttribution />
      </footer>
    </div>
  );
}
