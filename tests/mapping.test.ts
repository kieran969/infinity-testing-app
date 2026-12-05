import { describe, expect, it } from "vitest";
import { mapToFields } from "@/lib/parse/map-sheet";
import { parseJobText } from "@/lib/parse/notes";
import { SAMPLE_DESCRIPTION, SAMPLE_READINGS } from "@/lib/servicem8/mock-data";
import { mockNameplate } from "@/lib/vision/mock";

describe("mapToFields", () => {
  const notes = parseJobText(`${SAMPLE_DESCRIPTION}\n${SAMPLE_READINGS}`);
  const vision = [
    ...mockNameplate("att-inv-plate", "inverter"),
    ...mockNameplate("att-bat-plate", "battery"),
    ...mockNameplate("att-pan-plate", "panel"),
  ];
  const fields = mapToFields({
    job: { clientName: "Sample: Banksia Court Residence", address: "14 Banksia Court, Scarborough WA 6019", jobNumber: "10482" },
    notes,
    vision,
    contractorLicence: "EC15355",
  });

  it("maps the job, the notes and the nameplate, and leaves firmware-only blanks alone", () => {
    expect(fields.clientName.value).toBe("Sample: Banksia Court Residence");
    expect(fields.clientName.source.kind).toBe("job");
    expect(fields.inverterSerial.value).toBe("3147559012");
    expect(fields.inverterSerial.source.kind).toBe("photo");
    expect(fields.inverterSerial.source.plateSlot).toBe("inverter");
    expect(fields.nmi.source.kind).toBe("note");
    expect(fields.contractorLicence.value).toBe("EC15355");
    expect(fields.inverterSerial.source.confidence).toBe("high");
    expect(fields.panelMake.source.kind).toBe("photo");
  });

  it("calculates expected Voc only from nameplate Voc and the module count", () => {
    expect(fields["s1.vocExpected"].value).toBe("315.2");
    expect(fields["s1.vocExpected"].source.kind).toBe("calculated");
    expect(fields["s2.vocExpected"].value).toBe("275.8");
    expect(fields["s1.vocExpected"].source.excerpt).toContain("Not temperature-corrected");
  });

  it("does not fill a serial from an unknown photo", () => {
    const onlyNotes = mapToFields({ notes, vision: mockNameplate("att-sw-labels", "job") });
    expect(onlyNotes.inverterSerial).toBeUndefined();
  });
});
