/**
 * BerKala - Pengelola Berkas, Kategori Keluarga, Tag & Folder Google Drive
 */
(function (window) {
  const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
  const DRIVE_CACHE_KEY = 'berkala_drive_cache_v1';
  const FILES_VIEW_KEY = 'berkala_files_view_v1';

  const state = {
    currentFolderId: '',
    currentFolderName: 'BerKala',
    isRoot: true,
    parentFolderId: '',
    parentFolderName: '',
    breadcrumbs: [],
    folders: [],
    files: [],
    availableTags: [],
    allFolders: null,
    searchQuery: '',
    activeTag: '',
    viewMode: localStorage.getItem(FILES_VIEW_KEY) === 'grid' ? 'grid' : 'list',
    selectedUploadFiles: [],
    selectMode: false,
    selectedFiles: new Map(),
    activePreviewBlobUrl: '',
    activePreviewMeta: null
  };

  let searchTimer = null;
  const thumbnailCache = new Map();
  let filesRenderToken = 0;

  function readDriveCacheMap() {
    try {
      return JSON.parse(localStorage.getItem(DRIVE_CACHE_KEY) || '{}');
    } catch (err) {
      return {};
    }
  }

  function getCachedFolder(folderId) {
    const map = readDriveCacheMap();
    return map[folderId || 'root'] || null;
  }

  function setCachedFolder(folderId, data) {
    try {
      const map = readDriveCacheMap();
      const key = folderId || 'root';
      map[key] = data;
      // Simpan root + maks 12 folder terakhir agar localStorage tetap ringan
      const keys = Object.keys(map);
      if (keys.length > 13) {
        const dropKey = keys.find((k) => k !== 'root' && k !== key);
        if (dropKey) delete map[dropKey];
      }
      localStorage.setItem(DRIVE_CACHE_KEY, JSON.stringify(map));
    } catch (err) {
      // Abaikan jika localStorage penuh
    }
  }

  function invalidateDriveCache() {
    state.allFolders = null;
    localStorage.removeItem(DRIVE_CACHE_KEY);
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function formatDate(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric'
      });
    } catch (err) {
      return '';
    }
  }

  function getFileBadgeText(mimeType, name) {
    const ext = (name || '').split('.').pop();
    if (ext && ext.length <= 4 && name.includes('.')) {
      return ext.toUpperCase();
    }
    if ((mimeType || '').includes('pdf')) return 'PDF';
    if ((mimeType || '').startsWith('image/')) return 'IMG';
    return 'DOC';
  }

  function parseTagInput(raw) {
    const parts = String(raw || '').split(',');
    for (let i = 0; i < parts.length; i++) {
      const clean = parts[i].trim().replace(/^#+/, '').trim();
      if (clean) return [clean];
    }
    return [];
  }

  function slugifyFolderName(name) {
    return String(name || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'folder';
  }

  function buildFilesHashFromBreadcrumbs(breadcrumbs, isRoot) {
    if (isRoot || !Array.isArray(breadcrumbs) || breadcrumbs.length <= 1) {
      return '#/berkas';
    }
    const slugs = breadcrumbs.slice(1).map((b) => slugifyFolderName(b.name));
    return '#/berkas/' + slugs.map(encodeURIComponent).join('/');
  }

  function syncFilesHash(breadcrumbs, isRoot, replace) {
    const nextHash = buildFilesHashFromBreadcrumbs(breadcrumbs, isRoot);
    if (window.location.hash !== nextHash) {
      if (replace) {
        window.history.replaceState(null, '', nextHash);
      } else {
        window.location.hash = nextHash;
      }
    }
  }

  function createMenuDotsSvg() {
    return '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>';
  }

  function openItemActions(title, actions) {
    document.getElementById('item-actions-title').textContent = title;
    const list = document.getElementById('item-actions-list');
    list.innerHTML = '';

    actions.forEach((act) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = act.danger ? 'action-sheet-btn danger' : 'action-sheet-btn';
      btn.textContent = act.label;
      btn.addEventListener('click', () => {
        window.BerKalaApp.closeModal();
        act.onClick();
      });
      list.appendChild(btn);
    });

    window.BerKalaApp.openModal('modal-item-actions');
  }

  function showState(mode, message) {
    document.getElementById('files-loading').hidden = mode !== 'loading';
    document.getElementById('files-error').hidden = mode !== 'error';
    document.getElementById('files-empty').hidden = mode !== 'empty';
    document.getElementById('files-content').hidden = mode !== 'content';

    if (mode === 'error' && message) {
      document.getElementById('files-error-msg').textContent = message;
    }
    if (mode === 'empty' && message) {
      document.getElementById('files-empty-msg').textContent = message;
    }
  }

  function renderTagFilterBar() {
    const bar = document.getElementById('files-tag-bar');
    bar.innerHTML = '';

    const tags = state.availableTags || [];
    if (tags.length === 0 && !state.activeTag) {
      bar.hidden = true;
      return;
    }

    bar.hidden = false;

    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = state.activeTag === '' ? 'label-chip active' : 'label-chip';
    allBtn.textContent = 'Semua';
    allBtn.addEventListener('click', () => handleTagSelect(''));
    bar.appendChild(allBtn);

    tags.forEach((tagName) => {
      const isActive = state.activeTag.toLowerCase() === tagName.toLowerCase();
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = isActive ? 'label-chip active' : 'label-chip';
      btn.textContent = '#' + tagName;
      btn.addEventListener('click', () => handleTagSelect(isActive ? '' : tagName));
      bar.appendChild(btn);
    });
  }

  function handleTagSelect(tagName) {
    state.activeTag = tagName;
    if (state.isRoot || state.searchQuery) {
      runSearch(state.searchQuery, state.activeTag);
    } else {
      renderDriveItems();
    }
  }

  function formatCategoryCount(folder) {
    const fc = Number(folder.folderCount || 0);
    const fl = Number(folder.fileCount || 0);
    if (fc === 0 && fl === 0) return 'Kosong';
    const parts = [];
    if (fc > 0) parts.push(fc + ' folder');
    if (fl > 0) parts.push(fl + ' berkas');
    return parts.join(', ');
  }

  function renderCategoriesGrid() {
    const grid = document.getElementById('categories-grid');
    grid.innerHTML = '';

    state.folders.forEach((cat) => {
      const tile = document.createElement('div');
      tile.className = 'category-tile';

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'category-tile-btn';
      mainBtn.addEventListener('click', () => {
        state.activeTag = '';
        loadFolder(cat.id);
      });

      const nameEl = document.createElement('span');
      nameEl.className = 'category-tile-name';
      nameEl.textContent = cat.name;

      const countEl = document.createElement('span');
      countEl.className = 'category-tile-count';
      countEl.textContent = formatCategoryCount(cat);

      mainBtn.append(nameEl, countEl);

      const menuBtn = document.createElement('button');
      menuBtn.type = 'button';
      menuBtn.className = 'tile-menu-btn';
      menuBtn.setAttribute('aria-label', 'Opsi kategori ' + cat.name);
      menuBtn.innerHTML = createMenuDotsSvg();
      menuBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openItemActions('Kategori: ' + cat.name, [
          {
            label: 'Buka Kategori',
            onClick: () => {
              state.activeTag = '';
              loadFolder(cat.id);
            }
          },
          { label: 'Ubah Nama Kategori', onClick: () => openFolderModal('rename', cat, true) },
          {
            label: 'Hapus Kategori',
            danger: true,
            onClick: () => confirmDeleteFolder(cat, true)
          }
        ]);
      });

      tile.append(mainBtn, menuBtn);
      grid.appendChild(tile);
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'category-tile-add';
    addBtn.innerHTML =
      '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>' +
      '<span>Tambah Kategori</span>';
    addBtn.addEventListener('click', () => openFolderModal('create', null, true));
    grid.appendChild(addBtn);
  }

  function createFolderCardElement(folder) {
    const card = document.createElement('div');
    card.className = 'folder-card';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'folder-open-btn';
    openBtn.innerHTML =
      '<svg class="folder-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6z"/></svg>';

    const info = document.createElement('span');
    info.className = 'folder-info';
    const nameEl = document.createElement('span');
    nameEl.className = 'folder-name';
    nameEl.textContent = folder.name;
    info.appendChild(nameEl);

    if (folder.folderPath) {
      const pathEl = document.createElement('span');
      pathEl.className = 'item-sub';
      pathEl.textContent = folder.folderPath;
      info.appendChild(pathEl);
    }

    openBtn.appendChild(info);
    openBtn.addEventListener('click', () => {
      document.getElementById('files-search-input').value = '';
      document.getElementById('files-search-clear').hidden = true;
      state.searchQuery = '';
      state.activeTag = '';
      loadFolder(folder.id);
    });

    const menuBtn = document.createElement('button');
    menuBtn.type = 'button';
    menuBtn.className = 'icon-btn';
    menuBtn.setAttribute('aria-label', 'Opsi folder ' + folder.name);
    menuBtn.innerHTML = createMenuDotsSvg();
    menuBtn.addEventListener('click', () => {
      openItemActions('Folder: ' + folder.name, [
        {
          label: 'Buka Folder',
          onClick: () => {
            state.activeTag = '';
            loadFolder(folder.id);
          }
        },
        { label: 'Atur Tag', onClick: () => openFolderTagsModal(folder) },
        { label: 'Ubah Nama', onClick: () => openFolderModal('rename', folder, false) },
        { label: 'Pindah Folder', onClick: () => openMoveModal('folder', folder) },
        { label: 'Hapus Folder', danger: true, onClick: () => confirmDeleteFolder(folder, false) }
      ]);
    });

    card.append(openBtn, menuBtn);
    return card;
  }

  function groupItemsByTag(foldersToRender, filesToRender) {
    const map = new Map();

    function ensureGroup(rawTag) {
      const tag = String(rawTag || '').trim();
      const key = tag.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          label: tag ? '#' + tag : 'Tanpa Tag',
          tag: tag,
          folders: [],
          files: []
        });
      }
      return map.get(key);
    }

    (foldersToRender || []).forEach((folder) => {
      const tag = folder.tags && folder.tags.length > 0 ? folder.tags[0] : '';
      ensureGroup(tag).folders.push(folder);
    });

    (filesToRender || []).forEach((file) => {
      const tag = file.tags && file.tags.length > 0 ? file.tags[0] : '';
      ensureGroup(tag).files.push(file);
    });

    return Array.from(map.values()).sort((a, b) => {
      if (!a.tag && b.tag) return 1;
      if (a.tag && !b.tag) return -1;
      return a.tag.localeCompare(b.tag);
    });
  }

  function renderUnifiedTagGroups(foldersToRender, filesToRender) {
    const token = ++filesRenderToken;
    syncViewToggleUi();

    const filesList = document.getElementById('files-list');
    filesList.innerHTML = '';

    const groups = groupItemsByTag(foldersToRender, filesToRender);
    const previewMap = new Map();

    groups.forEach((grp) => {
      const groupSection = document.createElement('div');
      groupSection.className = 'file-tag-group';

      const header = document.createElement('h3');
      header.className = 'file-tag-group-header';
      const labelSpan = document.createElement('span');
      labelSpan.textContent = grp.label;
      const countSpan = document.createElement('span');
      countSpan.className = 'file-tag-group-count';
      countSpan.textContent = String(grp.folders.length + grp.files.length);
      header.append(labelSpan, countSpan);
      groupSection.appendChild(header);

      // Folder tampil lebih dulu di dalam tag group
      if (grp.folders.length > 0) {
        const foldersWrap = document.createElement('div');
        foldersWrap.className = 'folder-tag-group-items';
        grp.folders.forEach((folder) => {
          foldersWrap.appendChild(createFolderCardElement(folder));
        });
        groupSection.appendChild(foldersWrap);
      }

      // Berkas tampil setelah folder di dalam tag group yang sama
      if (grp.files.length > 0) {
        const filesWrap = document.createElement('div');
        filesWrap.className =
          state.viewMode === 'grid' ? 'file-tag-group-items is-grid' : 'file-tag-group-items';
        grp.files.forEach((file) => {
          if (state.viewMode === 'grid') {
            filesWrap.appendChild(renderFileCardElement(file, previewMap));
          } else {
            filesWrap.appendChild(renderFileRowElement(file));
          }
        });
        groupSection.appendChild(filesWrap);
      }

      filesList.appendChild(groupSection);
    });

    if (state.viewMode === 'grid' && filesToRender.length > 0) {
      loadThumbnailsForFiles(filesToRender, token, previewMap);
    }
  }

  function syncViewToggleUi() {
    const isGrid = state.viewMode === 'grid';
    const listBtn = document.getElementById('btn-files-view-list');
    const gridBtn = document.getElementById('btn-files-view-grid');
    const filesList = document.getElementById('files-list');

    if (listBtn) {
      listBtn.classList.toggle('active', !isGrid);
      listBtn.setAttribute('aria-pressed', !isGrid ? 'true' : 'false');
    }
    if (gridBtn) {
      gridBtn.classList.toggle('active', isGrid);
      gridBtn.setAttribute('aria-pressed', isGrid ? 'true' : 'false');
    }
    if (filesList) {
      filesList.classList.remove('is-grid');
    }
  }

  function setViewMode(mode) {
    const resolved = mode === 'grid' ? 'grid' : 'list';
    if (state.viewMode === resolved) return;
    state.viewMode = resolved;
    try {
      localStorage.setItem(FILES_VIEW_KEY, resolved);
    } catch (err) {
      // Abaikan jika storage penuh
    }
    syncViewToggleUi();
    renderDriveItems();
  }

  function isOcrSupportedFile(file) {
    if (!file) return false;
    const mime = String(file.mimeType || '').toLowerCase();
    if (mime.startsWith('image/') || mime === 'application/pdf') {
      return true;
    }
    const name = String(file.name || '').toLowerCase();
    return /\.(pdf|png|jpe?g|webp|gif|bmp|tiff?)$/.test(name);
  }

  function openFileActions(file) {
    const actions = [{ label: 'Buka / Pratinjau', onClick: () => openPreviewModal(file) }];
    if (isOcrSupportedFile(file)) {
      actions.push({ label: 'Baca Teks (OCR)', onClick: () => openOcrModal(file) });
    }
    actions.push(
      { label: 'Atur Tag', onClick: () => openFileTagsModal(file) },
      { label: 'Unduh Berkas', onClick: () => triggerDirectDownload(file) },
      { label: 'Unduh Kompres', onClick: () => openCompressDownloadModal(file, 'jpeg') }
    );
    if (isImageFile(file)) {
      actions.push({
        label: 'Crop Gambar',
        onClick: () => openCropImageModal(file)
      });
      actions.push({
        label: 'Unduh sebagai PDF',
        onClick: () => openCompressDownloadModal(file, 'pdf')
      });
    }
    actions.push(
      { label: 'Ubah Nama', onClick: () => openRenameFileModal(file) },
      { label: 'Pindah Folder', onClick: () => openMoveModal('file', file) },
      { label: 'Hapus Berkas', danger: true, onClick: () => confirmDeleteFile(file) }
    );
    openItemActions(file.name, actions);
  }

  function createFilePlaceholder(file) {
    const wrap = document.createElement('div');
    wrap.className = 'file-card-placeholder';

    const mime = file.mimeType || '';
    let svgInner =
      '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>' +
      '<polyline points="14 2 14 8 20 8"/>';
    if (mime.startsWith('image/')) {
      svgInner =
        '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>' +
        '<circle cx="8.5" cy="8.5" r="1.5"/>' +
        '<polyline points="21 15 16 10 5 21"/>';
    } else if (mime === 'application/pdf') {
      svgInner =
        '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>' +
        '<polyline points="14 2 14 8 20 8"/>' +
        '<line x1="8" y1="13" x2="16" y2="13"/>' +
        '<line x1="8" y1="17" x2="13" y2="17"/>';
    }

    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('width', '32');
    icon.setAttribute('height', '32');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('fill', 'none');
    icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('stroke-width', '1.75');
    icon.setAttribute('stroke-linecap', 'round');
    icon.setAttribute('stroke-linejoin', 'round');
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = svgInner;

    const ext = document.createElement('span');
    ext.className = 'file-card-ext';
    ext.textContent = getFileBadgeText(file.mimeType, file.name);

    wrap.append(icon, ext);
    return wrap;
  }

  function applyThumbnailToPreview(previewEl, file, dataUrl) {
    previewEl.classList.remove('is-loading-thumb');
    previewEl.innerHTML = '';

    if (dataUrl) {
      const img = document.createElement('img');
      img.className = 'file-card-thumb';
      img.src = dataUrl;
      img.alt = file.name;
      img.loading = 'lazy';

      const badge = document.createElement('span');
      badge.className = 'file-card-type-badge';
      badge.textContent = getFileBadgeText(file.mimeType, file.name);

      previewEl.append(img, badge);
    } else {
      previewEl.appendChild(createFilePlaceholder(file));
    }
  }

  async function loadThumbnailsForFiles(filesToRender, token, previewMap) {
    const missing = filesToRender.filter((f) => !thumbnailCache.has(f.id));
    if (missing.length === 0) return;

    const BATCH_SIZE = 6;
    for (let i = 0; i < missing.length; i += BATCH_SIZE) {
      if (token !== filesRenderToken || state.viewMode !== 'grid') return;

      const batch = missing.slice(i, i + BATCH_SIZE);
      const batchIds = batch.map((f) => f.id);

      try {
        const res = await window.BerKalaApi.callApi('getFileThumbnails', {
          fileIds: batchIds
        });
        const thumbs = (res && res.thumbnails) || {};

        batch.forEach((file) => {
          const url = thumbs[file.id] || '';
          thumbnailCache.set(file.id, url);

          if (token !== filesRenderToken || state.viewMode !== 'grid') return;
          const previewEl = previewMap.get(file.id);
          if (previewEl && previewEl.isConnected) {
            applyThumbnailToPreview(previewEl, file, url);
          }
        });
      } catch (err) {
        if (token !== filesRenderToken || state.viewMode !== 'grid') return;
        batch.forEach((file) => {
          const previewEl = previewMap.get(file.id);
          if (previewEl && previewEl.isConnected) {
            previewEl.classList.remove('is-loading-thumb');
          }
        });
      }
    }
  }

  function groupFilesByTag(filesToRender) {
    const map = new Map();
    filesToRender.forEach((file) => {
      const tag = file.tags && file.tags.length > 0 ? String(file.tags[0]).trim() : '';
      const key = tag.toLowerCase();
      if (!map.has(key)) {
        map.set(key, { label: tag ? '#' + tag : 'Tanpa Tag', tag: tag, files: [] });
      }
      map.get(key).files.push(file);
    });
    return Array.from(map.values()).sort((a, b) => {
      if (!a.tag && b.tag) return 1;
      if (a.tag && !b.tag) return -1;
      return a.tag.localeCompare(b.tag);
    });
  }

  function renderFileCardElement(file, previewMap) {
    const card = document.createElement('article');
    const isSelected = state.selectMode && state.selectedFiles.has(file.id);
    card.className = isSelected ? 'file-card is-selected' : 'file-card';

    if (state.selectMode) {
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.className = 'file-card-select-check';
      check.checked = isSelected;
      check.setAttribute('aria-label', 'Pilih ' + file.name);
      check.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleFileSelection(file);
      });
      card.appendChild(check);
    }

    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'file-card-preview';
    previewBtn.setAttribute('aria-label', (state.selectMode ? 'Pilih ' : 'Pratinjau ') + file.name);
    previewBtn.addEventListener('click', () => {
      if (state.selectMode) {
        toggleFileSelection(file);
      } else {
        openPreviewModal(file);
      }
    });
    previewMap.set(file.id, previewBtn);

    if (thumbnailCache.has(file.id)) {
      applyThumbnailToPreview(previewBtn, file, thumbnailCache.get(file.id));
    } else {
      previewBtn.classList.add('is-loading-thumb');
      previewBtn.appendChild(createFilePlaceholder(file));
    }

    const body = document.createElement('div');
    body.className = 'file-card-body';

    const meta = document.createElement('div');
    meta.className = 'file-card-meta';

    const nameBtn = document.createElement('button');
    nameBtn.type = 'button';
    nameBtn.className = 'file-card-name';
    nameBtn.textContent = file.name;
    nameBtn.title = file.name;
    nameBtn.addEventListener('click', () => {
      if (state.selectMode) {
        toggleFileSelection(file);
      } else {
        openPreviewModal(file);
      }
    });

    const sub = document.createElement('div');
    sub.className = 'file-card-sub';
    sub.textContent = formatBytes(file.size) + ' • ' + formatDate(file.updatedAt);

    meta.append(nameBtn, sub);

    const menuBtn = document.createElement('button');
    menuBtn.type = 'button';
    menuBtn.className = 'icon-btn file-card-menu';
    menuBtn.setAttribute('aria-label', 'Opsi berkas ' + file.name);
    menuBtn.innerHTML = createMenuDotsSvg();
    menuBtn.addEventListener('click', () => openFileActions(file));

    body.append(meta, menuBtn);
    card.append(previewBtn, body);
    return card;
  }

  function renderFileRowElement(file) {
    const row = document.createElement('div');
    const isSelected = state.selectMode && state.selectedFiles.has(file.id);
    row.className = isSelected ? 'file-row is-selected' : 'file-row';

    const main = document.createElement('div');
    main.className = 'file-main';

    if (state.selectMode) {
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.className = 'file-select-checkbox';
      check.checked = isSelected;
      check.setAttribute('aria-label', 'Pilih ' + file.name);
      check.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleFileSelection(file);
      });
      main.appendChild(check);
    }

    const badge = document.createElement('span');
    badge.className = 'file-badge';
    badge.textContent = getFileBadgeText(file.mimeType, file.name);

    const metaWrap = document.createElement('div');
    metaWrap.className = 'file-meta-wrap';

    const nameBtn = document.createElement('button');
    nameBtn.type = 'button';
    nameBtn.className = 'file-name-btn';
    nameBtn.textContent = file.name;
    nameBtn.addEventListener('click', () => {
      if (state.selectMode) {
        toggleFileSelection(file);
      } else {
        openPreviewModal(file);
      }
    });

    const sub = document.createElement('div');
    sub.className = 'file-sub';
    const pathText = file.folderPath ? file.folderPath + ' | ' : '';
    sub.textContent = pathText + formatBytes(file.size) + ' | ' + formatDate(file.updatedAt);

    metaWrap.append(nameBtn, sub);
    main.append(badge, metaWrap);

    const menuBtn = document.createElement('button');
    menuBtn.type = 'button';
    menuBtn.className = 'icon-btn';
    menuBtn.setAttribute('aria-label', 'Opsi berkas ' + file.name);
    menuBtn.innerHTML = createMenuDotsSvg();
    menuBtn.addEventListener('click', () => openFileActions(file));

    row.append(main, menuBtn);
    return row;
  }

  function renderFilesList(filesToRender) {
    const token = ++filesRenderToken;
    syncViewToggleUi();

    const filesList = document.getElementById('files-list');
    filesList.innerHTML = '';

    const groups = groupFilesByTag(filesToRender);
    const previewMap = new Map();

    groups.forEach((grp) => {
      const groupSection = document.createElement('div');
      groupSection.className = 'file-tag-group';

      const header = document.createElement('h3');
      header.className = 'file-tag-group-header';
      const labelSpan = document.createElement('span');
      labelSpan.textContent = grp.label;
      const countSpan = document.createElement('span');
      countSpan.className = 'file-tag-group-count';
      countSpan.textContent = String(grp.files.length);
      header.append(labelSpan, countSpan);

      const itemsWrap = document.createElement('div');
      itemsWrap.className =
        state.viewMode === 'grid' ? 'file-tag-group-items is-grid' : 'file-tag-group-items';

      grp.files.forEach((file) => {
        if (state.viewMode === 'grid') {
          itemsWrap.appendChild(renderFileCardElement(file, previewMap));
        } else {
          itemsWrap.appendChild(renderFileRowElement(file));
        }
      });

      groupSection.append(header, itemsWrap);
      filesList.appendChild(groupSection);
    });

    if (state.viewMode === 'grid') {
      loadThumbnailsForFiles(filesToRender, token, previewMap);
    }
  }

  function renderDriveItems() {
    renderTagFilterBar();

    const isSearchingOrGlobalTag = Boolean(state.searchQuery) || (state.isRoot && Boolean(state.activeTag));
    const showHomeCategories = state.isRoot && !isSearchingOrGlobalTag;

    document.getElementById('files-toolbar-actions').hidden = showHomeCategories;
    document.getElementById('category-back-bar').hidden = showHomeCategories || isSearchingOrGlobalTag;
    document.getElementById('current-folder-heading').textContent = state.currentFolderName || '';

    const parentLabel = document.getElementById('current-folder-parent');
    if (!showHomeCategories && state.parentFolderName && state.parentFolderName !== 'BerKala') {
      parentLabel.textContent = 'dalam ' + state.parentFolderName;
      parentLabel.hidden = false;
    } else {
      parentLabel.hidden = true;
    }

    const banner = document.getElementById('files-filter-banner');
    if (isSearchingOrGlobalTag) {
      const parts = [];
      if (state.searchQuery) parts.push('Cari: "' + state.searchQuery + '"');
      if (state.activeTag) parts.push('Tag: #' + state.activeTag);
      banner.textContent = parts.join(' | ');
      banner.hidden = false;
    } else {
      banner.hidden = true;
    }

    const categoriesSection = document.getElementById('categories-section');
    const foldersSection = document.getElementById('folders-section');
    const filesSection = document.getElementById('drive-files-section');

    const sectionHeading = filesSection.querySelector('.section-heading');
    const viewToggle = filesSection.querySelector('.view-toggle');

    if (showHomeCategories) {
      categoriesSection.hidden = false;
      foldersSection.hidden = true;
      filesSection.hidden = state.files.length === 0;
      if (sectionHeading) sectionHeading.textContent = 'Berkas';
      if (viewToggle) viewToggle.hidden = state.files.length === 0;
      renderCategoriesGrid();
      if (state.files.length > 0) {
        renderUnifiedTagGroups([], state.files);
      }
      showState('content');
      return;
    }

    categoriesSection.hidden = true;

    let visibleFiles = state.files;
    let visibleFolders = state.folders;
    if (state.activeTag && !isSearchingOrGlobalTag) {
      const targetTag = state.activeTag.toLowerCase();
      visibleFiles = state.files.filter((f) =>
        (f.tags || []).some((t) => t.toLowerCase() === targetTag)
      );
      visibleFolders = state.folders.filter((f) =>
        (f.tags || []).some((t) => t.toLowerCase() === targetTag)
      );
    }

    if (visibleFolders.length === 0 && visibleFiles.length === 0) {
      showState(
        'empty',
        isSearchingOrGlobalTag || state.activeTag
          ? 'Tidak ada folder atau berkas yang cocok dengan pencarian atau tag ini.'
          : 'Kategori ini masih kosong. Ketuk + Upload atau + Folder di atas.'
      );
      return;
    }

    foldersSection.hidden = true;
    filesSection.hidden = false;
    if (sectionHeading) {
      if (visibleFolders.length > 0 && visibleFiles.length > 0) {
        sectionHeading.textContent = 'Folder & Berkas';
      } else if (visibleFolders.length > 0) {
        sectionHeading.textContent = 'Folder';
      } else {
        sectionHeading.textContent = 'Berkas';
      }
    }
    if (viewToggle) {
      viewToggle.hidden = visibleFiles.length === 0;
    }

    renderUnifiedTagGroups(visibleFolders, visibleFiles);
    showState('content');
  }

  function applyFolderPayload(data) {
    state.currentFolderId = data.currentFolder.id;
    state.currentFolderName = data.currentFolder.name;
    state.isRoot = Boolean(data.currentFolder.isRoot);
    state.breadcrumbs = data.breadcrumbs || [];
    if (state.breadcrumbs.length >= 2) {
      const parent = state.breadcrumbs[state.breadcrumbs.length - 2];
      state.parentFolderId = parent.id;
      state.parentFolderName = parent.name;
    } else {
      state.parentFolderId = '';
      state.parentFolderName = '';
    }
    state.folders = data.folders || [];
    state.files = data.files || [];
    state.availableTags = data.availableTags || [];
    if (Array.isArray(data.allFolders)) {
      state.allFolders = data.allFolders;
    }
    renderDriveItems();
  }

  async function loadFolder(folderId, options) {
    const opts = options || {};
    const requestedKey = folderId || '';
    const cached = getCachedFolder(requestedKey);
    if (cached && cached.currentFolder) {
      applyFolderPayload(cached);
      if (!opts.skipHash) {
        syncFilesHash(cached.breadcrumbs || [], Boolean(cached.currentFolder.isRoot), Boolean(opts.replaceHash));
      }
    } else {
      showState('loading');
    }

    try {
      const data = await window.BerKalaApi.callApi('listFolder', {
        folderId: requestedKey
      });
      setCachedFolder(requestedKey, data);
      if (data.currentFolder && data.currentFolder.isRoot) {
        setCachedFolder('', data);
      }
      if (window.BerKalaSync) {
        window.BerKalaSync.markSynced();
      }
      // Hanya render ulang jika user masih berada di folder yang sama & tidak sedang search
      if (!state.searchQuery && (state.currentFolderId === requestedKey || !cached || state.isRoot === Boolean(data.currentFolder && data.currentFolder.isRoot))) {
        applyFolderPayload(data);
        if (!opts.skipHash) {
          syncFilesHash(data.breadcrumbs || [], Boolean(data.currentFolder && data.currentFolder.isRoot), Boolean(opts.replaceHash));
        }
      }
    } catch (err) {
      if (!cached) {
        showState('error', err.message || 'Gagal memuat folder dari Google Drive.');
      }
    }
  }

  async function resolveFolderIdBySlugs(slugs) {
    if (!Array.isArray(slugs) || slugs.length === 0) {
      return '';
    }
    const targetPath = slugs.map((s) => slugifyFolderName(s)).join('/');

    if (!Array.isArray(state.allFolders)) {
      const data = await window.BerKalaApi.callApi('listAllFolders', {});
      state.allFolders = data.allFolders || [];
    }

    const match = (state.allFolders || []).find((f) => {
      const pathParts = String(f.path || '')
        .split('/')
        .map((p) => p.trim())
        .filter(Boolean);
      const relParts = pathParts.slice(1).map(slugifyFolderName);
      return relParts.join('/') === targetPath;
    });

    return match ? match.id : '';
  }

  async function syncFromHash(slugs) {
    state.searchQuery = '';
    const searchInput = document.getElementById('files-search-input');
    const searchClear = document.getElementById('files-search-clear');
    if (searchInput) searchInput.value = '';
    if (searchClear) searchClear.hidden = true;
    state.activeTag = '';

    if (!Array.isArray(slugs) || slugs.length === 0) {
      if (!state.isRoot) {
        await loadFolder('', { skipHash: true });
      } else {
        renderDriveItems();
      }
      return;
    }

    try {
      const folderId = await resolveFolderIdBySlugs(slugs);
      if (folderId && folderId !== state.currentFolderId) {
        await loadFolder(folderId, { skipHash: true });
      } else if (!folderId) {
        await loadFolder('', { replaceHash: true });
      }
    } catch (err) {
      await loadFolder('', { skipHash: true });
    }
  }

  function goToRoot(options) {
    const opts = options || {};
    state.searchQuery = '';
    const searchInput = document.getElementById('files-search-input');
    const searchClear = document.getElementById('files-search-clear');
    if (searchInput) searchInput.value = '';
    if (searchClear) searchClear.hidden = true;
    state.activeTag = '';
    return loadFolder('', { skipHash: Boolean(opts.skipHash), replaceHash: Boolean(opts.replaceHash) });
  }

  async function runSearch(query, tagFilter) {
    const q = String(query || '').trim();
    const t = String(tagFilter !== undefined ? tagFilter : state.activeTag || '').trim();
    state.searchQuery = q;
    state.activeTag = t;

    if (!q && !t) {
      await loadFolder(state.currentFolderId);
      return;
    }

    showState('loading');
    try {
      const data = await window.BerKalaApi.callApi('searchDrive', {
        query: q,
        tag: t
      });
      state.folders = data.folders || [];
      state.files = data.files || [];
      if (data.availableTags && data.availableTags.length > 0) {
        state.availableTags = data.availableTags;
      }
      if (data.allFolders) {
        state.allFolders = data.allFolders;
      }
      renderDriveItems();
    } catch (err) {
      showState('error', err.message || 'Pencarian berkas gagal.');
    }
  }

  function reloadCurrent() {
    if (state.searchQuery || (state.isRoot && state.activeTag)) {
      return runSearch(state.searchQuery, state.activeTag);
    }
    return loadFolder(state.currentFolderId);
  }

  function renderTagSuggestions(containerId, inputId) {
    const wrap = document.getElementById(containerId);
    const input = document.getElementById(inputId);
    wrap.innerHTML = '';

    (state.availableTags || []).slice(0, 12).forEach((tagName) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'picker-chip';
      btn.textContent = '#' + tagName;
      btn.addEventListener('click', () => {
        input.value = tagName;
      });
      wrap.appendChild(btn);
    });
  }

  /* ---- Upload Berkas (Single & Multi) ---- */
  function syncUploadFilesUi() {
    const files = state.selectedUploadFiles || [];
    const selectedLabel = document.getElementById('upload-selected-name');
    const listWrap = document.getElementById('upload-selected-list');
    const nameField = document.getElementById('upload-custom-name-field');
    const nameInput = document.getElementById('upload-custom-name');
    const submitBtn = document.getElementById('btn-submit-upload');

    if (files.length === 0) {
      selectedLabel.hidden = true;
      selectedLabel.textContent = '';
      listWrap.hidden = true;
      listWrap.innerHTML = '';
      nameField.hidden = false;
      nameInput.required = true;
      nameInput.value = '';
      submitBtn.textContent = 'Upload';
      return;
    }

    if (files.length === 1) {
      const f = files[0];
      selectedLabel.textContent = f.name + ' (' + formatBytes(f.size) + ')';
      selectedLabel.hidden = false;
      listWrap.hidden = true;
      listWrap.innerHTML = '';
      nameField.hidden = false;
      nameInput.required = true;
      if (!nameInput.value) {
        nameInput.value = f.name;
      }
      submitBtn.textContent = 'Upload';
      return;
    }

    selectedLabel.textContent = files.length + ' berkas dipilih';
    selectedLabel.hidden = false;
    nameField.hidden = true;
    nameInput.required = false;
    submitBtn.textContent = 'Upload ' + files.length + ' Berkas';

    listWrap.innerHTML = '';
    files.forEach((f, idx) => {
      const row = document.createElement('div');
      row.className = 'upload-selected-item';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'upload-selected-item-name';
      nameSpan.textContent = f.name;
      nameSpan.title = f.name;

      const sizeSpan = document.createElement('span');
      sizeSpan.className = 'upload-selected-item-size';
      sizeSpan.textContent = formatBytes(f.size);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'upload-selected-remove';
      removeBtn.setAttribute('aria-label', 'Hapus ' + f.name);
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', () => {
        state.selectedUploadFiles.splice(idx, 1);
        syncUploadFilesUi();
      });

      row.append(nameSpan, sizeSpan, removeBtn);
      listWrap.appendChild(row);
    });
    listWrap.hidden = false;
  }

  function openUploadModal() {
    state.selectedUploadFiles = [];
    document.getElementById('form-upload').reset();
    document.getElementById('upload-target-folder').textContent = state.currentFolderName || 'BerKala';
    const progressEl = document.getElementById('upload-progress-text');
    if (progressEl) {
      progressEl.hidden = true;
      progressEl.textContent = '';
    }
    syncUploadFilesUi();
    renderTagSuggestions('upload-tags-suggestions', 'upload-tags-input');
    window.BerKalaApp.openModal('modal-upload');
  }

  function handleSelectedUploadFiles(fileList) {
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList);
    let skippedOversize = 0;

    incoming.forEach((file) => {
      if (!file) return;
      if (file.size > MAX_UPLOAD_BYTES) {
        skippedOversize++;
        return;
      }
      const isDuplicate = state.selectedUploadFiles.some(
        (existing) => existing.name === file.name && existing.size === file.size
      );
      if (!isDuplicate) {
        state.selectedUploadFiles.push(file);
      }
    });

    if (skippedOversize > 0) {
      window.BerKalaApp.showToast(
        skippedOversize + ' berkas dilewati karena melebihi batas maksimal 15 MB.',
        true
      );
    }

    if (state.selectedUploadFiles.length === 1) {
      document.getElementById('upload-custom-name').value = state.selectedUploadFiles[0].name;
    }
    syncUploadFilesUi();
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const commaIdx = result.indexOf(',');
        resolve(commaIdx !== -1 ? result.slice(commaIdx + 1) : result);
      };
      reader.onerror = () => reject(new Error('Gagal membaca berkas dari perangkat.'));
      reader.readAsDataURL(file);
    });
  }

  async function submitUpload(e) {
    e.preventDefault();
    const files = state.selectedUploadFiles || [];
    if (files.length === 0) {
      window.BerKalaApp.showToast('Pilih berkas terlebih dahulu.', true);
      return;
    }

    const isSingle = files.length === 1;
    const customName = document.getElementById('upload-custom-name').value.trim();
    if (isSingle && !customName) {
      window.BerKalaApp.showToast('Nama berkas wajib diisi.', true);
      return;
    }
    const tags = parseTagInput(document.getElementById('upload-tags-input').value);

    const btn = document.getElementById('btn-submit-upload');
    const progressEl = document.getElementById('upload-progress-text');
    btn.disabled = true;

    let successCount = 0;
    const failedNames = [];

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const targetName = isSingle ? customName : file.name;
        btn.textContent = isSingle
          ? 'Mengunggah...'
          : 'Mengunggah (' + (i + 1) + '/' + files.length + ')...';
        if (progressEl && files.length > 1) {
          progressEl.hidden = false;
          progressEl.textContent = 'Mengunggah ' + (i + 1) + '/' + files.length + ': ' + targetName;
        }

        try {
          const base64Data = await readFileAsBase64(file);
          await window.BerKalaApi.callApi('uploadFile', {
            folderId: state.currentFolderId,
            name: targetName,
            mimeType: file.type || 'application/octet-stream',
            base64Data: base64Data,
            tags: tags
          });
          successCount++;
        } catch (fileErr) {
          failedNames.push(targetName);
        }
      }

      if (successCount > 0) {
        invalidateDriveCache();
        await reloadCurrent();
      }

      if (failedNames.length === 0) {
        window.BerKalaApp.closeModal();
        window.BerKalaApp.showToast(
          successCount === 1
            ? 'Berkas berhasil diunggah ke Google Drive.'
            : successCount + ' berkas berhasil diunggah ke Google Drive.'
        );
      } else {
        window.BerKalaApp.showToast(
          successCount + ' berhasil, ' + failedNames.length + ' gagal: ' + failedNames.slice(0, 3).join(', '),
          true
        );
      }
    } finally {
      btn.disabled = false;
      if (progressEl) {
        progressEl.hidden = true;
        progressEl.textContent = '';
      }
      syncUploadFilesUi();
    }
  }

  /* ---- Edit File / Folder Tags ---- */
  let taggingFile = null;
  let taggingType = 'file';

  function openFileTagsModal(file) {
    taggingFile = file;
    taggingType = 'file';
    document.getElementById('modal-file-tags-title').textContent = 'Atur Tag Berkas';
    document.getElementById('file-tags-name').textContent = file.name;
    document.getElementById('edit-file-tags-input').value =
      file.tags && file.tags.length > 0 ? file.tags[0] : '';
    renderTagSuggestions('edit-tags-suggestions', 'edit-file-tags-input');
    window.BerKalaApp.openModal('modal-file-tags');
    document.getElementById('edit-file-tags-input').focus();
  }

  function openFolderTagsModal(folder) {
    taggingFile = folder;
    taggingType = 'folder';
    document.getElementById('modal-file-tags-title').textContent = 'Atur Tag Folder';
    document.getElementById('file-tags-name').textContent = folder.name;
    document.getElementById('edit-file-tags-input').value =
      folder.tags && folder.tags.length > 0 ? folder.tags[0] : '';
    renderTagSuggestions('edit-tags-suggestions', 'edit-file-tags-input');
    window.BerKalaApp.openModal('modal-file-tags');
    document.getElementById('edit-file-tags-input').focus();
  }

  async function submitFileTags(e) {
    e.preventDefault();
    if (!taggingFile) return;
    const tags = parseTagInput(document.getElementById('edit-file-tags-input').value);
    const btn = document.getElementById('btn-submit-file-tags');
    btn.disabled = true;

    try {
      if (taggingType === 'folder') {
        await window.BerKalaApi.callApi('updateFolderTags', {
          folderId: taggingFile.id,
          tags: tags
        });
        window.BerKalaApp.showToast('Tag folder diperbarui.');
      } else {
        await window.BerKalaApi.callApi('updateFileTags', {
          fileId: taggingFile.id,
          tags: tags
        });
        window.BerKalaApp.showToast('Tag berkas diperbarui.');
      }
      invalidateDriveCache();
      window.BerKalaApp.closeModal();
      await reloadCurrent();
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal menyimpan tag.', true);
    } finally {
      btn.disabled = false;
    }
  }

  /* ---- Folder / Kategori Create & Rename ---- */
  let folderModalMode = 'create';
  let editingFolder = null;
  let folderIsCategory = false;

  function openFolderModal(mode, folder, isCategory) {
    folderModalMode = mode;
    editingFolder = folder || null;
    folderIsCategory = Boolean(isCategory);

    if (folderIsCategory) {
      document.getElementById('modal-folder-title').textContent =
        mode === 'rename' ? 'Ubah Nama Kategori' : 'Tambah Kategori';
      document.getElementById('folder-name-input').placeholder = 'Contoh: Ayah, Mama, Kala';
    } else {
      document.getElementById('modal-folder-title').textContent =
        mode === 'rename' ? 'Ubah Nama Folder' : 'Folder Baru';
      document.getElementById('folder-name-input').placeholder = 'Contoh: Akta & Sertifikat';
    }

    const tagsField = document.getElementById('folder-tags-field');
    const tagsInput = document.getElementById('folder-tags-input');
    if (tagsField && tagsInput) {
      tagsField.hidden = folderIsCategory;
      tagsInput.value =
        !folderIsCategory && mode === 'rename' && folder && folder.tags && folder.tags.length > 0
          ? folder.tags[0]
          : '';
      if (!folderIsCategory) {
        renderTagSuggestions('folder-tags-suggestions', 'folder-tags-input');
      }
    }

    document.getElementById('folder-name-input').value =
      mode === 'rename' && folder ? folder.name : '';
    window.BerKalaApp.openModal('modal-folder');
    document.getElementById('folder-name-input').focus();
  }

  async function submitFolder(e) {
    e.preventDefault();
    const name = document.getElementById('folder-name-input').value.trim();
    if (!name) return;
    const tagsInput = document.getElementById('folder-tags-input');
    const tags = !folderIsCategory && tagsInput ? parseTagInput(tagsInput.value) : [];

    const btn = document.getElementById('btn-submit-folder');
    btn.disabled = true;
    try {
      if (folderModalMode === 'rename' && editingFolder) {
        await window.BerKalaApi.callApi('renameFolder', {
          folderId: editingFolder.id,
          newName: name
        });
        if (!folderIsCategory) {
          await window.BerKalaApi.callApi('updateFolderTags', {
            folderId: editingFolder.id,
            tags: tags
          });
        }
        window.BerKalaApp.showToast(
          folderIsCategory ? 'Nama kategori diperbarui.' : 'Folder diperbarui.'
        );
      } else {
        await window.BerKalaApi.callApi('createFolder', {
          parentId: state.currentFolderId,
          name: name,
          tags: tags
        });
        window.BerKalaApp.showToast(
          folderIsCategory ? 'Kategori baru ditambahkan.' : 'Folder baru berhasil dibuat.'
        );
      }
      invalidateDriveCache();
      window.BerKalaApp.closeModal();
      await reloadCurrent();
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal menyimpan.', true);
    } finally {
      btn.disabled = false;
    }
  }

  /* ---- Rename File ---- */
  let renamingFile = null;

  function openRenameFileModal(file) {
    renamingFile = file;
    document.getElementById('rename-file-input').value = file.name;
    window.BerKalaApp.openModal('modal-rename-file');
    document.getElementById('rename-file-input').focus();
  }

  async function submitRenameFile(e) {
    e.preventDefault();
    if (!renamingFile) return;
    const newName = document.getElementById('rename-file-input').value.trim();
    if (!newName) return;

    const btn = document.getElementById('btn-submit-rename-file');
    btn.disabled = true;
    try {
      await window.BerKalaApi.callApi('renameFile', {
        fileId: renamingFile.id,
        newName: newName
      });
      invalidateDriveCache();
      window.BerKalaApp.closeModal();
      window.BerKalaApp.showToast('Nama berkas diperbarui.');
      await reloadCurrent();
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal mengubah nama berkas.', true);
    } finally {
      btn.disabled = false;
    }
  }

  /* ---- Move File / Folder ---- */
  let movingType = 'file';
  let movingItem = null;

  async function openMoveModal(type, item) {
    movingType = type;
    movingItem = item;
    document.getElementById('move-item-name').textContent = item.name;
    const select = document.getElementById('move-target-select');
    const submitBtn = document.getElementById('btn-submit-move');

    function populateOptions(folders) {
      select.innerHTML = '';
      (folders || []).forEach((f) => {
        if (type === 'folder' && f.id === item.id) return;
        const opt = document.createElement('option');
        opt.value = f.id;
        opt.textContent = f.path;
        select.appendChild(opt);
      });
      submitBtn.disabled = select.options.length === 0;
    }

    if (Array.isArray(state.allFolders)) {
      populateOptions(state.allFolders);
      window.BerKalaApp.openModal('modal-move');
      return;
    }

    select.innerHTML = '<option value="">Memuat daftar folder...</option>';
    submitBtn.disabled = true;
    window.BerKalaApp.openModal('modal-move');

    try {
      const data = await window.BerKalaApi.callApi('listAllFolders', {});
      state.allFolders = data.allFolders || [];
      populateOptions(state.allFolders);
    } catch (err) {
      select.innerHTML = '<option value="">Gagal memuat folder</option>';
      window.BerKalaApp.showToast(err.message || 'Gagal memuat daftar folder.', true);
    }
  }

  async function submitMove(e) {
    e.preventDefault();
    if (!movingItem) return;
    const targetId = document.getElementById('move-target-select').value;
    if (!targetId) return;
    const btn = document.getElementById('btn-submit-move');
    btn.disabled = true;

    try {
      if (movingType === 'folder') {
        await window.BerKalaApi.callApi('moveFolder', {
          folderId: movingItem.id,
          targetParentId: targetId
        });
      } else {
        await window.BerKalaApi.callApi('moveFile', {
          fileId: movingItem.id,
          targetFolderId: targetId
        });
      }
      invalidateDriveCache();
      window.BerKalaApp.closeModal();
      window.BerKalaApp.showToast('Item berhasil dipindahkan.');
      await reloadCurrent();
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal memindahkan item.', true);
    } finally {
      btn.disabled = false;
    }
  }

  /* ---- Delete Folder / File ---- */
  function confirmDeleteFolder(folder, isCategory) {
    const label = isCategory ? 'kategori' : 'folder';
    window.BerKalaApp.openConfirm(
      'Hapus ' + label + ' "' + folder.name + '" beserta isinya? Item akan dipindahkan ke Trash Google Drive.',
      async () => {
        await window.BerKalaApi.callApi('deleteFolder', { folderId: folder.id });
        invalidateDriveCache();
        window.BerKalaApp.showToast(
          (isCategory ? 'Kategori' : 'Folder') + ' dipindahkan ke Trash Google Drive.'
        );
        await reloadCurrent();
      }
    );
  }

  function confirmDeleteFile(file) {
    window.BerKalaApp.openConfirm(
      'Hapus berkas "' + file.name + '"? Berkas akan dipindahkan ke Trash Google Drive.',
      async () => {
        await window.BerKalaApi.callApi('deleteFile', { fileId: file.id });
        invalidateDriveCache();
        window.BerKalaApp.showToast('Berkas dipindahkan ke Trash Google Drive.');
        await reloadCurrent();
      }
    );
  }

  /* ---- Preview & Download ---- */
  function base64ToBlob(base64, mimeType) {
    const byteChars = atob(base64);
    const byteArrays = [];
    for (let offset = 0; offset < byteChars.length; offset += 512) {
      const slice = byteChars.slice(offset, offset + 512);
      const byteNumbers = new Array(slice.length);
      for (let i = 0; i < slice.length; i++) {
        byteNumbers[i] = slice.charCodeAt(i);
      }
      byteArrays.push(new Uint8Array(byteNumbers));
    }
    return new Blob(byteArrays, { type: mimeType || 'application/octet-stream' });
  }

  function revokePreviewUrl() {
    if (state.activePreviewBlobUrl) {
      URL.revokeObjectURL(state.activePreviewBlobUrl);
      state.activePreviewBlobUrl = '';
    }
  }

  let previewRotation = 0;
  let rotateSaveTimer = null;
  let isSavingRotation = false;

  function setRotateStatus(text) {
    const el = document.getElementById('preview-rotate-status');
    if (!el) return;
    if (!text) {
      el.textContent = '';
      el.hidden = true;
      return;
    }
    el.textContent = text;
    el.hidden = false;
  }

  function renderRotatedImageBlob(sourceBlobUrl, deg, targetMime) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        try {
          const w = img.naturalWidth || img.width;
          const h = img.naturalHeight || img.height;
          const sideways = deg === 90 || deg === 270;
          const canvas = document.createElement('canvas');
          canvas.width = sideways ? h : w;
          canvas.height = sideways ? w : h;
          const ctx = canvas.getContext('2d');
          if (targetMime === 'image/jpeg') {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
          }
          ctx.translate(canvas.width / 2, canvas.height / 2);
          ctx.rotate((deg * Math.PI) / 180);
          ctx.drawImage(img, -w / 2, -h / 2);
          const quality = targetMime === 'image/png' ? undefined : 0.92;
          canvas.toBlob(
            (outBlob) => {
              if (!outBlob) {
                reject(new Error('Gagal membuat gambar hasil rotasi.'));
                return;
              }
              resolve(outBlob);
            },
            targetMime,
            quality
          );
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => reject(new Error('Gagal memuat gambar untuk diputar.'));
      img.src = sourceBlobUrl;
    });
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const commaIdx = res.indexOf(',');
        resolve(commaIdx !== -1 ? res.slice(commaIdx + 1) : res);
      };
      reader.onerror = () => reject(new Error('Gagal mengonversi gambar.'));
      reader.readAsDataURL(blob);
    });
  }

  async function persistRotatedPreviewImage() {
    if (isSavingRotation) {
      rotateSaveTimer = setTimeout(persistRotatedPreviewImage, 400);
      return;
    }
    const meta = state.activePreviewMeta;
    const sourceUrl = state.activePreviewBlobUrl;
    const deg = ((previewRotation % 360) + 360) % 360;
    if (!meta || !sourceUrl || deg === 0) {
      setRotateStatus('');
      return;
    }

    const origMime = String(meta.mimeType || '').toLowerCase();
    const targetMime =
      origMime === 'image/png' || origMime === 'image/webp' ? origMime : 'image/jpeg';

    isSavingRotation = true;
    setRotateStatus('Menyimpan...');

    try {
      const rotatedBlob = await renderRotatedImageBlob(sourceUrl, deg, targetMime);
      const base64Data = await blobToBase64(rotatedBlob);
      const updated = await window.BerKalaApi.callApi('overwriteFileContent', {
        fileId: meta.id,
        base64Data: base64Data,
        mimeType: targetMime
      });

      const nextUrl = URL.createObjectURL(rotatedBlob);
      const img = document.querySelector('#preview-container img');
      const prevUrl = state.activePreviewBlobUrl;

      // Jika user masih di berkas yang sama & sudut tidak berubah selama upload, swap base image
      if (state.activePreviewMeta && state.activePreviewMeta.id === meta.id) {
        const currentDeg = ((previewRotation % 360) + 360) % 360;
        const remainingDeg = ((currentDeg - deg) % 360 + 360) % 360;
        state.activePreviewBlobUrl = nextUrl;
        state.activePreviewMeta = Object.assign({}, meta, updated || {}, {
          mimeType: targetMime,
          size: rotatedBlob.size
        });
        previewRotation = remainingDeg;

        if (img) {
          img.style.transition = 'none';
          img.onload = () => {
            applyPreviewRotation();
            requestAnimationFrame(() => {
              img.style.transition = '';
            });
          };
          img.src = nextUrl;
        }
        if (prevUrl) {
          setTimeout(() => URL.revokeObjectURL(prevUrl), 1000);
        }

        if (remainingDeg !== 0) {
          rotateSaveTimer = setTimeout(persistRotatedPreviewImage, 500);
        } else {
          setRotateStatus('Tersimpan');
          setTimeout(() => {
            if (previewRotation === 0 && !isSavingRotation) {
              setRotateStatus('');
            }
          }, 2500);
        }
      } else {
        URL.revokeObjectURL(nextUrl);
      }

      thumbnailCache.delete(meta.id);
      invalidateDriveCache();
      reloadCurrent();
    } catch (err) {
      setRotateStatus('Gagal simpan');
      window.BerKalaApp.showToast(err.message || 'Gagal menyimpan rotasi gambar.', true);
    } finally {
      isSavingRotation = false;
    }
  }

  function applyPreviewRotation() {
    const img = document.querySelector('#preview-container img');
    const angleEl = document.getElementById('preview-rotate-angle');
    const deg = ((previewRotation % 360) + 360) % 360;
    if (angleEl) {
      angleEl.textContent = deg + '°';
    }
    if (!img) return;

    const isSideways = deg === 90 || deg === 270;
    const container = document.getElementById('preview-container');
    if (isSideways && container) {
      const boxWidth = container.clientWidth || window.innerWidth - 48;
      const boxHeight = Math.round(window.innerHeight * 0.74);
      img.style.maxWidth = boxHeight + 'px';
      img.style.maxHeight = boxWidth + 'px';
      container.style.minHeight = Math.min(boxWidth, boxHeight) + 'px';
    } else {
      img.style.maxWidth = '100%';
      img.style.maxHeight = '74dvh';
      if (container) {
        container.style.minHeight = '200px';
      }
    }
    img.style.transform = deg === 0 ? '' : 'rotate(' + deg + 'deg)';
  }

  function rotatePreview(delta) {
    previewRotation = (previewRotation + delta + 360) % 360;
    applyPreviewRotation();

    clearTimeout(rotateSaveTimer);
    if (previewRotation === 0) {
      setRotateStatus('');
      return;
    }
    setRotateStatus('Menyimpan...');
    rotateSaveTimer = setTimeout(persistRotatedPreviewImage, 800);
  }

  async function openPreviewModal(file) {
    clearTimeout(rotateSaveTimer);
    rotateSaveTimer = null;
    revokePreviewUrl();
    previewRotation = 0;
    setRotateStatus('');
    state.activePreviewMeta = file;

    document.getElementById('modal-preview-title').textContent = file.name;
    document.getElementById('preview-drive-link').href = file.webViewLink || '#';
    const ocrBtn = document.getElementById('btn-preview-ocr');
    if (ocrBtn) {
      ocrBtn.hidden = !isOcrSupportedFile(file);
    }
    const toPdfBtn = document.getElementById('btn-preview-to-pdf');
    if (toPdfBtn) {
      toPdfBtn.hidden = !isImageFile(file);
    }
    const imgControls = document.getElementById('preview-image-controls');
    if (imgControls) {
      imgControls.hidden = true;
    }
    document.getElementById('preview-rotate-angle').textContent = '0°';
    document.getElementById('preview-container').style.minHeight = '200px';
    document.getElementById('preview-container').innerHTML = '';
    document.getElementById('preview-loading').hidden = false;
    window.BerKalaApp.openModal('modal-preview');

    try {
      const data = await window.BerKalaApi.callApi('downloadFile', { fileId: file.id });
      const blob = base64ToBlob(data.base64, data.mimeType);
      const blobUrl = URL.createObjectURL(blob);
      state.activePreviewBlobUrl = blobUrl;
      state.activePreviewMeta = data;

      const container = document.getElementById('preview-container');
      container.innerHTML = '';

      if ((data.mimeType || '').startsWith('image/')) {
        const img = document.createElement('img');
        img.src = blobUrl;
        img.alt = data.name;
        container.appendChild(img);
        if (imgControls) {
          imgControls.hidden = false;
        }
        applyPreviewRotation();
      } else if (data.mimeType === 'application/pdf') {
        const frame = document.createElement('iframe');
        frame.src = blobUrl;
        frame.title = data.name;
        container.appendChild(frame);
      } else if ((data.mimeType || '').startsWith('text/')) {
        const text = await blob.text();
        const pre = document.createElement('pre');
        pre.className = 'preview-text';
        pre.textContent = text;
        container.appendChild(pre);
      } else {
        const p = document.createElement('p');
        p.className = 'muted-note';
        p.textContent =
          'Pratinjau langsung tidak tersedia untuk tipe berkas ini (' +
          (data.mimeType || 'unknown') +
          '). Gunakan tombol Unduh Berkas atau Buka di Google Drive.';
        container.appendChild(p);
      }
    } catch (err) {
      const p = document.createElement('p');
      p.className = 'muted-note';
      p.textContent = err.message || 'Gagal memuat pratinjau.';
      document.getElementById('preview-container').appendChild(p);
    } finally {
      document.getElementById('preview-loading').hidden = true;
    }
  }

  function triggerBlobDownload(blobUrl, filename) {
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename || 'berkas';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  async function triggerDirectDownload(file) {
    window.BerKalaApp.showToast('Menyiapkan unduhan...');
    try {
      const data = await window.BerKalaApi.callApi('downloadFile', { fileId: file.id });
      const blob = base64ToBlob(data.base64, data.mimeType);
      const url = URL.createObjectURL(blob);
      triggerBlobDownload(url, data.name);
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal mengunduh berkas.', true);
    }
  }

  /* ---- Pembaca OCR (Gambar & PDF) ---- */
  let activeOcrFile = null;

  function setOcrViewState(mode, errorMsg) {
    document.getElementById('ocr-loading').hidden = mode !== 'loading';
    document.getElementById('ocr-error').hidden = mode !== 'error';
    document.getElementById('ocr-result-wrap').hidden = mode !== 'result';
    document.getElementById('btn-ocr-copy').disabled = mode !== 'result';
    document.getElementById('btn-ocr-refresh').disabled = mode === 'loading';
    if (mode === 'error' && errorMsg) {
      document.getElementById('ocr-error-msg').textContent = errorMsg;
    }
  }

  async function runOcrExtraction(file, forceRefresh) {
    if (!file) return;
    setOcrViewState('loading');
    const statsEl = document.getElementById('ocr-text-stats');
    statsEl.hidden = true;

    try {
      const data = await window.BerKalaApi.callApi('extractFileOcr', {
        fileId: file.id,
        forceRefresh: Boolean(forceRefresh)
      });
      const rawText = String((data && data.text) || '');
      const ocrJson =
        data && data.json
          ? data.json
          : {
              file: {
                id: file.id,
                name: file.name,
                mimeType: file.mimeType || ''
              },
              fields: {},
              lines: rawText
                .split('\n')
                .map((l) => l.trim())
                .filter(Boolean),
              rawText: rawText
            };
      const jsonOutput = JSON.stringify(ocrJson, null, 2);
      const textarea = document.getElementById('ocr-result-textarea');
      textarea.value = jsonOutput;

      const fieldCount = Object.keys(ocrJson.fields || {}).length;
      const lineCount = Array.isArray(ocrJson.lines) ? ocrJson.lines.length : 0;
      statsEl.textContent = rawText
        ? '(' + fieldCount + ' field • ' + lineCount + ' baris)'
        : '(tidak ada teks terdeteksi)';
      statsEl.hidden = false;

      setOcrViewState('result');
      document.getElementById('btn-ocr-copy').disabled = !jsonOutput;
    } catch (err) {
      setOcrViewState('error', err.message || 'Gagal membaca teks OCR dari berkas.');
    }
  }

  function openOcrModal(file) {
    if (!file || !isOcrSupportedFile(file)) {
      window.BerKalaApp.showToast('OCR hanya mendukung berkas gambar dan PDF.', true);
      return;
    }
    activeOcrFile = file;
    document.getElementById('ocr-file-name').textContent = file.name;
    document.getElementById('ocr-result-textarea').value = '';
    window.BerKalaApp.openModal('modal-ocr');
    runOcrExtraction(file, false);
  }

  async function copyOcrText() {
    const textarea = document.getElementById('ocr-result-textarea');
    const text = textarea.value || '';
    if (!text) {
      window.BerKalaApp.showToast('Belum ada teks OCR untuk disalin.', true);
      return;
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        textarea.focus();
        textarea.select();
        document.execCommand('copy');
      }
      window.BerKalaApp.showToast('Teks OCR berhasil disalin.');
    } catch (err) {
      try {
        textarea.focus();
        textarea.select();
        document.execCommand('copy');
        window.BerKalaApp.showToast('Teks OCR berhasil disalin.');
      } catch (fallbackErr) {
        window.BerKalaApp.showToast('Gagal menyalin teks. Pilih teks lalu salin manual.', true);
      }
    }
  }

  /* ---- Unduh Berkas (Kompres) ---- */
  let compressFile = null;
  let compressSourceBlob = null;
  let compressReadyBlob = null;
  let compressOutputName = '';

  function isImageFile(file) {
    if (!file) return false;
    const mime = String(file.mimeType || '').toLowerCase();
    if (mime.startsWith('image/')) return true;
    const name = String(file.name || '').toLowerCase();
    return /\.(png|jpe?g|webp|gif|bmp)$/.test(name);
  }

  function formatSavingsText(origBytes, nextBytes) {
    const diff = origBytes - nextBytes;
    const pct = origBytes > 0 ? Math.round((diff / origBytes) * 100) : 0;
    if (diff > 0) {
      return 'Asli: ' + formatBytes(origBytes) + ' → Kompres: ' + formatBytes(nextBytes) + ' (hemat ' + pct + '%)';
    }
    return 'Asli: ' + formatBytes(origBytes) + ' → Hasil: ' + formatBytes(nextBytes);
  }

  function buildCompressedImageBlob(sourceBlob, quality, maxDim) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(sourceBlob);
      const img = new Image();
      img.onload = () => {
        try {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (maxDim > 0 && Math.max(w, h) > maxDim) {
            const scale = maxDim / Math.max(w, h);
            w = Math.max(1, Math.round(w * scale));
            h = Math.max(1, Math.round(h * scale));
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          canvas.toBlob(
            (outBlob) => {
              URL.revokeObjectURL(url);
              if (!outBlob) {
                reject(new Error('Gagal mengompres gambar.'));
                return;
              }
              resolve({ blob: outBlob, width: w, height: h });
            },
            'image/jpeg',
            quality
          );
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Gagal memuat gambar untuk dikompres.'));
      };
      img.src = url;
    });
  }

  function syncCompressFormatUi() {
    const isImg = isImageFile(compressFile);
    const fmtEl = document.getElementById('compress-format-select');
    const format = fmtEl ? fmtEl.value : 'jpeg';
    const layoutField = document.getElementById('compress-pdf-layout-field');
    const overwriteBtn = document.getElementById('btn-compress-overwrite-drive');
    const submitBtn = document.getElementById('btn-submit-compress-download');
    if (layoutField) {
      layoutField.hidden = !isImg || format !== 'pdf';
    }
    if (overwriteBtn) {
      overwriteBtn.hidden = !isImg || format !== 'jpeg';
    }
    if (submitBtn) {
      if (!isImg) submitBtn.textContent = 'Unduh .ZIP';
      else submitBtn.textContent = format === 'pdf' ? 'Unduh PDF' : 'Unduh Gambar Kompres';
    }
  }

  async function recomputeCompressedImage() {
    if (!compressSourceBlob || !compressFile) return;
    const statsEl = document.getElementById('compress-stats-text');
    const submitBtn = document.getElementById('btn-submit-compress-download');
    const quality = Number(document.getElementById('compress-quality-select').value) || 0.72;
    const maxDim = Number(document.getElementById('compress-maxdim-select').value) || 0;
    const format = document.getElementById('compress-format-select').value || 'jpeg';

    syncCompressFormatUi();
    statsEl.textContent = 'Memproses gambar...';
    submitBtn.disabled = true;
    const overwriteBtn = document.getElementById('btn-compress-overwrite-drive');
    if (overwriteBtn) overwriteBtn.disabled = true;

    try {
      const result = await buildCompressedImageBlob(compressSourceBlob, quality, maxDim);
      compressReadyBlob = result.blob;
      const baseName = (compressFile.name || 'gambar').replace(/\.[^.]+$/, '') || 'gambar';
      compressOutputName =
        format === 'pdf' ? baseName + '.pdf' : baseName + '-kompres.jpg';
      statsEl.textContent =
        formatSavingsText(compressSourceBlob.size, result.blob.size) +
        ' • ' +
        result.width +
        '×' +
        result.height +
        ' px' +
        (format === 'pdf' ? ' (siap jadi PDF)' : '');
      submitBtn.disabled = false;
      if (overwriteBtn) overwriteBtn.disabled = false;
    } catch (err) {
      statsEl.textContent = err.message || 'Gagal mengompres gambar.';
      submitBtn.disabled = true;
      if (overwriteBtn) overwriteBtn.disabled = true;
    }
  }

  async function openCompressDownloadModal(file, defaultFormat) {
    if (!file) return;
    compressFile = file;
    compressSourceBlob = null;
    compressReadyBlob = null;
    compressOutputName = '';

    const isImg = isImageFile(file);
    const fmtEl = document.getElementById('compress-format-select');
    const qualityEl = document.getElementById('compress-quality-select');
    const maxDimEl = document.getElementById('compress-maxdim-select');
    if (isImg && fmtEl) {
      fmtEl.value = defaultFormat === 'pdf' ? 'pdf' : 'jpeg';
      if (defaultFormat === 'pdf') {
        qualityEl.value = '0.95';
        maxDimEl.value = '0';
      }
    }

    document.getElementById('compress-file-name').textContent = file.name;
    document.getElementById('compress-image-options').hidden = !isImg;
    document.getElementById('compress-zip-note').hidden = isImg;
    document.getElementById('modal-compress-title').textContent =
      isImg && defaultFormat === 'pdf' ? 'Unduh sebagai PDF' : 'Unduh Kompres';
    syncCompressFormatUi();

    const statsEl = document.getElementById('compress-stats-text');
    const submitBtn = document.getElementById('btn-submit-compress-download');

    if (!isImg) {
      statsEl.textContent = 'Ukuran asli: ' + formatBytes(file.size || 0) + ' (siap dikemas ke .ZIP)';
      submitBtn.disabled = false;
      window.BerKalaApp.openModal('modal-compress-download');
      return;
    }

    statsEl.textContent = 'Mengunduh berkas untuk diproses...';
    submitBtn.disabled = true;
    window.BerKalaApp.openModal('modal-compress-download');

    try {
      const data = await window.BerKalaApi.callApi('downloadFile', { fileId: file.id });
      compressSourceBlob = base64ToBlob(data.base64, data.mimeType || 'image/jpeg');
      compressFile = data;
      await recomputeCompressedImage();
    } catch (err) {
      statsEl.textContent = err.message || 'Gagal memuat berkas.';
      submitBtn.disabled = true;
    }
  }

  async function submitCompressOverwriteDrive() {
    if (!compressFile || !compressReadyBlob || !isImageFile(compressFile)) return;
    const overwriteBtn = document.getElementById('btn-compress-overwrite-drive');
    const submitBtn = document.getElementById('btn-submit-compress-download');
    const statsEl = document.getElementById('compress-stats-text');
    const prevSize = compressSourceBlob ? compressSourceBlob.size : compressFile.size || 0;

    overwriteBtn.disabled = true;
    submitBtn.disabled = true;
    overwriteBtn.textContent = 'Menyimpan...';

    try {
      const base64Data = await blobToBase64(compressReadyBlob);
      const updated = await window.BerKalaApi.callApi('overwriteFileContent', {
        fileId: compressFile.id,
        base64Data: base64Data,
        mimeType: 'image/jpeg'
      });

      thumbnailCache.delete(compressFile.id);
      invalidateDriveCache();
      if (state.activePreviewMeta && state.activePreviewMeta.id === compressFile.id) {
        const nextUrl = URL.createObjectURL(compressReadyBlob);
        const prevUrl = state.activePreviewBlobUrl;
        state.activePreviewBlobUrl = nextUrl;
        state.activePreviewMeta = Object.assign({}, state.activePreviewMeta, updated || {}, {
          mimeType: 'image/jpeg',
          size: compressReadyBlob.size
        });
        const img = document.querySelector('#preview-container img');
        if (img) img.src = nextUrl;
        if (prevUrl) setTimeout(() => URL.revokeObjectURL(prevUrl), 1000);
      }

      window.BerKalaApp.closeModal();
      window.BerKalaApp.showToast(
        'Gambar dikompres & disimpan (' + formatSavingsText(prevSize, compressReadyBlob.size) + ')'
      );
      await reloadCurrent();
    } catch (err) {
      statsEl.textContent = err.message || 'Gagal menyimpan gambar kompres ke Drive.';
      window.BerKalaApp.showToast(err.message || 'Gagal menyimpan gambar kompres.', true);
    } finally {
      overwriteBtn.disabled = false;
      submitBtn.disabled = false;
      overwriteBtn.textContent = 'Simpan Timpa Asli';
    }
  }

  async function submitCompressDownload() {
    if (!compressFile) return;
    const btn = document.getElementById('btn-submit-compress-download');
    const statsEl = document.getElementById('compress-stats-text');

    if (isImageFile(compressFile)) {
      if (!compressReadyBlob) return;
      const format = document.getElementById('compress-format-select').value || 'jpeg';
      if (format === 'pdf') {
        btn.disabled = true;
        const prevText = btn.textContent;
        btn.textContent = 'Membuat PDF...';
        try {
          const PDFLib = await ensurePdfLibLoaded();
          const outDoc = await PDFLib.PDFDocument.create();
          const jpgBytes = new Uint8Array(await compressReadyBlob.arrayBuffer());
          const embeddedImg = await outDoc.embedJpg(jpgBytes);
          const imgW = embeddedImg.width;
          const imgH = embeddedImg.height;
          const layout = document.getElementById('compress-pdf-layout-select').value || 'a4';

          if (layout === 'fit') {
            const page = outDoc.addPage([imgW, imgH]);
            page.drawImage(embeddedImg, { x: 0, y: 0, width: imgW, height: imgH });
          } else {
            const isLandscape = imgW > imgH;
            const pageW = isLandscape ? 841.89 : 595.28;
            const pageH = isLandscape ? 595.28 : 841.89;
            const margin = 20;
            const scale = Math.min((pageW - margin * 2) / imgW, (pageH - margin * 2) / imgH);
            const drawW = imgW * scale;
            const drawH = imgH * scale;
            const page = outDoc.addPage([pageW, pageH]);
            page.drawImage(embeddedImg, {
              x: (pageW - drawW) / 2,
              y: (pageH - drawH) / 2,
              width: drawW,
              height: drawH
            });
          }

          const pdfBytes = await outDoc.save();
          const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
          const pdfUrl = URL.createObjectURL(pdfBlob);
          triggerBlobDownload(pdfUrl, compressOutputName || 'gambar.pdf');
          setTimeout(() => URL.revokeObjectURL(pdfUrl), 10000);
          window.BerKalaApp.showToast(
            'PDF berhasil diunduh (' + formatBytes(pdfBlob.size) + ').'
          );
          window.BerKalaApp.closeModal();
        } catch (err) {
          statsEl.textContent = err.message || 'Gagal membuat PDF.';
          window.BerKalaApp.showToast(err.message || 'Gagal membuat PDF.', true);
        } finally {
          btn.disabled = false;
          btn.textContent = prevText;
        }
        return;
      }

      const url = URL.createObjectURL(compressReadyBlob);
      triggerBlobDownload(url, compressOutputName || 'gambar-kompres.jpg');
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      window.BerKalaApp.showToast('Gambar kompres berhasil diunduh.');
      window.BerKalaApp.closeModal();
      return;
    }

    btn.disabled = true;
    const prevText = btn.textContent;
    btn.textContent = 'Mengompres...';
    statsEl.textContent = 'Membuat arsip .ZIP di server...';

    try {
      const data = await window.BerKalaApi.callApi('downloadFileZip', { fileId: compressFile.id });
      const blob = base64ToBlob(data.base64, 'application/zip');
      const url = URL.createObjectURL(blob);
      triggerBlobDownload(url, data.name || 'berkas.zip');
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      window.BerKalaApp.showToast(
        formatSavingsText(data.originalSize || compressFile.size || 0, data.size || blob.size)
      );
      window.BerKalaApp.closeModal();
    } catch (err) {
      statsEl.textContent = err.message || 'Gagal mengompres berkas ke .ZIP.';
      window.BerKalaApp.showToast(err.message || 'Gagal mengompres berkas.', true);
    } finally {
      btn.disabled = false;
      btn.textContent = prevText;
    }
  }

  /* ---- Pilih Banyak & Gabung ke PDF ---- */
  let exportPdfOrder = [];
  let pdfLibPromise = null;

  function ensurePdfLibLoaded() {
    if (window.PDFLib) {
      return Promise.resolve(window.PDFLib);
    }
    if (pdfLibPromise) {
      return pdfLibPromise;
    }
    pdfLibPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js';
      script.async = true;
      script.onload = () => {
        if (window.PDFLib) {
          resolve(window.PDFLib);
        } else {
          reject(new Error('Library pdf-lib gagal dimuat.'));
        }
      };
      script.onerror = () => {
        pdfLibPromise = null;
        reject(new Error('Gagal memuat library PDF dari CDN. Periksa koneksi internet.'));
      };
      document.head.appendChild(script);
    });
    return pdfLibPromise;
  }

  function syncSelectionBar() {
    const bar = document.getElementById('files-selection-bar');
    const toggleBtn = document.getElementById('btn-files-select-mode');
    const countEl = document.getElementById('files-selection-count');
    const exportBtn = document.getElementById('btn-selection-export-pdf');
    const count = state.selectedFiles.size;

    if (toggleBtn) {
      toggleBtn.textContent = state.selectMode ? 'Selesai' : 'Pilih';
      toggleBtn.classList.toggle('btn-primary', state.selectMode);
      toggleBtn.classList.toggle('btn-secondary', !state.selectMode);
    }
    if (bar) {
      bar.hidden = !state.selectMode;
    }
    if (countEl) {
      countEl.textContent = count + ' berkas dipilih';
    }
    if (exportBtn) {
      exportBtn.disabled = count === 0;
    }
  }

  function setSelectMode(enabled) {
    state.selectMode = Boolean(enabled);
    if (!state.selectMode) {
      state.selectedFiles.clear();
    }
    syncSelectionBar();
    renderDriveItems();
  }

  function toggleFileSelection(file) {
    if (!file) return;
    if (state.selectedFiles.has(file.id)) {
      state.selectedFiles.delete(file.id);
    } else {
      if (!isOcrSupportedFile(file)) {
        window.BerKalaApp.showToast('Hanya berkas gambar dan PDF yang dapat digabung ke PDF.', true);
        return;
      }
      state.selectedFiles.set(file.id, file);
    }
    syncSelectionBar();
    renderDriveItems();
  }

  function selectAllVisibleFiles() {
    const targetTag = state.activeTag ? state.activeTag.toLowerCase() : '';
    const list = (state.files || []).filter((f) => {
      if (!isOcrSupportedFile(f)) return false;
      if (!targetTag) return true;
      return (f.tags || []).some((t) => t.toLowerCase() === targetTag);
    });
    if (list.length === 0) {
      window.BerKalaApp.showToast('Tidak ada berkas gambar atau PDF untuk dipilih.', true);
      return;
    }
    list.forEach((f) => state.selectedFiles.set(f.id, f));
    syncSelectionBar();
    renderDriveItems();
  }

  function renderExportPdfOrderList() {
    const wrap = document.getElementById('export-pdf-list');
    const submitBtn = document.getElementById('btn-submit-export-pdf');
    wrap.innerHTML = '';

    exportPdfOrder.forEach((file, idx) => {
      const row = document.createElement('div');
      row.className = 'export-pdf-item';

      const num = document.createElement('span');
      num.className = 'upload-selected-item-size';
      num.textContent = idx + 1 + '.';

      const name = document.createElement('span');
      name.className = 'export-pdf-item-name';
      name.textContent = file.name;
      name.title = file.name;

      const actions = document.createElement('div');
      actions.className = 'export-pdf-item-actions';

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'export-pdf-mini-btn';
      upBtn.textContent = '↑';
      upBtn.disabled = idx === 0;
      upBtn.addEventListener('click', () => {
        const tmp = exportPdfOrder[idx - 1];
        exportPdfOrder[idx - 1] = exportPdfOrder[idx];
        exportPdfOrder[idx] = tmp;
        renderExportPdfOrderList();
      });

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'export-pdf-mini-btn';
      downBtn.textContent = '↓';
      downBtn.disabled = idx === exportPdfOrder.length - 1;
      downBtn.addEventListener('click', () => {
        const tmp = exportPdfOrder[idx + 1];
        exportPdfOrder[idx + 1] = exportPdfOrder[idx];
        exportPdfOrder[idx] = tmp;
        renderExportPdfOrderList();
      });

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'export-pdf-mini-btn';
      rmBtn.textContent = '×';
      rmBtn.addEventListener('click', () => {
        const removed = exportPdfOrder.splice(idx, 1)[0];
        if (removed) state.selectedFiles.delete(removed.id);
        syncSelectionBar();
        renderExportPdfOrderList();
      });

      actions.append(upBtn, downBtn, rmBtn);
      row.append(num, name, actions);
      wrap.appendChild(row);
    });

    submitBtn.disabled = exportPdfOrder.length === 0;
  }

  function openExportPdfModal() {
    exportPdfOrder = Array.from(state.selectedFiles.values());
    if (exportPdfOrder.length === 0) {
      window.BerKalaApp.showToast('Pilih minimal 1 berkas gambar atau PDF.', true);
      return;
    }
    const baseFolder = slugifyFolderName(state.currentFolderName || 'berkala');
    document.getElementById('export-pdf-name').value = baseFolder + '-gabungan.pdf';
    const progressEl = document.getElementById('export-pdf-progress');
    progressEl.hidden = true;
    progressEl.textContent = '';
    renderExportPdfOrderList();
    window.BerKalaApp.openModal('modal-export-pdf');
  }

  function base64ToUint8Array(base64) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  function blobToJpegBytes(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth || img.width;
          canvas.height = img.naturalHeight || img.height;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0);
          canvas.toBlob(
            async (jpgBlob) => {
              URL.revokeObjectURL(url);
              if (!jpgBlob) {
                reject(new Error('Gagal mengonversi gambar ke JPEG.'));
                return;
              }
              const buf = await jpgBlob.arrayBuffer();
              resolve(new Uint8Array(buf));
            },
            'image/jpeg',
            0.9
          );
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Gagal membaca gambar.'));
      };
      img.src = url;
    });
  }

  async function submitExportPdf(e) {
    e.preventDefault();
    if (exportPdfOrder.length === 0) return;

    let outName = document.getElementById('export-pdf-name').value.trim() || 'gabungan-berkala.pdf';
    if (!/\.pdf$/i.test(outName)) {
      outName += '.pdf';
    }
    const layout = document.getElementById('export-pdf-layout').value;
    const progressEl = document.getElementById('export-pdf-progress');
    const submitBtn = document.getElementById('btn-submit-export-pdf');

    submitBtn.disabled = true;
    submitBtn.textContent = 'Memproses...';
    progressEl.hidden = false;
    progressEl.textContent = 'Memuat generator PDF...';

    try {
      const PDFLib = await ensurePdfLibLoaded();
      const outDoc = await PDFLib.PDFDocument.create();

      for (let i = 0; i < exportPdfOrder.length; i++) {
        const file = exportPdfOrder[i];
        progressEl.textContent =
          'Mengunduh & menggabung (' + (i + 1) + '/' + exportPdfOrder.length + '): ' + file.name;

        const data = await window.BerKalaApi.callApi('downloadFile', { fileId: file.id });
        const mime = String(data.mimeType || '').toLowerCase();

        if (mime === 'application/pdf' || /\.pdf$/i.test(data.name || '')) {
          const pdfBytes = base64ToUint8Array(data.base64);
          const srcDoc = await PDFLib.PDFDocument.load(pdfBytes);
          const pages = await outDoc.copyPages(srcDoc, srcDoc.getPageIndices());
          pages.forEach((p) => outDoc.addPage(p));
        } else {
          let embeddedImg;
          if (mime === 'image/jpeg' || mime === 'image/jpg') {
            embeddedImg = await outDoc.embedJpg(base64ToUint8Array(data.base64));
          } else if (mime === 'image/png') {
            embeddedImg = await outDoc.embedPng(base64ToUint8Array(data.base64));
          } else {
            const rawBlob = base64ToBlob(data.base64, mime || 'image/jpeg');
            const jpgBytes = await blobToJpegBytes(rawBlob);
            embeddedImg = await outDoc.embedJpg(jpgBytes);
          }

          const imgW = embeddedImg.width;
          const imgH = embeddedImg.height;
          if (layout === 'fit') {
            const page = outDoc.addPage([imgW, imgH]);
            page.drawImage(embeddedImg, { x: 0, y: 0, width: imgW, height: imgH });
          } else {
            const isLandscape = imgW > imgH;
            const pageW = isLandscape ? 841.89 : 595.28;
            const pageH = isLandscape ? 595.28 : 841.89;
            const margin = 20;
            const maxW = pageW - margin * 2;
            const maxH = pageH - margin * 2;
            const scale = Math.min(maxW / imgW, maxH / imgH);
            const drawW = imgW * scale;
            const drawH = imgH * scale;
            const page = outDoc.addPage([pageW, pageH]);
            page.drawImage(embeddedImg, {
              x: (pageW - drawW) / 2,
              y: (pageH - drawH) / 2,
              width: drawW,
              height: drawH
            });
          }
        }
      }

      progressEl.textContent = 'Menyimpan file PDF...';
      const pdfBytes = await outDoc.save();
      const blob = new Blob([pdfBytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      triggerBlobDownload(url, outName);
      setTimeout(() => URL.revokeObjectURL(url), 15000);

      window.BerKalaApp.closeModal();
      window.BerKalaApp.showToast(
        'PDF berhasil dibuat (' + outDoc.getPageCount() + ' halaman): ' + outName
      );
      setSelectMode(false);
    } catch (err) {
      progressEl.textContent = err.message || 'Gagal membuat PDF.';
      window.BerKalaApp.showToast(err.message || 'Gagal membuat PDF.', true);
    } finally {
      submitBtn.disabled = exportPdfOrder.length === 0;
      submitBtn.textContent = 'Buat & Unduh PDF';
    }
  }

  /* ---- Crop Gambar (Pointer Events + Overwrite Drive) ---- */
  let cropTargetFile = null;
  let cropSourceBlobUrl = '';
  let cropRatio = 0; // 0 = bebas
  let cropRect = { x: 0, y: 0, w: 0, h: 0 };
  let cropDragState = null;

  function updateCropBoxUi() {
    const box = document.getElementById('crop-box');
    const img = document.getElementById('crop-image');
    const dimEl = document.getElementById('crop-dimensions');
    if (!box || !img) return;

    box.style.left = cropRect.x + 'px';
    box.style.top = cropRect.y + 'px';
    box.style.width = cropRect.w + 'px';
    box.style.height = cropRect.h + 'px';

    if (dimEl && img.clientWidth > 0 && img.clientHeight > 0) {
      const scaleX = (img.naturalWidth || img.clientWidth) / img.clientWidth;
      const scaleY = (img.naturalHeight || img.clientHeight) / img.clientHeight;
      const outW = Math.max(1, Math.round(cropRect.w * scaleX));
      const outH = Math.max(1, Math.round(cropRect.h * scaleY));
      dimEl.textContent = 'Hasil crop: ' + outW + ' × ' + outH + ' px';
    }
  }

  function resetCropRect() {
    const img = document.getElementById('crop-image');
    if (!img || img.clientWidth === 0 || img.clientHeight === 0) return;

    const stageW = img.clientWidth;
    const stageH = img.clientHeight;
    let w = stageW * 0.9;
    let h = stageH * 0.9;

    if (cropRatio > 0) {
      if (w / h > cropRatio) {
        w = h * cropRatio;
      } else {
        h = w / cropRatio;
      }
    }

    cropRect = {
      x: Math.round((stageW - w) / 2),
      y: Math.round((stageH - h) / 2),
      w: Math.round(w),
      h: Math.round(h)
    };
    updateCropBoxUi();
  }

  function setCropRatio(ratioVal) {
    cropRatio = ratioVal === 'free' ? 0 : Number(ratioVal) || 0;
    document.querySelectorAll('.crop-ratio-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-crop-ratio') === String(ratioVal));
    });
    resetCropRect();
  }

  function startCropDrag(e) {
    const box = document.getElementById('crop-box');
    const img = document.getElementById('crop-image');
    if (!box || !img) return;

    const handle = e.target && e.target.getAttribute ? e.target.getAttribute('data-handle') : '';
    const mode = handle || 'move';
    e.preventDefault();
    cropDragState = {
      mode: mode,
      startX: e.clientX,
      startY: e.clientY,
      orig: { x: cropRect.x, y: cropRect.y, w: cropRect.w, h: cropRect.h },
      maxW: img.clientWidth,
      maxH: img.clientHeight
    };
    if (e.currentTarget && e.currentTarget.setPointerCapture) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch (err) {
        // Abaikan jika browser menolak capture
      }
    }
  }

  function moveCropDrag(e) {
    if (!cropDragState) return;
    const dx = e.clientX - cropDragState.startX;
    const dy = e.clientY - cropDragState.startY;
    const { mode, orig, maxW, maxH } = cropDragState;
    const minSize = 40;

    let x = orig.x;
    let y = orig.y;
    let w = orig.w;
    let h = orig.h;

    if (mode === 'move') {
      x = Math.max(0, Math.min(maxW - orig.w, orig.x + dx));
      y = Math.max(0, Math.min(maxH - orig.h, orig.y + dy));
    } else {
      if (mode === 'se') {
        w = Math.max(minSize, Math.min(maxW - orig.x, orig.w + dx));
        h = cropRatio > 0 ? w / cropRatio : Math.max(minSize, Math.min(maxH - orig.y, orig.h + dy));
        if (y + h > maxH) {
          h = maxH - y;
          if (cropRatio > 0) w = h * cropRatio;
        }
      } else if (mode === 'sw') {
        const right = orig.x + orig.w;
        w = Math.max(minSize, Math.min(right, orig.w - dx));
        h = cropRatio > 0 ? w / cropRatio : Math.max(minSize, Math.min(maxH - orig.y, orig.h + dy));
        if (y + h > maxH) {
          h = maxH - y;
          if (cropRatio > 0) w = h * cropRatio;
        }
        x = right - w;
      } else if (mode === 'ne') {
        const bottom = orig.y + orig.h;
        w = Math.max(minSize, Math.min(maxW - orig.x, orig.w + dx));
        h = cropRatio > 0 ? w / cropRatio : Math.max(minSize, Math.min(bottom, orig.h - dy));
        if (bottom - h < 0) {
          h = bottom;
          if (cropRatio > 0) w = h * cropRatio;
        }
        y = bottom - h;
      } else if (mode === 'nw') {
        const right = orig.x + orig.w;
        const bottom = orig.y + orig.h;
        w = Math.max(minSize, Math.min(right, orig.w - dx));
        h = cropRatio > 0 ? w / cropRatio : Math.max(minSize, Math.min(bottom, orig.h - dy));
        if (bottom - h < 0) {
          h = bottom;
          if (cropRatio > 0) w = h * cropRatio;
        }
        x = right - w;
        y = bottom - h;
      }
    }

    cropRect = {
      x: Math.max(0, x),
      y: Math.max(0, y),
      w: Math.max(minSize, Math.min(maxW - Math.max(0, x), w)),
      h: Math.max(minSize, Math.min(maxH - Math.max(0, y), h))
    };
    updateCropBoxUi();
  }

  function endCropDrag() {
    cropDragState = null;
  }

  function revokeCropSourceUrl() {
    if (cropSourceBlobUrl) {
      URL.revokeObjectURL(cropSourceBlobUrl);
      cropSourceBlobUrl = '';
    }
  }

  async function openCropImageModal(file) {
    if (!file || !isImageFile(file)) return;
    cropTargetFile = file;
    cropRatio = 0;
    document.querySelectorAll('.crop-ratio-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-crop-ratio') === 'free');
    });

    const loadingEl = document.getElementById('crop-loading');
    const stageWrap = document.getElementById('crop-stage-wrap');
    const saveBtn = document.getElementById('btn-crop-save');
    const cropImg = document.getElementById('crop-image');

    loadingEl.hidden = false;
    stageWrap.hidden = true;
    saveBtn.disabled = true;
    window.BerKalaApp.openModal('modal-crop-image');

    try {
      let useUrl = '';
      if (
        state.activePreviewMeta &&
        state.activePreviewMeta.id === file.id &&
        state.activePreviewBlobUrl &&
        previewRotation === 0
      ) {
        useUrl = state.activePreviewBlobUrl;
        cropTargetFile = state.activePreviewMeta;
      } else {
        const data = await window.BerKalaApi.callApi('downloadFile', { fileId: file.id });
        cropTargetFile = data;
        revokeCropSourceUrl();
        const blob = base64ToBlob(data.base64, data.mimeType || 'image/jpeg');
        cropSourceBlobUrl = URL.createObjectURL(blob);
        useUrl = cropSourceBlobUrl;
      }

      cropImg.onload = () => {
        loadingEl.hidden = true;
        stageWrap.hidden = false;
        saveBtn.disabled = false;
        requestAnimationFrame(() => resetCropRect());
      };
      cropImg.src = useUrl;
    } catch (err) {
      loadingEl.hidden = true;
      window.BerKalaApp.showToast(err.message || 'Gagal memuat gambar untuk crop.', true);
    }
  }

  async function saveCroppedImage() {
    const img = document.getElementById('crop-image');
    const saveBtn = document.getElementById('btn-crop-save');
    if (!img || !cropTargetFile || img.clientWidth === 0 || img.clientHeight === 0) return;

    const scaleX = (img.naturalWidth || img.clientWidth) / img.clientWidth;
    const scaleY = (img.naturalHeight || img.clientHeight) / img.clientHeight;
    const sx = Math.max(0, Math.round(cropRect.x * scaleX));
    const sy = Math.max(0, Math.round(cropRect.y * scaleY));
    const sw = Math.max(1, Math.min((img.naturalWidth || img.clientWidth) - sx, Math.round(cropRect.w * scaleX)));
    const sh = Math.max(1, Math.min((img.naturalHeight || img.clientHeight) - sy, Math.round(cropRect.h * scaleY)));

    const origMime = String(cropTargetFile.mimeType || '').toLowerCase();
    const targetMime =
      origMime === 'image/png' || origMime === 'image/webp' ? origMime : 'image/jpeg';

    saveBtn.disabled = true;
    saveBtn.textContent = 'Menyimpan...';

    try {
      const canvas = document.createElement('canvas');
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext('2d');
      if (targetMime === 'image/jpeg') {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, sw, sh);
      }
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

      const croppedBlob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Gagal memotong gambar.'))),
          targetMime,
          targetMime === 'image/png' ? undefined : 0.92
        );
      });

      const base64Data = await blobToBase64(croppedBlob);
      const updated = await window.BerKalaApi.callApi('overwriteFileContent', {
        fileId: cropTargetFile.id,
        base64Data: base64Data,
        mimeType: targetMime
      });

      thumbnailCache.delete(cropTargetFile.id);
      invalidateDriveCache();
      revokeCropSourceUrl();
      window.BerKalaApp.closeModal();
      window.BerKalaApp.showToast(
        'Gambar berhasil di-crop dan disimpan (' + sw + '×' + sh + ' px).'
      );
      await reloadCurrent();
      if (updated && updated.id) {
        state.activePreviewMeta = Object.assign({}, cropTargetFile, updated, {
          mimeType: targetMime,
          size: croppedBlob.size
        });
      }
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal menyimpan hasil crop.', true);
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Simpan Crop';
    }
  }

  function bindEvents() {
    syncViewToggleUi();
    document.getElementById('btn-files-view-list').addEventListener('click', () => setViewMode('list'));
    document.getElementById('btn-files-view-grid').addEventListener('click', () => setViewMode('grid'));
    document.getElementById('btn-files-select-mode').addEventListener('click', () => setSelectMode(!state.selectMode));
    document.getElementById('btn-selection-select-all').addEventListener('click', selectAllVisibleFiles);
    document.getElementById('btn-selection-cancel').addEventListener('click', () => setSelectMode(false));
    document.getElementById('btn-selection-export-pdf').addEventListener('click', openExportPdfModal);
    document.getElementById('form-export-pdf').addEventListener('submit', submitExportPdf);
    document.getElementById('btn-files-retry').addEventListener('click', reloadCurrent);
    document.getElementById('btn-back-parent').addEventListener('click', () => {
      state.activeTag = '';
      loadFolder(state.parentFolderId || '');
    });
    document.getElementById('btn-upload-file').addEventListener('click', openUploadModal);
    document.getElementById('btn-new-folder').addEventListener('click', () => openFolderModal('create', null, false));

    document.getElementById('form-upload').addEventListener('submit', submitUpload);
    document.getElementById('form-file-tags').addEventListener('submit', submitFileTags);
    document.getElementById('form-folder').addEventListener('submit', submitFolder);
    document.getElementById('form-rename-file').addEventListener('submit', submitRenameFile);
    document.getElementById('form-move').addEventListener('submit', submitMove);

    const fileInput = document.getElementById('upload-file-input');
    fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length > 0) {
        handleSelectedUploadFiles(e.target.files);
      }
      fileInput.value = '';
    });

    const dropzone = document.getElementById('upload-dropzone');
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        handleSelectedUploadFiles(e.dataTransfer.files);
      }
    });

    // Drag & drop langsung ke halaman Berkas
    const viewFiles = document.getElementById('view-files');
    const dropOverlay = document.getElementById('files-drop-overlay');
    const dropTargetLabel = document.getElementById('files-drop-overlay-target');
    let pageDragDepth = 0;

    function hasDraggedFiles(e) {
      if (!e || !e.dataTransfer || !e.dataTransfer.types) return false;
      return Array.from(e.dataTransfer.types).includes('Files');
    }

    function isUploadModalOpen() {
      const modal = document.getElementById('modal-upload');
      return Boolean(modal && !modal.hidden);
    }

    function hideDropOverlay() {
      pageDragDepth = 0;
      if (dropOverlay) {
        dropOverlay.hidden = true;
      }
    }

    if (viewFiles && dropOverlay) {
      viewFiles.addEventListener('dragenter', (e) => {
        if (!hasDraggedFiles(e) || isUploadModalOpen()) return;
        e.preventDefault();
        pageDragDepth++;
        if (dropTargetLabel) {
          dropTargetLabel.textContent = 'Folder: ' + (state.currentFolderName || 'BerKala');
        }
        dropOverlay.hidden = false;
      });

      viewFiles.addEventListener('dragover', (e) => {
        if (!hasDraggedFiles(e) || isUploadModalOpen()) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      });

      viewFiles.addEventListener('dragleave', (e) => {
        if (!hasDraggedFiles(e) || isUploadModalOpen()) return;
        pageDragDepth = Math.max(0, pageDragDepth - 1);
        if (pageDragDepth === 0) {
          dropOverlay.hidden = true;
        }
      });

      viewFiles.addEventListener('drop', (e) => {
        if (!hasDraggedFiles(e) || isUploadModalOpen()) return;
        e.preventDefault();
        hideDropOverlay();
        const droppedFiles = e.dataTransfer && e.dataTransfer.files;
        if (!droppedFiles || droppedFiles.length === 0) return;
        openUploadModal();
        handleSelectedUploadFiles(droppedFiles);
      });

      window.addEventListener('dragend', hideDropOverlay);
    }

    document.getElementById('btn-preview-download').addEventListener('click', () => {
      if (state.activePreviewBlobUrl && state.activePreviewMeta) {
        triggerBlobDownload(state.activePreviewBlobUrl, state.activePreviewMeta.name);
      } else if (state.activePreviewMeta) {
        triggerDirectDownload(state.activePreviewMeta);
      }
    });

    document.getElementById('btn-preview-ocr').addEventListener('click', () => {
      if (state.activePreviewMeta) {
        openOcrModal(state.activePreviewMeta);
      }
    });

    document.getElementById('btn-preview-compress').addEventListener('click', () => {
      if (state.activePreviewMeta) {
        openCompressDownloadModal(state.activePreviewMeta, 'jpeg');
      }
    });

    document.getElementById('btn-preview-to-pdf').addEventListener('click', () => {
      if (state.activePreviewMeta) {
        openCompressDownloadModal(state.activePreviewMeta, 'pdf');
      }
    });

    document.getElementById('compress-format-select').addEventListener('change', recomputeCompressedImage);
    document.getElementById('compress-quality-select').addEventListener('change', recomputeCompressedImage);
    document.getElementById('compress-maxdim-select').addEventListener('change', recomputeCompressedImage);
    document.getElementById('btn-compress-overwrite-drive').addEventListener('click', submitCompressOverwriteDrive);
    document.getElementById('btn-submit-compress-download').addEventListener('click', submitCompressDownload);

    document.getElementById('btn-preview-rotate-left').addEventListener('click', () => rotatePreview(-90));
    document.getElementById('btn-preview-rotate-right').addEventListener('click', () => rotatePreview(90));
    document.getElementById('btn-preview-crop').addEventListener('click', () => {
      if (state.activePreviewMeta) {
        openCropImageModal(state.activePreviewMeta);
      }
    });

    const cropBox = document.getElementById('crop-box');
    if (cropBox) {
      cropBox.addEventListener('pointerdown', startCropDrag);
      window.addEventListener('pointermove', moveCropDrag);
      window.addEventListener('pointerup', endCropDrag);
      window.addEventListener('pointercancel', endCropDrag);
    }
    document.querySelectorAll('.crop-ratio-btn').forEach((btn) => {
      btn.addEventListener('click', () => setCropRatio(btn.getAttribute('data-crop-ratio')));
    });
    document.getElementById('btn-crop-reset').addEventListener('click', resetCropRect);
    document.getElementById('btn-crop-save').addEventListener('click', saveCroppedImage);

    document.getElementById('btn-ocr-copy').addEventListener('click', copyOcrText);
    document.getElementById('btn-ocr-retry').addEventListener('click', () => {
      if (activeOcrFile) runOcrExtraction(activeOcrFile, true);
    });
    document.getElementById('btn-ocr-refresh').addEventListener('click', () => {
      if (activeOcrFile) runOcrExtraction(activeOcrFile, true);
    });

    const searchInput = document.getElementById('files-search-input');
    const searchClear = document.getElementById('files-search-clear');
    searchInput.addEventListener('input', () => {
      const val = searchInput.value.trim();
      searchClear.hidden = val.length === 0;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => runSearch(val, state.activeTag), 350);
    });
    searchClear.addEventListener('click', () => {
      searchInput.value = '';
      searchClear.hidden = true;
      runSearch('', state.activeTag);
    });
  }

  window.BerKalaFiles = {
    bindEvents: bindEvents,
    loadInitial: (slugs) => {
      state.activeTag = '';
      if (Array.isArray(slugs) && slugs.length > 0) {
        return syncFromHash(slugs);
      }
      return loadFolder('', { skipHash: true });
    },
    goToRoot: goToRoot,
    syncFromHash: syncFromHash,
    refresh: () => {
      if (state.searchQuery || state.activeTag) {
        return runSearch(state.searchQuery, state.activeTag);
      }
      return loadFolder(state.currentFolderId || '', { skipHash: true });
    },
    revokePreviewUrl: revokePreviewUrl
  };
})(window);
