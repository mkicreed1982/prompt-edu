# AgentVault Open — Complete Google AI Studio Export (`creedprompts.ai.studio`)

100% complete, untruncated static web library generated deterministically from `E:\landpage\content` with **zero Gemini API calls, zero TypeSafe API calls, zero npm dependencies**, a **bold red educational/testing disclaimer banner**, **Sources & Attribution footer**, and a **private Administrator-Only Multi-Upload Console**.

## Features Included
- **Bold Red Disclaimer Banner** near the top of the page stating all materials are educational, not financial advice, and prompts are strictly for testing purposes.
- **Sources & Attribution Footer** crediting:
  - Whop Real-Times AI Ops (`https://whop.com/machines-lab`)
  - X (`@chaos_fawdaa`)
  - Open-source Telegram channels
- **90 Complete Built-In Materials / 330 Verbatim Source Files (3.82 MB uncompressed text)** + **14 `.zip` archives** — zero truncation.
- **Private Administrator-Only Multi-Upload Console:**
  - Protected by server-side `ADMIN_PASSWORD` (fail-closed if unset; constant-time password check; brute-force rate limit; `HttpOnly; SameSite=Strict` HMAC-SHA256 session cookie).
  - Open via **Admin Upload Console** in the footer, `?admin=1`, or `Ctrl+Shift+A`.
  - Upload **multiple files repeatedly** across unlimited batches (`.prompt`, `.md`, `.txt`, `.json`, `.zip` auto-unpacked, `.docx` auto-extracted, and code files) — either **separate material per file** or **combined into 1 multi-file pack**.
  - Manage/delete admin-uploaded materials, and **Export / Restore Uploads Backup (.json)**.
- **Zero API Consumption:** `package.json` has `"dependencies": {}`, `server.mjs` makes zero outbound network calls and reads zero AI API keys.

## Enabling Administrator Uploads (`ADMIN_PASSWORD`)

### Option A: Locally on Windows (Recommended for permanent GitHub-backed updates)
```powershell
cd e:\landpage\content\exports\ai-studio-site
$env:ADMIN_PASSWORD = "choose-a-strong-private-password"
npm start
# Open http://localhost:3000/?admin=1, upload as many batches as you want, then git push!
```
Uploads save directly into `public/catalog-index.json`, `public/materials/`, and `public/downloads/`, so pushing to GitHub permanently bakes every upload into `creedprompts.ai.studio`.

### Option B: Directly on Live `creedprompts.ai.studio` (Google Cloud Run)
1. Open your published service in **Google Cloud Run Console → Edit & Deploy New Revision → Variables & Secrets**.
2. Add environment variable `ADMIN_PASSWORD` = your strong private password (never commit this to GitHub!).
3. *(Optional for permanent live storage across Cloud Run restarts)* Mount a Google Cloud Storage bucket volume and set `DATA_DIR=/mnt/data` — or click **Export Uploads Backup (.json)** in the Admin Console after uploading so you can restore anytime.

## Syncing to `creedprompts.ai.studio`
```powershell
cd e:\landpage\content\exports\ai-studio-site
git add .
git commit -m "Add disclaimer banner, attribution footer, and admin-only multi-upload console"
git push -u origin main --force
```
Then pull from GitHub in Google AI Studio (`4de7ee07-fd60-439c-993f-8ca3dec48795`) — choosing **Keep GitHub changes for all selected files** — and click **Publish**.
