import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

describe("PIN login accepts typing and pasting", () => {
  const page = readFileSync("app/page.tsx", "utf8");
  it("has a real numeric input with paste support next to the keypad", () => {
    expect(page).toContain('inputMode="numeric"');
    expect(page).toMatch(/autoComplete="(current-password|one-time-code)"/);
    expect(page).toContain("onPaste");
    expect(page).toContain('replace(/\\D/g, "")');
    expect(page).toMatch(/next\.length === 6\) submit\(next\)/);
    expect(page).toContain('"del", "0", "ok"'); // keypad kept
  });
  it("new service worker takes over immediately", () => {
    const sw = readFileSync("public/sw.js", "utf8");
    expect(sw).toMatch(/install[\s\S]{0,80}self\.skipWaiting\(\)/);
    expect(sw).toContain("clients.claim()");
  });
});

describe("office can set a PIN the person chose", async () => {
  const { POST } = await import("@/app/api/admin/staff/[id]/pin/route");
  const { sessionCookie } = await import("@/lib/auth");
  const { OFFICE, accountForPin, setPinOverrides } = await import("@/lib/accounts");
  const { DatabaseSync } = await import("node:sqlite");
  const { TimesheetCore } = await import("@/lib/timesheets/core");
  const { useLocalStore } = await import("@/lib/timesheets/store");
  const db = new DatabaseSync(":memory:");
  const sql = {
    all: (q: string, ...p: unknown[]) => db.prepare(q).all(...(p as never[])) as never,
    run: (q: string, ...p: unknown[]) => {
      if (!p.length && /^\s*CREATE/i.test(q)) { db.exec(q); return { changes: 0 }; }
      return { changes: Number(db.prepare(q).run(...(p as never[])).changes) };
    },
  };
  useLocalStore(new TimesheetCore(sql as never, () => new Date()));
  const call = (id: string, body: unknown) =>
    POST(new Request(`http://x/api/admin/staff/${id}/pin`, { method: "POST", headers: { cookie: `ies_session=${sessionCookie(OFFICE)}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
  it("sets it (not echoed), refuses one already used by someone else, refuses bad format", async () => {
    const ok = await call("kim-admin", { pin: "482913" });
    const okBody = await ok.json();
    if (ok.status !== 200) console.log(okBody);
    expect(ok.status).toBe(200);
    expect(JSON.stringify(okBody)).not.toContain("482913");
    expect(accountForPin("482913")?.id).toBe("kim-admin");
    expect((await call("sam-example", { pin: "482913" })).status).toBe(409);
    expect((await call("sam-example", { pin: "12345" })).status).toBe(422);
    useLocalStore(null);
    setPinOverrides([]);
  });
});
