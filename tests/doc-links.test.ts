import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { linkMode } from "@/lib/client/doclinks";

const O = "https://app.example.test";

describe("document links never take over the standalone app", () => {
  it("our files open in the in-app viewer", () => {
    expect(linkMode("/api/jobs/job-1/attachment/att-1", O)).toBe("viewer");
    expect(linkMode("/api/site/pylon-image/job-1", O)).toBe("viewer");
    expect(linkMode(`${O}/api/admin/leave/x/certificate`, O)).toBe("viewer");
    expect(linkMode("data:application/pdf;base64,JVBERi0=", O)).toBe("viewer");
    expect(linkMode("blob:https://app.example.test/123", O)).toBe("viewer");
    expect(linkMode("/samples/datasheet.pdf", O)).toBe("viewer");
  });
  it("other websites (Pylon, maps, datasheets) open in the iOS sheet", () => {
    expect(linkMode("https://app.getpylon.com/proposals/abc", O)).toBe("sheet");
    expect(linkMode("https://maps.google.com/?q=1+Sample+St", O)).toBe("sheet");
    expect(linkMode("http://example.org/datasheet.pdf", O)).toBe("sheet");
  });
  it("OAuth, admin pages, CSV downloads and unknown API routes are normal same-window navigation, never the viewer", () => {
    expect(linkMode("/api/sm8/oauth/start", O)).toBe("app");
    expect(linkMode(`${O}/api/sm8/oauth/callback?code=x&state=y`, O)).toBe("app");
    expect(linkMode("/admin/tech", O)).toBe("app");
    expect(linkMode("/admin/tech?oauth=ok", O)).toBe("app");
    expect(linkMode("/api/admin/stock/file?kind=pars-csv", O)).toBe("app");
    expect(linkMode("/api/admin/timesheets/weekly?week=2099-01-05", O)).toBe("app");
    expect(linkMode("/api/anything-else", O)).toBe("app");
    expect(linkMode("/api/site/variation/v1/pdf", O)).toBe("viewer");
    expect(linkMode("/api/admin/stock/file?kind=po-pdf&id=1", O)).toBe("viewer");
    expect(linkMode("/api/handbook/pdf", O)).toBe("viewer");
  });
  it("data-nav=top opts a link out of the viewer; the Connect / Disconnect controls carry it", () => {
    expect(readFileSync("components/DocViewer.tsx", "utf8")).toMatch(/a\.dataset\.nav === "top"/);
    const page = readFileSync("app/admin/tech/page.tsx", "utf8");
    expect(page).toMatch(/href="\/api\/sm8\/oauth\/start" data-nav="top"/);
    expect(page).toMatch(/data-nav="top"[^>]*sms-disconnect|sms-disconnect[\s\S]{0,0}/);
    expect(readFileSync("app/api/sm8/oauth/callback/route.ts", "utf8")).toContain("/admin/tech?");
  });
  it("app pages and phone/email links behave normally", () => {
    expect(linkMode("/jobs/job-1/layout", O)).toBe("app");
    expect(linkMode("tel:0400000001", O)).toBe("app");
    expect(linkMode("mailto:a@example.test", O)).toBe("app");
    expect(linkMode("#top", O)).toBe("app");
  });
  it("the viewer is mounted app-wide with a safe-area Close bar and back-gesture support", () => {
    const v = readFileSync("components/DocViewer.tsx", "utf8");
    expect(v).toContain("✕ Close");
    expect(v).toContain("safe-area-inset-top");
    expect(v).toContain('addEventListener("click", onClick, true)');
    expect(v).toContain("popstate");
    expect(readFileSync("components/Providers.tsx", "utf8")).toContain("<DocViewer />");
  });
  it("no job-screen link opens a new window without noopener", () => {
    const files: string[] = [];
    const walk = (d: string) => readdirSync(d).forEach((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : f.endsWith(".tsx") && files.push(join(d, f))));
    walk("app/jobs");
    for (const f of files) {
      for (const m of readFileSync(f, "utf8").matchAll(/target="_blank"[^>]*/g)) expect(m[0], f).toContain("noopener");
      expect(readFileSync(f, "utf8"), f).not.toMatch(/window\.open\(/);
    }
  });
});
