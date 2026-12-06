import { readEnv } from "@/lib/env";
import { serviceMode } from "@/lib/mode";
import { tech } from "./store";

/**
 * ServiceM8 OAuth (Public Application, kept unlisted) - used ONLY to send the on-my-way SMS, because ServiceM8's
 * Messaging API refuses API keys. Everything else keeps using SERVICEM8_API_KEY.
 * Tokens live in the Durable Object, encrypted with AES-GCM (key derived from a server secret); they are never
 * returned to a browser, logged or put in the repo. Access tokens last 1 h and are refreshed on use (refresh tokens rotate).
 */
export const OAUTH_AUTHORIZE = "https://go.servicem8.com/oauth/authorize";
export const OAUTH_TOKEN = "https://go.servicem8.com/oauth/access_token";
export const OAUTH_SCOPE = "publish_sms";
const REFRESH_EARLY_MS = 5 * 60_000;

type Stored = { access: string; refresh: string; expiresAt: number; scope: string };
export type OauthMeta = { connectedAt: string; connectedBy: string; scope: string; lastRefreshAt: string; lastError: string; lastErrorAt: string };
export type OauthStatus = {
  configured: boolean; // client id + secret are set
  connected: boolean;
  canSendSms: boolean;
  scope: string;
  connectedAt: string;
  connectedBy: string;
  expiresInMin: number | null;
  lastError: string;
  redirectUri: string;
};

export const oauthConfigured = () => !!(readEnv("SERVICEM8_OAUTH_CLIENT_ID") && readEnv("SERVICEM8_OAUTH_CLIENT_SECRET"));
export const redirectUriFor = (origin: string) => `${origin.replace(/\/$/, "")}/api/sm8/oauth/callback`;

// ---------- encryption ----------

function keyMaterial(): string {
  const k = readEnv("SERVICEM8_OAUTH_TOKEN_KEY") || readEnv("APP_SESSION_SECRET");
  if (k) return k;
  if (serviceMode() === "mock") return "dev-only-mock-oauth-key";
  throw new Error("APP_SESSION_SECRET is required to store the ServiceM8 text connection.");
}
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function aesKey(): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`infinity-sm8-oauth-v1|${keyMaterial()}`));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
export async function seal(value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(), new TextEncoder().encode(JSON.stringify(value))));
  return `v1.${b64(iv)}.${b64(ct)}`;
}
export async function open<T>(blob: string): Promise<T | null> {
  try {
    const [v, iv, ct] = blob.split(".");
    if (v !== "v1") return null;
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await aesKey(), unb64(ct)))) as T;
  } catch {
    return null;
  }
}

// ---------- storage ----------

async function load(): Promise<Stored | null> {
  const raw = await tech("kvGet", "oauth");
  return raw ? open<Stored>(raw) : null;
}
async function meta(): Promise<OauthMeta> {
  const raw = await tech("kvGet", "oauth_meta");
  const blank: OauthMeta = { connectedAt: "", connectedBy: "", scope: "", lastRefreshAt: "", lastError: "", lastErrorAt: "" };
  try {
    return raw ? { ...blank, ...(JSON.parse(raw) as Partial<OauthMeta>) } : blank;
  } catch {
    return blank;
  }
}
async function patchMeta(p: Partial<OauthMeta>): Promise<void> {
  await tech("kvSet", "oauth_meta", JSON.stringify({ ...(await meta()), ...p }));
}

type TokenReply = { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string };

async function tokenCall(params: Record<string, string>): Promise<TokenReply & { status: number }> {
  const res = await fetch(OAUTH_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: readEnv("SERVICEM8_OAUTH_CLIENT_ID") || "", client_secret: readEnv("SERVICEM8_OAUTH_CLIENT_SECRET") || "", ...params }).toString(),
  });
  const body = (await res.json().catch(() => ({}))) as TokenReply;
  return { ...body, status: res.status };
}

// ---------- connect flow ----------

/** Office clicks Connect: returns the ServiceM8 consent URL with a single-use CSRF state tied to this admin and redirect URI. */
export async function startConnect(adminId: string, origin: string): Promise<string> {
  if (!oauthConfigured()) throw Object.assign(new Error("ServiceM8 OAuth isn't set up yet: the app id and secret (SERVICEM8_OAUTH_CLIENT_ID / SERVICEM8_OAUTH_CLIENT_SECRET) haven't been added."), { status: 409 });
  const nonce = [...crypto.getRandomValues(new Uint8Array(24))].map((x) => x.toString(16).padStart(2, "0")).join("");
  const redirect = redirectUriFor(origin);
  await tech("oauthStateNew", nonce, JSON.stringify({ adminId, redirect }));
  const u = new URL(OAUTH_AUTHORIZE);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", readEnv("SERVICEM8_OAUTH_CLIENT_ID") || "");
  u.searchParams.set("scope", OAUTH_SCOPE);
  u.searchParams.set("redirect_uri", redirect);
  u.searchParams.set("state", nonce);
  return u.toString();
}

/** ServiceM8 sent the user back: check the state, swap the code for tokens, store them encrypted. Returns an error text or "". */
export async function finishConnect(adminId: string, adminName: string, q: URLSearchParams): Promise<string> {
  if (q.get("error")) return q.get("error") === "access_denied" ? "Access was not approved in ServiceM8." : `ServiceM8 said: ${String(q.get("error")).slice(0, 80)}`;
  const state = q.get("state") || "";
  const code = q.get("code") || "";
  if (!/^[0-9a-f]{48}$/.test(state) || !code) return "That connection link is invalid. Start again from Tech tools.";
  const raw = await tech("oauthStateTake", state);
  if (!raw) return "That connection link expired or was already used. Start again from Tech tools.";
  const data = JSON.parse(raw) as { adminId: string; redirect: string };
  if (data.adminId !== adminId) return "That connection was started by someone else. Start again from Tech tools.";
  const r = await tokenCall({ grant_type: "authorization_code", code, redirect_uri: data.redirect });
  if (!r.access_token || !r.refresh_token) {
    await patchMeta({ lastError: `Connect failed (${r.status}${r.error ? ` ${String(r.error).slice(0, 40)}` : ""})`, lastErrorAt: new Date().toISOString() });
    return `ServiceM8 wouldn't give a token (${r.status}${r.error ? `: ${String(r.error).slice(0, 60)}` : ""}). Check the app id and secret.`;
  }
  const scope = r.scope || OAUTH_SCOPE;
  if (!scope.split(/[\s,]+/).includes("publish_sms")) return "ServiceM8 connected but did not grant permission to send texts (publish_sms). Start again and approve it.";
  await tech("kvSet", "oauth", await seal({ access: r.access_token, refresh: r.refresh_token, expiresAt: Date.now() + (r.expires_in || 3600) * 1000, scope } satisfies Stored));
  const now = new Date().toISOString();
  await patchMeta({ connectedAt: now, connectedBy: adminName, scope, lastRefreshAt: now, lastError: "", lastErrorAt: "" });
  return "";
}

export async function disconnect(): Promise<void> {
  await tech("kvDel", "oauth");
  await patchMeta({ connectedAt: "", connectedBy: "", scope: "", lastError: "", lastErrorAt: "" });
}

// ---------- using the token ----------

/** A valid access token for the SMS call (refreshing if it's about to expire), or null if not connected / can't refresh. */
export async function smsToken(forceRefresh = false): Promise<string | null> {
  if (serviceMode() === "mock") return null;
  let t = await load();
  if (!t) return null;
  if (!forceRefresh && t.expiresAt - Date.now() > REFRESH_EARLY_MS) return t.access;
  if (!oauthConfigured()) return null;
  const r = await tokenCall({ grant_type: "refresh_token", refresh_token: t.refresh });
  if (!r.access_token) {
    // Refresh tokens rotate: if another request refreshed meanwhile, use theirs.
    const again = await load();
    if (again && again.refresh !== t.refresh && again.expiresAt - Date.now() > 60_000) return again.access;
    await patchMeta({ lastError: `Refresh failed (${r.status}${r.error ? ` ${String(r.error).slice(0, 40)}` : ""}). Reconnect ServiceM8 for texts.`, lastErrorAt: new Date().toISOString() });
    return null;
  }
  t = { access: r.access_token, refresh: r.refresh_token || t.refresh, expiresAt: Date.now() + (r.expires_in || 3600) * 1000, scope: r.scope || t.scope };
  await tech("kvSet", "oauth", await seal(t));
  await patchMeta({ lastRefreshAt: new Date().toISOString(), lastError: "", lastErrorAt: "" });
  return t.access;
}

/** Whether on-my-way can really send right now (connected with the SMS permission). Mock mode: always (to the in-memory log). */
export async function smsReady(): Promise<boolean> {
  if (serviceMode() === "mock") return true;
  const t = await load();
  return !!t && t.scope.split(/[\s,]+/).includes("publish_sms");
}

export async function oauthStatus(origin: string): Promise<OauthStatus> {
  const t = await load();
  const m = await meta();
  return {
    configured: oauthConfigured(),
    connected: !!t,
    canSendSms: !!t && t.scope.split(/[\s,]+/).includes("publish_sms"),
    scope: t?.scope || "",
    connectedAt: m.connectedAt,
    connectedBy: m.connectedBy,
    expiresInMin: t ? Math.round((t.expiresAt - Date.now()) / 60000) : null,
    lastError: m.lastError,
    redirectUri: redirectUriFor(origin),
  };
}
