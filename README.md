# Infinity App

Infinity Electrical & Solar's field documents app (worker `infinity-testing-app`, https://infinity-testing-app.kieran-88b.workers.dev). Mobile-first, for Infinity electricians in Perth. Search a ServiceM8 job (job number, work order / PO, client or address), pick a form, fill it in, and save. That one action builds the PDF, attaches it to the job, and posts a diary note. Saves made offline are queued on the phone and upload when signal returns.

Forms in the app:

| Form | What it is | PDF name |
| --- | --- | --- |
| Programmed Take 5 | Programmed FM / Loc8 safety self assessment (IES-T5-01). Picked by default on Loc8 / Programmed jobs. | `TAKE5_JOB-<Loc8>_WO<works order>_V<visit>_<date>.pdf` |
| Solar Install Take 5 | Pre-start safety assessment for installs (IES-T5-02). | `SOLAR_TAKE5_<job>_DAY<n>_<date>.pdf` |
| Solar Test & Report | Client-facing report: data plates prefill, commissioning tests, photo gallery, result, recommendations, signature. | `Infinity-Solar-Test-Report-<job>-<date>.pdf` |
| Solar Testing sheet | The original commissioning sheet, unchanged. | `Infinity-Commissioning-<job>-<variant>-<date>.pdf` |

The floating **AI** button is on every screen. It knows the current job, form and equipment, and answers signage questions from `config/knowledge/signage-reference.json` (the same list the sticker photo check uses).

## Adding a form

Forms are a registry. Every form is one definition file rendered by the shared job page, sheet page, field controls, validation, PDF renderers, save and offline queue. No new pages are needed.

1. Create `config/forms/<my-form>.ts` and export a `FormDefinition` (see `config/forms/registry-types.ts`):
   - `template`: `id`, `name`, `kind: "form"`, `sectionIds`, and `form` (PDF title, subtitle, form code, header fields, proceed banner).
   - `sections`: sections and fields. Field types: `text`, `textarea`, `number`, `date`, `time`, `select`, `choice` (button group), `multi` (tick list with Other), `staffMulti` (tick several electricians plus typed lines for others), `passfail`, `signature`. Give a name field `staff: { licence, saa, remember }` to make it the electrician dropdown, and mark the linked fields `staffOf: "<name field>"` (see "Electrician list" below). Use `required`, `showIf: { field, in: [...] }` (`"*"` = any value), `badValues` (answer turns red and needs a note), `photoEvidence` (optional photo), `photoPrompt` (prompted photo, never blocks), `minOk` / `maxOk`. A section's `layout` (`details`, `checks`, `hazards`, `declaration`) sets how it prints. `config/forms/helpers.ts` has `yes()`, `hazardFields()` and `photosSection()`.
   - `pdf`: `"take5"` (safety forms), `"report"` (client report) or `"noc"` (NOC & ESC: ESC draft + eNotice lodgement pack PDF + JSON). `usesPlates` / `usesSignage` turn on the data plate step and the sticker check.
   - Optional `fromTest(values)` (fill from the latest test sheet / report for the job on the phone), `check(values)` (form-level rules that go red on save), and per-field `enotice` labels / section `enotice` screens for the lodgement pack.
   - `filename`, `matches` (recognises its saved PDFs so the job page can list them as done), `prefill(job)`, optional `suggest(job)` (default pick), `assistantContext`, `noteTitle`.
2. Add it to `FORMS` in `config/forms/index.ts`. The picker shows it straight away, grouped by `group`.
3. Add a test in `tests/forms.test.ts` (validation and a PDF render), then `npm test`.

Rules a form gets for free: missing required items go red on save, a field with a bad answer needs a note, any hazard still High/Extreme after controls blocks "Safe to proceed", and "Safe to proceed: No" needs a reason.

The sheet is aimed at solar PV and battery work in Western Australia: AS/NZS 3000 Section 8, AS/NZS 5033, AS/NZS 4777.1 and 4777.2, AS/NZS 5139, and the WA paperwork that follows (licence numbers, Notice of Completion, Electrical Safety Certificate). The how-to text on each check is guidance for a licensed electrician. The current standards and the manufacturer’s instructions take precedence.

This repository is public. Do not commit API keys, `.env.local`, or real customer jobs. The built-in jobs are fictional.

## NMI and meter number

Every form and the report read the NMI and meter number from the ServiceM8 job description (`lib/parse/site-ids.ts`; labels like `NMI:`, `NMI -`, `Meter No:`, `Meter Number:`). They show "From job description" and stay editable. An NMI is checked: 10 characters (11 with the AEMO check digit), Western Power NMIs start 8001 or 8002, and the check digit must match. A wrong one goes red and blocks the save until fixed or marked not available.

## NOC & ESC

The "NOC & ESC" card prepares the WA Notice of Completion and Electrical Safety Certificate for lodgement in eNotice. Sections follow the eNotice screens. It prefills from the job (address split into eNotice fields, NMI/meter/RRN from the description, site contact), the latest test sheet or report saved on the phone (generators, inverters and batteries with serials, date tested, electrician), the electrician list and EC15355. Saving uploads three files to the job (`ESC-DRAFT-for-lodgement-…pdf`, `eNotice-lodgement-pack-…pdf` and `.json`) with the diary note "NOC/ESC prepared, NOT yet lodged". **The app never lodges anything.** Under r.52B(4D) of the Electricity (Licensing) Regulations 1991 the ESC must be prepared through eNotice, so the PDF is a draft only.

## Electrician list

Every place a form asks for the electrician (the test sheet, both Take 5s, the report, sign-off blocks and worker lists) is a dropdown of Infinity's electricians. Picking one fills the name, electrical licence number and SAA accreditation number, and the PDFs print all three. "Other (type details)" is for a subcontractor: name, licence and SAA are typed by hand. The Take 5 worker lists let you tick several people. The phone remembers the last electrician picked and uses them as the default on the next form.

The real list is **not in this repository** (it is public). It is the `STAFF_ROSTER` Worker secret, served to signed-in phones by `GET /api/staff` (PIN session required, `Cache-Control: private, no-store`) and cached on the phone so the pickers work offline. Without the secret, mock mode uses the fake list in `config/staff.example.json` and a live account shows an empty list (only "Other").

`STAFF_ROSTER` is a JSON array, same shape as the example file:

```json
[
  { "id": "sam-example", "name": "Sam Example", "licence": "EW000001", "saa": "S0000001" }
]
```

`id` is optional (made from the name). Licence and SAA numbers are uppercased and spaces removed. To update it, keep the JSON in a file outside the repo and pipe it in, so it never lands in shell history or git:

```bash
npx wrangler secret put STAFF_ROSTER < /path/outside/repo/staff-roster.json
```

Secret changes take effect straight away; phones pick up the new list next time they open a job while online. For a local preview, put `STAFF_ROSTER=[...]` on one line in `.dev.vars` (gitignored).

## Timesheets and leave

Staff sign in with their **own 6-digit PIN** and land on **Timesheet** (`/time`): Check in, optional breaks, Check out.
Each check in/out records the time and the phone's GPS (lat/lng/accuracy). If location is denied or times out (10 s) it
still saves, marked "no GPS". With no signal the tap is kept on the phone with its real time and sent when back online
(marked "offline").

- **Reminders** (Web Push): 7:00 and 18:00 Perth, Mon-Fri (cron `0 23 * * SUN-THU`, `0 10 * * MON-FRI` UTC). Anyone not
  checked in / out gets "You haven't checked in - what time did you start?", which opens `/time/late`. Typed times are
  flagged **entered late**. WA public holidays (2026-2027 list in `lib/timesheets/time.ts`; add 2028 when the WA
  government publishes it) and anyone on leave (in the app or in ServiceM8 availability) are skipped.
  iPhone: notifications only work from the Home Screen icon (iOS 16.4+); the app asks with a "Turn on reminders" banner.
- **Leave** (`/time/leave`): Sick, Annual, Personal/Carer's, Unpaid; date range or part day; note; certificate photo for
  sick. Sick is approved straight away and the admin gets a push. Others wait for the admin to approve/decline in
  **Office** (`/admin`); the person gets a push with the decision.
- **Office view** (`/admin`, admin PIN or the shared office PIN): week grid per person (hours/day, worked, leave,
  total), flags (late, edited, offline, no GPS, not checked out), GPS map links, a read-only ServiceM8 cross-check
  (nearest ServiceM8 clock on/off or recorded job check-in, flagged if > 30 min or > 1 km apart; the ServiceM8 API has
  no GPS history), edits with a required reason (audit trail), leave approvals, notification log, CSV/PDF export.
- **Export for automation**: `GET /api/admin/timesheets/weekly?week=YYYY-MM-DD&format=csv|pdf` with
  `Authorization: Bearer $TIMESHEET_EXPORT_TOKEN` (any day of the week; Mon-Sun).

Storage is one SQLite-backed Durable Object (`TimesheetStore`, binding `TIMESHEETS`). No D1.

### Staff PINs (private)

`STAFF_ACCOUNTS` (secret) is a JSON list like `config/staff-accounts.example.json` but with `pinHash` instead of `pin`
(HMAC-SHA256 with the `PIN_PEPPER` secret). Make it from a private staff list and a ServiceM8 `staff.json` export:

```bash
node scripts/make-staff-accounts.mjs --staff <private>/timesheet-staff.json --sm8 <private>/sm8-staff.json \
  --pepper <private>/pin-pepper --out <private>/staff-accounts.json --pins <private>/staff-pins.txt --keep
npx wrangler secret put STAFF_ACCOUNTS < <private>/staff-accounts.json
```

Never commit those files. Changing a person's PIN logs out their old phone.

**Office → Staff & PINs** (`/admin/staff`, admins only) shows who is signed in on a phone, who has reminders on and
their last check-in. **Reset PIN** makes a new random PIN, stores it hashed in the Durable Object (it overrides
`STAFF_ACCOUNTS`), signs the old phone out, and shows the PIN once with **Copy** and **Text it to them** (an `sms:` link
on the admin's own phone, prefilled with the ServiceM8 mobile). The new PIN is also kept encrypted to
`PIN_SYNC_PUBLIC_KEY`; `scripts/sync-staff-pins.mjs` (run on the box with the private key) writes it into the private PIN list. The shared `APP_PIN` still works as an
office/admin login. Logins last 180 days on the phone. 8 wrong PINs in 15 minutes locks that address for 15 minutes.

### Secrets and flags

| Name | What |
| --- | --- |
| `STAFF_ACCOUNTS`, `PIN_PEPPER` | personal PIN logins (secrets) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (optional) | Web Push (secrets; raw P-256 keys, base64url) |
| `TIMESHEET_EXPORT_TOKEN` | bearer token for the weekly export (secret) |
| `LEAVE_SM8_BLOCK` | `availability` (set in wrangler.jsonc; code default `off`) / `jobactivity` / `off`: block approved and sick leave in ServiceM8 as a staff-leave availability entry (fixed uuid per leave, so retries never duplicate; cancelling sets it active:0). `jobactivity` also needs `LEAVE_SM8_JOB_UUID` (a "Staff leave" job). The exact writes are shown on each leave card. |
| `SMS_FALLBACK`, `GHL_API_KEY`, `GHL_LOCATION_ID`, `GHL_FROM_NUMBER` | SMS when a person has no push device, via GoHighLevel. Off by default. |
| `LEAVE_DAY_HOURS` | hours in a full leave day (default 7.6) |
| `APP_ORIGIN` | link base in notifications (default the workers.dev URL) |

## Run it locally (mock mode)

Mock mode is the default when no ServiceM8 credential is set. It serves three fictional open jobs, sample nameplates and a fixed vision response so the whole flow runs without a key.

```bash
npm install
cp .env.example .env.local
npm run dev
```

`npm run dev` is the Vite dev server on port 3000. To preview the built Worker the way Cloudflare will run it:

```bash
npm run build
npx wrangler dev --config dist/server/wrangler.json --port 8787
```

Open that URL on your phone or in a narrow browser window. With no ServiceM8 key the PIN is **2468** (or whatever you set as `APP_PIN`). Setting `SERVICEM8_API_KEY` turns mock mode off.

1. Search for job **10482**, Banksia Court.
2. Choose **Solar + Battery**.
3. Data-plate and sticker photos are optional. Use a job photo or the camera when you have one. You can still type the details.
4. Confirm the prefilled values. Each one shows where it came from and a confidence flag. Empty means nothing supported it.
5. Record the tests. Pass / Fail / N/A, or a number. Out-of-range readings (insulation under 1 MΩ, Voc more than 5% from expected) are flagged.
6. On signage, the sample photos are checked against the sticker list.
7. Sign and tap **Save to ServiceM8**. The PDF and the job note are sent together.

In mock mode a button on the last step, **Mock only: mark empty checks Pass**, fills untouched Pass/Fail items and marks unmeasured numbers as N/A with a reason. It does not invent nameplate readings. On the Worker the PDF is stored in the R2 bucket bound as `SHEETS`. A local Node test run without that binding writes `.data/uploads/` instead.

```bash
npm test
npm run typecheck
```

## Install on your phone

The app is a Progressive Web App. After it is deployed (or you are on the same Wi-Fi as `npm run dev`), add it to the home screen. It opens full screen, without the browser bar. The camera uses the system camera via a file input, which works in standalone mode on iPhone and Android. Drafts are stored on the phone (IndexedDB). The service worker keeps the app shell so a sheet you have already opened can be reopened with poor signal. A finished sheet that cannot upload is queued and sent when you are back online.

You will also see an **Install on your phone** hint inside the app until you dismiss it or the app is already running from the home screen. On Android, that hint includes an **Install app** button when the browser offers one.

### iPhone (Safari)

1. Open the site in Safari (not inside another app).
2. Tap the **Share** button.
3. Tap **Add to Home Screen**.
4. Name it Infinity App and tap **Add**.
5. Open it from the icon. Use **Take photo** on a data plate or sticker. iOS opens the camera.
6. Offline reload of pages you have not opened yet needs a service worker, which iPhone supports for home-screen apps on iOS 16.4 and later. Drafts already on the phone stay either way.

### Android (Chrome)

1. Open the site in Chrome.
2. Tap **Install app** in the yellow hint, or the browser menu, then **Install app** (sometimes **Add to Home screen**).
3. Open Infinity App from the icon. It runs standalone.
4. **Take photo** opens the camera. Drafts and a queued upload survive losing signal.

Icons and colours are the Infinity mark on black, with the site yellow `#f8c321`. They live in `public/icons/` and `public/manifest.webmanifest`. Replace those PNGs if the logo changes, and keep `public/brand/logo.png` in sync. The header and the PDF both use that one logo file.

## Going live with ServiceM8

Create `.env.local` from `.env.example`.

### API key (private app)

1. In ServiceM8, go to **Settings → API Keys** and create a key for this account. You do not need a developer account for a private key.
2. Set `SERVICEM8_API_KEY` to that value and `SERVICEM8_MODE=live`.
3. Requests send it as the `X-API-Key` header, which is what ServiceM8 documents for private applications. The key stays on the server. The browser only talks to this app.

The key needs to be able to read jobs, companies, notes and attachments, and to create notes and attachments.

Leave `SERVICEM8_MODE=mock` until the key is in place. If the mode is `live` and the key is missing, job loads fail instead of silently showing sample jobs.

### Switching to OAuth

Use OAuth when this should be a ServiceM8 add-on, or when you do not want a long-lived API key on the server. The app already prefers `SERVICEM8_ACCESS_TOKEN` over the API key: if the token is set, requests use `Authorization: Bearer <token>` and the API key is not sent.

1. Register as a ServiceM8 development partner and create an add-on. You can keep it unlisted.
2. Note the App ID and App Secret. The secret stays on the server only.
3. Send the user to the authorize URL:

   `https://go.servicem8.com/oauth/authorize?response_type=code&client_id=APP_ID&scope=SCOPES&redirect_uri=REDIRECT`

   Scopes this app needs:

   `read_jobs read_customers read_job_notes publish_job_notes read_attachments manage_attachments`

4. Exchange the `code` at `https://go.servicem8.com/oauth/access_token` with `grant_type=authorization_code`, `client_id`, `client_secret`, `code` and the same `redirect_uri`.
5. Put the returned `access_token` in `SERVICEM8_ACCESS_TOKEN`. Tokens last about an hour. Refresh them with `grant_type=refresh_token` and the `refresh_token` from the same response, then replace `SERVICEM8_ACCESS_TOKEN`. v1 does not run that refresh by itself.

Attachment downloads follow ServiceM8’s redirect and do **not** forward the API key or bearer token to the file host.

## Vision

Nameplates and signage photos are read on the server.

| `VISION_PROVIDER` | Behaviour |
| --- | --- |
| unset | OpenAI when `OPENAI_API_KEY` is set (the default). Otherwise Anthropic if `ANTHROPIC_API_KEY` is set. Otherwise mock vision in ServiceM8 mock mode, or manual entry when ServiceM8 is live |
| `openai` | `gpt-4.1-mini` unless `OPENAI_VISION_MODEL` is set (`gpt-4o` is the stronger alternative). Needs `OPENAI_API_KEY` |
| `anthropic` | `claude-sonnet-4-5` unless `ANTHROPIC_VISION_MODEL` is set. Needs `ANTHROPIC_API_KEY` |
| `mock` | Fixed readings for the sample nameplate files, and a fixed signage result for the sample label photos |
| `none` | No vision. Type the sheet. Signage becomes a tick box per area |

A yellow **AI** button on the test sheet opens a chat. **Check my results** explains suspicious readings without changing them. **How do I do this test?** uses the guidance already stored on that section. The assistant needs `OPENAI_API_KEY` and a network connection; offline it says “AI needs signal”. You can optionally include the review in the PDF. OpenAI reads the job notes and the photos. It must quote the note for a text fact, and it must omit anything it cannot see on a plate or sticker. The reply is JSON. Fields that are not quoted, or that use an unknown shape, are dropped. What remains is still shown with a source and a confidence flag, and the electrician confirms it before the sheet can be saved. Small serials are easy to misread. Mock vision returns nothing for a photo that is not one of the sample attachments, so a camera shot in the demo stays blank until `OPENAI_API_KEY` is set. Signage then falls back to the manual tick for that area. There is no Workers AI binding.

## What is on the sheet

Templates live in `config/templates/` and are loaded as data. You can add or reword a field without changing TypeScript. Restart or redeploy after editing.

| File | What it controls |
| --- | --- |
| `templates.json` | Solar only, Battery only, Solar + Battery, and which sections each includes |
| `sections.json` | Sections, fields, units, limits, and the how-to guidance |
| `signage.json` | Sticker name, wording, where it goes, clause, and which template it belongs to |
| `signage-mock.json` | The mock vision result for the sample photos |
| `plates.json` | Inverter, battery and panel capture slots |

`scripts/build-templates.mjs` can regenerate those JSON files. If you have hand-edited the JSON, do not run the script or it will overwrite your edits.

A number field can set `minOk`, `maxOk`, or `tolerancePercent` plus `expectedField`. A pass/fail field is Pass, Fail or N/A. N/A requires a reason. The check **No parallel MEN** also requires a note. Every test field has a `guidance` object: `instrument`, `steps`, `connect`, `safety`, `acceptable`, and `clause`.

Mandatory groups include visual inspection, earthing continuity, AC insulation at 500 V d.c., polarity, circuit connections, earth fault-loop (or the alternative method), RCDs, per-string PV tests, isolators, inverter grid-protection settings, battery location and clearances, and alternative-supply tests (anti-islanding time, no backfeed, switchover time, MEN in islanded mode, no parallel MEN, neutral continuity, MEN continuity, backup RCD, polarity, phase rotation, backup fault-loop). WA fields cover the electrician’s licence, the contractor licence, and the Notice of Completion and Electrical Safety Certificate numbers (N/A with “Not yet lodged” is allowed on site).

Signage is one step with three photo areas: inverter, battery (when the template has a battery) and switchboard. The reference list stays behind “Required stickers”. The vision result is Correct or Needs attention, with each sticker present, missing, wrong, illegible or not in the photo. Needs attention must be overridden with a note before save. That note is printed on the PDF.

## Branding

`config/theme.ts` is the only colour source. Yellow `#f8c321` and ink `#121212` are the tokens from [infinityelectricalsolar.com.au](https://www.infinityelectricalsolar.com.au). The logo file is `public/brand/logo.png`.

## Deploying on Cloudflare Workers

The app runs on Cloudflare Workers through [vinext](https://github.com/cloudflare/vinext) (the supported Next.js-on-Workers path) and Wrangler. The Worker name is `infinity-testing-app` in `wrangler.jsonc`. There is no shared CDN or image cache: pages are dynamic, and the logo is a static file.

Drafts and the offline upload queue stay in IndexedDB on the phone. Photos stay on the phone until Save, then go to ServiceM8 in the same request. Live mode does not need R2: the PDF is the ServiceM8 attachment. The `SHEETS` R2 binding is optional and is only for keeping a copy of a mock-mode PDF. This account does not have R2 enabled, so the default config leaves that binding out.

Build, then preview the built Worker locally:

```bash
npm install
npm run build
npx wrangler dev --config dist/server/wrangler.json --port 8787
```

`npm run preview` is the same Wrangler command. With no secrets, the preview is mock mode and the PIN is 2468.

### First-time remote setup

Log in once with `npx wrangler login`. That chooses the Cloudflare account. If the login can see more than one account, set `CLOUDFLARE_ACCOUNT_ID` in the shell (or `account_id` in `wrangler.jsonc`) before deploy. Do not commit the account id if you would rather keep it only in the shell.

Skip the R2 bucket. Live mode never writes it, and `npm run deploy` does not declare the `SHEETS` binding.

If the account later has R2 and you want mock-mode PDFs stored there:

```bash
npx wrangler r2 bucket create infinity-testing-app-sheets
npm run deploy:r2
```

`deploy:r2` builds, adds the `SHEETS` binding to `dist/server/wrangler.json`, and deploys. The source `wrangler.jsonc` stays without R2 so the next plain deploy still works on an account that cannot use R2.

### Secrets

Secrets are Worker secrets, not files in the repo. Put each one with `wrangler secret put` (it prompts; do not pass the value on the command line). Setting `SERVICEM8_API_KEY` or `SERVICEM8_ACCESS_TOKEN` turns mock mode off. Leave both unset if you want the deployed demo to stay on the fictional jobs.

Run these from the repo root. Wrangler reads `wrangler.jsonc` and targets the Worker `infinity-testing-app`. It prompts for the value. Do not put the value on the command line.

```bash
npx wrangler secret put SERVICEM8_API_KEY
npx wrangler secret put SERVICEM8_ACCESS_TOKEN
npx wrangler secret put APP_PIN
npx wrangler secret put APP_SESSION_SECRET
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler secret put STAFF_ROSTER < /path/outside/repo/staff-roster.json
```

| Secret | Required | What it does |
| --- | --- | --- |
| `SERVICEM8_API_KEY` | For a live account | Private-app key, sent as `X-API-Key`. Turns mock off. |
| `SERVICEM8_ACCESS_TOKEN` | Only for OAuth | Bearer token. Turns mock off. Prefer this instead of the API key when you use OAuth. |
| `APP_PIN` | Yes, once live | Shared sign-in PIN. Mock mode uses 2468 if this is unset. |
| `APP_SESSION_SECRET` | Yes, once live | Signs the session cookie. Required when a ServiceM8 credential is set. |
| `OPENAI_API_KEY` | For plate, note and sticker reading | Default model is `gpt-4.1-mini`. Set `OPENAI_VISION_MODEL=gpt-4o` for the larger model. Without this key, live mode is manual entry. |
| `ANTHROPIC_API_KEY` | Optional | Used when OpenAI is unset, or when `VISION_PROVIDER=anthropic`. |
| `STAFF_ROSTER` | Yes, once live | Infinity's electricians as JSON (name, licence, SAA). See "Electrician list". Unset: fake example list in mock mode, empty when live. |

Optional plain vars (not secrets), if you want them different from the defaults in code: `SERVICEM8_API_BASE`, `VISION_PROVIDER`, `OPENAI_VISION_MODEL`, `ANTHROPIC_VISION_MODEL`. For a local Wrangler preview of live mode, put the same names in `.dev.vars` (gitignored). Wrangler loads that file automatically.

### Deploy

This does not run from CI here. From a machine that is logged into the Cloudflare account:

```bash
npm run build
npx wrangler deploy --config dist/server/wrangler.json
```

`npm run deploy` is that build and deploy, with no R2 binding. Use `npm run deploy:r2` only after the account can create R2 buckets. `wrangler secret put` uploads the secret and deploys the current Worker version, so set secrets after the first code deploy, or deploy again afterwards.

### Bindings

| Binding | Type | Name |
| --- | --- | --- |
| `ASSETS` | Workers static assets | Built client (`dist/client`), including the logo, icons, and sample photos |
| `SHEETS` | R2, optional | Bucket `infinity-testing-app-sheets`, only with `npm run deploy:r2` |

No KV or D1. Live deploys do not create or bind R2. The Worker uses the `nodejs_compat` flag so PDF generation and the session HMAC can run.

The PDF is an A4 certificate: black header, yellow rule, the logo, the company name, the result, the recorded tests, the signage check and photos, the signature, and a footer with the page number.

## Offline

- Drafts autosave in IndexedDB on the phone.
- The service worker (`public/sw.js`) caches the shell, icons and pages you have opened. API calls are not cached. The file in git uses `infinity-shell-v25`, which is the cache name on the live worker. `vite build` rewrites `dist/client/sw.js` to `infinity-shell-<git sha>` (or `INFINITY_SW_VERSION` if that is set) so the next deploy drops the old shell cache without editing the file by hand.
- If save fails or the phone is offline, the PDF payload is queued and posted when the browser fires `online`.
- The confirmation screen names the file and offers **Retry upload** if it did not land.
