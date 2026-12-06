export type LocationKind = "workshop" | "van";
export type Location = { id: string; name: string; kind: LocationKind; staffId: string | null; archived: boolean; address: string };
export type Item = {
  id: string; sku: string; description: string; unit: string; category: string; brand: string;
  supplier: string; price: number | null; priceSource: string; source: "catalogue" | "custom" | "kit"; active: boolean;
};
export type ParRow = {
  locationId: string; itemId: string; sku: string; description: string; unit: string; category: string;
  min: number; target: number; bin: string; suggested: boolean; qty: number | null; countedAt: string | null;
  supplier?: string; price?: number | null;
};
export type CountLine = { itemId: string; description: string; unit: string; bin: string; expected: number | null; counted: number; variance: number; value: number | null };
export type CountRecord = {
  id: string; locationId: string; at: string; actor: string; signedName: string; lines: CountLine[];
  varianceQty: number; missingValue: number; netValue: number; baseline: boolean;
};
export type OrderStatus = "draft" | "sent" | "part_received" | "received" | "cancelled";
export type OrderLine = { id: number; itemId: string; sku: string; description: string; unit: string; qty: number; price: number | null; receivedQty: number };
export type Order = {
  id: string; po: string; supplier: string; status: OrderStatus; delivery: string; notes: string;
  createdAt: string; createdBy: string; sentAt: string | null; receivedAt: string | null; lines: OrderLine[]; total: number;
};
export type Transfer = {
  id: string; fromId: string; toId: string; status: "pending" | "done" | "cancelled"; createdAt: string; createdBy: string;
  confirmedAt: string | null; confirmedBy: string | null; note: string; lines: { itemId: string; description: string; unit: string; qty: number; receivedQty: number | null }[];
};
export type PendingStatus = "pending" | "unmatched" | "nolocation" | "confirmed" | "dismissed" | "ignored";
export type Pending = {
  id: string; jobUuid: string; jobNumber: string; staffId: string | null; locationId: string | null; itemId: string | null;
  name: string; code: string; key: string; qty: number; at: string; status: PendingStatus; decidedBy: string | null;
};
export type Tool = {
  id: string; name: string; serial: string; category: string; value: number | null; locationId: string | null; staffId: string | null;
  photoId: string | null; status: "active" | "missing" | "retired"; notes: string; lastCheckedAt: string | null;
};
export type CheckState = "ok" | "fail" | "na";
export type VanCheck = {
  id: string; locationId: string; month: string; at: string; actor: string; signedName: string;
  photos: { left?: string; right?: string; rear?: string }; checklist: Record<string, CheckState>; notes: string; fails: number;
};
export type ToolCheck = { id: string; locationId: string; month: string; at: string; actor: string; signedName: string; lines: { toolId: string; name: string; present: boolean; photoId: string | null }[]; missing: number };
export type Stockout = {
  id: string; at: string; locationId: string | null; staffId: string; itemId: string | null; itemText: string; jobNumber: string;
  kind: "left-site" | "supplier-run" | "other"; minutes: number | null; note: string;
};
export type ReminderSetting = { enabled: boolean; weekday: number; hour: number };
export type StockSettings = { reminder: ReminderSetting; morningPickList: { enabled: boolean }; workshopAddress: string; poPrefix: string };
export type Supplier = { name: string; email: string; account: string; phone: string; notes: string };

export const VAN_CHECKLIST: { key: string; label: string }[] = [
  { key: "extinguisher", label: "Fire extinguisher present, tagged and in date" },
  { key: "first-aid", label: "First aid kit stocked and in date" },
  { key: "ppe", label: "PPE: hard hat, harness, glasses, gloves, hi-vis" },
  { key: "ladder-tags", label: "Ladders tagged and inspected" },
  { key: "test-tag", label: "Leads and power tools test-and-tagged" },
  { key: "restraint", label: "Load restrained, nothing loose in the cab" },
  { key: "clean", label: "Van clean and tidy (shelves, floor, cab)" },
  { key: "lockable", label: "Van locks and shelving locks working" },
];

/** "Last one used / ran out" or "Running low": an open reminder repeats (push) until someone restocks or orders it. */
export type ReminderKind = "out" | "low";
export type ReminderStatus = "open" | "ordered" | "restocked" | "cancelled";
export type RestockReminder = {
  id: string; locationId: string; locationName: string; locationKind: LocationKind; driverId: string | null;
  itemId: string; description: string; unit: string; kind: ReminderKind; source: "manual" | "auto"; status: ReminderStatus;
  createdAt: string; createdBy: string; note: string; qty: number | null; min: number; target: number; need: number;
  pausedUntil: string | null; orderPo: string | null; resolvedAt: string | null; resolvedBy: string | null; resolvedQty: number | null;
};
/** Office settings for the repeating restock push (Perth time). office: null = every office user. */
export type RestockSettings = {
  enabled: boolean; intervalHours: number; startHour: number; endHour: number; days: number[]; skipHolidays: boolean;
  notifyDriver: boolean; office: string[] | null; orderPauseDays: number;
};
