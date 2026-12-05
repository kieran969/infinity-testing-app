# Infinity Electrical Solar — commissioning sheets

Mobile-first sheets for Infinity electricians in Perth. On site, you pick an open ServiceM8 job, photograph the data plates, confirm the prefilled test sheet, and save. That one action builds the PDF, attaches it to the job, and posts a short result note.

The sheet is aimed at solar PV and battery work in Western Australia: AS/NZS 3000 Section 8, AS/NZS 5033, AS/NZS 4777.1 and 4777.2, AS/NZS 5139, and the WA paperwork that follows (licence numbers, Notice of Completion, Electrical Safety Certificate). The how-to text on each check is guidance for a licensed electrician. The current standards and the manufacturer’s instructions take precedence.

This repository is public. Do not commit API keys, `.env.local`, or real customer jobs. The built-in jobs are fictional.

## Run it locally (mock mode)

Mock mode is the default when no ServiceM8 credential is set. It serves three fictional open jobs, sample nameplates and a fixed vision response so the whole flow runs without a key.

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000 on your phone or in a narrow browser window. The mock PIN is **2468** (or whatever you set as `APP_PIN`).

1. Search for job **10482**, Banksia Court.
2. Choose **Solar + Battery**.
3. On each data plate, use the matching photo already on the job (or the camera).
4. Confirm the prefilled values. Each one shows where it came from and a confidence flag. Empty means nothing supported it.
5. Record the tests. Pass / Fail / N/A, or a number. Out-of-range readings (insulation under 1 MΩ, Voc more than 5% from expected) are flagged.
6. On signage, the sample photos are checked against the sticker list.
7. Sign and tap **Save to ServiceM8**. The PDF and the job note are sent together.

In mock mode a button on the last step, **Mock only: mark empty checks Pass**, fills untouched Pass/Fail items and marks unmeasured numbers as N/A with a reason. It does not invent nameplate readings. The PDF is written to `.data/uploads/` and linked from the confirmation screen.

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
4. Name it Infinity Test and tap **Add**.
5. Open it from the icon. Use **Take photo** on a data plate or sticker. iOS opens the camera.
6. Offline reload of pages you have not opened yet needs a service worker, which iPhone supports for home-screen apps on iOS 16.4 and later. Drafts already on the phone stay either way.

### Android (Chrome)

1. Open the site in Chrome.
2. Tap **Install app** in the yellow hint, or the browser menu, then **Install app** (sometimes **Add to Home screen**).
3. Open Infinity Test from the icon. It runs standalone.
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
| unset | OpenAI if `OPENAI_API_KEY` is set, otherwise Anthropic if `ANTHROPIC_API_KEY` is set, otherwise mock vision in ServiceM8 mock mode, otherwise manual entry |
| `openai` | `gpt-4o` unless `OPENAI_VISION_MODEL` is set. Needs `OPENAI_API_KEY` |
| `anthropic` | `claude-sonnet-4-5` unless `ANTHROPIC_VISION_MODEL` is set. Needs `ANTHROPIC_API_KEY` |
| `mock` | Fixed readings for the sample nameplate files, and a fixed signage result for the sample label photos |
| `none` | No vision. Type the sheet. Signage becomes a tick box per area |

The model is told to omit anything it cannot see. Mock vision returns nothing for a photo that is not one of the sample attachments, so a camera shot in the demo stays blank until you set a real key. Signage then falls back to the manual tick for that area.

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

## Deploying

Vercel, or any Node host:

- Build command: `npm run build`
- Start: `npm start` (Vercel runs this for you)
- Set `SERVICEM8_MODE=live`, `SERVICEM8_API_KEY` or `SERVICEM8_ACCESS_TOKEN`, `APP_PIN`, and a long random `APP_SESSION_SECRET`
- Set a vision key if you want plate and sticker reading. Without one, the sheet is manual
- Do not set the mock PIN in production

Mock uploads use the local disk (`.data/`), which disappears on serverless hosts. Live mode uploads straight to ServiceM8 and does not need a disk.

The PDF is an A4 certificate: black header, yellow rule, the logo, the company name, the result, the recorded tests, the signage check and photos, the signature, and a footer with the page number.

## Offline

- Drafts autosave in IndexedDB on the phone.
- The service worker (`public/sw.js`) caches the shell, icons and pages you have opened. API calls are not cached.
- If save fails or the phone is offline, the PDF payload is queued and posted when the browser fires `online`.
- The confirmation screen names the file and offers **Retry upload** if it did not land.
