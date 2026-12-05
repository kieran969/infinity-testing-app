import { describe, expect, it } from "vitest";
import { validateNoteFields } from "@/lib/vision/validate";

const notes = "NMI 8001122334. Inverter: Fronius Primo GEN24 6.0 Plus, single phase.";

describe("validateNoteFields", () => {
  it("keeps a value only when the excerpt is copied from the notes", () => {
    const raw = JSON.stringify({
      fields: [
        { key: "nmi", value: "8001122334", confidence: "high", excerpt: "NMI 8001122334" },
        { key: "inverterSerial", value: "999", confidence: "high", excerpt: "Serial 999" },
        { key: "bad key", value: "1", confidence: "high", excerpt: "NMI 8001122334" },
        { key: "panelQty", value: "15", confidence: "high", excerpt: "" },
      ],
    });
    const fields = validateNoteFields(raw, notes);
    expect(fields).toEqual([
      { key: "nmi", value: "8001122334", confidence: "high", excerpt: "NMI 8001122334" },
    ]);
  });

  it("returns nothing for invalid JSON", () => {
    expect(validateNoteFields("not json", notes)).toEqual([]);
  });
});