# Stock: vans, workshop, orders, tools and van checks

Office → Stock (`/admin/stock`, admin role or the APP_PIN) and My van (`/stock`, every tech).
All stock data lives in the TimesheetStore Durable Object (`stock.<method>`, `lib/stock/core.ts`). Supplier prices,
par lists and counts are **never in git** (the repo is public).

## Loading data (server-side)

```bash
# supplier catalogue (+ consumables from the usage sheet saved as CSV)
APP_PIN=... node scripts/upload-stock-catalogue.mjs /path/supplier-products.csv [base] --extra usage-by-item.csv [--dry-run]
# par levels: location, item/sku, description, unit, min, target, bin (always previews; --apply saves)
APP_PIN=... node scripts/import-stock-pars.mjs pars.csv [base] --replace --suggested --apply
```

The par CSV can also be imported/exported on the Pars screen (with a preview). Items match by item_id, then SKU,
then exact description; unknown items become custom items. A unit in the file becomes the counting unit.
`--replace` removes lines for the listed locations that aren't in the file; `--suggested` keeps the
"suggested — edit me" marker until someone saves the line.

## How the numbers work

- Every change is a stock move: count, used, found/adjust, transfer in/out, receive (PO), sm8 (confirmed job usage).
- Expected at a count = last count + transfers/receipts − confirmed usage − adjustments. Count variance = counted − expected;
  missing $ = negative variance × last known ex-GST price. Counts are signed off (name + time).
- Restock dashboard lists everything under min with "need" = target − on hand. Vans restock from the Workshop
  (a transfer the tech confirms on the phone); the Workshop orders from suppliers.
- "Create orders" groups lines by preferred supplier (overridable per line) into INF-PO-#### drafts.
  PDF/CSV, "Email supplier" opens a mailto draft (the app never sends email). Status: draft → sent (manual) →
  part received → received; receiving adds stock to the Workshop.

## Phones / offline

Counts, used, stockouts, restock confirms, tool and van checks go through a phone queue (`lib/client/stock.ts`,
flushed by `components/Providers.tsx` on load and when back online); each carries a client id so a replay is ignored.
Techs only see their own van and never see prices, suppliers or tool values.

## ServiceM8 (read-only)

Weekdays 2 pm Perth (cron `0 6 * * MON-FRI`) and "Sync now": reads `jobmaterial.json` edited since the last sync, the
scheduled tech from `jobactivity.json`, and `material.json` item numbers. Lines become suggested deductions for that
tech's van; unmatched names are mapped once on the SM8 usage screen (or marked "not stock"). Nothing is written to ServiceM8.

## Reminder

Weekly "count your van" push, OFF by default (Vans → Settings): weekday + 7 am / 2 pm / 6 pm Perth. Skips weekends,
WA public holidays and anyone on approved leave (app or ServiceM8); only drivers with a van; once per day.
