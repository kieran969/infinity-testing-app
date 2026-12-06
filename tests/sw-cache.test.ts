import { describe, expect, it } from "vitest";
import { stampServiceWorkerCache } from "../scripts/stamp-sw.mjs";

const source = 'const CACHE = "infinity-shell-v30";\n';

describe("service worker cache stamp", () => {
  it("keeps the live v30 name when no build version is available", () => {
    expect(stampServiceWorkerCache(source, "")).toBe(source);
    expect(stampServiceWorkerCache(source, "   ")).toBe(source);
  });

  it("rewrites the cache name from a build version", () => {
    expect(stampServiceWorkerCache(source, "dfb0fc6")).toBe('const CACHE = "infinity-shell-dfb0fc6";\n');
    expect(stampServiceWorkerCache(source, "1.0.0")).toBe('const CACHE = "infinity-shell-1.0.0";\n');
  });

  it("drops characters that are unsafe in a cache name", () => {
    expect(stampServiceWorkerCache(source, "rel/1 0")).toBe('const CACHE = "infinity-shell-rel10";\n');
  });
});