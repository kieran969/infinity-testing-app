import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writebackMode } from "@/lib/site/writeback";
import { SiteCore } from "@/lib/site/core";
import { useLocalSite } from "@/lib/site/store";
import { TechCore } from "@/lib/tech/core";
import { useLocalTech } from "@/lib/tech/store";
import type { SqlLike } from "@/lib/timesheets/core";
import { disconnect, finishConnect, oauthStatus, open, seal, smsReady, smsToken, startConnect } from "@/lib/tech/oauth";
import { sendSm8Sms } from "@/lib/tech/sm8";


function sqlite(): SqlLike {
  const db = new DatabaseSync(":memory:");
  return {
    all: (q, ...p) => db.prepare(q).all(...(p as never[])) as never,
    run: (q, ...p) => {
      if (!p.length && /^\s*CREATE/i.test(q)) {
        db.exec(q);
        return { changes: 0 };
      }
      const r = db.prepare(q).run(...(p as never[]));
      return { changes: Number(r.changes) };
    },
  };
}
const ORIGIN = "https://app.example.test";
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
let nowMs = Date.parse("2026-12-06T02:00:00Z");
let core: TechCore;

beforeEach(() => {
  nowMs = Date.parse("2026-12-06T02:00:00Z");
  core = new TechCore(sqlite(), () => new Date(nowMs));
  useLocalTech(core);
  process.env.SERVICEM8_API_KEY = "test-not-real";
  process.env.APP_SESSION_SECRET = "test-session-secret-0123456789";
  process.env.SERVICEM8_OAUTH_CLIENT_ID = "123456";
  process.env.SERVICEM8_OAUTH_CLIENT_SECRET = "client-secret-test";
});
afterEach(() => {
  useLocalTech(null);
  useLocalSite(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
  for (const k of ["SERVICEM8_API_KEY", "APP_SESSION_SECRET", "SERVICEM8_OAUTH_CLIENT_ID", "SERVICEM8_OAUTH_CLIENT_SECRET", "SERVICEM8_ACCESS_TOKEN"]) delete process.env[k];
});

const stateFrom = (url: string) => new URL(url).searchParams.get("state")!;
async function connect(fetchMock = vi.fn()) {
  fetchMock.mockResolvedValue(json({ access_token: "ACCESS-1", refresh_token: "REFRESH-1", expires_in: 3600, scope: "publish_sms" }));
  vi.stubGlobal("fetch", fetchMock);
  const url = await startConnect("kim-admin", ORIGIN);
  return { url, fetchMock, err: await finishConnect("kim-admin", "Kim Admin", new URLSearchParams({ code: "CODE-1", state: stateFrom(url) })) };
}

describe("encryption", () => {
  it("round-trips, is not plaintext, and fails when tampered or keyed differently", async () => {
    const blob = await seal({ access: "SECRET-TOKEN" });
    expect(blob).not.toContain("SECRET-TOKEN");
    expect(await open<{ access: string }>(blob)).toEqual({ access: "SECRET-TOKEN" });
    expect(await open(blob.slice(0, -4) + "AAAA")).toBeNull();
    process.env.APP_SESSION_SECRET = "a-different-secret-entirely-0000";
    expect(await open(blob)).toBeNull();
  });
});

describe("connect flow", () => {
  it("needs the app id and secret first", async () => {
    delete process.env.SERVICEM8_OAUTH_CLIENT_ID;
    await expect(startConnect("kim-admin", ORIGIN)).rejects.toThrow(/isn't set up/);
    expect((await oauthStatus(ORIGIN)).configured).toBe(false);
  });
  it("authorize URL: code flow, publish_sms only, our redirect, single-use state", async () => {
    const u = new URL(await startConnect("kim-admin", ORIGIN));
    expect(u.origin + u.pathname).toBe("https://go.servicem8.com/oauth/authorize");
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ response_type: "code", client_id: "123456", scope: "publish_sms", redirect_uri: `${ORIGIN}/api/sm8/oauth/callback` });
    expect(u.searchParams.get("state")).toMatch(/^[0-9a-f]{48}$/);
  });
  it("exchanges the code, stores tokens encrypted, shows status without secrets", async () => {
    const { err, fetchMock } = await connect();
    expect(err).toBe("");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://go.servicem8.com/oauth/access_token");
    const body = new URLSearchParams(init.body);
    expect(Object.fromEntries(body)).toMatchObject({ grant_type: "authorization_code", code: "CODE-1", redirect_uri: `${ORIGIN}/api/sm8/oauth/callback`, client_id: "123456" });
    const stored = core.kvGet("oauth")!;
    expect(stored).not.toMatch(/ACCESS-1|REFRESH-1/);
    const st = await oauthStatus(ORIGIN);
    expect(st).toMatchObject({ configured: true, connected: true, canSendSms: true, connectedBy: "Kim Admin" });
    expect(JSON.stringify(st)).not.toMatch(/ACCESS-1|REFRESH-1|client-secret/);
    expect(await smsReady()).toBe(true);
  });
  it("rejects a replayed, forged, expired or someone else's state", async () => {
    const { url } = await connect();
    const again = await finishConnect("kim-admin", "Kim", new URLSearchParams({ code: "C", state: stateFrom(url) }));
    expect(again).toMatch(/expired or was already used/);
    expect(await finishConnect("kim-admin", "Kim", new URLSearchParams({ code: "C", state: "0".repeat(48) }))).toMatch(/expired or was already used/);
    expect(await finishConnect("kim-admin", "Kim", new URLSearchParams({ code: "C", state: "nope" }))).toMatch(/invalid/);
    const other = await startConnect("kim-admin", ORIGIN);
    expect(await finishConnect("someone-else", "X", new URLSearchParams({ code: "C", state: stateFrom(other) }))).toMatch(/someone else/);
    const old = await startConnect("kim-admin", ORIGIN);
    nowMs += 11 * 60_000;
    expect(await finishConnect("kim-admin", "Kim", new URLSearchParams({ code: "C", state: stateFrom(old) }))).toMatch(/expired/);
  });
  it("refuses a token without the SMS permission, and a denied consent", async () => {
    const f = vi.fn().mockResolvedValue(json({ access_token: "A", refresh_token: "R", expires_in: 3600, scope: "read_customers" }));
    vi.stubGlobal("fetch", f);
    const url = await startConnect("kim-admin", ORIGIN);
    expect(await finishConnect("kim-admin", "Kim", new URLSearchParams({ code: "C", state: stateFrom(url) }))).toMatch(/publish_sms/);
    expect(await smsReady()).toBe(false);
    expect(await finishConnect("kim-admin", "Kim", new URLSearchParams({ error: "access_denied" }))).toMatch(/not approved/);
  });
  it("disconnect removes the tokens", async () => {
    await connect();
    await disconnect();
    expect(await smsReady()).toBe(false);
    expect(core.kvGet("oauth")).toBeNull();
  });
});

describe("using the token for on-my-way", () => {
  it("no token = dry run, nothing is sent anywhere", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect(await sendSm8Sms("+61491570156", "hi", "job-1")).toMatchObject({ sent: false, dryRun: true });
    expect(f).not.toHaveBeenCalled();
  });
  it("sends with the bearer token to the messaging endpoint, with the job link", async () => {
    await connect();
    const f = vi.fn().mockResolvedValue(json({}));
    vi.stubGlobal("fetch", f);
    const r = await sendSm8Sms("+61491570156", "hi", "job-1");
    expect(r.sent).toBe(true);
    expect(f.mock.calls[0][0]).toBe("https://api.servicem8.com/platform_service_sms");
    expect(f.mock.calls[0][1].headers.Authorization).toBe("Bearer ACCESS-1");
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ to: "+61491570156", message: "hi", regardingJobUUID: "job-1" });
  });
  it("refreshes an expiring token (refresh token rotates) and retries once on 401", async () => {
    await connect();
    nowMs += 56 * 60_000; // inside the 5 min refresh window
    // the DO clock is virtual; the token expiry uses Date.now, so move real time with fake timers
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 56 * 60_000);
    const f = vi.fn().mockResolvedValueOnce(json({ access_token: "ACCESS-2", refresh_token: "REFRESH-2", expires_in: 3600, scope: "publish_sms" }));
    vi.stubGlobal("fetch", f);
    expect(await smsToken()).toBe("ACCESS-2");
    expect(Object.fromEntries(new URLSearchParams(f.mock.calls[0][1].body))).toMatchObject({ grant_type: "refresh_token", refresh_token: "REFRESH-1" });
    expect(await smsToken()).toBe("ACCESS-2"); // cached, no second refresh
    expect(f).toHaveBeenCalledTimes(1);
    // 401 from the SMS endpoint -> force a refresh with the rotated refresh token -> retry
    f.mockReset();
    f.mockResolvedValueOnce(new Response("no", { status: 401 }))
      .mockResolvedValueOnce(json({ access_token: "ACCESS-3", refresh_token: "REFRESH-3", expires_in: 3600, scope: "publish_sms" }))
      .mockResolvedValueOnce(json({}));
    const r = await sendSm8Sms("+61491570156", "hi", "job-1");
    expect(r.sent).toBe(true);
    expect(new URLSearchParams(f.mock.calls[1][1].body).get("refresh_token")).toBe("REFRESH-2");
    expect(f.mock.calls[2][1].headers.Authorization).toBe("Bearer ACCESS-3");
  });
  it("a failed refresh leaves a visible error and turns into a dry run, never a silent send", async () => {
    await connect();
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 58 * 60_000);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ error: "invalid_grant" }, 400)));
    expect(await sendSm8Sms("+61491570156", "hi", "job-1")).toMatchObject({ sent: false, dryRun: true });
    expect((await oauthStatus(ORIGIN)).lastError).toMatch(/Refresh failed/);
  });
  it("a network error says it may have sent (check the diary)", async () => {
    await connect();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("boom")));
    await expect(sendSm8Sms("+61491570156", "hi", "job-1")).rejects.toThrow(/may or may not/);
  });
  it("the OAuth token is never used for ordinary ServiceM8 calls (those stay on the API key)", async () => {
    await connect();
    const f = vi.fn().mockResolvedValue(json([]));
    vi.stubGlobal("fetch", f);
    const { getRecord } = await import("@/lib/tech/sm8");
    await getRecord("job", "job-1").catch(() => undefined);
    const headers = JSON.stringify(f.mock.calls[0]?.[1]?.headers || {});
    expect(headers).toContain("test-not-real");
    expect(headers).not.toContain("ACCESS-1");
  });
});

describe("site write-back switch", () => {
  const sqliteSite = () => new SiteCore(sqlite(), () => new Date(nowMs));
  it('"*" means every job; a list means only those; off or empty means dry run', async () => {
    const site = sqliteSite();
    useLocalSite(site);
    site.saveSettings({ liveWriteback: true, liveJobs: ["4352"] });
    expect(await writebackMode("4352")).toBe("live");
    expect(await writebackMode("9999")).toBe("dry-run");
    site.saveSettings({ liveJobs: ["*"] });
    expect(await writebackMode("9999")).toBe("live");
    site.saveSettings({ liveWriteback: false });
    expect(await writebackMode("9999")).toBe("dry-run");
  });
});

