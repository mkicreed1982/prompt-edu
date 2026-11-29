# AgentVault Open — Complete Google AI Studio Export (`creedprompts.ai.studio`)

100% complete, untruncated static web library generated deterministically from `E:\landpage\content` with **zero Gemini API calls, zero TypeSafe API calls, and zero npm dependencies**.

## What Is Included (100% Verbatim, Zero Truncation)
- **90 complete free materials** spanning **330 verbatim source files (3.82 MB uncompressed text)**:
  - All **34 standalone `.md`, `.prompt`, and `.json` files** — byte-for-byte identical to `E:\landpage\content`.
  - All **43 Expert Persona Profile JSONs** (`Context Profiles Collection/*.json`) — 100% complete valid JSON (~952 KB, zero truncation).
  - All **10 ZIP Toolkits & Apps** unpacked into complete multi-file prompt modules (`business-architect`, `scroll-stopping-hooks`, `image-video-director`, `vibe-coding-copilot`, `learn-fast`, `prompt-engineer`, `humanizer`, `voice-extractor`, `skills-main`, `finsocrates-analyzer`) **plus** all unmodified `.zip` downloads in `public/downloads/`.
  - All **3 additional multi-file collections**: `Influencer` (all 4 `.txt` prompts + full extracted text of `How it works.docx`), `andrej-karpathy-skills` (all 9 files), and `antigravity-sdk-python` (all 165 source/doc/skill files) **plus** their `.zip` archives.
- **Zero API consumption:** `package.json` has `"dependencies": {}`, `server.mjs` makes zero outbound HTTP calls and reads zero API keys.
- **AI Studio + Cloud Run ready:** Binds `0.0.0.0` on `process.env.PORT || 3000` with automatic gzip compression and `GET /healthz`.

## Syncing Updates to `creedprompts.ai.studio`

1. Whenever you add or edit files in `E:\landpage\content`, regenerate everything with:
   ```powershell
   cd e:\landpage\content
   npm run build:catalog
   ```
2. Push `e:\landpage\content\exports\ai-studio-site` to your GitHub repo linked to Google AI Studio:
   ```powershell
   cd e:\landpage\content\exports\ai-studio-site
   git init
   git add .
   git commit -m "Sync 100% complete verbatim materials (90 items, 330 files)"
   git branch -M main
   git remote add origin https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
   git push -u origin main --force
   ```
3. In Google AI Studio (`https://ai.studio/apps/4de7ee07-fd60-439c-993f-8ca3dec48795`):
   - Either pull from your linked GitHub repository under **Settings → GitHub**, or open [aistudio.google.com/build](https://aistudio.google.com/build) → **+** → **Import from GitHub** and select `<YOUR_REPO>`.
   - Verify in the **Code** tab that `package.json` still has `"dependencies": {}` and zero `@google/genai` imports.
   - Click **Publish** → update `https://creedprompts.ai.studio`.
