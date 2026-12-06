"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Header } from "@/components/Header";
import { PushBanner } from "@/components/stock/Remind";
import { offlineStatus, useOnline, type OfflineStatus } from "@/lib/client/site";

type Me = { staffId: string; name: string; role: string; timesheet: boolean; vehicle?: { id: string; name: string } | null };
type Badges = { restockOpen?: number; awaiting: number; stuckReplies: number; officeOpen: number; faqSuggested: number };
type Tile = { href: string; icon: string; label: string; sub?: string; badge?: string | number; tone?: "sun" | "ink" | "white"; id: string };

/** Home: big tiles, one tap to each section. Office tiles only for office/admin. */
export default function HomePage() {
  const router = useRouter();
  const online = useOnline();
  const [me, setMe] = useState<Me | null>(null);
  const [b, setB] = useState<Badges | null>(null);
  const [clockIn, setClockIn] = useState(false);
  const [off, setOff] = useState<OfflineStatus | undefined>();

  useEffect(() => {
    fetch("/api/me")
      .then((r) => (r.status === 401 ? (router.replace("/?next=/home"), null) : r.json()))
      .then((d) => d?.ok && setMe(d))
      .catch(() => undefined);
    fetch("/api/site?op=home").then((r) => (r.ok ? r.json() : null)).then((d) => d && setB(d)).catch(() => undefined);
    fetch("/api/time/today")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setClockIn(Boolean(d.timesheet && !d.entry && !d.holiday && new Date().getDay() % 6 !== 0)))
      .catch(() => undefined);
    offlineStatus().then(setOff).catch(() => undefined);
  }, [router]);

  const office = me?.role === "admin";
  const tiles: Tile[] = [
    { id: "jobs", href: "/jobs", icon: "📋", label: "My jobs", sub: "Scheduled to you in ServiceM8 · brief, variations", badge: b?.awaiting ? `${b.awaiting} awaiting approval` : undefined, tone: "sun" },
    { id: "time", href: "/time", icon: "⏱", label: "Timesheet", badge: clockIn ? "Clock in" : undefined },
    { id: "take5", href: "/jobs?form=take5-solar", icon: "✋", label: "Take 5", sub: "Before you start" },
    { id: "tests", href: "/jobs?form=solar-testing", icon: "📈", label: "Test sheets", sub: "Solar & battery" },
    { id: "warranty", href: "/jobs?form=warranty-claim", icon: "🛡", label: "Warranty", sub: "Claim form" },
    { id: "stuck", href: "/jobs?go=stuck", icon: "🆘", label: "I'm stuck", sub: "AI fault finding, then office", badge: b?.stuckReplies ? `${b.stuckReplies} repl${b.stuckReplies === 1 ? "y" : "ies"}` : undefined, tone: "ink" },
    { id: "guides", href: "/guides", icon: "🔎", label: "Fault finder", sub: "Codes, commissioning, brand support" },
    ...(me?.vehicle
      ? [
          { id: "stock", href: "/stock", icon: "🚐", label: "My van", sub: me.vehicle.name, badge: b?.restockOpen ? `${b.restockOpen} 🔔` : undefined },
          { id: "used", href: "/stock/used", icon: "➖", label: "Used stock", sub: "Mark it off" },
        ]
      : me && office
        ? [{ id: "stock", href: "/stock", icon: "🏭", label: "Stock", sub: "No vehicle assigned · view any van or the workshop" }]
        : []),
    ...(me?.vehicle || office ? [{ id: "reminders", href: "/stock/reminders", icon: "🔔", label: "Restock reminders", sub: b?.restockOpen ? "Ran out / low: tap to restock" : "Nothing to restock", badge: b?.restockOpen || undefined }] : []),
    { id: "wholesaler", href: "/stock/wholesaler", icon: "🛒", label: "Heading to the wholesaler?", sub: "What to grab for your next jobs" },
    { id: "find", href: "/stock/find", icon: "📦", label: "Find a part", sub: "Which van has it" },
    { id: "handbook", href: "/handbook", icon: "📖", label: "Handbook" },
    { id: "leave", href: "/time/leave", icon: "🌴", label: "Leave" },
    { id: "offline", href: "/offline", icon: online ? "⬇" : "📴", label: "Offline mode", sub: off?.at ? `Saved ${new Date(off.at).toLocaleString("en-AU", { timeZone: "Australia/Perth", weekday: "short", hour: "numeric", minute: "2-digit" })}` : "Save jobs for no-signal sites" },
  ];
  if (b?.awaiting) tiles.splice(1, 0, { id: "approvals", href: "/approvals", icon: "✍", label: "Awaiting approval", badge: b.awaiting, tone: "white" });
  const officeTiles: Tile[] = [
    { id: "admin", href: "/admin", icon: "🗂", label: "Timesheets & leave" },
    { id: "site", href: "/admin/site", icon: "🧰", label: "Job site office", sub: "Stuck inbox, variation prices", badge: b?.officeOpen ? `${b.officeOpen} stuck` : b?.faqSuggested ? `${b.faqSuggested} FAQ` : undefined },
    { id: "restock", href: "/admin/stock", icon: "🔁", label: "Restock", sub: "Tomorrow's pick list" },
    { id: "pos", href: "/admin/stock/orders", icon: "🧾", label: "Purchase orders" },
    { id: "wclaims", href: "/admin/warranty", icon: "🛠", label: "Warranty claims" },
    { id: "pins", href: "/admin/staff", icon: "🔑", label: "Staff & PINs" },
    { id: "reports", href: "/admin/stock/reports", icon: "📊", label: "Stock reports" },
    { id: "rem-office", href: "/admin/stock/reminders", icon: "🔔", label: "Reminder settings", sub: "Restock pushes: when & who" },
    { id: "kits", href: "/admin/stock/job-kits", icon: "🧰", label: "Job kits", sub: "Wholesaler list per job type" },
    { id: "vehicles", href: "/admin/stock/vans", icon: "🚚", label: "Vehicles & drivers", sub: "Assign vans" },
  ];

  const tile = (t: Tile) => (
    <Link
      key={t.id}
      href={t.href}
      data-testid={`tile-${t.id}`}
      className={`relative min-h-28 p-3 border-2 border-ink flex flex-col justify-between active:translate-y-px ${t.tone === "sun" ? "bg-sun" : t.tone === "ink" ? "bg-ink text-white" : "bg-white"}`}
    >
      <span className="text-3xl leading-none" aria-hidden>{t.icon}</span>
      <span>
        <span className="block font-bold text-lg leading-tight">{t.label}</span>
        {t.sub && <span className={`block text-xs leading-tight mt-0.5 ${t.tone === "ink" ? "text-white/80" : "text-black/60"}`}>{t.sub}</span>}
      </span>
      {t.badge != null && <span className="absolute top-2 right-2 bg-danger text-white text-xs font-bold px-2 py-0.5 rounded-full" data-testid={`badge-${t.id}`}>{t.badge}</span>}
    </Link>
  );

  return (
    <>
      <Header title="HOME" />
      <main className="px-3 py-4 max-w-lg mx-auto pb-16">
        <h1 className="text-2xl font-bold">{me ? `G'day ${me.name.split(" ")[0]}` : "Infinity App"}</h1>
        <p className="text-sm text-muted">What do you need?</p>
        {(b?.restockOpen || 0) > 0 && <div className="mt-3"><PushBanner why="Restock reminders" /></div>}
        <div className="mt-3 grid grid-cols-2 gap-2" data-testid="home-tiles">
          {tiles.map(tile)}
        </div>
        {office && (
          <>
            <h2 className="mt-6 font-bold text-lg">Office</h2>
            <div className="mt-2 grid grid-cols-2 gap-2" data-testid="office-tiles">
              {officeTiles.map(tile)}
            </div>
          </>
        )}
      </main>
    </>
  );
}
