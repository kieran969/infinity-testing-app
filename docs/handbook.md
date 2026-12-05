# Staff handbook in the app

- The content is **not in git** (this repo is public). It lives in the TimesheetStore Durable Object (`handbook_pages`), readable only with a staff PIN session.
- Upload / update (replaces the whole handbook): `APP_PIN=… node scripts/upload-handbook.mjs /path/to/handbook-folder [base-url]`.
  `index.md` first, then the order of its Contents table; `questions-checklist.md` is office-only. The Warranty bot's
  `/workspace/warranty/manufacturer_playbook.md` is added as the last page when it exists.
- Pages: `/handbook` (list, search, Download PDF), `/handbook/<slug>#<heading-id>`. Markdown: headings, lists, tables, quotes, links.
- API (session): `GET /api/handbook`, `GET /api/handbook/<slug>`, `GET /api/handbook/search?q=`, `GET /api/handbook/pdf`; office: `POST /api/admin/handbook {pages:[{slug,title,md,adminOnly,order}], replace}`.
- AI assistant: each question pulls matching handbook sections (keyword/chunk search) into the prompt with the signage reference.
  How-to answers show the handbook's numbered steps word for word (the AI only picks the sections), with "Open full section".
  Warranty scenarios add the brand table and the Warranty Claim form, and an "Open Warranty Claim form for this job" button.
- Voice: mic → `POST /api/assistant/transcribe` (OpenAI gpt-4o-mini-transcribe, falls back to whisper-1); read aloud →
  `POST /api/assistant/speech` (OpenAI gpt-4o-mini-tts, falls back to the phone's own voice); step-by-step mode with "next / repeat / back / stop".
- `config/handbook/example.md` is a fake example page (format reference only).
