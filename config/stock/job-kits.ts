/**
 * Default "job kit" per job type for the "Heading to the wholesaler?" list. The office edits these in
 * Office → Stock → Job kits (stored server-side; this file is only the starting point). No prices, no supplier
 * names: `search` is matched against the van list first, then the catalogue.
 */
export type KitLine = { key: string; label: string; qty: number; unit: string; search: string; why: string; check?: string };
export type JobKit = { type: string; label: string; match: string; lines: KitLine[] };

export const DEFAULT_JOB_KITS: JobKit[] = [
  {
    type: "ev_charger",
    label: "EV charger",
    match: "\\bev\\b|ev charger|wall ?box|wall connector|evse|car charger|ev charging|\\bcaro\\b|\\bhca\\b",
    lines: [
      { key: "ev-rcbo", label: "RCBO sized to the charger (Type A/B per the charger manual)", qty: 1, unit: "each", search: "rcbo 32a", why: "Dedicated circuit protection for the charger.", check: "Confirm the charger rating: 7 kW single phase is usually 32 A; 11/22 kW three phase needs a 3-pole device." },
      { key: "ev-cable", label: "Cable for the charger run (e.g. 6 mm² TPS)", qty: 25, unit: "m", search: "6mm twin earth", why: "Sub-circuit from the board to the charger.", check: "Measure the run and size for current and voltage drop (AS/NZS 3008); longer runs may need 10 mm²." },
      { key: "ev-isolator", label: "AC isolator at the charger (if the manual or site needs one)", qty: 1, unit: "each", search: "isolator ac", why: "Local isolation at the charger.", check: "Check if the charger has an integral isolator." },
      { key: "ev-conduit", label: "Conduit (UV rated) and saddles", qty: 4, unit: "length", search: "conduit 25mm", why: "Mechanical protection for an exposed run." },
      { key: "ev-saddles", label: "Saddles", qty: 10, unit: "each", search: "saddle 25mm", why: "Fixing the conduit." },
      { key: "ev-glands", label: "Glands", qty: 4, unit: "each", search: "gland 20mm", why: "Cable entries at the board and the charger." },
    ],
  },
  {
    type: "battery",
    label: "Battery",
    match: "\\bbattery\\b|powerwall|kwh|bms|backup",
    lines: [
      { key: "bat-dc-iso", label: "DC isolator for the battery (if not integral)", qty: 1, unit: "each", search: "dc isolator", why: "Battery isolation (AS/NZS 5139).", check: "Some batteries have an integral breaker: check the manual." },
      { key: "bat-breaker", label: "AC breakers / RCBO for the battery and backup circuit", qty: 2, unit: "each", search: "breaker 32a", why: "Battery inverter supply and the backup (EPS) circuit.", check: "Size to the battery inverter's AC output and the backup load list." },
      { key: "bat-cable", label: "Cable (battery / backup circuits)", qty: 20, unit: "m", search: "6mm twin earth", why: "AC and backup wiring.", check: "Measure runs; battery DC cable usually comes in the box." },
      { key: "bat-mount", label: "Wall anchors / mounting hardware", qty: 8, unit: "each", search: "anchor", why: "Fixing the battery bracket (wall type varies)." },
      { key: "bat-conduit", label: "Conduit and saddles", qty: 3, unit: "length", search: "conduit 25mm", why: "Protecting the battery cabling." },
      { key: "bat-signs", label: "Battery signage / labels", qty: 1, unit: "set", search: "label battery", why: "AS/NZS 5139 signage at the board and battery." },
    ],
  },
  {
    type: "solar",
    label: "Solar",
    match: "\\bsolar\\b(?! only retrofit)|\\bpanels?\\b|\\bpv\\b|\\d+\\s*x\\s+.*\\d{3}\\s?w",
    lines: [
      { key: "pv-mc4", label: "MC4 connector pairs", qty: 6, unit: "pair", search: "mc4", why: "String terminations and spares." },
      { key: "pv-cable", label: "Solar DC cable 6 mm²", qty: 30, unit: "m", search: "solar cable 6mm", why: "Array to inverter runs.", check: "Measure the roof-to-inverter run." },
      { key: "pv-conduit", label: "UV rated conduit", qty: 4, unit: "length", search: "conduit 25mm", why: "Protecting DC cabling on the roof and wall." },
      { key: "pv-saddles", label: "Saddles", qty: 15, unit: "each", search: "saddle 25mm", why: "Fixing the conduit." },
      { key: "pv-breaker", label: "Solar supply main switch / breaker", qty: 1, unit: "each", search: "breaker 32a", why: "Inverter AC supply at the board.", check: "Size to the inverter's max AC current." },
      { key: "pv-glands", label: "Glands", qty: 6, unit: "each", search: "gland 20mm", why: "Cable entries." },
      { key: "pv-ties", label: "UV cable ties", qty: 1, unit: "pack", search: "cable tie uv", why: "Securing cabling under the array." },
      { key: "pv-signs", label: "Solar signage / labels", qty: 1, unit: "set", search: "label solar", why: "AS/NZS 4777 / 5033 labels." },
    ],
  },
  {
    type: "switchboard",
    label: "Switchboard upgrade",
    match: "switch ?board upgrade|board upgrade|new (?:switch)?board|msb upgrade|meter box|ceramic fuses|rewire board|switchboard replacement",
    lines: [
      { key: "sb-rcbo", label: "RCBOs (one per final sub-circuit)", qty: 8, unit: "each", search: "rcbo", why: "AS/NZS 3000 RCD protection on every final sub-circuit.", check: "Count the circuits on site; mix of 10/16/20/32 A." },
      { key: "sb-main", label: "Main switch", qty: 1, unit: "each", search: "main switch", why: "New board main switch." },
      { key: "sb-enclosure", label: "Enclosure / board (sized with spare poles)", qty: 1, unit: "each", search: "enclosure", why: "The new board.", check: "Confirm pole count and the meter panel layout." },
      { key: "sb-links", label: "Neutral / earth links and busbar", qty: 1, unit: "set", search: "neutral link", why: "Board terminations." },
      { key: "sb-labels", label: "Circuit labels / schedule", qty: 1, unit: "set", search: "label", why: "Labelling every circuit." },
    ],
  },
];
