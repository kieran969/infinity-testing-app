import type { AttachmentRecord, JobRecord, NoteRecord } from "./types";

export const SAMPLE_DESCRIPTION = `Install 6.6 kW solar PV system with battery.
15 x Jinko Tiger Neo JKM440N-54HL4 440W panels.
2 strings (8 + 7).
Inverter: Fronius Primo GEN24 6.0 Plus, single phase, 6.0 kW.
Battery: BYD Battery-Box Premium HVS 10.2, 10.24 kWh.
NMI: 80012345672
Meter No: 0512345678
Export limit 5 kW.
Backup circuits: fridge, lighting, power circuit 4.`;

export const SAMPLE_READINGS = `Preliminary test readings:
String 1 polarity pass, Voc 308.4 V, Isc 13.6 A, IR+ 200 MΩ, IR- 180 MΩ, test 500 V.
String 2 polarity pass, Voc 258.0 V, Isc 13.5 A, IR+ 200 MΩ, IR- 190 MΩ.
Main earth 0.18 ohm. Bonding 0.12 ohm. PE continuity 0.21 ohm. Array frame 0.16 ohm.
AC IR 250 MΩ at 500 V.
RCD 30 mA type A, trip 24 ms, push-button pass.
Zs 0.42 ohm.
Anti-islanding disconnect 420 ms.
Switchover 38 ms.
Neutral continuity 0.08 ohm. MEN link 0.05 ohm.
SOC 86%.
Firmware 1.28.4-0
Monitoring online.
Australia A settings.`;

const mainJob: JobRecord = {
  uuid: "job-10482",
  jobNumber: "10482",
  status: "Work Order",
  address: "14 Banksia Court, Scarborough WA 6019",
  description: SAMPLE_DESCRIPTION,
  companyName: "Sample: Banksia Court Residence",
  companyUuid: "co-banksia",
};

export const MOCK_JOBS: JobRecord[] = [
  mainJob,
  {
    uuid: "job-10490",
    jobNumber: "10490",
    status: "Work Order",
    address: "8 Quokka Lane, Hamilton Hill WA 6163",
    description: "Solar only. 20 x Trina Vertex S+ 430W panels. Inverter: Sungrow SG8.0RS, single phase, 8.0 kW. NMI 8001999888. Export limit 5 kW.",
    companyName: "Sample: Quokka Lane Office",
    companyUuid: "co-quokka",
  },
  {
    uuid: "job-10502",
    jobNumber: "10502",
    status: "Work Order",
    address: "3 Jarrah Street, Fremantle WA 6160",
    description: "Battery only retrofit. Battery: Tesla Powerwall 3, 13.5 kWh. Inverter: Tesla Powerwall 3, single phase, 11.0 kW. NMI 8001555099. Backup circuits: lighting and fridge.",
    companyName: "Sample: Jarrah Street House",
    companyUuid: "co-jarrah",
  },
  {
    uuid: "job-10511",
    jobNumber: "10511",
    status: "Work Order",
    address: "21 Banksia Road, Spearwood WA 6163",
    description: "Programmed maintenance. Loc8 JOB-0870001. WO 11290001 1. Tenant reports RCD tripping on the power circuit. Find and repair fault.",
    companyName: "Sample: Programmed Facility Management",
    companyUuid: "co-pfm",
    purchaseOrder: "JOB-0870001",
  },
  {
    uuid: "job-10520",
    jobNumber: "10520",
    status: "Work Order",
    address: "6 Wattle Way, Coogee WA 6166",
    description: "WARRANTY: GoodWe GW5000-NS showing F23 isolation fault, no generation since Monday. Installed by Infinity (job 9120).",
    companyName: "Sample: Wattle Way Residence",
    companyUuid: "co-wattle",
  },
];

// Synthetic EV charger job for the wholesaler pick list demo.
MOCK_JOBS.push({
  uuid: "job-10530",
  jobNumber: "10530",
  status: "Work Order",
  address: "11 Grevillea Close, Yangebup WA 6164",
  description: "EV charger install. Tesla Wall Connector Gen 3, 7 kW single phase, garage wall. Approx 18 m run from the main switchboard. Customer supplies the charger.",
  companyName: "Sample: Grevillea Close Residence",
  companyUuid: "co-grevillea",
});

// Synthetic finished / unsuccessful jobs for the "My jobs = scheduled to me" demo.
MOCK_JOBS.push(
  { uuid: "job-10475", jobNumber: "10475", status: "Completed", address: "3 Tuart Place, Bibra Lake WA 6163", description: "Sample: replace faulty RCBO, test and tag.", companyName: "Sample: Tuart Place Residence", companyUuid: "co-tuart" },
  { uuid: "job-10468", jobNumber: "10468", status: "Unsuccessful", address: "9 Marri Court, Beeliar WA 6164", description: "Sample: quote not accepted.", companyName: "Sample: Marri Court Residence", companyUuid: "co-marri" },
);

/** Synthetic ServiceM8 job activities (offsets in days from today, Perth). */
export const MOCK_ACTIVITIES: { staff: string; job: string; startDay: number; start: string; endDay: number; end: string; scheduled: boolean; active?: boolean }[] = [
  { staff: "mock-staff-sam", job: "job-10475", startDay: 0, start: "06:30", endDay: 0, end: "07:15", scheduled: true },
  { staff: "mock-staff-sam", job: "job-10482", startDay: 0, start: "07:30", endDay: 0, end: "15:30", scheduled: true },
  { staff: "mock-staff-sam", job: "job-10502", startDay: -1, start: "08:00", endDay: 1, end: "16:00", scheduled: true },
  { staff: "mock-staff-sam", job: "job-10490", startDay: 1, start: "08:00", endDay: 1, end: "12:00", scheduled: true },
  { staff: "mock-staff-sam", job: "job-10530", startDay: 2, start: "09:00", endDay: 2, end: "13:00", scheduled: true },
  { staff: "mock-staff-sam", job: "job-10520", startDay: -2, start: "08:00", endDay: -2, end: "12:00", scheduled: true },
  { staff: "mock-staff-sam", job: "job-10468", startDay: 3, start: "08:00", endDay: 3, end: "10:00", scheduled: true },
  { staff: "mock-staff-sam", job: "job-10511", startDay: 0, start: "13:00", endDay: 0, end: "14:00", scheduled: false },
  { staff: "mock-staff-sam", job: "job-10511", startDay: 4, start: "08:00", endDay: 4, end: "09:00", scheduled: true, active: false },
  { staff: "mock-staff-alex", job: "job-10520", startDay: 0, start: "08:00", endDay: 0, end: "12:00", scheduled: true },
  { staff: "mock-staff-kim", job: "job-10511", startDay: 1, start: "07:00", endDay: 1, end: "11:00", scheduled: true },
];

export const MOCK_NOTES: Record<string, NoteRecord[]> = {
  "job-10482": [
    {
      uuid: "note-scope",
      createDate: "2026-12-01T01:12:00Z",
      note: SAMPLE_DESCRIPTION,
    },
    {
      uuid: "note-readings",
      createDate: "2026-12-05T00:40:00Z",
      note: SAMPLE_READINGS,
    },
  ],
  "job-10490": [
    {
      uuid: "note-10490",
      createDate: "2026-12-02T03:00:00Z",
      note: "Solar only. 20 x Trina Vertex S+ 430W panels. 2 strings (10 + 10). Inverter: Sungrow SG8.0RS, single phase, 8.0 kW. NMI 8001999888. Export limit 5 kW.",
    },
  ],
  "job-10502": [
    {
      uuid: "note-10502",
      createDate: "2026-12-03T04:10:00Z",
      note: "Battery only. Battery: Tesla Powerwall 3, 13.5 kWh. Inverter: Tesla Powerwall 3, single phase, 11.0 kW. NMI 8001555099. Backup circuits: lighting and fridge.",
    },
  ],
};

export const MOCK_ATTACHMENTS: Record<string, AttachmentRecord[]> = {
  "job-10482": [
    { uuid: "att-inv-plate", name: "inverter-nameplate.png", fileType: "png", contentType: "image/png" },
    { uuid: "att-bat-plate", name: "battery-nameplate.png", fileType: "png", contentType: "image/png" },
    { uuid: "att-pan-plate", name: "panel-nameplate.png", fileType: "png", contentType: "image/png" },
    { uuid: "att-inv-labels", name: "inverter-labels.png", fileType: "png", contentType: "image/png" },
    { uuid: "att-bat-labels", name: "battery-labels.png", fileType: "png", contentType: "image/png" },
    { uuid: "att-sw-labels", name: "switchboard-labels.png", fileType: "png", contentType: "image/png" },
    { uuid: "att-prelim", name: "Western Power Preliminary Approval EG.pdf", fileType: "pdf", contentType: "application/pdf", kind: "pdf" },
    { uuid: "att-proposal", name: "Signed Proposal.pdf", fileType: "pdf", contentType: "application/pdf", kind: "pdf" },
    { uuid: "att-bill", name: "Synergy bill.pdf", fileType: "pdf", contentType: "application/pdf", kind: "pdf" },
  ],
  "job-10490": [],
  "job-10502": [{ uuid: "att-prelim-2", name: "Synergy DER approval email.eml", fileType: "eml", contentType: "message/rfc822", kind: "other" }],
};

/** Synthetic transcriptions of the sample approval / proposal documents (what the AI read returns). Not real data. */
export const MOCK_DOC_LINES: Record<string, { kind: "prelim" | "proposal" | "bill" | "other"; lines: string[] }> = {
  "att-prelim": {
    kind: "prelim",
    // Same layout as Western Power's approval email; every value is made up.
    lines: [
      "Subject: Embedded Generation Application: Preliminary Approval - EG-2026000104821",
      "Date: 12 November 2026",
      "EGA tracking code: EG-2026000104821",
      "Approval expires on: 12/05/2027",
      "Energy Source: PV kW 6.600",
      "Emergency solar management solution: Cloud",
      "Total inverter kVA: 6.000",
      "New : Fronius : Primo GEN24 6.0 Plus : 6.000kVA : 1ph : Multiple Mode Inverter - PV and Battery : Quantity 1",
      "New : BYD : Battery-Box Premium HVS 10.2 : external : 10.240kWh : Quantity 1",
      "Battery configuration to cover consumer load: Partial",
      "System is always to be configured to limit total export to maximum 5 kW.",
      "During installation and commissioning, installers must set the inverter energy system to a locally applied export limit of 1.5 kW. Do not configure the inverter with the Approved Export Limit (AEL) or any interim export value at this stage.",
    ],
  },
  "att-bill": { kind: "bill", lines: ["NMI: 80012345672", "Your usage summary for meter number: 0512345678"] },
  "att-proposal": { kind: "proposal", lines: ["Inverter: Fronius Primo GEN24 6.0 Plus, 6.0 kW", "Battery: BYD Battery-Box Premium HVS 10.2, 10.24 kWh", "NMI: 80012345672"] },
  "att-prelim-2": {
    kind: "prelim",
    lines: [
      "Synergy: preliminary approval for your embedded generation application",
      "Reference: DER-889102",
      "NMI 8001555098",
      "Approved inverter capacity 10 kW, single phase",
      "Export limit: 1.5 kW",
      "The system must be capable of remote management (emergency backstop).",
    ],
  },
};

export function attachmentFile(uuid: string): string | undefined {
  for (const list of Object.values(MOCK_ATTACHMENTS)) {
    const found = list.find((a) => a.uuid === uuid);
    if (found) return found.name;
  }
  return undefined;
}
