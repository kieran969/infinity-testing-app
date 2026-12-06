/**
 * Rewrites the service-worker cache name in a built sw.js.
 * The committed file stays infinity-shell-v31 so it matches the live worker.
 * `vite build` stamps dist/client/sw.js with a version so the next deploy
 * busts the shell cache without a hand edit.
 */
import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export function stampServiceWorkerCache(source, version) {
  const safe = String(version || "")
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, "");
  if (!safe) return source;
  return source.replace(/infinity-shell-[A-Za-z0-9._-]+/, `infinity-shell-${safe}`);
}

export function resolveSwVersion() {
  if (process.env.INFINITY_SW_VERSION) return process.env.INFINITY_SW_VERSION;
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

export function stampBuiltServiceWorker(file = "dist/client/sw.js", version = resolveSwVersion()) {
  if (!version || !existsSync(file)) return false;
  const source = readFileSync(file, "utf8");
  writeFileSync(file, stampServiceWorkerCache(source, version));
  return true;
}

if (process.argv[1] && process.argv[1].endsWith("stamp-sw.mjs")) {
  const wrote = stampBuiltServiceWorker();
  if (wrote) console.log("Stamped", "dist/client/sw.js", "cache", `infinity-shell-${resolveSwVersion()}`);
}
