"use client";

import { useState } from "react";
import type { RawPhoto } from "@/lib/client/stock";
import { useOnline } from "@/lib/client/site";
import { SignaturePad } from "./SignaturePad";

/** Customer approval step: sign on the installer's phone (works offline), or share an approve link (needs signal). */
export function SignStep({
  kind,
  busy,
  onSign,
  onLink,
}: {
  kind: "variation" | "layout";
  busy: boolean;
  onSign: (signerName: string, signature: RawPhoto) => void;
  onLink: () => void;
}) {
  const online = useOnline();
  const [name, setName] = useState("");
  const [sig, setSig] = useState<RawPhoto | null>(null);
  const [agree, setAgree] = useState(false);
  return (
    <section className="mt-4 border-2 border-ink bg-white p-3" data-testid="sign-step">
      <h2 className="font-bold text-lg">Customer approval</h2>
      <p className="text-sm mt-1">Hand the phone to the customer to read and sign.</p>
      <label className="block mt-3 text-sm font-bold">
        Customer's full name
        <input className="tap w-full border-2 border-ink px-3 mt-1 text-lg" value={name} onChange={(e) => setName(e.target.value)} data-testid="signer-name" autoComplete="off" />
      </label>
      <div className="mt-3">
        <SignaturePad onChange={setSig} />
      </div>
      <label className="flex gap-2 items-start mt-3 text-sm">
        <input type="checkbox" className="mt-1 h-5 w-5" checked={agree} onChange={(e) => setAgree(e.target.checked)} data-testid="agree" />
        <span>{kind === "layout" ? "I approve the panel layout change shown above." : "I approve the extra work and prices shown above. Items marked “price to be confirmed” will be priced by Infinity before invoicing."}</span>
      </label>
      <button type="button" data-testid="sign-submit" disabled={busy || !sig || name.trim().length < 2 || !agree} onClick={() => sig && onSign(name.trim(), sig)} className="mt-3 tap w-full bg-ok text-white font-bold text-lg disabled:opacity-40">
        {busy ? "Saving…" : online ? "Customer signed: save to the job" : "Customer signed: save (syncs when back in signal)"}
      </button>
      <div className="mt-4 border-t-2 border-line pt-3">
        <p className="text-sm font-bold">Customer not home?</p>
        <button type="button" data-testid="share-link" disabled={busy || !online} onClick={onLink} className="mt-2 tap w-full border-2 border-ink font-bold disabled:opacity-40">
          {online ? "Send an approve link from my phone" : "Approve links need signal"}
        </button>
        <p className="text-xs text-muted mt-1">Opens your phone's share sheet / SMS app. The app never messages customers itself. The job shows “awaiting customer approval” until they sign.</p>
      </div>
    </section>
  );
}
