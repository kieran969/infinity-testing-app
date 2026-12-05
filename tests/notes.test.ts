import { describe, expect, it } from "vitest";
import { SAMPLE_DESCRIPTION, SAMPLE_READINGS } from "@/lib/servicem8/mock-data";
import { parseJobText } from "@/lib/parse/notes";

// The sample job no longer names an electrician (the staff roster does); the parser still reads labelled notes.
const text = `${SAMPLE_DESCRIPTION}\nElectrician: Alex Morgan\nLicence: EW184422\nCEC accreditation: A184422\n${SAMPLE_READINGS}`;

describe("parseJobText", () => {
  const items = parseJobText(text);
  const get = (key: string) => items.find((item) => item.key === key);

  it("reads labelled system details and does not invent a serial", () => {
    expect(get("nmi")?.value).toBe("80012345672");
    expect(get("meterNumber")?.value).toBe("0512345678");
    expect(get("panelQty")?.value).toBe("15");
    expect(get("panelMake")?.value).toBe("Jinko");
    expect(get("panelWp")?.value).toBe("440");
    expect(get("inverterMake")?.value).toBe("Fronius");
    expect(get("inverterModel")?.value).toContain("GEN24");
    expect(get("inverterKw")?.value).toBe("6.0");
    expect(get("inverterPhases")?.value).toBe("1");
    expect(get("batteryMake")?.value).toBe("BYD");
    expect(get("batteryKwh")?.value).toBe("10.24");
    expect(get("stringCount")?.value).toBe("2");
    expect(get("s1.moduleCount")?.value).toBe("8");
    expect(get("s2.moduleCount")?.value).toBe("7");
    expect(get("installerName")?.value).toBe("Alex Morgan");
    expect(get("installerLicence")?.value).toBe("EW184422");
    expect(get("cecNumber")?.value).toBe("A184422");
    expect(items.some((item) => item.key === "inverterSerial")).toBe(false);
    expect(items.some((item) => item.key === "batterySerial")).toBe(false);
  });

  it("reads the labelled test readings", () => {
    expect(get("s1.vocMeasured")?.value).toBe("308.4");
    expect(get("s2.vocMeasured")?.value).toBe("258.0");
    expect(get("s1.irPos")?.value).toBe("200");
    expect(get("mainEarthOhms")?.value).toBe("0.18");
    expect(get("neutralContinuityOhms")?.value).toBe("0.08");
    expect(get("menContinuityOhms")?.value).toBe("0.05");
    expect(get("antiIslandMs")?.value).toBe("420");
    expect(get("rcdTripMs")?.value).toBe("24");
    expect(get("acIrMohm")?.value).toBe("250");
    expect(get("region")?.value).toBe("Australia A");
  });

  it("returns nothing from text that has no labelled facts", () => {
    expect(parseJobText("Call the client tomorrow about the dog on site.")).toEqual([]);
  });
});
