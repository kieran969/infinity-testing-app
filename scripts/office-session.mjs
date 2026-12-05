// Shared by the upload scripts: signs in with the office APP_PIN (from the environment, never printed) and returns a cookie.
export async function officeCookie(base) {
  const pin = process.env.APP_PIN;
  if (!pin) throw new Error("APP_PIN is not set in the environment.");
  const res = await fetch(new URL("/api/auth", base), {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "infinity-upload/1" },
    body: JSON.stringify({ pin }),
  });
  if (!res.ok) throw new Error(`Sign-in failed (${res.status}).`);
  const cookie = (res.headers.get("set-cookie") || "").split(";")[0];
  if (!cookie) throw new Error("Sign-in returned no session cookie.");
  return cookie;
}
