# Warranty bot API (`/api/warranty/*`)

Auth: `Authorization: Bearer <WARRANTY_BOT_TOKEN>` (Worker secret; accepted on these routes only).
An office/admin app session also works (the Office › Warranty pages use it). Wrong/missing token: `401 {"error":"Unauthorised."}`; staff session: `403`.

## States
`submitted` (set by the app) → `received_by_bot` → `lodged` → `info_requested` (loop) → `rma_issued` → `replacement_approved` | `rejected` →
`shipped` → `delivered` (replacement delivered to site) → `return_install_booked` → `installed` → `old_unit_returned` → `labour_claimed` | `client_invoiced` → `closed`.
Aliases accepted for `state`: `"replacement delivered to site"`, `delivered_to_site` → `delivered`; `ack`/`received` → `received_by_bot`; `approved` → `replacement_approved`; `rma` → `rma_issued`.
Any state may follow any other (manufacturers loop); `closed` locks the claim.

## GET /api/warranty/claims?status=new|open|all[&since=ISO]
`new` = state `submitted` (not acked yet), `open` (default) = not `closed`, `all`. `since` filters on `updatedAt`.
```json
{ "status": "new", "count": 1, "claims": [ ClaimView ] }
```

## GET /api/warranty/claims/:id → `ClaimView`

```json
ClaimView = {
  "id": "uuid", "status": "submitted", "statusLabel": "Submitted by tech",
  "jobUuid": "…", "jobNumber": "10520", "rma": null, "tracking": null, "eta": null, "invoiceRef": null, "nextAction": null, "isTest": false,
  "createdAt": "ISO", "updatedAt": "ISO", "businessDaysSinceUpdate": 0, "overdue": false,
  "claim": { …infinity.warranty.v1 (below), "status": "<current>", "history": [HistoryEntry],
             "photos": [{ "slot": "photo.plate", "caption": "…", "photoId": "p1", "attachmentUuid": null, "url": "https://…/api/warranty/claims/:id/files/photo-p1" }] },
  "links": { "self": "…/claims/:id", "status": "…/claims/:id/status", "pdf": "…/files/pdf", "json": "…/files/json", "office": "https://…/admin/warranty/:id" }
}
HistoryEntry = { "id": 1, "at": "ISO", "state": "submitted", "note": "…", "actor": "warranty-bot | office:<name> | <staff id>",
                 "rma": null, "tracking": null, "eta": null, "invoice_ref": null, "next_action": null, "event_id": null, "servicem8": { "mode": "live", "noteUuid": "…", … } }
```

`infinity.warranty.v1`: `schema, claimId, isTest, job{uuid,number}, customer{name,contact,phone,email,preferredChannel}, site, installer, installJob,
installDate, failureDate, attendanceDate, visitDate (yyyy-mm-dd), tech{name,ewLicence,saa}, contractor{name,licence}, equipment{type,make,brand,model,serial,ratedKw,
phases,firmware,monitoring{platform,plant,siteId,access},registered,inverter{make,model,serial},battery{make,model,serial,serials[],kwh},location,covered,clearance,accessories[]},
array{panelMake,panelModel,panels,strings,layout}, fault{description,codes[],external,externalNote,leadUp,troubleshooting,caseRef},
tests{strings[{n,vocV,iscA,polarity,irPosMohm,irNegMohm}],irTestVoltage,acTerminalV,neContinuityOhm,acIrMohm,batteryDcV,meterTests,vdcStringsDisconnected},
photos[], outcome{action,safeToLeave,safeNote,customerTold,accessNotes,signedAt},
eligibility ("in_warranty"|"expired"|"unknown"|"not_our_install"|"external_fault"), eligibilityDetail{summary,termYears,termNote,expiresOn,claimDeadline,warnings[]},
brandRoute{brand,route,claimWindow,preApproval,returnRule,labour,sources[]}|null,
brandChecklist{brand,complete,items[{key,label,provided}]}, files{pdf,json,pdfUrl,jsonUrl,pdfAttachmentUuid,jsonAttachmentUuid}, createdAt`.
`photos[].url` and `files.pdfUrl/jsonUrl` are fetchable with the bot token; `photos[].attachmentUuid` / `files.*AttachmentUuid` are the ServiceM8 attachment uuids (null on test claims).

## Test claims (`isTest: true`)
Created by an admin with Office › Warranty › "Create test claim" (`POST /api/admin/warranty/test-claim`, admin session): fake customer, job number `TEST-nnnn`, no ServiceM8 job.
They go through the webhook and every endpoint here as normal, but **nothing is written to ServiceM8**: history `servicem8` is `{ "mode": "test", "wouldWrite": { "note": "…", "job": {…} } }`. Labelled TEST in the office lists.

## Webhook (new claim)
If the Worker secrets `WARRANTY_WEBHOOK_URL` and `WARRANTY_WEBHOOK_SECRET` are both set, each new claim (not a duplicate re-send) triggers:
```
POST <WARRANTY_WEBHOOK_URL>
Authorization: Bearer <WARRANTY_WEBHOOK_SECRET>
Content-Type: application/json

{ "claim_id": "uuid", "job_number": "10520", "brand": "GoodWe" }
```
5 s timeout, no retry; any 2xx is success. The result is kept on the first history entry: `servicem8.webhook = { "sent": true, "status": 200 }` (or `"error"`).
Unset: skipped silently. Fetch the claim with `GET /api/warranty/claims/:id` (or poll `?status=new`).

## GET /api/warranty/claims/:id/files/{pdf|json|photo-<photoId>|att-<attachmentUuid>}
Only files on that claim. `pdf` streams the claim PDF from the ServiceM8 job; `json` returns the claim JSON with the live status + history; photos are image bytes.

## POST /api/warranty/claims/:id/status
```json
{ "state": "rma_issued", "note": "GoodWe approved the exchange.", "rma": "RMA-12345", "tracking": null, "eta": null, "invoice_ref": null,
  "next_action": "Office: book the return install when delivered", "event_id": "optional-idempotency-key" }
```
Strings, max 2000 chars for `note`, 100 for the refs, 500 for `next_action` (kept on the claim as `nextAction` until a later post sets a new one; added to the diary note as "Next: …"). `rma_issued` needs `rma`; `shipped` needs `tracking` (unless already on the claim).
Effects: history entry; ServiceM8 diary note on the claim's job; `rma` → job PO field (`RMA <no>`, an existing non-RMA PO is kept in front);
`closed` → Warranty badge removed; `delivered` → push to the office "book the return install".
Response `201 { "ok": true, "duplicate": false, "entry": HistoryEntry, "claim": ClaimView }`; same `event_id` again → `200 {"duplicate": true, …}` with no new note.
Errors: `422 { "error": "…", "issues": { "state": "Unknown state…" } }`, `404 { "error": "Claim not found." }`, `400` bad JSON.

## Brand table
The built-in brand table is `config/warranty/brands.ts`. The office can replace rows without a code change: `node scripts/upload-warranty-brands.mjs brands.json`
(admin `POST /api/admin/warranty/brands {"brands":[…]}`, stored in the Durable Object, not in git). Staff read it with `GET /api/warranty/brands`.
