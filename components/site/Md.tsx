"use client";

/** Tiny safe markdown: paragraphs, **bold**, numbered/bulleted lines, links. No HTML from the model is rendered. */
export function Md({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/);
  const inline = (s: string, k: string) =>
    s.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g).map((part, i) => {
      const b = part.match(/^\*\*([^*]+)\*\*$/);
      if (b) return <b key={`${k}-${i}`}>{b[1]}</b>;
      const l = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      if (l) return <a key={`${k}-${i}`} href={l[2]} target="_blank" rel="noreferrer" className="underline">{l[1]}</a>;
      return <span key={`${k}-${i}`}>{part}</span>;
    });
  return (
    <div className="space-y-2">
      {blocks.map((b, i) => {
        const lines = b.split("\n");
        if (lines.every((l) => /^\s*(\d+[.)]|[-*•])\s+/.test(l))) {
          const ordered = /^\s*\d/.test(lines[0]);
          const items = lines.map((l, k) => <li key={k}>{inline(l.replace(/^\s*(\d+[.)]|[-*•])\s+/, ""), `${i}-${k}`)}</li>);
          return ordered ? <ol key={i} className="list-decimal pl-5">{items}</ol> : <ul key={i} className="list-disc pl-5">{items}</ul>;
        }
        return <p key={i} className="whitespace-pre-wrap">{inline(b.replace(/^#+\s*/gm, ""), String(i))}</p>;
      })}
    </div>
  );
}
