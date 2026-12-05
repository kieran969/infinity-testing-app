import type { FieldValue } from "@/lib/sheets/types";

/** 1x1 grey PNG, standing in for photos on test claims. */
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** Fake GoodWe claim for the Office "Create test claim" button. No real customer data. */
export function testClaimValues(jobNumber: string, now = new Date()): Record<string, FieldValue> {
  const p = (n: number) => String(n).padStart(2, "0");
  const au = (d: Date) => `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  const f = (value: string, extra: Partial<FieldValue> = {}): FieldValue => ({ value, confirmed: true, ...extra });
  return {
    jobNumber: f(jobNumber),
    clientName: f("TEST: Sample Customer"),
    siteAddress: f("1 Test Street, Testville WA 6999"),
    ownerName: f("Test Person"),
    ownerPhone: f("0400 000 000"),
    ownerEmail: f("test.person@example.com"),
    installer: f("Infinity"),
    installJob: f("TEST-0001"),
    installDate: f("12/03/2022"),
    techName: f("Test Electrician"),
    techLicence: f("EW000000"),
    techSaa: f("S0000000"),
    attendanceDate: f(au(now)),
    failureDate: f(au(new Date(now.getTime() - 3 * 86400000))),
    faultyItem: f("Inverter"),
    inverterMake: f("GoodWe"),
    inverterModel: f("GW5000-NS"),
    inverterSerial: f("TEST0000SERIAL"),
    inverterKw: f("5"),
    batteryMake: f("GoodWe"),
    batteryModel: f("Lynx Home U"),
    batterySerial: f("TESTBAT001, TESTBAT002"),
    monitoring: f("SEMS"),
    plantName: f("TEST-PLANT-001"),
    monitoringAccess: f("Installer access"),
    registered: f("No"),
    panelMake: f("Sample Solar"),
    panelQty: f("16"),
    stringCount: f("2"),
    stringLayout: f("8+8"),
    location: f("Outdoor"),
    covered: f("Shaded / covered"),
    clearance: f(">0.6 m"),
    faultDescription: f("TEST CLAIM: no generation, isolation alarm."),
    errorCodes: f("F23 Isolation fault"),
    "photo.error": f("Error screen (test)", { photoDataUrl: PNG }),
    "photo.plate": f("Data plate (test)", { photoDataUrl: PNG }),
    "photo.wholeUnit": f("Whole unit (test)", { photoDataUrl: PNG }),
    troubleshooting: f("TEST: isolator cycle, restart, IR test."),
    externalCause: f("No"),
    "s1.vocMeasured": f("410"),
    "s1.irPos": f("0.4"),
    "s1.irNeg": f("12"),
    "s2.vocMeasured": f("409"),
    "s2.irPos": f("40"),
    "s2.irNeg": f("40"),
    irVoltage: f("500 V"),
    techAction: f("Left isolated (safe)"),
    safeToLeave: f("Yes"),
    customerTold: f("Yes"),
    preferredChannel: f("Both"),
    signedAt: f(now.toISOString().slice(0, 16)),
  };
}
