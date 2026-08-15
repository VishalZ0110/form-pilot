# Form Pilot

A Manifest V3 Chrome extension that fills job-application and general web forms
using a profile you maintain locally and a large language model (LLM) endpoint
you configure. Everything runs client-side in the extension; the only network
call is to your own LLM endpoint.

## Features

- Store a profile (personal info, work history, education, documents, custom
  fields) in the extension's local IndexedDB.
- On activation (toolbar click or `Ctrl/Cmd+Shift+F`), extract form fields from
  the current page, including same-origin and cross-origin iframes.
- Send field descriptions and Tier-1 profile context to an OpenAI-compatible LLM
  endpoint. Tier-2 sensitive values (name, email, phone, address, IDs) are
  referenced by placeholder tokens and substituted locally after the LLM
  responds, so raw sensitive values never leave your machine.
- Show a review overlay before any DOM write so you can confirm, edit, or skip
  each field.
- Learn from corrections: per-domain, per-field overrides are stored and reused
  on future visits (skipping the LLM for those fields).
- Support arbitrary file uploads (resume, cover letter, etc.) from pre-stored
  file blobs.
- Extract the text of an uploaded resume/document (`.txt`, `.md`, `.html`,
  `.docx`, `.pdf`) and use it to answer experience/skills/tools questions
  (e.g. "Do you have experience with React?"). The extracted text is editable,
  and you choose per-document whether the AI may see it.
- Never auto-submits any form.

## Privacy model (Tier system)

- **Tier 1** (real values sent to the LLM): location, education, experience,
  work authorization, notice period, links, gender, veteran status, disability
  status, and custom fields you mark as Tier 1.
- **Tier 2** (placeholder-only, never sent): full name and name parts, email,
  phone, CTC, postal address, government ID numbers, bank details, and custom
  fields you mark as Tier 2.

Tier-2 values are referenced as `{{TIER2_*}}` tokens in the LLM prompt and
response. The extension resolves tokens to real values locally before writing to
the DOM.

## Setup

```bash
npm install
npm run build
```

Then in Chrome:

1. Open `chrome://extensions`.
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked** and select the `dist/` folder.
4. Open the options page (puzzle icon → "Options") and:
   - Fill in your profile: personal details, address, compensation, work
     authorization, education, work experience, links, identification, bank
     details, and any custom answers. Each section has its own **Save** button.
   - Fields are labelled so you can see what is **Shared with AI** (used to
     answer the form) versus **Private** (filled in locally, never sent to the
     AI).
   - Configure the AI endpoint (base URL, API key, model name) and test the
     connection.
   - Optionally store a resume/cover-letter file under **Documents**.
   - Add any companies under **Company history** if you want "have you worked
     at X" questions handled.
5. Open any job-application form and click the extension's "Fill this form"
   button or press `Ctrl/Cmd+Shift+F`.
6. Review the proposed values in the floating overlay, adjust anything you want,
   and click **Fill selected**.

## Development

```bash
npm run dev       # Vite dev server with CRXJS HMR (for extension pages)
npm run typecheck # tsc --noEmit
npm run build     # production build to dist/
```

## Folder structure

```
src/
├── background/
│   ├── index.ts        # message router, proposal building, trigger handlers
│   └── llmService.ts   # OpenAI-compatible client + testConnection
├── content/
│   ├── index.ts        # orchestrator: START_FILL → extract → propose → overlay → fill
│   ├── extractor.ts    # DOM field extraction + label association
│   ├── filler.ts       # DOM writer (native-setter, select/radio/checkbox/file/date/custom-dropdown)
│   ├── reviewOverlay.ts# shadow-DOM review panel
│   ├── fieldRegistry.ts# in-memory fieldId → HTMLElement map
│   └── messaging.ts    # content → background message helper
├── popup/
│   ├── popup.html
│   └── popup.ts
├── options/
│   ├── options.html
│   └── options.ts
├── lib/
│   ├── db.ts            # IndexedDB wrapper (profile, files, corrections, company history, settings)
│   ├── tokens.ts        # Tier-2 token map build/resolve
│   ├── promptBuilder.ts # system + user prompt assembly
│   ├── hash.ts          # normalizeLabel + fieldSignatureHash (sha256)
│   ├── provider.ts      # LLM provider detection + provider-specific error hints
│   ├── llmErrors.ts     # typed LLM error classification + retryable detection
│   └── extractText.ts   # extract text from .txt/.md/.html/.docx/.pdf uploads
└── types/index.ts      # shared interfaces
```

## Known limitations (MVP)

- No cloud sync of profile data.
- No encryption at rest for IndexedDB beyond browser/OS protections.
- No multi-step wizard automation — re-trigger the fill on each step of a
  multi-page application.
- Custom-dropdown automation is scoped to React-Select-style widgets; other
  bespoke widgets may require manual entry.
- The LLM is not validated against the endpoint beyond the Test Connection
  check; a wrong model id will surface as an HTTP error.
- `host_permissions: <all_urls>` is broad and intentional so the content script
  can read/write forms on any site.

## License

MIT — see [LICENSE](./LICENSE).
