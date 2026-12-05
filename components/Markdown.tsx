"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { inline, parseMarkdown, safeHref, type Block, type ListItem } from "@/lib/handbook/markdown";

/** Renders handbook markdown as React elements (no raw HTML). Tables scroll sideways on a phone. */
export function Markdown({ md }: { md: string }) {
  return <div className="hb-md">{parseMarkdown(md).map((b, i) => <BlockView key={i} b={b} />)}</div>;
}

function Inline({ text }: { text: string }): ReactNode {
  return inline(text).map((s, i) => {
    if (s.t === "b") return <strong key={i}>{s.text}</strong>;
    if (s.t === "i") return <em key={i}>{s.text}</em>;
    if (s.t === "code") {
      const file = s.text.match(/^([a-z0-9-]+)\.md$/i);
      if (file) return <Link key={i} href={`/handbook/${file[1].toLowerCase()}`} className="underline font-bold">{s.text}</Link>;
      return <code key={i} className="bg-black/5 px-1 text-[0.9em]">{s.text}</code>;
    }
    if (s.t === "link") {
      const href = safeHref(s.href || "");
      if (!href) return <span key={i}>{s.text}</span>;
      if (href.startsWith("/") || href.startsWith("#")) return <Link key={i} href={href} className="underline">{s.text}</Link>;
      return <a key={i} href={href} target="_blank" rel="noopener noreferrer" className="underline break-words">{s.text}</a>;
    }
    return <span key={i}>{s.text}</span>;
  });
}

function Items({ items, ordered }: { items: ListItem[]; ordered: boolean }) {
  const Tag = ordered ? "ol" : "ul";
  return (
    <Tag className={`${ordered ? "list-decimal" : "list-disc"} pl-6 space-y-1 my-2`} start={ordered ? items[0]?.n || 1 : undefined}>
      {items.map((it, i) => (
        <li key={i}>
          <Inline text={it.text} />
          {it.children.length > 0 && <Items items={it.children} ordered={it.children[0].ordered} />}
        </li>
      ))}
    </Tag>
  );
}

function BlockView({ b }: { b: Block }) {
  switch (b.type) {
    case "h": {
      const cls = b.level === 1 ? "text-2xl font-bold mt-2 mb-3 leading-tight" : b.level === 2 ? "text-xl font-bold mt-6 mb-2 border-b-4 border-sun pb-1" : "text-lg font-bold mt-4 mb-1";
      const H = (`h${Math.min(b.level, 4)}` as "h1");
      return <H id={b.id} className={`${cls} scroll-mt-20`}><Inline text={b.text} /></H>;
    }
    case "p":
      return <p className="my-2 leading-relaxed"><Inline text={b.text} /></p>;
    case "quote":
      return <blockquote className="my-3 border-l-4 border-sun bg-white px-3 py-2"><Inline text={b.text} /></blockquote>;
    case "code":
      return <pre className="my-2 overflow-x-auto bg-black/5 p-2 text-sm">{b.text}</pre>;
    case "hr":
      return <hr className="my-4 border-black/20" />;
    case "list":
      return <Items items={b.items} ordered={b.ordered} />;
    case "table":
      return (
        <div className="my-3 overflow-x-auto border-2 border-ink bg-white" data-testid="md-table">
          <table className="min-w-full text-sm border-collapse">
            <thead className="bg-sun/40">
              <tr>{b.head.map((h, i) => <th key={i} className="text-left align-bottom p-2 border-b-2 border-ink min-w-[7rem]"><Inline text={h} /></th>)}</tr>
            </thead>
            <tbody>
              {b.rows.map((r, i) => (
                <tr key={i} className="odd:bg-black/[0.03]">
                  {b.head.map((_, c) => <td key={c} className="align-top p-2 border-t border-black/10"><Inline text={r[c] || ""} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}
