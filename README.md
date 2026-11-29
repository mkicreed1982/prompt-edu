# AgentVault Open — Complete Google AI Studio Export (`creedprompts.ai.studio`)

100% complete, untruncated static web library generated deterministically from `E:\landpage\content` with **zero Gemini/TypeSafe AI API consumption**, **zero npm dependencies**, a **bold red educational/testing disclaimer banner**, **Sources & Attribution footer**, and an **Administrator-Only Multi-Upload Console with automatic GitHub sync**.

## Features Included
- **Bold Red Disclaimer Banner** near the top of the page stating all materials are educational, not financial advice, and prompts are strictly for testing purposes.
- **Sources & Attribution Footer** crediting Whop Real-Times AI Ops (`https://whop.com/machines-lab`), X (`@chaos_fawdaa`), and open-source Telegram channels.
- **Complete Verbatim Materials + `.zip` Archives** — zero truncation.
- **Administrator-Only Multi-Upload Console (`/?admin=1`, footer button, or `Ctrl+Shift+A`):**
  - Protected by server-side `ADMIN_PASSWORD` (constant-time check, brute-force rate limit, `HttpOnly; SameSite=Strict` signed session cookie).
  - Upload multiple files repeatedly across unlimited batches (`.prompt`, `.md`, `.txt`, `.json`, `.zip` auto-unpacked, `.docx` auto-extracted, and code files).
  - **Automatic GitHub Sync (`GITHUB_TOKEN` + `GITHUB_REPO`):**
    1. Every admin upload, delete, or backup restore creates **1 atomic commit** straight onto your GitHub `main` branch (`public/catalog-index.json`, `public/materials/<id>.json`, `public/downloads/<id>.zip`).
    2. On Cloud Run cold start (and via **Sync From GitHub** in the Admin Console), `server.mjs` hydrates the latest `catalog-index.json` and on-demand caches newly uploaded materials/zips from GitHub so live uploads survive restarts even before re-publishing in Google AI Studio.
    3. Whenever you open Google AI Studio, click **Settings (⚙️) → GitHub → Pull** to bring all live uploads into the AI Studio workspace.

## Secrets Configuration (Google AI Studio → Settings → Secrets)
Never commit secrets to GitHub. Configure these 3 secrets inside Google AI Studio:
- `ADMIN_PASSWORD` — your private administrator login password
- `GITHUB_TOKEN` — Fine-Grained GitHub PAT scoped to **only this repo** (`Contents: Read and write`)
- `GITHUB_REPO` — `owner/repo` (or full `https://github.com/owner/repo` URL; optional `GITHUB_BRANCH` defaults to `main`)

## One-Time Push to Deploy Auto-Sync
```powershell
cd e:\landpage\content\exports\ai-studio-site
git add .
git commit -m "Enable automatic GitHub sync for live admin uploads"
git push origin main
```
Then in Google AI Studio (`4de7ee07-fd60-439c-993f-8ca3dec48795`): **Settings (⚙️) → GitHub → Pull** → choose **Keep GitHub changes for all selected files** → click **Publish**.
