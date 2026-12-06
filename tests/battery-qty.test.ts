import { describe, expect, it } from "vitest";
import { batteryTotal, findPrelim, installedCapacity, inverterTotal, mismatches, pvTotal } from "@/lib/site/prelim";

// Made-up proposal / description text in the formats seen on real jobs (no real data).
const DESC = `Description of works: install new 7.48KW+10+20.5KWh Brand
Panel qty & spec:17 × 440W Brand PANEL-440
Inverter brand & Spec:1 × BRAND INV-10K (AS4777-2 2020)
Battery brand & Spec:4 × BRAND BAT-512 · 5.12kWh
Battery module qty:4`;
const PROPOSAL = `WITH 20.48kWh BATTERY STORAGE
Your custom design        Battery size          System efficiency
20.48 kWh (20.04 kWh usable)        87%
Solar panel
17 × 440W Brand PANEL
Inverter
1 × BRAND INV-10K (AS4777-2 2020) · 10000W
Battery storage
4 × BRAND BAT-512 · 5.12kWh`;
const APPROVAL = `Embedded Generation Application: Preliminary Approval
EGA tracking code: EG-2099000000999
Energy Source: PV kW 7.480
Total inverter kVA: 10.000
New : Brand : BAT-512 : external : 20.040kWh : Quantity 1
System is always to be configured to limit total export to maximum 5.0 kW.`;

describe("battery total = module quantity × module size", () => {
  it("reads the formats: '4 × … · 5.12kWh', 'module qty: 4', 'Qty 4', '4 modules', a stated total with usable", () => {
    expect(batteryTotal(DESC)).toMatchObject({ kwh: 20.48, unsure: false });
    expect(batteryTotal(PROPOSAL)).toMatchObject({ kwh: 20.48, usable: 20.04, unsure: false });
    expect(batteryTotal("Battery: BRAND HV tower 5.12 kWh per module\nQty 3 modules")).toMatchObject({ kwh: 15.36 });
    expect(batteryTotal("Battery: BRAND STACK 2.56kWh module, 4 modules")).toMatchObject({ kwh: 10.24 });
    expect(batteryTotal("Battery: Brand 13.5 kWh")).toMatchObject({ kwh: 13.5, unsure: false });
    expect(batteryTotal("Battery storage: 2 x BRAND B-10 10kWh")).toMatchObject({ kwh: 20 });
    expect(batteryTotal("Total battery storage 32 kWh")).toMatchObject({ kwh: 32 });
    expect(batteryTotal("Battery: BRAND tower module 5.12kWh")).toMatchObject({ unsure: true });
    expect(batteryTotal("No battery on this job")).toMatchObject({ kwh: null, unsure: false });
  });
  it("PV = panel count × W; inverter = qty × W or the stated kW", () => {
    expect(pvTotal(DESC)).toBe(7.48);
    expect(pvTotal("Solar 6.6 kW DC")).toBe(6.6);
    expect(inverterTotal(PROPOSAL)).toBe(10);
    expect(inverterTotal("Inverter: Brand X 5 kW")).toBe(5);
    expect(inverterTotal("latest all in one Hybrid 10KW Inverter")).toBe(10);
    expect(inverterTotal("Inverter\n2 × BRAND MICRO · 5000W")).toBe(10);
  });
});

describe("approval check only flags an installed system that EXCEEDS the approval beyond tolerance", () => {
  const docs = [{ text: APPROVAL, source: "approval: Prelim.pdf", kind: "prelim" as const }];
  it("4 × 5.12 kWh (20.48 nominal / 20.04 usable) against a 20.04 kWh approval → no mismatch", () => {
    const p = findPrelim(docs, [], [{ text: PROPOSAL, source: "proposal: Signed Proposal.pdf" }, { text: DESC, source: "job description" }])!;
    expect(p.batteryKwh).toBe(20.04);
    expect(p.installed).toMatchObject({ batteryKwh: 20.48, batteryUsableKwh: 20.04, inverterKw: 10, pvKw: 7.48 });
    expect(p.mismatches).toEqual([]);
    expect(p.notes).toEqual([]);
    // description alone (no usable figure): 20.48 is within 1 kWh / 10%
    expect(findPrelim(docs, [], [{ text: DESC, source: "job description" }])!.mismatches).toEqual([]);
  });
  it("smaller than approved is fine; bigger beyond tolerance is flagged with the working shown", () => {
    const inst = installedCapacity([{ text: "Battery storage\n6 × BRAND BAT-512 · 5.12kWh", source: "proposal" }]);
    expect(mismatches({ inverterKw: null, batteryKwh: 20.04 }, inst)).toEqual(["Battery: approval says 20.04 kWh but the proposal says 6 × 5.12 kWh = 30.72 kWh."]);
    const small = installedCapacity([{ text: "Battery storage\n2 × BRAND BAT-512 · 5.12kWh", source: "proposal" }]);
    expect(mismatches({ inverterKw: null, batteryKwh: 20.04 }, small)).toEqual([]);
    expect(mismatches({ inverterKw: null, batteryKwh: 10 }, { inverterKw: null, batteryKwh: 10.9, source: "proposal" })).toEqual([]);
    expect(mismatches({ inverterKw: null, batteryKwh: 10, pvKw: 6.6 }, { inverterKw: null, batteryKwh: null, pvKw: 8.8, source: "proposal" })[0]).toMatch(/Solar: approval says 6.6 kW/);
  });
  it("same module count as approved = same battery even when the ratings differ (usable vs nominal); more modules → flagged", () => {
    const appr = [{ text: "Preliminary Approval EG-2099000000998\nTotal inverter kVA: 10\nBatteries:\nNew : BRAND : BAT-5 : external : 4.500kWh : Quantity 6", source: "approval: a.pdf", kind: "prelim" as const }];
    const same = findPrelim(appr, [], [{ text: "Battery size\n30 kWh (30 kWh usable)\nBattery storage\n6 × BRAND BAT-5 · 5kWh", source: "proposal: p.pdf" }])!;
    expect(same).toMatchObject({ batteryKwh: 27, batteryModules: 6 });
    expect(same.installed.batteryModules).toBe(6);
    expect(same.mismatches).toEqual([]);
    const more = findPrelim(appr, [], [{ text: "Battery storage\n8 × BRAND BAT-5 · 5kWh", source: "proposal: p.pdf" }])!;
    expect(more.mismatches).toEqual(["Battery: approval is for 6 battery modules (27 kWh) but the proposal: p.pdf has 8 (40 kWh)."]);
  });

  it("module size but no module count → neutral 'check battery size on site' note, not a red mismatch", () => {
    const p = findPrelim(docs, [], [{ text: "Battery: BRAND tower module 5.12kWh", source: "proposal: Signed Proposal.pdf" }])!;
    expect(p.mismatches).toEqual([]);
    expect(p.notes![0]).toMatch(/Check the battery size on site/);
  });
});
