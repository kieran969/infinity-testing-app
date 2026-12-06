"use client";

import { useState } from "react";
import { btn, btnSun, card, Err, money, office, OfficeShell, Ok, useOffice, type Loc } from "@/components/stock/Office";
import { PhotoSlot } from "@/components/stock/PhotoSlot";
import { postJson } from "@/lib/client/fetch";
import type { RawPhoto } from "@/lib/client/stock";

type Tool = { id: string; name: string; serial: string; category: string; value: number | null; locationId: string | null; staffId: string | null; photoId: string | null; status: string; notes: string; lastCheckedAt: string | null };
type Data = { tools: Tool[]; locations: Loc[]; staff: { id: string; name: string }[]; checks: { id: string; locationId: string; month: string; at: string; signedName: string; missing: number }[] };
const blank: Partial<Tool> = { name: "", serial: "", category: "", value: null, locationId: null, staffId: null };

/** Tool & test-gear register: serial, value, assigned van/person, photo; moves between vans are logged. */
export default function ToolsAdmin() {
  const { data, error, reload } = useOffice<Data>("tools");
  const [edit, setEdit] = useState<(Partial<Tool> & { note?: string }) | null>(null);
  const [photo, setPhoto] = useState<RawPhoto | null>(null);
  const [hist, setHist] = useState<{ id: string; rows: { at: string; fromLoc: string | null; toLoc: string | null; toStaff: string | null; actor: string; note: string }[] } | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const locName = (id: string | null) => data?.locations.find((l) => l.id === id)?.name || "–";
  const staffName = (id: string | null) => data?.staff.find((s) => s.id === id)?.name || "";
  const save = async () => {
    let photoId = edit!.photoId ?? null;
    if (photo) {
      const r = await postJson("/api/stock", { op: "photo", ...photo });
      if (!r.ok) return setErr(r.data.error || "Photo failed.");
      photoId = (r.data as unknown as { id: string }).id;
    }
    const r = await office("tool", { ...edit, photoId });
    setErr(r.ok ? "" : Object.values(r.data.issues || {})[0] || r.data.error || "Could not save.");
    if (r.ok) {
      setEdit(null);
      setPhoto(null);
      setMsg("Tool saved.");
      reload();
    }
  };
  const missing = data?.tools.filter((t) => t.status === "missing") || [];
  const total = (data?.tools || []).reduce((s, t) => s + (t.value || 0), 0);
  return (
    <OfficeShell title="Tools & test gear" wide>
      <Err msg={error || err} />
      <Ok msg={msg} />
      {missing.length > 0 && <p className="mb-3 border-2 border-danger bg-red-50 p-2 font-bold text-danger" data-testid="tools-missing">Missing: {missing.map((t) => `${t.name} (${locName(t.locationId)})`).join(", ")}</p>}
      <div className="flex justify-between items-center mb-2">
        <p className="text-sm">{data?.tools.length ?? 0} tools · {money(total)} registered value</p>
        <button className={btnSun} onClick={() => setEdit({ ...blank })} data-testid="tool-add">+ Add tool</button>
      </div>
      {edit && (
        <div className={`${card} mb-3 grid grid-cols-2 gap-2 text-sm`} data-testid="tool-form">
          <label className="col-span-2">Tool / test gear<input className="w-full border-2 border-ink p-1" value={edit.name || ""} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. Insulation resistance tester" /></label>
          <label>Serial<input className="w-full border-2 border-ink p-1" value={edit.serial || ""} onChange={(e) => setEdit({ ...edit, serial: e.target.value })} /></label>
          <label>Value $<input className="w-full border-2 border-ink p-1" inputMode="decimal" value={edit.value ?? ""} onChange={(e) => setEdit({ ...edit, value: e.target.value === "" ? null : (e.target.value as unknown as number) })} /></label>
          <label>Van<select className="w-full border-2 border-ink p-1 bg-white" value={edit.locationId || ""} onChange={(e) => setEdit({ ...edit, locationId: e.target.value || null })}><option value="">–</option>{data?.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
          <label>Person<select className="w-full border-2 border-ink p-1 bg-white" value={edit.staffId || ""} onChange={(e) => setEdit({ ...edit, staffId: e.target.value || null })}><option value="">–</option>{data?.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label>Category<input className="w-full border-2 border-ink p-1" value={edit.category || ""} onChange={(e) => setEdit({ ...edit, category: e.target.value })} placeholder="test gear, power tool, ladder" /></label>
          {edit.id && <label>Status<select className="w-full border-2 border-ink p-1 bg-white" value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}><option value="active">Active</option><option value="missing">Missing</option><option value="retired">Retired</option></select></label>}
          {edit.id && <label className="col-span-2">Note for the move log (if moving)<input className="w-full border-2 border-ink p-1" value={edit.note || ""} onChange={(e) => setEdit({ ...edit, note: e.target.value })} /></label>}
          <div className="w-32"><PhotoSlot label="Photo" photo={photo} onPhoto={setPhoto} /></div>
          <div className="col-span-2 flex gap-2"><button className={btnSun} onClick={save} data-testid="tool-save">Save</button><button className={btn} onClick={() => setEdit(null)}>Cancel</button></div>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm bg-white border-2 border-ink" data-testid="tools-table">
          <thead className="bg-paper text-left"><tr><th className="p-1"></th><th className="p-1">Tool</th><th className="p-1">Van · person</th><th className="p-1 text-right">Value</th><th className="p-1">Last check</th><th></th></tr></thead>
          <tbody>
            {data?.tools.map((t) => (
              <tr key={t.id} className={`border-t border-ink/10 ${t.status === "missing" ? "bg-red-50" : ""}`}>
                <td className="p-1 w-12">{t.photoId ? <img src={`/api/stock/photo/${t.photoId}`} alt="" className="w-10 h-10 object-cover" /> : null}</td>
                <td className="p-1"><b>{t.name}</b>{t.status !== "active" && <span className="ml-1 text-[10px] bg-danger text-white px-1 uppercase">{t.status}</span>}<span className="block text-xs text-muted">{t.serial ? `S/N ${t.serial}` : ""} {t.category}</span></td>
                <td className="p-1">{locName(t.locationId)}<span className="block text-xs text-muted">{staffName(t.staffId)}</span></td>
                <td className="p-1 text-right">{money(t.value)}</td>
                <td className="p-1 text-xs">{t.lastCheckedAt ? new Date(t.lastCheckedAt).toLocaleDateString("en-AU", { timeZone: "Australia/Perth" }) : "never"}</td>
                <td className="p-1 whitespace-nowrap text-xs"><button className="underline" onClick={() => { setEdit(t); setPhoto(null); }}>edit / move</button> <button className="underline" onClick={async () => { const r = await fetch(`/api/admin/stock?op=tool-history&id=${t.id}`).then((x) => x.json()); setHist({ id: t.id, rows: r }); }}>log</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hist && (
        <div className={`${card} mt-3 text-xs`}>
          <b>Move log</b> <button className="underline ml-2" onClick={() => setHist(null)}>close</button>
          <ul>{hist.rows.map((h, i) => <li key={i}>{new Date(h.at).toLocaleString("en-AU", { timeZone: "Australia/Perth" })}: {locName(h.fromLoc)} → {locName(h.toLoc)} {staffName(h.toStaff)} · {h.actor} {h.note}</li>)}</ul>
        </div>
      )}
      <h2 className="font-bold text-lg mt-6">Monthly tool checks</h2>
      <ul className="text-sm">
        {data?.checks.map((c) => <li key={c.id} className="border-t border-ink/10 py-1">{c.month} · {locName(c.locationId)} · {c.signedName} · {c.missing ? <b className="text-danger">{c.missing} missing</b> : "all present"}</li>)}
        {data && !data.checks.length && <li className="text-muted">No tool checks yet.</li>}
      </ul>
    </OfficeShell>
  );
}
