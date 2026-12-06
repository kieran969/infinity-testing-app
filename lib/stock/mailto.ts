import type { Order } from "./types";

/** A prefilled mail draft for a PO (opened in the user's mail app; the app never sends email). Kept under ~2 KB for mail clients. */
export function mailtoFor(o: Pick<Order, "po" | "delivery" | "notes" | "lines">, s?: { email: string; account: string }): string {
  const lines = o.lines.map((l) => `- ${l.qty} x ${l.sku ? l.sku + " " : ""}${l.description}${l.unit && l.unit !== "each" ? ` (${l.unit})` : ""}`);
  const body = [
    "Hi,",
    "",
    `Please supply the following on purchase order ${o.po}${s?.account ? ` (account ${s.account})` : ""}:`,
    "",
    ...lines,
    "",
    `Deliver to: ${o.delivery || "Workshop"}`,
    o.notes ? `Notes: ${o.notes}` : "",
    "",
    "Please confirm pricing and ETA, and quote the PO number on the invoice. The PDF copy is attached.",
    "",
    "Thanks,",
    "Infinity Electrical & Solar",
  ].filter((x, i, a) => !(x === "" && a[i - 1] === ""));
  let text = body.join("\n");
  if (text.length > 1800) text = text.slice(0, 1700) + "\n…(full list in the attached PDF)";
  return `mailto:${encodeURIComponent(s?.email || "")}?subject=${encodeURIComponent(`Purchase order ${o.po} - Infinity Electrical & Solar`)}&body=${encodeURIComponent(text)}`;
}

