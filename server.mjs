import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { gzipSync, inflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

/**
 * Zero-dependency static + Admin-Only Multi-Upload + GitHub Auto-Sync HTTP server
 * for Google AI Studio Build & Cloud Run.
 *
 * Guarantees:
 * - Zero AI API consumption (no Gemini API, no TypeSafe API, zero npm dependencies).
 * - Public visitors have strictly read-only access.
 * - Administrator uploads/deletes require server-side ADMIN_PASSWORD + signed HttpOnly cookie.
 * - When GITHUB_TOKEN and GITHUB_REPO are configured in server secrets:
 *     1. Every admin upload, delete, or backup restore creates 1 atomic commit on GitHub.
 *     2. On Cloud Run cold start (and via Admin "Sync From GitHub"), the server hydrates
 *        the latest catalog-index.json and on-demand caches any newly uploaded materials/zips
 *        from GitHub so live uploads never vanish across restarts.
 * - Binds 0.0.0.0 on process.env.PORT || 3000.
 */

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const STORAGE_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : PUBLIC_DIR;
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

const MAX_UPLOAD_BODY_BYTES = 32 * 1024 * 1024; // 32 MiB per batch upload
const SESSION_COOKIE_NAME = 'av_admin_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_LOGINS = 10;

const failedLoginAttempts = new Map();

const githubSyncState = {
  lastSyncAt: null,
  lastCommitSha: null,
  lastCommitUrl: null,
  lastError: null,
};

let githubWriteQueue = Promise.resolve();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.prompt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.zip': 'application/zip',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const COMPRESSIBLE_EXTS = new Set([
  '.html',
  '.css',
  '.js',
  '.mjs',
  '.json',
  '.prompt',
  '.md',
  '.txt',
  '.svg',
]);

const TEXT_EXTENSIONS = new Set([
  '.md',
  '.txt',
  '.prompt',
  '.json',
  '.py',
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.css',
  '.html',
  '.yaml',
  '.yml',
  '.toml',
  '.sh',
  '.bat',
  '.mdc',
  '.cfg',
  '.ini',
  '.env',
  '.example',
  '.gitignore',
  '.sql',
  '.xml',
  '.csv',
]);

const SKIP_INLINE_FILENAMES = new Set([
  'bun.lock',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
]);

const VALID_KINDS = new Set(['AI Setup', 'Skill', 'Persona Profile', 'Collection & SDK']);
const VALID_DIFFICULTIES = new Set(['Beginner', 'Intermediate', 'Advanced', 'All Levels']);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

// ================= GITHUB SYNC CONFIG & ATOMIC COMMIT CLIENT =================

function getGitHubConfig() {
  const token = (process.env.GITHUB_TOKEN || '').trim();
  const rawRepo = (process.env.GITHUB_REPO || '').trim();
  const branch = (process.env.GITHUB_BRANCH || 'main').trim() || 'main';
  const apiBase = (process.env.GITHUB_API_BASE || 'https://api.github.com').replace(/\/+$/, '');
  const pathPrefix = (process.env.GITHUB_PATH_PREFIX ?? 'public')
    .replace(/^\/+|\/+$/g, '');

  if (!token || !rawRepo) {
    return null;
  }

  // Accept "owner/repo" OR "https://github.com/owner/repo(.git)"
  let cleaned = rawRepo
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/^git@github\.com:/i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');

  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length !== 2) {
    return null;
  }

  return {
    token,
    owner: parts[0],
    repo: parts[1],
    fullRepo: `${parts[0]}/${parts[1]}`,
    branch,
    apiBase,
    pathPrefix,
  };
}

function toRepoPath(cfg, publicRelPath) {
  const cleanRel = String(publicRelPath || '').replace(/^\/+/, '');
  return cfg.pathPrefix ? `${cfg.pathPrefix}/${cleanRel}` : cleanRel;
}

function withGitHubLock(taskFn) {
  const next = githubWriteQueue.then(taskFn, taskFn);
  githubWriteQueue = next.catch(() => {});
  return next;
}

async function githubApiRequest(cfg, apiPath, { method = 'GET', body = null, accept = 'application/vnd.github+json' } = {}) {
  const url = `${cfg.apiBase}${apiPath}`;
  const headers = {
    Authorization: `Bearer ${cfg.token}`,
    Accept: accept,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'agentvault-open-sync/1.0',
  };
  let bodyPayload;
  if (body !== null) {
    headers['Content-Type'] = 'application/json; charset=utf-8';
    bodyPayload = JSON.stringify(body);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: bodyPayload,
      signal: controller.signal,
    });
    const rawBuf = Buffer.from(await res.arrayBuffer());
    if (!res.ok) {
      let msg = rawBuf.toString('utf8');
      try {
        const parsed = JSON.parse(msg);
        if (parsed?.message) msg = parsed.message;
      } catch {
        // keep text
      }
      throw Object.assign(new Error(`GitHub API ${res.status}: ${msg}`), { status: res.status });
    }
    if (accept === 'application/vnd.github.raw+json') {
      return rawBuf;
    }
    return rawBuf.length ? JSON.parse(rawBuf.toString('utf8')) : {};
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Commit one or more file updates/deletions to GitHub in a SINGLE atomic commit.
 * changes: Array<{ publicRelPath: string, buffer?: Buffer, delete?: boolean }>
 */
async function commitChangesToGitHub(message, changes) {
  const cfg = getGitHubConfig();
  if (!cfg) {
    return { enabled: false, synced: false };
  }

  return withGitHubLock(async () => {
    const attemptCommit = async () => {
      const refPath = `/repos/${cfg.owner}/${cfg.repo}/git/ref/heads/${encodeURIComponent(cfg.branch)}`;
      const refData = await githubApiRequest(cfg, refPath);
      const headSha = refData?.object?.sha;
      if (!headSha) throw new Error(`Could not resolve HEAD SHA for branch "${cfg.branch}".`);

      const commitData = await githubApiRequest(
        cfg,
        `/repos/${cfg.owner}/${cfg.repo}/git/commits/${headSha}`
      );
      const baseTreeSha = commitData?.tree?.sha;
      if (!baseTreeSha) throw new Error('Could not resolve base tree SHA on GitHub.');

      const treeEntries = [];
      for (const ch of changes) {
        const repoPath = toRepoPath(cfg, ch.publicRelPath);
        if (ch.delete) {
          treeEntries.push({
            path: repoPath,
            mode: '100644',
            type: 'blob',
            sha: null,
          });
        } else {
          const buf = Buffer.isBuffer(ch.buffer) ? ch.buffer : Buffer.from(ch.buffer || '');
          const blob = await githubApiRequest(cfg, `/repos/${cfg.owner}/${cfg.repo}/git/blobs`, {
            method: 'POST',
            body: {
              content: buf.toString('base64'),
              encoding: 'base64',
            },
          });
          treeEntries.push({
            path: repoPath,
            mode: '100644',
            type: 'blob',
            sha: blob.sha,
          });
        }
      }

      const newTree = await githubApiRequest(cfg, `/repos/${cfg.owner}/${cfg.repo}/git/trees`, {
        method: 'POST',
        body: {
          base_tree: baseTreeSha,
          tree: treeEntries,
        },
      });

      const newCommit = await githubApiRequest(
        cfg,
        `/repos/${cfg.owner}/${cfg.repo}/git/commits`,
        {
          method: 'POST',
          body: {
            message,
            tree: newTree.sha,
            parents: [headSha],
          },
        }
      );

      await githubApiRequest(
        cfg,
        `/repos/${cfg.owner}/${cfg.repo}/git/refs/heads/${encodeURIComponent(cfg.branch)}`,
        {
          method: 'PATCH',
          body: {
            sha: newCommit.sha,
            force: false,
          },
        }
      );

      const commitUrl = `https://github.com/${cfg.fullRepo}/commit/${newCommit.sha}`;
      githubSyncState.lastSyncAt = new Date().toISOString();
      githubSyncState.lastCommitSha = newCommit.sha;
      githubSyncState.lastCommitUrl = commitUrl;
      githubSyncState.lastError = null;

      return {
        enabled: true,
        synced: true,
        repo: cfg.fullRepo,
        branch: cfg.branch,
        commitSha: newCommit.sha,
        shortSha: newCommit.sha.slice(0, 7),
        commitUrl,
      };
    };

    try {
      try {
        return await attemptCommit();
      } catch (err) {
        // Retry once on fast-forward race (422)
        if (err?.status === 422) {
          return await attemptCommit();
        }
        throw err;
      }
    } catch (err) {
      const safeError = err?.message || 'GitHub sync failed';
      githubSyncState.lastError = safeError;
      return {
        enabled: true,
        synced: false,
        repo: cfg.fullRepo,
        branch: cfg.branch,
        error: safeError,
      };
    }
  });
}

async function fetchRawFileFromGitHub(publicRelPath) {
  const cfg = getGitHubConfig();
  if (!cfg) return null;
  const repoPath = toRepoPath(cfg, publicRelPath);
  const encodedPath = repoPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return githubApiRequest(
    cfg,
    `/repos/${cfg.owner}/${cfg.repo}/contents/${encodedPath}?ref=${encodeURIComponent(cfg.branch)}`,
    { accept: 'application/vnd.github.raw+json' }
  );
}

/**
 * Hydrate catalog-index.json (and clear stale cached files for updated admin items)
 * from GitHub so Cloud Run cold starts always reflect every live upload committed to GitHub.
 */
async function syncCatalogFromGitHub({ force = false } = {}) {
  const cfg = getGitHubConfig();
  if (!cfg) {
    return { enabled: false, synced: false };
  }

  try {
    await ensureStorageReady();
    const rawBuf = await fetchRawFileFromGitHub('catalog-index.json');
    const remoteIndex = JSON.parse(rawBuf.toString('utf8'));
    if (!remoteIndex || !Array.isArray(remoteIndex.items)) {
      throw new Error('GitHub public/catalog-index.json has invalid structure.');
    }

    const localIndex = await readCatalogIndex();
    const remoteTime = Date.parse(remoteIndex.generatedAt || '') || 0;
    const localTime = Date.parse(localIndex.generatedAt || '') || 0;

    let updated = false;
    if (force || remoteTime > localTime || remoteIndex.items.length !== localIndex.items.length) {
      // Check if any admin-uploaded items changed so we invalidate stale local cached files
      const localMap = new Map(localIndex.items.map((it) => [it.id, it]));
      for (const remoteItem of remoteIndex.items) {
        const localItem = localMap.get(remoteItem.id);
        if (
          remoteItem.uploadedByAdmin &&
          (!localItem ||
            localItem.uploadedAt !== remoteItem.uploadedAt ||
            localItem.totalBytes !== remoteItem.totalBytes)
        ) {
          // If STORAGE_DIR has an outdated cached copy, pull fresh JSON from GitHub now
          try {
            const matBuf = await fetchRawFileFromGitHub(`materials/${remoteItem.id}.json`);
            await fs.writeFile(path.join(STORAGE_DIR, 'materials', `${remoteItem.id}.json`), matBuf);
          } catch {
            // Will retry on-demand when requested
          }
          if (remoteItem.downloadZip) {
            const zipBase = path.basename(remoteItem.downloadZip);
            try {
              const zipBuf = await fetchRawFileFromGitHub(`downloads/${zipBase}`);
              await fs.writeFile(path.join(STORAGE_DIR, 'downloads', zipBase), zipBuf);
            } catch {
              // Will retry on-demand when requested
            }
          }
        }
      }

      await writeJsonAtomic(path.join(STORAGE_DIR, 'catalog-index.json'), remoteIndex);
      updated = true;
    }

    githubSyncState.lastSyncAt = new Date().toISOString();
    githubSyncState.lastError = null;
    return {
      enabled: true,
      synced: true,
      updated,
      repo: cfg.fullRepo,
      branch: cfg.branch,
      totalMaterials: remoteIndex.totalMaterials || remoteIndex.items.length,
      totalFiles: remoteIndex.totalFiles || 0,
      totalVerbatimFormatted: remoteIndex.totalVerbatimFormatted || '',
    };
  } catch (err) {
    const safeError = err?.message || 'GitHub hydration failed';
    githubSyncState.lastError = safeError;
    return {
      enabled: true,
      synced: false,
      repo: cfg.fullRepo,
      branch: cfg.branch,
      error: safeError,
    };
  }
}

function isSafeGitHubReadThroughPath(relativePath) {
  return (
    /^materials\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.json$/.test(relativePath) ||
    /^downloads\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.zip$/.test(relativePath)
  );
}

async function tryHydrateSingleAssetFromGitHub(relativePath) {
  if (!getGitHubConfig() || !isSafeGitHubReadThroughPath(relativePath)) {
    return false;
  }
  try {
    await ensureStorageReady();
    const rawBuf = await fetchRawFileFromGitHub(relativePath);
    const targetPath = path.resolve(STORAGE_DIR, relativePath);
    if (!targetPath.startsWith(`${STORAGE_DIR}${path.sep}`)) return false;
    await fs.writeFile(targetPath, rawBuf);
    return true;
  } catch {
    return false;
  }
}

// ================= ADMIN AUTH HELPERS =================

function getAdminPassword() {
  const pw = process.env.ADMIN_PASSWORD || process.env.ADMIN_TOKEN || '';
  return pw.trim();
}

function getSigningKey() {
  const pw = getAdminPassword();
  return crypto
    .createHash('sha256')
    .update(`agentvault-admin-session-v1:${pw}`)
    .digest();
}

function constantTimePasswordMatch(candidate, expected) {
  const h1 = crypto.createHash('sha256').update(String(candidate || '')).digest();
  const h2 = crypto.createHash('sha256').update(String(expected || '')).digest();
  return crypto.timingSafeEqual(h1, h2);
}

function createSessionToken() {
  const payload = Buffer.from(
    JSON.stringify({
      role: 'admin',
      exp: Date.now() + SESSION_TTL_MS,
      nonce: crypto.randomBytes(12).toString('hex'),
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningKey()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token) {
  if (!getAdminPassword()) return false;
  if (!token || typeof token !== 'string' || !token.includes('.')) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSigningKey())
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return parsed?.role === 'admin' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

function parseCookies(cookieHeader) {
  const map = {};
  if (!cookieHeader) return map;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) map[k] = decodeURIComponent(v);
  }
  return map;
}

function isAdminAuthenticated(req) {
  const cookies = parseCookies(req.headers.cookie);
  if (verifySessionToken(cookies[SESSION_COOKIE_NAME])) return true;
  const authHeader = String(req.headers.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (verifySessionToken(bearer)) return true;
  }
  return false;
}

function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function checkLoginRateLimit(ip) {
  const now = Date.now();
  const entry = failedLoginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    return { allowed: true };
  }
  if (entry.count >= MAX_FAILED_LOGINS) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true };
}

function recordFailedLogin(ip) {
  const now = Date.now();
  const entry = failedLoginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    failedLoginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearFailedLogins(ip) {
  failedLoginAttempts.delete(ip);
}

// ================= FILE & ARCHIVE PARSING HELPERS =================

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function slugify(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
}

function humanizeTitle(filename) {
  const stem = String(filename || 'Untitled Material').replace(/\.[^.]+$/, '');
  return stem
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function isJunkEntry(entryPath) {
  const norm = entryPath.replaceAll('\\', '/');
  if (!norm || norm.endsWith('/')) return true;
  if (norm.startsWith('__MACOSX/') || norm.includes('/__MACOSX/')) return true;
  const base = path.posix.basename(norm);
  if (base === '.DS_Store' || base === 'Thumbs.db' || base.startsWith('._')) return true;
  if (norm.includes('/.git/') || norm.startsWith('.git/')) return true;
  if (norm.includes('/__pycache__/') || norm.endsWith('.pyc')) return true;
  return false;
}

function isTextFilename(filePath) {
  const base = path.posix.basename(filePath).toLowerCase();
  if (base === 'license' || base === 'readme' || base === 'dockerfile' || base === 'makefile') {
    return true;
  }
  if (base === '.gitignore' || base === '.env.example') return true;
  return TEXT_EXTENSIONS.has(path.posix.extname(base));
}

function readZipEntriesFromBuffer(buf, label = 'upload.zip') {
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error(`Invalid ZIP archive: ${label}`);
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const centralDirOffset = buf.readUInt32LE(eocdOffset + 16);
  const entries = [];
  let offset = centralDirOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error(`Corrupt ZIP central directory in ${label}`);
    }
    const compressionMethod = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const uncompressedSize = buf.readUInt32LE(offset + 24);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localHeaderOffset = buf.readUInt32LE(offset + 42);

    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString('utf8');
    offset += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;

    if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Corrupt ZIP local header in ${label}`);
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawData = buf.subarray(dataStart, dataStart + compressedSize);

    let data;
    if (compressionMethod === 0) {
      data = Buffer.from(rawData);
    } else if (compressionMethod === 8) {
      data = inflateRawSync(rawData);
    } else {
      throw new Error(`Unsupported ZIP compression (${compressionMethod}) for ${name}`);
    }

    if (data.length !== uncompressedSize) {
      throw new Error(`ZIP size mismatch for ${name}`);
    }
    entries.push({ name, data, sizeBytes: data.length });
  }
  return entries;
}

function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function extractDocxTextFromBuffer(buf, label) {
  const entries = readZipEntriesFromBuffer(buf, label);
  const docEntry = entries.find((e) => e.name === 'word/document.xml');
  if (!docEntry) {
    throw new Error(`Invalid .docx file (missing word/document.xml): ${label}`);
  }
  const xml = docEntry.data.toString('utf8');
  const withBreaks = xml
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:br\b[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<\/w:tr>/g, '\n');
  return decodeXmlEntities(withBreaks.replace(/<[^>]+>/g, ''))
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function buildCombinedPrompt(files) {
  if (files.length === 0) return '';
  if (files.length === 1) return files[0].content;
  return files
    .map((f) => {
      const bar = '='.repeat(78);
      return `${bar}\nFILE: ${f.path} (${formatBytes(f.sizeBytes)})\n${bar}\n\n${f.content.trimEnd()}`;
    })
    .join('\n\n');
}

function extractUploadedFileEntries(filename, buffer) {
  const safeName = path.posix.basename(String(filename || 'untitled.txt').replaceAll('\\', '/'));
  const ext = path.posix.extname(safeName).toLowerCase();

  if (ext === '.docx') {
    const text = extractDocxTextFromBuffer(buffer, safeName);
    return {
      files: [
        {
          path: safeName,
          name: safeName,
          sizeBytes: Buffer.byteLength(text, 'utf8'),
          content: text,
        },
      ],
      zipBuffer: null,
      extension: '.docx',
    };
  }

  if (ext === '.zip') {
    const rawEntries = readZipEntriesFromBuffer(buffer, safeName);
    const extracted = [];
    for (const entry of rawEntries) {
      if (isJunkEntry(entry.name)) continue;
      const base = path.posix.basename(entry.name);
      if (SKIP_INLINE_FILENAMES.has(base)) continue;
      if (base.toLowerCase().endsWith('.docx')) {
        const text = extractDocxTextFromBuffer(entry.data, entry.name);
        extracted.push({
          path: entry.name.replaceAll('\\', '/'),
          name: base,
          sizeBytes: Buffer.byteLength(text, 'utf8'),
          content: text,
        });
        continue;
      }
      if (!isTextFilename(entry.name)) continue;
      const text = entry.data.toString('utf8');
      extracted.push({
        path: entry.name.replaceAll('\\', '/'),
        name: base,
        sizeBytes: Buffer.byteLength(text, 'utf8'),
        content: text,
      });
    }
    extracted.sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }));
    if (extracted.length === 0) {
      throw new Error(`No readable text/prompt/code files found inside ${safeName}.`);
    }
    return { files: extracted, zipBuffer: buffer, extension: '.zip' };
  }

  const text = buffer.toString('utf8');
  return {
    files: [
      {
        path: safeName,
        name: safeName,
        sizeBytes: Buffer.byteLength(text, 'utf8'),
        content: text,
      },
    ],
    zipBuffer: null,
    extension: ext || '.txt',
  };
}

// ================= STORAGE LAYER (supports ./public or mounted DATA_DIR) =================

async function ensureStorageReady() {
  await fs.mkdir(path.join(STORAGE_DIR, 'materials'), { recursive: true });
  await fs.mkdir(path.join(STORAGE_DIR, 'downloads'), { recursive: true });
  const storageIndex = path.join(STORAGE_DIR, 'catalog-index.json');
  try {
    await fs.access(storageIndex);
  } catch {
    const baseIndex = path.join(PUBLIC_DIR, 'catalog-index.json');
    const raw = await fs.readFile(baseIndex, 'utf8');
    await fs.writeFile(storageIndex, raw, 'utf8');
  }
}

async function readCatalogIndex() {
  await ensureStorageReady();
  const raw = await fs.readFile(path.join(STORAGE_DIR, 'catalog-index.json'), 'utf8');
  return JSON.parse(raw);
}

async function writeJsonAtomic(targetPath, data) {
  const serialized = `${JSON.stringify(data, null, 2)}\n`;
  const tmpPath = `${targetPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  await fs.writeFile(tmpPath, serialized, 'utf8');
  await fs.rename(tmpPath, targetPath);
  return Buffer.from(serialized, 'utf8');
}

function recomputeCatalogStats(indexObj) {
  const items = Array.isArray(indexObj.items) ? indexObj.items : [];
  let totalFiles = 0;
  let totalBytes = 0;
  for (const it of items) {
    totalFiles += Number(it.fileCount || 1);
    totalBytes += Number(it.totalBytes || 0);
  }
  indexObj.generatedAt = new Date().toISOString();
  indexObj.totalMaterials = items.length;
  indexObj.totalFiles = totalFiles;
  indexObj.totalVerbatimBytes = totalBytes;
  indexObj.totalVerbatimFormatted = formatBytes(totalBytes);
  return indexObj;
}

function pickUniqueId(baseSlug, existingIds, overwrite) {
  const clean = baseSlug || `material-${Date.now()}`;
  if (overwrite || !existingIds.has(clean)) return clean;
  let counter = 2;
  while (existingIds.has(`${clean}-${counter}`)) {
    counter += 1;
  }
  return `${clean}-${counter}`;
}

async function readMaterialJsonById(id) {
  const rel = `materials/${id}.json`;
  for (const baseDir of STORAGE_DIR === PUBLIC_DIR ? [PUBLIC_DIR] : [STORAGE_DIR, PUBLIC_DIR]) {
    const candidate = path.resolve(baseDir, rel);
    if (!candidate.startsWith(path.resolve(baseDir, 'materials') + path.sep)) continue;
    try {
      const raw = await fs.readFile(candidate, 'utf8');
      return JSON.parse(raw);
    } catch {
      // Try next dir
    }
  }
  if (await tryHydrateSingleAssetFromGitHub(rel)) {
    const raw = await fs.readFile(path.join(STORAGE_DIR, rel), 'utf8');
    return JSON.parse(raw);
  }
  return null;
}

// ================= HTTP HELPERS =================

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function parseJsonBody(req, maxBytes = MAX_UPLOAD_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(
          Object.assign(new Error(`Payload exceeds ${formatBytes(maxBytes)} limit.`), {
            status: 413,
          })
        );
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (total === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON request body.'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

async function serveStaticFromDir(req, res, baseDir, relativePath, method) {
  const resolved = path.resolve(baseDir, relativePath);
  if (resolved !== baseDir && !resolved.startsWith(`${baseDir}${path.sep}`)) {
    return 'forbidden';
  }

  let filePath = resolved;
  try {
    const stat = await fs.stat(resolved);
    if (stat.isDirectory()) {
      const nestedIndex = path.join(resolved, 'index.html');
      const nestedStat = await fs.stat(nestedIndex);
      if (!nestedStat.isFile()) return null;
      filePath = nestedIndex;
    } else if (!stat.isFile()) {
      return null;
    }
  } catch {
    return null;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const isDynamicData =
    relativePath === 'catalog-index.json' || relativePath.startsWith('materials/');
  const cacheControl = ext === '.html' || isDynamicData ? 'no-cache' : 'public, max-age=3600';

  const rawBody = await fs.readFile(filePath);
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  const useGzip =
    COMPRESSIBLE_EXTS.has(ext) && rawBody.length >= 1024 && acceptEncoding.includes('gzip');

  const body = useGzip ? gzipSync(rawBody) : rawBody;
  const headers = {
    ...SECURITY_HEADERS,
    'Content-Type': contentType,
    'Content-Length': body.length,
    'Cache-Control': cacheControl,
  };
  if (useGzip) {
    headers['Content-Encoding'] = 'gzip';
    headers.Vary = 'Accept-Encoding';
  }
  if (ext === '.zip') {
    headers['Content-Disposition'] = `attachment; filename="${path.basename(filePath)}"`;
  }

  res.writeHead(200, headers);
  res.end(method === 'HEAD' ? undefined : body);
  return 'served';
}

// ================= ADMIN API HANDLERS =================

async function handleAdminUpload(req, res) {
  const body = await parseJsonBody(req);
  const filesInput = Array.isArray(body.files) ? body.files : [];
  if (filesInput.length === 0) {
    return sendJson(res, 400, { ok: false, error: 'Please select at least one file to upload.' });
  }
  if (filesInput.length > 50) {
    return sendJson(res, 400, {
      ok: false,
      error: 'Maximum 50 files per batch. You can run multiple upload batches sequentially.',
    });
  }

  const mode = body.mode === 'bundle' ? 'bundle' : 'separate';
  const kind = VALID_KINDS.has(body.kind) ? body.kind : 'AI Setup';
  const category = String(body.category || 'Admin Uploads').trim() || 'Admin Uploads';
  const difficulty = VALID_DIFFICULTIES.has(body.difficulty) ? body.difficulty : 'Intermediate';
  const subtitleInput = String(body.subtitle || '').trim();
  const overwrite = Boolean(body.overwrite);
  const customTags = Array.isArray(body.tags)
    ? body.tags.map((t) => String(t).trim()).filter(Boolean)
    : String(body.tags || '')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

  // If GitHub sync is active, pull latest index first so we never overwrite another instance's commits
  if (getGitHubConfig()) {
    await syncCatalogFromGitHub();
  }

  const indexObj = await readCatalogIndex();
  const existingIds = new Set(indexObj.items.map((i) => i.id));
  const createdItems = [];
  const githubChanges = [];
  const nowIso = new Date().toISOString();

  if (mode === 'bundle') {
    const bundleTitle =
      String(body.title || '').trim() ||
      humanizeTitle(filesInput[0]?.name || 'Custom Multi-File Pack');
    const id = pickUniqueId(slugify(bundleTitle), existingIds, overwrite);

    const allFiles = [];
    for (const f of filesInput) {
      if (!f?.name || typeof f.contentBase64 !== 'string') {
        return sendJson(res, 400, {
          ok: false,
          error: 'Each file requires `name` and `contentBase64`.',
        });
      }
      const buf = Buffer.from(f.contentBase64, 'base64');
      const extracted = extractUploadedFileEntries(f.name, buf);
      allFiles.push(...extracted.files);
    }

    const combinedPrompt = buildCombinedPrompt(allFiles);
    const totalBytes = allFiles.reduce((sum, f) => sum + f.sizeBytes, 0);
    const subtitle =
      subtitleInput ||
      `Administrator-uploaded multi-file material pack containing ${allFiles.length} complete verbatim files (${formatBytes(totalBytes)}).`;

    const materialRecord = {
      id,
      title: bundleTitle,
      subtitle,
      kind,
      category,
      difficulty,
      sourcePath: `admin-upload/${id}`,
      downloadZip: null,
      defaultFilename: `${id}.prompt`,
      originalFilename: allFiles[0]?.name || `${id}.prompt`,
      totalFiles: allFiles.length,
      totalBytes,
      charCount: combinedPrompt.length,
      combinedPrompt,
      files: allFiles,
      uploadedByAdmin: true,
      uploadedAt: nowIso,
    };

    const matBuf = await writeJsonAtomic(
      path.join(STORAGE_DIR, 'materials', `${id}.json`),
      materialRecord
    );
    githubChanges.push({ publicRelPath: `materials/${id}.json`, buffer: matBuf });

    const indexEntry = {
      id,
      title: bundleTitle,
      subtitle,
      kind,
      category,
      difficulty,
      format: `${allFiles.length} Complete Files (.prompt)`,
      extension: '.prompt',
      fileCount: allFiles.length,
      totalBytes,
      sizeFormatted: formatBytes(totalBytes),
      charCount: combinedPrompt.length,
      materialUrl: `materials/${id}.json`,
      downloadZip: null,
      defaultFilename: `${id}.prompt`,
      originalFilename: allFiles[0]?.name || `${id}.prompt`,
      badge: 'ADMIN UPLOAD',
      tags: customTags.length > 0 ? customTags : [kind, category, 'Admin Upload'],
      highlights: [
        `Complete 100% verbatim upload (${allFiles.length} files, ${formatBytes(totalBytes)})`,
      ],
      featured: false,
      uploadedByAdmin: true,
      uploadedAt: nowIso,
    };

    const existingIdx = indexObj.items.findIndex((i) => i.id === id);
    if (existingIdx !== -1) {
      indexObj.items[existingIdx] = indexEntry;
    } else {
      indexObj.items.unshift(indexEntry);
      existingIds.add(id);
    }
    createdItems.push(indexEntry);
  } else {
    for (const f of filesInput) {
      if (!f?.name || typeof f.contentBase64 !== 'string') {
        return sendJson(res, 400, {
          ok: false,
          error: 'Each file requires `name` and `contentBase64`.',
        });
      }
      const buf = Buffer.from(f.contentBase64, 'base64');
      const extracted = extractUploadedFileEntries(f.name, buf);
      const itemTitle =
        (filesInput.length === 1 && String(body.title || '').trim()) ||
        String(f.title || '').trim() ||
        humanizeTitle(f.name);
      const id = pickUniqueId(slugify(itemTitle || f.name), existingIds, overwrite);

      let downloadZip = null;
      if (extracted.zipBuffer) {
        const zipName = `${id}.zip`;
        await fs.writeFile(path.join(STORAGE_DIR, 'downloads', zipName), extracted.zipBuffer);
        downloadZip = `downloads/${zipName}`;
        githubChanges.push({ publicRelPath: downloadZip, buffer: extracted.zipBuffer });
      }

      const combinedPrompt = buildCombinedPrompt(extracted.files);
      const totalBytes = extracted.files.reduce((sum, entry) => sum + entry.sizeBytes, 0);
      const firstLinePreview = combinedPrompt
        .split(/\r?\n/)
        .map((l) => l.replace(/^[#>*\-\s]+/, '').trim())
        .find((l) => l.length > 20);
      const subtitle =
        (filesInput.length === 1 && subtitleInput) ||
        String(f.subtitle || '').trim() ||
        (firstLinePreview
          ? firstLinePreview.slice(0, 190)
          : `Complete uploaded material (${formatBytes(totalBytes)}).`);

      const materialRecord = {
        id,
        title: itemTitle,
        subtitle,
        kind,
        category,
        difficulty,
        sourcePath: `admin-upload/${path.posix.basename(f.name.replaceAll('\\', '/'))}`,
        downloadZip,
        defaultFilename: `${id}.prompt`,
        originalFilename: path.posix.basename(f.name.replaceAll('\\', '/')),
        totalFiles: extracted.files.length,
        totalBytes,
        charCount: combinedPrompt.length,
        combinedPrompt,
        files: extracted.files,
        uploadedByAdmin: true,
        uploadedAt: nowIso,
      };

      const matBuf = await writeJsonAtomic(
        path.join(STORAGE_DIR, 'materials', `${id}.json`),
        materialRecord
      );
      githubChanges.push({ publicRelPath: `materials/${id}.json`, buffer: matBuf });

      const indexEntry = {
        id,
        title: itemTitle,
        subtitle,
        kind,
        category,
        difficulty,
        format:
          extracted.files.length > 1
            ? `${extracted.files.length} Complete Files (.prompt${downloadZip ? ' + .zip' : ''})`
            : `Complete ${extracted.extension.toUpperCase()} (${formatBytes(totalBytes)})`,
        extension: extracted.extension,
        fileCount: extracted.files.length,
        totalBytes,
        sizeFormatted: formatBytes(totalBytes),
        charCount: combinedPrompt.length,
        materialUrl: `materials/${id}.json`,
        downloadZip,
        defaultFilename: `${id}.prompt`,
        originalFilename: path.posix.basename(f.name.replaceAll('\\', '/')),
        badge: 'ADMIN UPLOAD',
        tags: customTags.length > 0 ? customTags : [kind, category, 'Admin Upload'],
        highlights: [
          `Complete 100% verbatim upload (${extracted.files.length} file${extracted.files.length === 1 ? '' : 's'}, ${formatBytes(totalBytes)})`,
        ],
        featured: false,
        uploadedByAdmin: true,
        uploadedAt: nowIso,
      };

      const existingIdx = indexObj.items.findIndex((i) => i.id === id);
      if (existingIdx !== -1) {
        indexObj.items[existingIdx] = indexEntry;
      } else {
        indexObj.items.unshift(indexEntry);
        existingIds.add(id);
      }
      createdItems.push(indexEntry);
    }
  }

  recomputeCatalogStats(indexObj);
  const indexBuf = await writeJsonAtomic(path.join(STORAGE_DIR, 'catalog-index.json'), indexObj);
  githubChanges.push({ publicRelPath: 'catalog-index.json', buffer: indexBuf });

  const titlesSummary = createdItems
    .slice(0, 3)
    .map((c) => c.title)
    .join(', ');
  const commitMsg =
    createdItems.length === 1
      ? `Admin upload: ${titlesSummary}`
      : `Admin upload (${createdItems.length} materials): ${titlesSummary}${createdItems.length > 3 ? '...' : ''}`;
  const githubSync = await commitChangesToGitHub(commitMsg, githubChanges);

  return sendJson(res, 200, {
    ok: true,
    uploaded: createdItems,
    totalMaterials: indexObj.totalMaterials,
    totalFiles: indexObj.totalFiles,
    totalVerbatimFormatted: indexObj.totalVerbatimFormatted,
    githubSync,
  });
}

async function handleAdminDelete(req, res, id) {
  if (!/^[a-z0-9][a-z0-9._-]{0,100}$/i.test(id)) {
    return sendJson(res, 400, { ok: false, error: 'Invalid material ID.' });
  }
  if (getGitHubConfig()) {
    await syncCatalogFromGitHub();
  }
  const indexObj = await readCatalogIndex();
  const idx = indexObj.items.findIndex((it) => it.id === id);
  if (idx === -1) {
    return sendJson(res, 404, { ok: false, error: `Material "${id}" not found.` });
  }
  const [removed] = indexObj.items.splice(idx, 1);
  recomputeCatalogStats(indexObj);
  const indexBuf = await writeJsonAtomic(path.join(STORAGE_DIR, 'catalog-index.json'), indexObj);

  const githubChanges = [
    { publicRelPath: 'catalog-index.json', buffer: indexBuf },
    { publicRelPath: `materials/${id}.json`, delete: true },
  ];

  const matPath = path.join(STORAGE_DIR, 'materials', `${id}.json`);
  await fs.rm(matPath, { force: true });
  if (removed.uploadedByAdmin && removed.downloadZip) {
    const zipBase = path.basename(removed.downloadZip);
    await fs.rm(path.join(STORAGE_DIR, 'downloads', zipBase), { force: true });
    githubChanges.push({ publicRelPath: `downloads/${zipBase}`, delete: true });
  }

  const githubSync = await commitChangesToGitHub(`Admin delete: ${id}`, githubChanges);

  return sendJson(res, 200, {
    ok: true,
    deletedId: id,
    totalMaterials: indexObj.totalMaterials,
    totalFiles: indexObj.totalFiles,
    totalVerbatimFormatted: indexObj.totalVerbatimFormatted,
    githubSync,
  });
}

async function handleAdminExport(res) {
  const indexObj = await readCatalogIndex();
  const adminEntries = indexObj.items.filter((i) => i.uploadedByAdmin);
  const materials = [];
  for (const entry of adminEntries) {
    const mat = await readMaterialJsonById(entry.id);
    if (mat) {
      materials.push({ indexEntry: entry, material: mat });
    }
  }
  const snapshot = {
    version: 1,
    exportedAt: new Date().toISOString(),
    count: materials.length,
    materials,
  };
  const body = Buffer.from(`${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Content-Disposition': 'attachment; filename="agentvault-admin-uploads-backup.json"',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function handleAdminImportBackup(req, res) {
  const body = await parseJsonBody(req);
  const records = Array.isArray(body.materials) ? body.materials : [];
  if (records.length === 0) {
    return sendJson(res, 400, { ok: false, error: 'Backup JSON contains no materials.' });
  }

  if (getGitHubConfig()) {
    await syncCatalogFromGitHub();
  }

  const indexObj = await readCatalogIndex();
  const githubChanges = [];
  let restored = 0;

  for (const rec of records) {
    const entry = rec?.indexEntry;
    const mat = rec?.material;
    if (!entry?.id || !mat?.id || !/^[a-z0-9][a-z0-9._-]{0,100}$/i.test(entry.id)) continue;
    entry.uploadedByAdmin = true;
    mat.uploadedByAdmin = true;
    const matBuf = await writeJsonAtomic(
      path.join(STORAGE_DIR, 'materials', `${entry.id}.json`),
      mat
    );
    githubChanges.push({ publicRelPath: `materials/${entry.id}.json`, buffer: matBuf });
    const existingIdx = indexObj.items.findIndex((i) => i.id === entry.id);
    if (existingIdx !== -1) {
      indexObj.items[existingIdx] = entry;
    } else {
      indexObj.items.unshift(entry);
    }
    restored += 1;
  }

  recomputeCatalogStats(indexObj);
  const indexBuf = await writeJsonAtomic(path.join(STORAGE_DIR, 'catalog-index.json'), indexObj);
  githubChanges.push({ publicRelPath: 'catalog-index.json', buffer: indexBuf });

  const githubSync = await commitChangesToGitHub(
    `Admin backup restore (${restored} materials)`,
    githubChanges
  );

  return sendJson(res, 200, {
    ok: true,
    restored,
    totalMaterials: indexObj.totalMaterials,
    totalFiles: indexObj.totalFiles,
    totalVerbatimFormatted: indexObj.totalVerbatimFormatted,
    githubSync,
  });
}

// ================= MAIN HTTP SERVER =================

const server = http.createServer(async (req, res) => {
  const method = req.method || 'GET';
  let pathname;
  try {
    const parsed = new URL(req.url || '/', 'http://localhost');
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  try {
    if (pathname === '/healthz' && (method === 'GET' || method === 'HEAD')) {
      const payload = Buffer.from(
        JSON.stringify({
          ok: true,
          mode: 'static+admin-upload',
          githubSyncEnabled: Boolean(getGitHubConfig()),
          aiApiCalls: false,
        })
      );
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': payload.length,
        'Cache-Control': 'no-store',
      });
      res.end(method === 'HEAD' ? undefined : payload);
      return;
    }

    // ---- Admin-Only API Routes ----
    if (pathname === '/api/admin/status' && method === 'GET') {
      const configured = Boolean(getAdminPassword());
      const authenticated = configured && isAdminAuthenticated(req);
      const ghCfg = getGitHubConfig();
      let uploadedItems = [];
      let githubInfo = { enabled: Boolean(ghCfg) };

      if (authenticated) {
        const indexObj = await readCatalogIndex();
        uploadedItems = indexObj.items
          .filter((i) => i.uploadedByAdmin)
          .map((i) => ({
            id: i.id,
            title: i.title,
            kind: i.kind,
            category: i.category,
            fileCount: i.fileCount,
            sizeFormatted: i.sizeFormatted,
            uploadedAt: i.uploadedAt || null,
          }));
        githubInfo = ghCfg
          ? {
              enabled: true,
              repo: ghCfg.fullRepo,
              branch: ghCfg.branch,
              lastSyncAt: githubSyncState.lastSyncAt,
              lastCommitSha: githubSyncState.lastCommitSha,
              lastCommitUrl: githubSyncState.lastCommitUrl,
              lastError: githubSyncState.lastError,
            }
          : { enabled: false };
      }

      return sendJson(res, 200, {
        ok: true,
        configured,
        authenticated,
        uploadedItems,
        persistentVolumeConfigured: Boolean(process.env.DATA_DIR),
        githubSync: githubInfo,
      });
    }

    if (pathname === '/api/admin/login' && method === 'POST') {
      const expected = getAdminPassword();
      if (!expected) {
        return sendJson(res, 503, {
          ok: false,
          error:
            'Administrator uploads are disabled because ADMIN_PASSWORD is not configured on the server.',
        });
      }
      const ip = getClientIp(req);
      const rate = checkLoginRateLimit(ip);
      if (!rate.allowed) {
        return sendJson(
          res,
          429,
          {
            ok: false,
            error: `Too many failed login attempts. Try again in ${rate.retryAfterSec}s.`,
          },
          { 'Retry-After': String(rate.retryAfterSec) }
        );
      }

      const body = await parseJsonBody(req, 16 * 1024);
      if (!constantTimePasswordMatch(body.password, expected)) {
        recordFailedLogin(ip);
        return sendJson(res, 401, { ok: false, error: 'Invalid administrator password.' });
      }

      clearFailedLogins(ip);
      const token = createSessionToken();
      const isHttps = String(req.headers['x-forwarded-proto'] || '').includes('https');
      const cookieParts = [
        `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
        'HttpOnly',
        'SameSite=Strict',
        'Path=/',
        `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
      ];
      if (isHttps) cookieParts.push('Secure');

      return sendJson(
        res,
        200,
        { ok: true, authenticated: true },
        { 'Set-Cookie': cookieParts.join('; ') }
      );
    }

    if (pathname === '/api/admin/logout' && method === 'POST') {
      return sendJson(
        res,
        200,
        { ok: true, authenticated: false },
        { 'Set-Cookie': `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` }
      );
    }

    if (pathname === '/api/admin/sync-github' && method === 'POST') {
      if (!getAdminPassword() || !isAdminAuthenticated(req)) {
        return sendJson(res, 401, { ok: false, error: 'Administrator authentication required.' });
      }
      const syncResult = await syncCatalogFromGitHub({ force: true });
      return sendJson(res, syncResult.synced || !syncResult.enabled ? 200 : 502, {
        ok: syncResult.synced,
        ...syncResult,
      });
    }

    if (pathname === '/api/admin/upload' && method === 'POST') {
      if (!getAdminPassword()) {
        return sendJson(res, 503, { ok: false, error: 'ADMIN_PASSWORD is not set on server.' });
      }
      if (!isAdminAuthenticated(req)) {
        return sendJson(res, 401, { ok: false, error: 'Administrator authentication required.' });
      }
      return await handleAdminUpload(req, res);
    }

    if (pathname === '/api/admin/export' && method === 'GET') {
      if (!getAdminPassword() || !isAdminAuthenticated(req)) {
        return sendJson(res, 401, { ok: false, error: 'Administrator authentication required.' });
      }
      return await handleAdminExport(res);
    }

    if (pathname === '/api/admin/import-backup' && method === 'POST') {
      if (!getAdminPassword() || !isAdminAuthenticated(req)) {
        return sendJson(res, 401, { ok: false, error: 'Administrator authentication required.' });
      }
      return await handleAdminImportBackup(req, res);
    }

    if (pathname.startsWith('/api/admin/materials/') && method === 'DELETE') {
      if (!getAdminPassword() || !isAdminAuthenticated(req)) {
        return sendJson(res, 401, { ok: false, error: 'Administrator authentication required.' });
      }
      const id = pathname.slice('/api/admin/materials/'.length);
      return await handleAdminDelete(req, res, id);
    }

    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, { ok: false, error: 'API route not found.' });
    }

    // ---- Static Files (read-only for public visitors) ----
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const searchDirs =
      STORAGE_DIR !== PUBLIC_DIR &&
      (relativePath === 'catalog-index.json' ||
        relativePath.startsWith('materials/') ||
        relativePath.startsWith('downloads/'))
        ? [STORAGE_DIR, PUBLIC_DIR]
        : [PUBLIC_DIR];

    for (const dir of searchDirs) {
      const outcome = await serveStaticFromDir(req, res, dir, relativePath, method);
      if (outcome === 'forbidden') {
        res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      if (outcome === 'served') return;
    }

    // Read-through cache from GitHub for newly uploaded materials/zips after a Cloud Run cold start
    if (await tryHydrateSingleAssetFromGitHub(relativePath)) {
      const hydratedOutcome = await serveStaticFromDir(req, res, STORAGE_DIR, relativePath, method);
      if (hydratedOutcome === 'served') return;
    }

    if (!path.extname(pathname)) {
      const fallbackOutcome = await serveStaticFromDir(req, res, PUBLIC_DIR, 'index.html', method);
      if (fallbackOutcome === 'served') return;
    }

    res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  } catch (err) {
    const status = err?.status || 500;
    return sendJson(res, status, { ok: false, error: err?.message || 'Internal Server Error' });
  }
});

server.listen(PORT, HOST, () => {
  const adminState = getAdminPassword()
    ? 'admin-uploads ENABLED'
    : 'admin-uploads LOCKED (set ADMIN_PASSWORD)';
  const ghCfg = getGitHubConfig();
  const ghState = ghCfg ? `github-sync ENABLED (${ghCfg.fullRepo}@${ghCfg.branch})` : 'github-sync OFF';
  console.log(`Static site listening on http://${HOST}:${PORT} (${adminState}, ${ghState}, zero AI API calls)`);

  // Hydrate latest catalog from GitHub in the background on startup (survives Cloud Run restarts)
  if (ghCfg) {
    syncCatalogFromGitHub().then((res) => {
      if (res.synced) {
        console.log(
          `GitHub startup sync OK (${ghCfg.fullRepo}@${ghCfg.branch}, updated=${res.updated}, materials=${res.totalMaterials})`
        );
      } else if (res.error) {
        console.error(`GitHub startup sync warning: ${res.error}`);
      }
    });
  }
});
