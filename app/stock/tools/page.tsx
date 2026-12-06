"use client";

import { useState } from "react";
import { PhotoSlot } from "@/components/stock/PhotoSlot";
import { VanShell } from "@/components/stock/VanShell";
import { sendStock, fmtWhen, type MyVan, type RawPhoto } from "@/lib/client/stock";

/** Monthly tool check: tick (and optionally photograph) every tool assigned to the van/tech. Unticked = missing → office. */
export default function ToolsPage() {
  return <VanShell title="TOOL CHECK">{(d, reload) => <Tools d={d} reload={reload} />}</VanShell>;
}

function Tools({ d, reload }: { d: MyVan & { van: NonNullable<MyVan["van"]> }; reload: () => void }) {
  const [present, setPresent] = useState<Record<string, boolean>>({});
  const [photos, setPhotos] = useState<Record<string, RawPhoto | null>>({});
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");
  if (!d.tools.length) return <p data-testid="tools-none">No tools or test gear registered to {d.van.name} yet. The office adds them in Office → Stock → Tools.</p>;
  const missing = d.tools.filter((t) => !present[t.id]);
  const submit = async () => {
    if (!name.trim()) return setMsg("Type your name to sign off.");
    const photosRaw = Object.fromEntries(Object.entries(photos).filter(([, p]) => p)) as Record<string, RawPhoto>;
    const r = await sendStock("Tool check", { op: "tool-check", locationId: d.van.id, signedName: name.trim(), lines: d.tools.map((t) => ({ toolId: t.id, present: Boolean(present[t.id]) })), photosRaw });
    if (r.queued) setMsg("Saved on the phone; sends when you're back online.");
    else if (!r.ok) return setMsg(r.data?.error || "Could not save.");
    else setMsg(missing.length ? `Saved. ${missing.length} tool(s) flagged to the office as missing.` : "Saved: all tools present ✓");
    reload();
  };
  return (
    <div className="space-y-3" data-testid="tools-screen">
      <h1 className="text-xl font-bold">Tools on {d.van.name}</h1>
      <p className="text-sm text-muted">Tick each tool you can see. A photo is optional (serial plate is best). Anything not ticked is reported missing.</p>
      <ul className="space-y-2">
        {d.tools.map((t) => (
          <li key={t.id} className={`flex items-center gap-2 border-2 bg-white p-2 ${present[t.id] ? "border-ok" : t.status === "missing" ? "border-danger" : "border-ink"}`}>
            <button type="button" onClick={() => setPresent({ ...present, [t.id]: !present[t.id] })} className={`w-12 h-12 border-2 border-ink text-2xl font-bold shrink-0 ${present[t.id] ? "bg-ok text-white" : "bg-white"}`} aria-label={`Present: ${t.name}`} data-testid="tool-tick">
              {present[t.id] ? "✓" : ""}
            </button>
            <div className="flex-1 min-w-0">
              <div className="font-bold text-sm">{t.name}</div>
              <div className="text-xs text-muted">{t.serial ? `S/N ${t.serial} · ` : ""}last checked {fmtWhen(t.lastCheckedAt)}{t.status === "missing" ? " · MISSING" : ""}</div>
            </div>
            <PhotoSlot small label="Photo" photo={photos[t.id] || null} onPhoto={(p) => setPhotos({ ...photos, [t.id]: p })} />
          </li>
        ))}
      </ul>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name (sign-off)" className="w-full border-2 border-ink p-3" data-testid="tools-name" />
      <button onClick={submit} className="w-full tap bg-sun border-2 border-ink font-bold text-lg" data-testid="tools-submit">Sign off ({d.tools.length - missing.length}/{d.tools.length} present)</button>
      {msg && <p className="font-bold text-sm" data-testid="tools-msg">{msg}</p>}
    </div>
  );
}
