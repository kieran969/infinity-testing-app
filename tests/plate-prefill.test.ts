import { afterEach, describe, expect, it, vi } from "vitest";
import { applyDerived, deriveValues, dynamicLimits, limitText, limitWarning } from "@/lib/sheets/derive";
import { datasheetValues, findEquipment } from "@/lib/equipment/library";
import { applyDatasheet, enrichValues, mergeScanFields, reconcileScan } from "@/lib/sheets/merge";
import { cleanValue, extractPlate, pickEquipmentDocs, scanDocuments, scanPhotos, type ScanField } from "@/lib/vision/scan";
import { fieldWarning } from "@/lib/sheets/validate";
import { newestPhotos } from "@/lib/client/job-scan";
import type { FieldValue } from "@/lib/sheets/types";

const typed = (value: string): FieldValue => ({ value, confirmed: true });

/** Job 4324 equipment: 19 × JA Solar JAM54D40-475/LR, KSTAR E10KT-D22, 4 × KSTAR BP48100PF1A-G2. */
function job4324(): Record<string, FieldValue> {
  const base: Record<string, FieldValue | undefined> = {
    panelMake: { value: "JA Solar", confirmed: false, source: { kind: "document", label: "From ServiceM8 document", confidence: "medium", filledValue: "JA Solar" } },
    panelModel: { value: "JAM54D40-475/LR", confirmed: false, source: { kind: "document", label: "From ServiceM8 document", confidence: "medium", filledValue: "JAM54D40-475/LR" } },
    panelQty: { value: "19", confirmed: false, source: { kind: "document", label: "From ServiceM8 document", confidence: "medium", filledValue: "19" } },
    inverterMake: { value: "KSTAR", confirmed: false },
    inverterModel: { value: "E10KT-D22", confirmed: false },
    batteryMake: { value: "KSTAR", confirmed: false },
    batteryModel: { value: "BP48100PF1A-G2", confirmed: false },
    batteryModuleCount: { value: "4", confirmed: false },
  };
  return enrichValues(base).values as Record<string, FieldValue>;
}

describe("equipment library", () => {
  it("matches models loosely and scales battery values by module count", () => {
    expect(findEquipment("panel", "JA Solar JAM54D40 475 LR")?.model).toBe("JAM54D40-475/LR");
    expect(findEquipment("inverter", "KSTAR E10KT-D22")?.model).toBe("E10KT-D22");
    expect(findEquipment("panel", "ab")).toBeNull();
    const four = Object.fromEntries(datasheetValues("battery", "BP48100PF1A-G2", 4).map((d) => [d.key, d.value]));
    expect(four.batteryKwh).toBe("20.48");
    expect(four.batteryMaxChargeA).toBe("240");
    const unknown = Object.fromEntries(datasheetValues("battery", "BP48100PF1A-G2").map((d) => [d.key, d.value]));
    expect(unknown.batteryKwh).toBeUndefined();
    expect(unknown.batteryMaxChargeA).toBeUndefined();
  });
});

describe("derived test values", () => {
  it("fills plate ratings and array calculations for job 4324 without inventing readings", () => {
    const v = job4324();
    expect(v.panelVoc.value).toBe("40.55");
    expect(v.panelVoc.source?.kind).toBe("datasheet");
    expect(v.inverterMaxDcV.value).toBe("1000");
    expect(v.batteryKwh.value).toBe("20.48");
    expect(v.arrayKwp.value).toBe("9.025");
    expect(v.arrayKwp.source?.label).toBe("Calculated from data plate");
    expect(v.dcAcRatio.value).toBe("0.9");
    expect(v.stringIscMax.value).toBe("18.34");
    // No string layout yet: no per-string expectations and no measured values.
    expect(v["s1.vocExpected"]).toBeUndefined();
    expect(v["s1.vocMeasured"]).toBeUndefined();
    expect(v.batteryDcVoltageMeasured).toBeUndefined();
  });

  it("calculates expected string Voc and the Perth cold Voc once modules per string are known", () => {
    const v = applyDerived({ ...job4324(), stringCount: typed("2"), stringLayout: typed("10+9") }).values;
    expect(v["s1.vocExpected"]?.value).toBe("405.5");
    expect(v["s2.vocExpected"]?.value).toBe("364.9");
    expect(v.vocColdMax?.value).toBe("430.8");
    expect(v.vocColdOk?.value).toBe("pass");
    expect(v.vocColdOk?.confirmed).toBe(false);
    expect(limitText(dynamicLimits("s1.vocMeasured", v), "V")).toBe("Expected 405.5 V ±5%");
    expect(limitWarning(dynamicLimits("s1.vocMeasured", v), "380", "V")).toMatch(/Out of range/);
    expect(limitWarning(dynamicLimits("s1.vocMeasured", v), "400", "V")).toBeNull();
    expect(limitWarning(dynamicLimits("s1.iscMeasured", v), "19", "A")).toMatch(/1.25 × plate Isc/);
  });

  it("never overwrites typed values and refreshes its own calculations", () => {
    const v1 = applyDerived({ ...job4324(), arrayKwp: typed("9.1") }).values;
    expect(v1.arrayKwp?.value).toBe("9.1");
    const v2 = applyDerived({ ...job4324(), panelQty: typed("20") }).values;
    expect(v2.arrayKwp?.value).toBe("9.5");
    const cleared = applyDerived({ ...v2, panelQty: { value: "" } }).values;
    expect(cleared.arrayKwp).toBeUndefined();
  });

  it("checks battery voltage readings against the battery window", () => {
    const v = job4324();
    expect(fieldWarning({ id: "batteryDcVoltageMeasured", label: "Battery V", type: "number", unit: "V" } as never, "batteryDcVoltageMeasured", "60", v)).toMatch(/battery maximum/);
    expect(fieldWarning({ id: "batteryDcVoltageMeasured", label: "Battery V", type: "number", unit: "V" } as never, "batteryDcVoltageMeasured", "52", v)).toBeNull();
  });

  it("derives nothing from an empty sheet", () => {
    expect(deriveValues({})).toEqual({});
  });
});

describe("merging ServiceM8 scan results", () => {
  const photo = (key: string, value: string): ScanField => ({ key, value, confidence: "high", excerpt: value, kind: "photo", plateSlot: "inverter", attachmentId: "att-1" });
  const doc = (key: string, value: string): ScanField => ({ key, value, confidence: "medium", excerpt: value, kind: "document", documentName: "Invoice" });

  it("fills empty fields with the photo source and thumbnail", () => {
    const { values } = mergeScanFields({}, [photo("inverterSerial", "ABC123")]);
    expect(values.inverterSerial?.value).toBe("ABC123");
    expect(values.inverterSerial?.source?.label).toMatch(/From ServiceM8 photo/);
    expect(values.inverterSerial?.source?.attachmentId).toBe("att-1");
  });

  it("never replaces what the tech typed or confirmed", () => {
    const { values, changed } = mergeScanFields({ inverterSerial: typed("TYPED") }, [photo("inverterSerial", "ABC123")]);
    expect(values.inverterSerial?.value).toBe("TYPED");
    expect(changed).toEqual([]);
    const edited = mergeScanFields(
      { inverterKw: { value: "8", confirmed: false, source: { kind: "datasheet", label: "x", confidence: "medium", filledValue: "10" } } },
      [photo("inverterKw", "10")],
    ).values;
    expect(edited.inverterKw?.value).toBe("8");
  });

  it("ignores job documents that describe different equipment from the plates", () => {
    const photos = [photo("inverterMake", "Solis"), photo("inverterModel", "S5-GR1P5K")];
    const other = reconcileScan(photos, [doc("inverterMake", "Fronius"), doc("inverterModel", "GEN24 Plus 10.0"), doc("panelQty", "19")]);
    expect(other.fields).toHaveLength(2);
    expect(other.conflict).toMatch(/different equipment/);
    const same = reconcileScan(photos, [doc("inverterModel", "Solis S5-GR1P5K"), doc("panelQty", "19")]);
    expect(same.fields).toHaveLength(4);
    expect(same.conflict).toBe("");
  });

  it("lets a plate photo beat a document and a document beat a datasheet", () => {
    const fromDoc = mergeScanFields({}, [doc("inverterKw", "10")]).values;
    expect(mergeScanFields(fromDoc, [photo("inverterKw", "9.9")]).values.inverterKw?.value).toBe("9.9");
    const sheet = applyDatasheet({ inverterModel: typed("E10KT-D22") }).values;
    expect(sheet.inverterKw?.source?.kind).toBe("datasheet");
    expect(mergeScanFields(sheet, [doc("inverterKw", "10.5")]).values.inverterKw?.value).toBe("10.5");
    const pv = mergeScanFields({}, [photo("panelVoc", "40.6")]).values;
    expect(applyDatasheet({ ...pv, panelModel: typed("JAM54D40-475/LR") }).values.panelVoc?.value).toBe("40.6");
  });
});

describe("photo and document scanning (mocked OpenAI)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function reply(content: unknown) {
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status: 200 });
  }

  it("classifies at low detail, then reads only the plate photos at high detail", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const calls: { detail: string[] }[] = [];
    const fake = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      const parts = body.messages[0].content as { type: string; image_url?: { detail: string }; text?: string }[];
      calls.push({ detail: parts.filter((p) => p.image_url).map((p) => p.image_url!.detail) });
      expect(parts[1]).toEqual({ type: "text", text: "Photo 0" });
      if (parts[0].text?.startsWith("You sort photos")) {
        return reply({ photos: [{ i: 0, plate: false, kind: "inverter" }, { i: 1, plate: true, kind: "inverter", legible: true }, { i: 2, plate: true, kind: "panel", legible: false }] });
      }
      return reply({ fields: [{ key: "inverterModel", value: "E10KT-D22", confidence: "high", image: 0 }, { key: "inverterMaxDcV", value: "1000V" }, { key: "batteryKwh", value: "5" }] });
    });
    const img = "data:image/jpeg;base64,AAAA";
    const out = await scanPhotos(
      [
        { attachmentId: "a0", dataUrl: img },
        { attachmentId: "a1", dataUrl: img },
        { attachmentId: "a2", dataUrl: img },
        { attachmentId: "a3", dataUrl: "data:image/avif;base64,AAAA" },
      ],
      fake as unknown as typeof fetch,
    );
    expect(out.skipped).toBe(1);
    expect(calls[0].detail).toEqual(["low", "low", "low"]);
    expect(calls).toHaveLength(3); // classify + two parallel reads of the inverter plate; the illegible panel photo is not read
    expect(calls[1].detail).toEqual(["high"]);
    expect(out.fields.map((f) => [f.key, f.value, f.attachmentId])).toEqual([
      ["inverterModel", "E10KT-D22", "a1"],
      ["inverterMaxDcV", "1000", "a1"],
    ]);
  });

  it("marks values the two plate reads disagree on as low confidence", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    let n = 0;
    const fake = vi.fn(async () => {
      n += 1;
      return reply({ fields: { inverterModel: { value: n === 1 ? "S5-GR1P5K" : "SS-GR1P5K", excerpt: "Model: S5-GR1P5K SS-GR1P5K" }, inverterMaxDcV: { value: "600" }, ...(n === 1 ? { inverterMaxIscA: { value: "22" } } : {}) } });
    });
    const fields = await extractPlate("inverter", [{ attachmentId: "a1", dataUrl: "data:image/jpeg;base64,AAAA" }], fake as unknown as typeof fetch);
    const by = Object.fromEntries(fields.map((f) => [f.key, f]));
    expect(by.inverterModel.confidence).toBe("low");
    expect(by.inverterModel.excerpt).toMatch(/S5-GR1P5K or SS-GR1P5K/);
    expect(by.inverterMaxDcV.confidence).toBe("high");
    expect(by.inverterMaxIscA.confidence).toBe("medium");
  });

  it("maps document equipment to sheet fields", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const fake = vi.fn(async () =>
      reply({
        equipment: [
          { kind: "panel", make: "JA Solar", model: "JAM54D40-475/LR", qty: 19, ratingKw: 0.475, quote: "19 x JA Solar JAM54D40-475/LR 475W", document: "Invoice.pdf" },
          { kind: "inverter", make: "KSTAR", model: "E10KT-D22", qty: 1, ratingKw: 10, phases: "3", quote: "KSTAR E10KT-D22 10kW three phase" },
          { kind: "battery", make: "KSTAR", model: "BP48100PF1A-G2", qty: 4, ratingKwh: 5.12, quote: "4 x KSTAR BP48100PF1A-G2" },
          { kind: "inverter", make: "Fronius", model: "Primo 6.0-1", qty: 1, quote: "Solar installation" },
        ],
        exportLimitKw: 1.5,
        exportQuote: "Approved export limit 1.5 kW",
      }),
    );
    const out = await scanDocuments([{ attachmentId: "d1", name: "Invoice.pdf", base64: "JVBERi0=" }], fake as unknown as typeof fetch);
    const m = Object.fromEntries(out.fields.map((f) => [f.key, f.value]));
    expect(m).toMatchObject({ panelQty: "19", panelWp: "475", inverterKw: "10", inverterPhases: "3", batteryModuleCount: "4", batteryKwh: "20.48", exportApprovedKw: "1.5" });
    expect(out.equipment.map((e) => e.model)).not.toContain("Primo 6.0-1"); // no evidence in its quote
    expect(out.fields[0].documentName).toBe("Invoice.pdf");
  });

  it("picks equipment documents and skips bills", () => {
    const picked = pickEquipmentDocs([{ name: "SynergyBill.pdf" }, { name: "Signed Proposal.pdf" }, { name: "Invoice 4324.pdf" }, { name: "Prelim 4324.pdf" }]);
    expect(picked.map((p) => p.name)).toEqual(["Invoice 4324.pdf", "Prelim 4324.pdf", "Signed Proposal.pdf"]);
  });

  it("cleans numbers and phases", () => {
    expect(cleanValue("inverterMaxDcV", "1,000 V")).toBe("1000");
    expect(cleanValue("panelVoc", "40,55")).toBe("40.55");
    expect(cleanValue("inverterMaxIscA", "d.c. 2×16.5A")).toBe("16.5");
    expect(cleanValue("inverterMaxInputA", "2x11A")).toBe("11");
    expect(cleanValue("panelVocTempCoeff", "−0.25 %/°C")).toBe("-0.25");
    expect(cleanValue("inverterPhases", "Three phase")).toBe("3");
    expect(cleanValue("inverterSerial", " AB12 ")).toBe("AB12");
  });

  it("scans the 20 newest images, AVIF included", () => {
    const atts = Array.from({ length: 30 }, (_, i) => ({ uuid: `u${i}`, name: `p${i}.avif`, kind: "image" as const, timestamp: `2026-11-${String(i + 1).padStart(2, "0")}` }));
    const picked = newestPhotos([...atts, { uuid: "pdf", name: "x.pdf", kind: "pdf" as const }]);
    expect(picked).toHaveLength(20);
    expect(picked[0].uuid).toBe("u29");
  });
});
