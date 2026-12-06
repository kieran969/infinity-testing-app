"use client";

import { useState } from "react";
import { PhotoSlot } from "@/components/stock/PhotoSlot";
import { VanShell } from "@/components/stock/VanShell";
import { sendStock, fmtWhen, type MyVan, type RawPhoto } from "@/lib/client/stock";

const SIDES = ["left", "right", "rear"] as const;

/** Monthly van check: interior photos (left, right, rear) + safety/cleanliness checklist, next to last month's. */
export default function VanCheckPage() {
  return <VanShell title="VAN CHECK">{(d, reload) => <VanCheck d={d} reload={reload} />}</VanShell>;
}

function VanCheck({ d, reload }: { d: MyVan & { van: NonNullable<MyVan["van"]> }; reload: () => void }) {
  const [photos, setPhotos] = useState<Record<string, RawPhoto | null>>({});
  const [check, setCheck] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState("");
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");
  const last = d.vanChecks[0];
  const submit = async () => {
    const missing = SIDES.filter((s) => !photos[s]);
    if (missing.length) return setMsg(`Add the ${missing.join(", ")} photo${missing.length > 1 ? "s" : ""}.`);
    if (d.checklist.some((c) => !check[c.key])) return setMsg("Tick OK, Fail or N/A for every line.");
    if (!name.trim()) return setMsg("Type your name to sign off.");
    const r = await sendStock("Van check", { op: "van-check", locationId: d.van.id, checklist: check, notes, signedName: name.trim(), photos: {}, photosRaw: photos as Record<string, RawPhoto> });
    if (r.queued) setMsg("Saved on the phone; photos send when you're back online.");
    else if (!r.ok) return setMsg(r.data?.error || "Could not save.");
    else setMsg("Van check saved ✓");
    reload();
  };
  return (
    <div className="space-y-4" data-testid="vancheck-screen">
      <h1 className="text-xl font-bold">{d.van.name}: monthly check</h1>
      <section>
        <h2 className="font-bold">Inside the van</h2>
        <div className="grid grid-cols-3 gap-2 mt-2">
          {SIDES.map((s) => (
            <div key={s}>
              <div className="text-xs font-bold uppercase mb-1">{s}</div>
              <PhotoSlot label={`${s} side`} photo={photos[s] || null} onPhoto={(p) => setPhotos({ ...photos, [s]: p })} testId={`photo-${s}`} />
              {last?.photos[s] && (
                <a href={`/api/stock/photo/${last.photos[s]}`} target="_blank" className="block mt-1">
                  <img src={`/api/stock/photo/${last.photos[s]}`} alt={`Last month ${s}`} className="w-full aspect-[4/3] object-cover border border-ink/30" />
                  <span className="text-[10px] text-muted">last: {last.month}</span>
                </a>
              )}
            </div>
          ))}
        </div>
      </section>
      <section className="space-y-2">
        <h2 className="font-bold">Safety and tidiness</h2>
        {d.checklist.map((c) => (
          <div key={c.key} className="border-2 border-ink bg-white p-2">
            <div className="text-sm font-bold">{c.label}</div>
            {last && <div className="text-[11px] text-muted">Last month: {last.checklist[c.key] === "fail" ? "FAIL" : last.checklist[c.key] === "na" ? "N/A" : "OK"}</div>}
            <div className="grid grid-cols-3 gap-1 mt-1">
              {(["ok", "fail", "na"] as const).map((v) => (
                <button key={v} type="button" onClick={() => setCheck({ ...check, [c.key]: v })} className={`py-2 border-2 border-ink font-bold text-sm ${check[c.key] === v ? (v === "fail" ? "bg-danger text-white" : "bg-ink text-sun") : "bg-white"}`} data-testid={`chk-${c.key}-${v}`}>
                  {v === "ok" ? "OK" : v === "fail" ? "Fail" : "N/A"}
                </button>
              ))}
            </div>
          </div>
        ))}
      </section>
      <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes (what failed, what's needed)" className="w-full border-2 border-ink p-3" rows={2} />
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name (sign-off)" className="w-full border-2 border-ink p-3" data-testid="vancheck-name" />
      <button onClick={submit} className="w-full tap bg-sun border-2 border-ink font-bold text-lg" data-testid="vancheck-submit">Sign off van check</button>
      {msg && <p className="font-bold text-sm" data-testid="vancheck-msg">{msg}</p>}
      {last && <p className="text-xs text-muted">Last check {fmtWhen(last.at)} by {last.signedName}{last.fails ? ` · ${last.fails} fail(s)` : ""}.</p>}
    </div>
  );
}
