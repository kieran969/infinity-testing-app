"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export default function LoginPage() {
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [demo, setDemo] = useState<string | null>(null);
  const [demoAccounts, setDemoAccounts] = useState<{ name: string; pin: string; role: string }[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/auth")
      .then((r) => r.json())
      .then((data) => {
        setDemo(data.demoPin || null);
        setDemoAccounts(data.demoAccounts || null);
      })
      .catch(() => undefined);
    fetch("/api/me").then((r) => {
      if (!r.ok) return;
      const n = new URLSearchParams(window.location.search).get("next");
      router.replace(n && n.startsWith("/") && !n.startsWith("//") ? n : "/jobs");
    });
  }, [router]);

  async function submit(next = pin) {
    setBusy(true);
    setError("");
    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: next }),
    });
    setBusy(false);
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setError(data.error || "That PIN is not right.");
      setPin("");
      return;
    }
    const me = (await res.json().catch(() => ({}))) as { timesheet?: boolean; role?: string };
    const next2 = new URLSearchParams(window.location.search).get("next");
    router.push(next2 && next2.startsWith("/") && !next2.startsWith("//") ? next2 : me.timesheet ? "/time" : "/jobs");
  }

  function press(key: string) {
    if (key === "del") {
      setPin((p) => p.slice(0, -1));
      return;
    }
    const next = (pin + key).slice(0, 6);
    setPin(next);
    if (next.length === 6) submit(next); // personal PINs are 6 digits; the shared office PIN uses Go
  }

  return (
    <main className="min-h-dvh bg-ink text-white px-5 py-8">
      <div className="max-w-sm mx-auto">
        <img src="/brand/logo.png" alt="" className="h-20 w-20" />
        <p className="text-sun tracking-[0.2em] text-xs font-bold mt-4">INFINITY</p>
        <h1 className="text-3xl font-bold leading-tight mt-1">Infinity App</h1>
        <p className="text-white/80 mt-2">Timesheets, leave, Take 5s, test reports and commissioning sheets. Enter your own 6-digit PIN (office: shared PIN, then Go).</p>
        <div className="mt-8 flex gap-3" data-testid="pin-dots" aria-label="PIN">
          {Array.from({ length: 6 }).map((_, i) => (
            <span key={i} className={`h-4 w-4 rounded-full ${pin.length > i ? "bg-sun" : "bg-white/30"}`} />
          ))}
        </div>
        {error && <p className="mt-4 text-sun font-bold">{error}</p>}
        <div className="grid grid-cols-3 gap-3 mt-8">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9", "del", "0", "ok"].map((key) => (
            <button
              key={key}
              type="button"
              disabled={busy}
              className="h-16 text-2xl font-bold bg-white/10 active:bg-sun active:text-ink"
              onClick={() => (key === "ok" ? submit() : press(key))}
            >
              {key === "del" ? "⌫" : key === "ok" ? "Go" : key}
            </button>
          ))}
        </div>
        {demo && (
          <p className="mt-6 text-sm text-white/70" data-testid="demo-pin">
            Mock mode PIN {demo}
          </p>
        )}
        {demoAccounts && (
          <p className="mt-2 text-xs text-white/60" data-testid="demo-accounts">
            Mock staff: {demoAccounts.map((a) => `${a.name} ${a.pin}${a.role === "admin" ? " (admin)" : ""}`).join(" · ")}
          </p>
        )}
      </div>
    </main>
  );
}
