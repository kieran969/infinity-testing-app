import { describe, expect, it } from "vitest";
import { meterProblem, nmiCheckDigit, nmiProblem, parseSiteIds } from "@/lib/parse/site-ids";
import { siteIdProblem } from "@/lib/sheets/validate";

// Made-up values in the formats seen on Infinity's ServiceM8 job descriptions (no real NMIs).
describe("NMI and meter number from the job description", () => {
  it("computes the AEMO check digit", () => {
    expect(nmiCheckDigit("8001234567")).toBe(2);
    expect(nmiCheckDigit("8002345678")).toBe(9);
  });

  it("reads the label variants used on jobs", () => {
    expect(parseSiteIds("Solar install\nNMI: 80012345672\nMeter No: 0512345678").nmi?.value).toBe("80012345672");
    expect(parseSiteIds("NMI - 8002345678 9").nmi).toBeTruthy();
    expect(parseSiteIds("NMI:? 80012345672").nmi?.value).toBe("80012345672");
    expect(parseSiteIds("Meter Number: 0612345678").meterNumber?.value).toBe("0612345678");
    expect(parseSiteIds("Meter - 0212345678").meterNumber?.value).toBe("0212345678");
    expect(parseSiteIds("RRN: 123456789012").retailerRef?.value).toBe("123456789012");
  });

  it("does not take the next line when the label is empty, or the word No as a meter", () => {
    const ids = parseSiteIds("NMI:\nMeter No:\nInverter 5kW");
    expect(ids.nmi).toBeUndefined();
    expect(ids.meterNumber).toBeUndefined();
  });

  it("flags NMIs that look wrong", () => {
    expect(nmiProblem("8001234567")).toBeNull();
    expect(nmiProblem("80012345672")).toBeNull();
    expect(nmiProblem("80012345671")).toMatch(/check digit/);
    expect(nmiProblem("7001234567")).toMatch(/8001 or 8002/);
    expect(nmiProblem("800123456721")).toMatch(/10 characters/);
    expect(siteIdProblem("nmi", "800123")).toBeTruthy();
    expect(siteIdProblem("nmi", "na")).toBeNull();
    expect(meterProblem("0512345678")).toBeNull();
    expect(meterProblem("ab")).toBeTruthy();
  });
});
