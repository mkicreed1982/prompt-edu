// AgentVault Open — 100% Complete Verbatim Material Library + Admin-Only Multi-Upload (Zero AI API calls)

const state = {
  items: [],
  stats: null,
  selectedKind: 'ALL',
  selectedCategory: 'ALL',
  selectedDifficulty: 'ALL',
  sortBy: 'featured',
  searchQuery: '',
  downloadExt: '.prompt',
  materialCache: new Map(),
  activeMaterial: null,
  activeFileIndex: -1, // -1 = Combined Full Prompt, 0..N-1 = individual file
  fileFilter: '',
  admin: {
    configured: false,
    authenticated: false,
    persistentVolumeConfigured: false,
    githubSync: { enabled: false },
    uploadedItems: [],
    queuedFiles: [],
  },
};

const els = {
  kindTabs: document.getElementById('kindTabs'),
  searchInput: document.getElementById('searchInput'),
  categorySelect: document.getElementById('categorySelect'),
  difficultySelect: document.getElementById('difficultySelect'),
  sortSelect: document.getElementById('sortSelect'),
  downloadExtSelect: document.getElementById('downloadExtSelect'),
  themeToggleBtn: document.getElementById('themeToggleBtn'),
  resultsSummary: document.getElementById('resultsSummary'),
  materialsGrid: document.getElementById('materialsGrid'),
  statMaterials: document.getElementById('statMaterials'),
  statFiles: document.getElementById('statFiles'),
  statSize: document.getElementById('statSize'),
  modal: document.getElementById('materialModal'),
  modalBadges: document.getElementById('modalBadges'),
  modalTitle: document.getElementById('modalTitle'),
  modalSubtitle: document.getElementById('modalSubtitle'),
  modalCompleteness: document.getElementById('modalCompleteness'),
  closeModalBtn: document.getElementById('closeModalBtn'),
  copyActiveBtn: document.getElementById('copyActiveBtn'),
  copyAllBtn: document.getElementById('copyAllBtn'),
  downloadActiveBtn: document.getElementById('downloadActiveBtn'),
  downloadPromptBtn: document.getElementById('downloadPromptBtn'),
  downloadZipLink: document.getElementById('downloadZipLink'),
  fileSidebar: document.getElementById('fileSidebar'),
  fileSidebarTitle: document.getElementById('fileSidebarTitle'),
  fileFilterInput: document.getElementById('fileFilterInput'),
  fileList: document.getElementById('fileList'),
  viewerMeta: document.getElementById('viewerMeta'),
  viewerCode: document.getElementById('viewerCode'),
  toastContainer: document.getElementById('toastContainer'),
  // Admin Console elements
  openAdminBtn: document.getElementById('openAdminBtn'),
  adminModal: document.getElementById('adminModal'),
  closeAdminModalBtn: document.getElementById('closeAdminModalBtn'),
  adminAuthStateBadge: document.getElementById('adminAuthStateBadge'),
  adminLoginPanel: document.getElementById('adminLoginPanel'),
  adminWorkspacePanel: document.getElementById('adminWorkspacePanel'),
  adminConfigHint: document.getElementById('adminConfigHint'),
  adminLoginForm: document.getElementById('adminLoginForm'),
  adminPasswordInput: document.getElementById('adminPasswordInput'),
  adminLoginError: document.getElementById('adminLoginError'),
  adminStorageNotice: document.getElementById('adminStorageNotice'),
  adminSyncGithubBtn: document.getElementById('adminSyncGithubBtn'),
  adminRestoreInput: document.getElementById('adminRestoreInput'),
  adminLogoutBtn: document.getElementById('adminLogoutBtn'),
  adminDropzone: document.getElementById('adminDropzone'),
  adminFileInput: document.getElementById('adminFileInput'),
  adminQueuedList: document.getElementById('adminQueuedList'),
  adminUploadForm: document.getElementById('adminUploadForm'),
  adminUploadMode: document.getElementById('adminUploadMode'),
  adminUploadKind: document.getElementById('adminUploadKind'),
  adminUploadCategory: document.getElementById('adminUploadCategory'),
  adminUploadDifficulty: document.getElementById('adminUploadDifficulty'),
  adminUploadTitle: document.getElementById('adminUploadTitle'),
  adminUploadSubtitle: document.getElementById('adminUploadSubtitle'),
  adminUploadTags: document.getElementById('adminUploadTags'),
  adminUploadOverwrite: document.getElementById('adminUploadOverwrite'),
  adminClearQueueBtn: document.getElementById('adminClearQueueBtn'),
  adminSubmitUploadBtn: document.getElementById('adminSubmitUploadBtn'),
  adminUploadStatus: document.getElementById('adminUploadStatus'),
  adminUploadedHeading: document.getElementById('adminUploadedHeading'),
  adminUploadedList: document.getElementById('adminUploadedList'),
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function showToast(message) {
  const node = document.createElement('div');
  node.className = 'toast';
  node.textContent = message;
  els.toastContainer.appendChild(node);
  setTimeout(() => {
    node.style.opacity = '0';
    setTimeout(() => node.remove(), 220);
  }, 3400);
}

function kindBadgeClass(kind) {
  if (kind === 'Persona Profile') return 'badge badge-persona';
  if (kind === 'Skill') return 'badge badge-skill';
  if (kind === 'Collection & SDK') return 'badge badge-sdk';
  return 'badge';
}

function resolveDownloadFilename(item, material) {
  const ext = state.downloadExt;
  if (ext === 'original') {
    if (material?.files?.length === 1) {
      return material.files[0].name;
    }
    return `${item.id}.md`;
  }
  return `${item.id}${ext}`;
}

function triggerTextDownload(filename, content) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx !== -1 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Failed to read file: ${file.name}`));
    reader.readAsDataURL(file);
  });
}

async function fetchMaterial(item, { bypassCache = false } = {}) {
  if (!bypassCache && state.materialCache.has(item.id)) {
    return state.materialCache.get(item.id);
  }
  const res = await fetch(`./${item.materialUrl}?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Failed to load ${item.materialUrl} (HTTP ${res.status})`);
  }
  const data = await res.json();
  state.materialCache.set(item.id, data);
  return data;
}

function populateCategoryOptions() {
  const previous = state.selectedCategory;
  const categories = [...new Set(state.items.map((it) => it.category))].sort((a, b) =>
    a.localeCompare(b)
  );
  els.categorySelect.innerHTML = [
    `<option value="ALL">All Categories (${categories.length})</option>`,
    ...categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`),
  ].join('');
  if (previous !== 'ALL' && categories.includes(previous)) {
    els.categorySelect.value = previous;
  } else {
    state.selectedCategory = 'ALL';
    els.categorySelect.value = 'ALL';
  }
}

function renderKindTabs() {
  const counts = { ALL: state.items.length };
  for (const item of state.items) {
    counts[item.kind] = (counts[item.kind] || 0) + 1;
  }
  const order = ['ALL', 'AI Setup', 'Skill', 'Persona Profile', 'Collection & SDK'].filter(
    (k) => counts[k] > 0
  );
  els.kindTabs.innerHTML = order
    .map((k) => {
      const label = k === 'ALL' ? `All Materials (${counts[k]})` : `${k} (${counts[k]})`;
      const active = state.selectedKind === k ? 'active' : '';
      return `<button type="button" class="kind-tab ${active}" data-kind="${escapeHtml(k)}">${escapeHtml(label)}</button>`;
    })
    .join('');
}

function getFilteredItems() {
  const q = state.searchQuery.trim().toLowerCase();
  const list = state.items.filter((item) => {
    if (state.selectedKind !== 'ALL' && item.kind !== state.selectedKind) return false;
    if (state.selectedCategory !== 'ALL' && item.category !== state.selectedCategory) return false;
    if (state.selectedDifficulty !== 'ALL' && item.difficulty !== state.selectedDifficulty) return false;
    if (!q) return true;
    const haystack = [
      item.id,
      item.title,
      item.subtitle,
      item.kind,
      item.category,
      item.originalFilename,
      ...(item.tags || []),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });

  if (state.sortBy === 'size-desc') {
    list.sort((a, b) => b.totalBytes - a.totalBytes);
  } else if (state.sortBy === 'files-desc') {
    list.sort((a, b) => b.fileCount - a.fileCount || b.totalBytes - a.totalBytes);
  } else if (state.sortBy === 'title-asc') {
    list.sort((a, b) => a.title.localeCompare(b.title));
  } else {
    list.sort((a, b) => {
      if (Boolean(a.uploadedByAdmin) !== Boolean(b.uploadedByAdmin)) {
        return a.uploadedByAdmin ? -1 : 1;
      }
      if (a.featured !== b.featured) return a.featured ? -1 : 1;
      return a.title.localeCompare(b.title);
    });
  }
  return list;
}

function renderGrid() {
  const filtered = getFilteredItems();
  const extLabel = state.downloadExt === 'original' ? 'original ext' : state.downloadExt;
  els.resultsSummary.innerHTML = `Showing <strong>${filtered.length}</strong> of ${state.items.length} free complete materials • Default download: <strong>${escapeHtml(extLabel)}</strong>`;

  if (filtered.length === 0) {
    els.materialsGrid.innerHTML = `<div class="empty-state">No materials match your current search or filters.</div>`;
    return;
  }

  els.materialsGrid.innerHTML = filtered
    .map((item) => {
      const fileLabel = item.fileCount === 1 ? '1 file' : `${item.fileCount} files`;
      const tagsHtml = (item.tags || [])
        .slice(0, 4)
        .map((t) => `<span class="tag">${escapeHtml(t)}</span>`)
        .join('');
      const zipBtn = item.downloadZip
        ? `<a class="btn btn-ghost btn-sm" href="./${escapeHtml(item.downloadZip)}" download>.zip</a>`
        : '';

      return `
        <article class="card" data-id="${escapeHtml(item.id)}">
          <div>
            <div class="card-top">
              <span class="${kindBadgeClass(item.kind)}">${escapeHtml(item.kind)}</span>
              <span class="card-meta-pill">100% • ${escapeHtml(fileLabel)} • ${escapeHtml(item.sizeFormatted)}</span>
            </div>
            <h3 data-action="view" data-id="${escapeHtml(item.id)}">${escapeHtml(item.title)}</h3>
            <div class="card-category">${escapeHtml(item.category)} · ${escapeHtml(item.difficulty)}</div>
            <p class="card-desc">${escapeHtml(item.subtitle)}</p>
            <div class="card-tags">${tagsHtml}</div>
          </div>
          <div class="card-actions">
            <button type="button" class="btn btn-primary btn-sm" data-action="view" data-id="${escapeHtml(item.id)}">
              View Full (${escapeHtml(item.sizeFormatted)})
            </button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="copy" data-id="${escapeHtml(item.id)}">
              Copy All
            </button>
            <button type="button" class="btn btn-success btn-sm" data-action="download" data-id="${escapeHtml(item.id)}">
              Download ${escapeHtml(extLabel)}
            </button>
            ${zipBtn}
          </div>
        </article>
      `;
    })
    .join('');
}

function getActiveViewText() {
  const mat = state.activeMaterial;
  if (!mat) return '';
  if (state.activeFileIndex >= 0 && mat.files?.[state.activeFileIndex]) {
    return mat.files[state.activeFileIndex].content || '';
  }
  return mat.combinedPrompt || '';
}

function renderModalFileList() {
  const mat = state.activeMaterial;
  if (!mat || !mat.files || mat.files.length <= 1) {
    els.fileSidebar.hidden = true;
    return;
  }

  els.fileSidebar.hidden = false;
  els.fileSidebarTitle.textContent = `Included Source Files (${mat.files.length})`;

  const filter = state.fileFilter.trim().toLowerCase();
  const rows = [];
  rows.push(`
    <button type="button" class="file-item ${state.activeFileIndex === -1 ? 'active' : ''}" data-file-idx="-1">
      <span>[ALL] Combined Full Prompt</span>
      <small>${mat.files.length} files • ${formatBytes(mat.totalBytes)} • ${mat.charCount.toLocaleString()} chars</small>
    </button>
  `);

  mat.files.forEach((f, idx) => {
    if (filter && !f.path.toLowerCase().includes(filter)) return;
    rows.push(`
      <button type="button" class="file-item ${state.activeFileIndex === idx ? 'active' : ''}" data-file-idx="${idx}">
        <span>${escapeHtml(f.path)}</span>
        <small>${formatBytes(f.sizeBytes)} • ${f.content.length.toLocaleString()} chars</small>
      </button>
    `);
  });

  els.fileList.innerHTML = rows.join('');
}

function renderModalViewer() {
  const mat = state.activeMaterial;
  if (!mat) return;
  const text = getActiveViewText();
  const lines = text ? text.split('\n').length : 0;

  if (state.activeFileIndex >= 0 && mat.files?.[state.activeFileIndex]) {
    const f = mat.files[state.activeFileIndex];
    els.viewerMeta.textContent = `FILE: ${f.path} • ${formatBytes(f.sizeBytes)} • ${lines.toLocaleString()} lines • ${text.length.toLocaleString()} chars (100% verbatim)`;
    els.downloadActiveBtn.hidden = false;
    els.downloadActiveBtn.textContent = `Download ${f.name}`;
  } else {
    els.viewerMeta.textContent = `COMPLETE COMBINED SOURCE (${mat.totalFiles} file${mat.totalFiles === 1 ? '' : 's'}) • ${formatBytes(mat.totalBytes)} • ${lines.toLocaleString()} lines • ${text.length.toLocaleString()} chars (100% verbatim)`;
    els.downloadActiveBtn.hidden = true;
  }

  els.viewerCode.textContent = text;
  els.viewerCode.scrollTop = 0;
}

async function openMaterialModal(itemId) {
  const item = state.items.find((it) => it.id === itemId);
  if (!item) return;

  els.modalBadges.innerHTML = `
    <span class="${kindBadgeClass(item.kind)}">${escapeHtml(item.kind)}</span>
    <span class="tag">${escapeHtml(item.category)}</span>
    <span class="tag">${escapeHtml(item.difficulty)}</span>
  `;
  els.modalTitle.textContent = item.title;
  els.modalSubtitle.textContent = item.subtitle;
  els.modalCompleteness.textContent = 'Loading 100% complete verbatim source...';
  els.viewerCode.textContent = 'Loading...';
  els.fileSidebar.hidden = true;
  els.modal.hidden = false;
  document.body.style.overflow = 'hidden';

  try {
    const mat = await fetchMaterial(item);
    state.activeMaterial = mat;
    state.activeFileIndex = mat.files && mat.files.length > 1 ? -1 : 0;
    state.fileFilter = '';
    els.fileFilterInput.value = '';

    els.modalCompleteness.textContent = `100% Complete Source • ${mat.totalFiles} file${mat.totalFiles === 1 ? '' : 's'} • ${formatBytes(mat.totalBytes)} • ${mat.charCount.toLocaleString()} chars`;
    const dlName = resolveDownloadFilename(item, mat);
    els.downloadPromptBtn.textContent = `Download ${dlName}`;
    els.downloadPromptBtn.dataset.id = item.id;

    if (mat.downloadZip) {
      els.downloadZipLink.href = `./${mat.downloadZip}`;
      els.downloadZipLink.hidden = false;
    } else {
      els.downloadZipLink.hidden = true;
    }

    renderModalFileList();
    renderModalViewer();
  } catch (err) {
    els.modalCompleteness.textContent = 'Error loading material';
    els.viewerCode.textContent = String(err.message || err);
  }
}

function closeMaterialModal() {
  els.modal.hidden = true;
  document.body.style.overflow = '';
}

// ================= ADMINISTRATOR-ONLY MULTI-UPLOAD CONSOLE =================

async function refreshCatalogIndex() {
  state.materialCache.clear();
  const res = await fetch(`./catalog-index.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  state.items = data.items || [];
  state.stats = data;

  els.statMaterials.textContent = String(data.totalMaterials || state.items.length);
  els.statFiles.textContent = String(data.totalFiles || 0);
  els.statSize.textContent = data.totalVerbatimFormatted || '';

  populateCategoryOptions();
  renderKindTabs();
  renderGrid();
}

function renderAdminQueue() {
  const queue = state.admin.queuedFiles;
  if (queue.length === 0) {
    els.adminQueuedList.hidden = true;
    els.adminQueuedList.innerHTML = '';
    return;
  }
  els.adminQueuedList.hidden = false;
  els.adminQueuedList.innerHTML = queue
    .map(
      (file, idx) => `
      <div class="admin-queued-item">
        <span><strong>${escapeHtml(file.name)}</strong> <small>(${formatBytes(file.size)})</small></span>
        <button type="button" class="btn btn-ghost btn-sm" data-remove-queue="${idx}">Remove</button>
      </div>
    `
    )
    .join('');
}

function renderAdminUploadedList() {
  const list = state.admin.uploadedItems || [];
  els.adminUploadedHeading.textContent = `Admin-Uploaded Materials (${list.length})`;
  if (list.length === 0) {
    els.adminUploadedList.innerHTML = `<div class="admin-muted">No materials uploaded via the Admin Console yet. Drop files above to add your first batch.</div>`;
    return;
  }
  els.adminUploadedList.innerHTML = list
    .map(
      (it) => `
      <div class="admin-uploaded-row">
        <div>
          <strong>${escapeHtml(it.title)}</strong>
          <div style="font-size:11.5px;color:var(--text-muted);">
            ${escapeHtml(it.kind)} · ${escapeHtml(it.category)} · ${it.fileCount} file(s) · ${escapeHtml(it.sizeFormatted)}
          </div>
        </div>
        <div style="display:flex;gap:6px;">
          <button type="button" class="btn btn-secondary btn-sm" data-admin-view="${escapeHtml(it.id)}">View</button>
          <button type="button" class="btn btn-ghost btn-sm" data-admin-delete="${escapeHtml(it.id)}">Delete</button>
        </div>
      </div>
    `
    )
    .join('');
}

function renderAdminState() {
  if (state.admin.authenticated) {
    els.adminAuthStateBadge.textContent = 'Signed In';
    els.adminLoginPanel.hidden = true;
    els.adminWorkspacePanel.hidden = false;

    const gh = state.admin.githubSync || { enabled: false };
    if (gh.enabled) {
      els.adminSyncGithubBtn.hidden = false;
      const errSuffix = gh.lastError ? ` · Last warning: ${gh.lastError}` : '';
      const commitSuffix = gh.lastCommitSha ? ` · Last commit: ${gh.lastCommitSha.slice(0, 7)}` : '';
      els.adminStorageNotice.textContent = `GitHub Auto-Sync ON (${gh.repo}@${gh.branch})${commitSuffix}${errSuffix}`;
      els.adminStorageNotice.classList.toggle('is-synced', !gh.lastError);
      els.adminStorageNotice.classList.toggle('is-warn', Boolean(gh.lastError));
    } else {
      els.adminSyncGithubBtn.hidden = true;
      els.adminStorageNotice.classList.remove('is-synced', 'is-warn');
      els.adminStorageNotice.textContent = state.admin.persistentVolumeConfigured
        ? 'Storage: Persistent DATA_DIR volume active (GitHub sync off)'
        : 'Storage: Live disk only — set GITHUB_TOKEN + GITHUB_REPO secrets for automatic GitHub sync';
    }

    renderAdminQueue();
    renderAdminUploadedList();
  } else {
    els.adminAuthStateBadge.textContent = state.admin.configured ? 'Locked' : 'Not Configured';
    els.adminLoginPanel.hidden = false;
    els.adminWorkspacePanel.hidden = true;
    els.adminConfigHint.innerHTML = state.admin.configured
      ? 'Enter your server <code>ADMIN_PASSWORD</code> to unlock private multi-batch uploads.'
      : 'Administrator uploads are locked because <code>ADMIN_PASSWORD</code> is not set on the server. Set <code>ADMIN_PASSWORD</code> in Google AI Studio <strong>Settings → Secrets</strong> (or PowerShell locally) and reload.';
  }
}

async function refreshAdminStatus() {
  try {
    const res = await fetch('./api/admin/status', { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.admin.configured = Boolean(data.configured);
    state.admin.authenticated = Boolean(data.authenticated);
    state.admin.persistentVolumeConfigured = Boolean(data.persistentVolumeConfigured);
    state.admin.githubSync = data.githubSync || { enabled: false };
    state.admin.uploadedItems = data.uploadedItems || [];
  } catch {
    state.admin.configured = false;
    state.admin.authenticated = false;
    state.admin.githubSync = { enabled: false };
    state.admin.uploadedItems = [];
  }
  renderAdminState();
}

async function openAdminModal() {
  els.adminLoginError.hidden = true;
  els.adminUploadStatus.hidden = true;
  els.adminModal.hidden = false;
  document.body.style.overflow = 'hidden';
  await refreshAdminStatus();
  if (!state.admin.authenticated) {
    els.adminPasswordInput.focus();
  }
}

function closeAdminModal() {
  els.adminModal.hidden = true;
  document.body.style.overflow = '';
}

function queueFiles(fileList) {
  for (const f of Array.from(fileList || [])) {
    state.admin.queuedFiles.push(f);
  }
  renderAdminQueue();
}

function initTheme() {
  const saved = localStorage.getItem('av_open_theme');
  if (saved === 'light' || saved === 'dark') {
    document.documentElement.setAttribute('data-theme', saved);
  }
}

function bindEvents() {
  els.themeToggleBtn.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme') || 'dark';
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('av_open_theme', next);
  });

  els.downloadExtSelect.addEventListener('change', (e) => {
    state.downloadExt = e.target.value;
    renderGrid();
  });

  els.kindTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.kind-tab');
    if (!btn) return;
    state.selectedKind = btn.dataset.kind;
    renderKindTabs();
    renderGrid();
  });

  els.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderGrid();
  });

  els.categorySelect.addEventListener('change', (e) => {
    state.selectedCategory = e.target.value;
    renderGrid();
  });

  els.difficultySelect.addEventListener('change', (e) => {
    state.selectedDifficulty = e.target.value;
    renderGrid();
  });

  els.sortSelect.addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    renderGrid();
  });

  els.materialsGrid.addEventListener('click', async (e) => {
    const trigger = e.target.closest('[data-action]');
    if (!trigger) return;
    const action = trigger.dataset.action;
    const id = trigger.dataset.id;
    const item = state.items.find((it) => it.id === id);
    if (!item) return;

    if (action === 'view') {
      openMaterialModal(id);
      return;
    }

    try {
      const mat = await fetchMaterial(item);
      if (action === 'copy') {
        await navigator.clipboard.writeText(mat.combinedPrompt);
        showToast(`Copied complete "${item.title}" (${mat.charCount.toLocaleString()} chars)!`);
      } else if (action === 'download') {
        const filename = resolveDownloadFilename(item, mat);
        triggerTextDownload(filename, mat.combinedPrompt);
        showToast(`Downloaded ${filename} (${formatBytes(mat.totalBytes)})`);
      }
    } catch (err) {
      showToast(`Error: ${err.message}`);
    }
  });

  els.fileList.addEventListener('click', (e) => {
    const btn = e.target.closest('.file-item');
    if (!btn) return;
    state.activeFileIndex = Number(btn.dataset.fileIdx);
    renderModalFileList();
    renderModalViewer();
  });

  els.fileFilterInput.addEventListener('input', (e) => {
    state.fileFilter = e.target.value;
    renderModalFileList();
  });

  els.copyActiveBtn.addEventListener('click', async () => {
    const text = getActiveViewText();
    if (!text) return;
    await navigator.clipboard.writeText(text);
    showToast(`Copied shown view (${text.length.toLocaleString()} chars)!`);
  });

  els.copyAllBtn.addEventListener('click', async () => {
    if (!state.activeMaterial) return;
    await navigator.clipboard.writeText(state.activeMaterial.combinedPrompt);
    showToast(`Copied 100% full material (${state.activeMaterial.charCount.toLocaleString()} chars)!`);
  });

  els.downloadActiveBtn.addEventListener('click', () => {
    const mat = state.activeMaterial;
    if (!mat || state.activeFileIndex < 0) return;
    const f = mat.files[state.activeFileIndex];
    triggerTextDownload(f.name, f.content);
    showToast(`Downloaded ${f.name} (${formatBytes(f.sizeBytes)})`);
  });

  els.downloadPromptBtn.addEventListener('click', () => {
    const mat = state.activeMaterial;
    if (!mat) return;
    const item = state.items.find((it) => it.id === mat.id);
    const filename = resolveDownloadFilename(item || { id: mat.id }, mat);
    triggerTextDownload(filename, mat.combinedPrompt);
    showToast(`Downloaded ${filename} (${formatBytes(mat.totalBytes)})`);
  });

  els.closeModalBtn.addEventListener('click', closeMaterialModal);
  els.modal.addEventListener('click', (e) => {
    if (e.target === els.modal) closeMaterialModal();
  });

  // Admin Console events
  els.openAdminBtn.addEventListener('click', openAdminModal);
  els.closeAdminModalBtn.addEventListener('click', closeAdminModal);
  els.adminModal.addEventListener('click', (e) => {
    if (e.target === els.adminModal) closeAdminModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!els.modal.hidden) closeMaterialModal();
      if (!els.adminModal.hidden) closeAdminModal();
    }
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      openAdminModal();
    }
  });

  els.adminLoginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.adminLoginError.hidden = true;
    const password = els.adminPasswordInput.value;
    try {
      const res = await fetch('./api/admin/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        els.adminLoginError.textContent = data.error || 'Authentication failed.';
        els.adminLoginError.hidden = false;
        return;
      }
      els.adminPasswordInput.value = '';
      await refreshAdminStatus();
      showToast('Signed in as Administrator.');
    } catch (err) {
      els.adminLoginError.textContent = err.message || 'Network error.';
      els.adminLoginError.hidden = false;
    }
  });

  els.adminLogoutBtn.addEventListener('click', async () => {
    await fetch('./api/admin/logout', { method: 'POST', credentials: 'same-origin' });
    state.admin.queuedFiles = [];
    await refreshAdminStatus();
    showToast('Signed out of Administrator console.');
  });

  els.adminSyncGithubBtn.addEventListener('click', async () => {
    els.adminSyncGithubBtn.disabled = true;
    els.adminSyncGithubBtn.textContent = 'Syncing...';
    try {
      const res = await fetch('./api/admin/sync-github', {
        method: 'POST',
        credentials: 'same-origin',
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Sync failed (HTTP ${res.status})`);
      }
      await Promise.all([refreshCatalogIndex(), refreshAdminStatus()]);
      showToast(`Synced from GitHub (${data.totalMaterials} materials)!`);
    } catch (err) {
      showToast(`GitHub sync error: ${err.message}`);
    } finally {
      els.adminSyncGithubBtn.disabled = false;
      els.adminSyncGithubBtn.textContent = 'Sync From GitHub';
    }
  });

  els.adminDropzone.addEventListener('click', () => els.adminFileInput.click());
  els.adminDropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.adminFileInput.click();
    }
  });
  els.adminDropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.adminDropzone.classList.add('dragover');
  });
  els.adminDropzone.addEventListener('dragleave', () => {
    els.adminDropzone.classList.remove('dragover');
  });
  els.adminDropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    els.adminDropzone.classList.remove('dragover');
    queueFiles(e.dataTransfer?.files);
  });
  els.adminFileInput.addEventListener('change', (e) => {
    queueFiles(e.target.files);
    e.target.value = '';
  });

  els.adminQueuedList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-queue]');
    if (!btn) return;
    state.admin.queuedFiles.splice(Number(btn.dataset.removeQueue), 1);
    renderAdminQueue();
  });

  els.adminClearQueueBtn.addEventListener('click', () => {
    state.admin.queuedFiles = [];
    renderAdminQueue();
  });

  els.adminUploadForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.admin.queuedFiles.length === 0) {
      showToast('Drop or select at least one file first.');
      return;
    }
    els.adminSubmitUploadBtn.disabled = true;
    els.adminSubmitUploadBtn.textContent = 'Uploading...';
    els.adminUploadStatus.hidden = true;

    try {
      const filesPayload = [];
      for (const file of state.admin.queuedFiles) {
        const contentBase64 = await readFileAsBase64(file);
        filesPayload.push({ name: file.name, contentBase64 });
      }

      const res = await fetch('./api/admin/upload', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: els.adminUploadMode.value,
          kind: els.adminUploadKind.value,
          category: els.adminUploadCategory.value,
          difficulty: els.adminUploadDifficulty.value,
          title: els.adminUploadTitle.value,
          subtitle: els.adminUploadSubtitle.value,
          tags: els.adminUploadTags.value,
          overwrite: els.adminUploadOverwrite.checked,
          files: filesPayload,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Upload failed (HTTP ${res.status})`);
      }

      state.admin.queuedFiles = [];
      els.adminUploadTitle.value = '';
      els.adminUploadSubtitle.value = '';
      renderAdminQueue();

      await Promise.all([refreshCatalogIndex(), refreshAdminStatus()]);

      const gh = data.githubSync;
      let syncMsg = '';
      els.adminUploadStatus.classList.remove('is-warn');
      if (gh?.enabled && gh.synced) {
        syncMsg = ` Auto-committed to GitHub (${gh.repo}@${gh.branch}, commit ${gh.shortSha}).`;
      } else if (gh?.enabled && !gh.synced) {
        syncMsg = ` Warning: saved live on site, but GitHub sync failed (${gh.error}).`;
        els.adminUploadStatus.classList.add('is-warn');
      }

      els.adminUploadStatus.textContent = `Uploaded ${data.uploaded.length} material(s)! Library now has ${data.totalMaterials} materials (${data.totalFiles} files, ${data.totalVerbatimFormatted}).${syncMsg}`;
      els.adminUploadStatus.hidden = false;
      showToast(
        gh?.synced
          ? `Uploaded & pushed to GitHub (${gh.shortSha})!`
          : `Uploaded ${data.uploaded.length} material(s)!`
      );
    } catch (err) {
      showToast(`Upload error: ${err.message}`);
    } finally {
      els.adminSubmitUploadBtn.disabled = false;
      els.adminSubmitUploadBtn.textContent = 'Upload Queued Materials Now';
    }
  });

  els.adminUploadedList.addEventListener('click', async (e) => {
    const viewBtn = e.target.closest('[data-admin-view]');
    if (viewBtn) {
      closeAdminModal();
      openMaterialModal(viewBtn.dataset.adminView);
      return;
    }
    const delBtn = e.target.closest('[data-admin-delete]');
    if (!delBtn) return;
    const id = delBtn.dataset.adminDelete;
    if (!window.confirm(`Delete material "${id}" from the library?`)) return;
    try {
      const res = await fetch(`./api/admin/materials/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Delete failed');
      await Promise.all([refreshCatalogIndex(), refreshAdminStatus()]);
      showToast(`Deleted "${id}".`);
    } catch (err) {
      showToast(`Delete failed: ${err.message}`);
    }
  });

  els.adminRestoreInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await fetch('./api/admin/import-backup', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ materials: parsed.materials || [] }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Restore failed');
      await Promise.all([refreshCatalogIndex(), refreshAdminStatus()]);
      showToast(`Restored ${data.restored} admin-uploaded material(s)!`);
    } catch (err) {
      showToast(`Restore error: ${err.message}`);
    }
  });
}

async function init() {
  initTheme();
  bindEvents();
  try {
    await refreshCatalogIndex();
  } catch (err) {
    els.resultsSummary.textContent = `Failed to load catalog-index.json: ${err.message}`;
  }
  if (new URLSearchParams(window.location.search).get('admin') === '1') {
    openAdminModal();
  }
}

init();
