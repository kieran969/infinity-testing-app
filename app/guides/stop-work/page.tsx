"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { Md } from "@/components/site/Md";
import { NoContent, Sources, useContent } from "@/components/site/guides-ui";
import { withSettings } from "@/lib/site/guides";

const ACTION_LINK: Record<string, { href: string; label: string }> = {
  raise_variation: { href: "/jobs?go=variation", label: "Raise a variation" },
  im_stuck: { href: "/jobs?go=stuck", label: "🆘 I'm stuck (office)" },
  rebook: { href: "/jobs?go=stuck", label: "Ask the office to rebook" },
};

/** Stop-work decision guides: yes/no steps to a clear action. Work offline. */
export default function StopWorkPage() {
  const { g, settings } = useContent();
  const [treeId, setTreeId] = useState<string | null>(null);
  const [path, setPath] = useState<string[]>([]);
  const [guideId, setGuideId] = useState<string | null>(null);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    setTreeId(p.get("t"));
    setGuideId(p.get("g"));
  }, []);
  const tree = g?.trees.find((t) => t.id === treeId) || null;
  useEffect(() => {
    if (tree) setPath([tree.start]);
  }, [tree]);
  const node = tree && path.length ? tree.nodes[path[path.length - 1]] : null;
  const md = guideId ? g?.guides.find((x) => x.id === guideId) : null;
  const t = (x: string) => withSettings(x, settings);
  const label = (a: string) => g?.actions[a] || a.replace(/_/g, " ");

  return (
    <>
      <Header back={tree || md ? "/guides/stop-work" : "/guides"} title="STOP-WORK GUIDES" />
      <main className="px-4 py-4 max-w-lg mx-auto pb-16">
        {!tree && !md && (
          <>
            <p className="bg-danger text-white font-bold p-3">If anyone is in danger: stop, make safe, call 000. Then use a guide.</p>
            {g && !g.trees.length && !g.guides.some((x) => x.kind === "stop-work") && <NoContent what="Stop-work guides" />}
            <ul className="mt-3 space-y-2" data-testid="trees">
              {g?.trees.map((x) => (
                <li key={x.id}>
                  <button type="button" onClick={() => { setTreeId(x.id); history.replaceState(null, "", `?t=${x.id}`); }} className="w-full text-left border-2 border-ink bg-white p-3 font-bold shadow-[3px_3px_0_#000]">⛔ {x.title}</button>
                </li>
              ))}
              {g?.guides.filter((x) => x.kind === "stop-work").map((x) => (
                <li key={x.id}><button type="button" onClick={() => setGuideId(x.id)} className="w-full text-left border-2 border-ink bg-white p-3 font-bold">{x.title}</button></li>
              ))}
            </ul>
          </>
        )}
        {tree && node && (
          <div data-testid="tree-run">
            <h2 className="font-bold text-lg">{tree.title}</h2>
            {path.length === 1 && tree.intro && <p className="mt-1 text-sm bg-surface border border-ink p-2">{t(tree.intro)}</p>}
            {node.options.length ? (
              <section className="mt-3 border-2 border-ink bg-white p-3">
                <p className="text-lg font-bold">{t(node.text)}</p>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {node.options.map((o) => (
                    <button key={o.label} type="button" onClick={() => setPath([...path, o.next])} className={`tap font-bold text-lg border-2 border-ink ${o.label === "Yes" ? "bg-sun" : "bg-white"}`} data-testid={`tree-${o.label.toLowerCase()}`}>{o.label}</button>
                  ))}
                </div>
              </section>
            ) : (
              <section className={`mt-3 border-2 border-ink p-3 ${node.outcome === "stop" ? "bg-danger text-white" : node.outcome === "proceed" ? "bg-ok text-white" : "bg-sun"}`} data-testid="tree-leaf">
                <p className="font-bold text-lg">{node.outcome === "stop" ? "⛔ STOP" : node.outcome === "proceed" ? "✅ Do this, then carry on" : "➡ Next step"}</p>
                <p className="mt-1">{t(node.text)}</p>
                {!!node.actions?.length && <ul className="mt-2 text-sm list-disc pl-5">{node.actions.map((a) => <li key={a}>{label(a)}</li>)}</ul>}
              </section>
            )}
            {!node.options.length && (
              <div className="mt-3 grid gap-2">
                {node.actions?.filter((a) => ACTION_LINK[a]).map((a) => (
                  <Link key={a} href={ACTION_LINK[a].href} className="tap grid place-items-center border-2 border-ink bg-ink text-sun font-bold">{ACTION_LINK[a].label}</Link>
                ))}
                <Sources list={node.sources} />
              </div>
            )}
            <div className="mt-4 flex gap-2">
              {path.length > 1 && <button type="button" className="tap px-4 border-2 border-ink" onClick={() => setPath(path.slice(0, -1))}>← Back</button>}
              <button type="button" className="tap px-4 border-2 border-ink" onClick={() => setPath([tree.start])}>Start again</button>
            </div>
            {path.length === 1 && <Sources list={tree.sources} />}
          </div>
        )}
        {md && <div className="bg-white border-2 border-ink p-3"><Md text={t(md.md)} /></div>}
        {g?.disclaimer && <p className="mt-4 text-[11px] text-muted">{g.disclaimer}</p>}
      </main>
    </>
  );
}
