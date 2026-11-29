// AgentVault Open — 100% Complete Verbatim Material Library (Zero AI API calls)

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
  }, 3200);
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

async function fetchMaterial(item) {
  if (state.materialCache.has(item.id)) {
    return state.materialCache.get(item.id);
  }
  const res = await fetch(`./${item.materialUrl}`);
  if (!res.ok) {
    throw new Error(`Failed to load ${item.materialUrl} (HTTP ${res.status})`);
  }
  const data = await res.json();
  state.materialCache.set(item.id, data);
  return data;
}

function populateCategoryOptions() {
  const categories = [...new Set(state.items.map((it) => it.category))].sort((a, b) =>
    a.localeCompare(b)
  );
  els.categorySelect.innerHTML = [
    `<option value="ALL">All Categories (${categories.length})</option>`,
    ...categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`),
  ].join('');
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
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !els.modal.hidden) closeMaterialModal();
  });
}

async function init() {
  initTheme();
  bindEvents();
  try {
    const res = await fetch('./catalog-index.json');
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
  } catch (err) {
    els.resultsSummary.textContent = `Failed to load catalog-index.json: ${err.message}`;
  }
}

init();
