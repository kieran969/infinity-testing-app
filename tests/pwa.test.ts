import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";

describe("installable PWA", () => {
  const manifest = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8"));
  const worker = readFileSync("public/sw.js", "utf8");

  it("names the app and uses the Infinity colours in standalone mode", () => {
    expect(manifest.name).toContain("Infinity Electrical Solar");
    expect(manifest.short_name).toBe("Infinity Test");
    expect(manifest.display).toBe("standalone");
    expect(manifest.background_color).toBe("#121212");
    expect(manifest.theme_color).toBe("#121212");
    expect(manifest.icons.map((icon: { sizes: string }) => icon.sizes)).toEqual(
      expect.arrayContaining(["192x192", "512x512"]),
    );
  });

  it("caches the app shell and leaves API calls to the network", () => {
    expect(worker).toContain('const CACHE = "infinity-shell-v3"');
    expect(worker).toContain("/offline.html");
    expect(worker).toContain('url.pathname.startsWith("/api/")');
  });
});
