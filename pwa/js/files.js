/**
 * BerKala - Pengelola Berkas, Kategori Keluarga & Folder Google Drive
 */
(function (window) {
  const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

  const state = {
    currentFolderId: '',
    currentFolderName: 'BerKala',
    isRoot: true,
    parentFolderId: '',
    breadcrumbs: [],
    folders: [],
    files: [],
    allFolders: [],
    searchQuery: '',
    selectedUploadFile: null,
    activePreviewBlobUrl: '',
    activePreviewMeta: null
  };

  let searchTimer = null;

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

  function renderBreadcrumbs() {
    const nav = document.getElementById('files-breadcrumbs');
    nav.innerHTML = '';

    if (state.searchQuery) {
      nav.hidden = false;
      const label = document.createElement('span');
      label.className = 'crumb-btn current';
      label.textContent = 'Hasil pencarian: "' + state.searchQuery + '"';
      nav.appendChild(label);
      return;
    }

    if (state.isRoot) {
      nav.hidden = true;
      return;
    }

    nav.hidden = false;
    state.breadcrumbs.forEach((crumb, idx) => {
      if (idx > 0) {
        const sep = document.createElement('span');
        sep.className = 'crumb-sep';
        sep.textContent = '/';
        nav.appendChild(sep);
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      const isLast = idx === state.breadcrumbs.length - 1;
      btn.className = isLast ? 'crumb-btn current' : 'crumb-btn';
      btn.textContent = crumb.name;
      if (!isLast) {
        btn.addEventListener('click', () => loadFolder(crumb.id));
      }
      nav.appendChild(btn);
    });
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
      mainBtn.addEventListener('click', () => loadFolder(cat.id));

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
          { label: 'Buka Kategori', onClick: () => loadFolder(cat.id) },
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

    // Tile "+ Tambah Kategori"
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'category-tile-add';
    addBtn.innerHTML =
      '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>' +
      '<span>Tambah Kategori</span>';
    addBtn.addEventListener('click', () => openFolderModal('create', null, true));
    grid.appendChild(addBtn);
  }

  function renderSubfoldersGrid() {
    const foldersGrid = document.getElementById('folders-grid');
    foldersGrid.innerHTML = '';

    state.folders.forEach((folder) => {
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
        loadFolder(folder.id);
      });

      const menuBtn = document.createElement('button');
      menuBtn.type = 'button';
      menuBtn.className = 'icon-btn';
      menuBtn.setAttribute('aria-label', 'Opsi folder ' + folder.name);
      menuBtn.innerHTML = createMenuDotsSvg();
      menuBtn.addEventListener('click', () => {
        openItemActions('Folder: ' + folder.name, [
          { label: 'Buka Folder', onClick: () => loadFolder(folder.id) },
          { label: 'Ubah Nama', onClick: () => openFolderModal('rename', folder, false) },
          { label: 'Pindah Folder', onClick: () => openMoveModal('folder', folder) },
          { label: 'Hapus Folder', danger: true, onClick: () => confirmDeleteFolder(folder, false) }
        ]);
      });

      card.append(openBtn, menuBtn);
      foldersGrid.appendChild(card);
    });
  }

  function renderFilesList() {
    const filesList = document.getElementById('files-list');
    filesList.innerHTML = '';

    state.files.forEach((file) => {
      const row = document.createElement('div');
      row.className = 'file-row';

      const main = document.createElement('div');
      main.className = 'file-main';

      const badge = document.createElement('span');
      badge.className = 'file-badge';
      badge.textContent = getFileBadgeText(file.mimeType, file.name);

      const metaWrap = document.createElement('div');
      metaWrap.className = 'file-meta-wrap';

      const nameBtn = document.createElement('button');
      nameBtn.type = 'button';
      nameBtn.className = 'file-name-btn';
      nameBtn.textContent = file.name;
      nameBtn.addEventListener('click', () => openPreviewModal(file));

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
      menuBtn.addEventListener('click', () => {
        openItemActions(file.name, [
          { label: 'Buka / Pratinjau', onClick: () => openPreviewModal(file) },
          { label: 'Unduh Berkas', onClick: () => triggerDirectDownload(file) },
          { label: 'Ubah Nama', onClick: () => openRenameFileModal(file) },
          { label: 'Pindah Folder', onClick: () => openMoveModal('file', file) },
          { label: 'Hapus Berkas', danger: true, onClick: () => confirmDeleteFile(file) }
        ]);
      });

      row.append(main, menuBtn);
      filesList.appendChild(row);
    });
  }

  function renderDriveItems() {
    renderBreadcrumbs();

    const showHomeCategories = state.isRoot && !state.searchQuery;
    document.getElementById('files-toolbar-actions').hidden = showHomeCategories;
    document.getElementById('category-back-bar').hidden = showHomeCategories || Boolean(state.searchQuery);
    document.getElementById('current-folder-heading').textContent = state.currentFolderName || '';

    const categoriesSection = document.getElementById('categories-section');
    const foldersSection = document.getElementById('folders-section');
    const filesSection = document.getElementById('drive-files-section');

    if (showHomeCategories) {
      categoriesSection.hidden = false;
      foldersSection.hidden = true;
      filesSection.hidden = state.files.length === 0;
      renderCategoriesGrid();
      if (state.files.length > 0) {
        renderFilesList();
      }
      showState('content');
      return;
    }

    categoriesSection.hidden = true;

    if (state.folders.length === 0 && state.files.length === 0) {
      showState(
        'empty',
        state.searchQuery
          ? 'Tidak ada folder atau berkas yang cocok dengan pencarian Anda.'
          : 'Kategori ini masih kosong. Upload dokumen penting atau buat folder baru.'
      );
      return;
    }

    foldersSection.hidden = state.folders.length === 0;
    filesSection.hidden = state.files.length === 0;

    if (state.folders.length > 0) {
      renderSubfoldersGrid();
    }
    if (state.files.length > 0) {
      renderFilesList();
    }

    showState('content');
  }

  async function loadFolder(folderId) {
    showState('loading');
    try {
      const data = await window.BerKalaApi.callApi('listFolder', {
        folderId: folderId || ''
      });
      state.currentFolderId = data.currentFolder.id;
      state.currentFolderName = data.currentFolder.name;
      state.isRoot = Boolean(data.currentFolder.isRoot);
      state.breadcrumbs = data.breadcrumbs || [];
      state.parentFolderId =
        state.breadcrumbs.length >= 2
          ? state.breadcrumbs[state.breadcrumbs.length - 2].id
          : '';
      state.folders = data.folders || [];
      state.files = data.files || [];
      state.allFolders = data.allFolders || [];
      renderDriveItems();
    } catch (err) {
      showState('error', err.message || 'Gagal memuat folder dari Google Drive.');
    }
  }

  async function runSearch(query) {
    const q = String(query || '').trim();
    state.searchQuery = q;
    if (!q) {
      await loadFolder(state.currentFolderId);
      return;
    }

    showState('loading');
    try {
      const data = await window.BerKalaApi.callApi('searchDrive', { query: q });
      state.folders = data.folders || [];
      state.files = data.files || [];
      if (data.allFolders) {
        state.allFolders = data.allFolders;
      }
      renderDriveItems();
    } catch (err) {
      showState('error', err.message || 'Pencarian berkas gagal.');
    }
  }

  function reloadCurrent() {
    if (state.searchQuery) {
      return runSearch(state.searchQuery);
    }
    return loadFolder(state.currentFolderId);
  }

  /* ---- Upload Berkas ---- */
  function openUploadModal() {
    state.selectedUploadFile = null;
    document.getElementById('form-upload').reset();
    document.getElementById('upload-selected-name').hidden = true;
    document.getElementById('upload-target-folder').textContent = state.currentFolderName || 'BerKala';
    window.BerKalaApp.openModal('modal-upload');
  }

  function handleSelectedUploadFile(file) {
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      window.BerKalaApp.showToast('Ukuran berkas melebihi batas maksimal 15 MB.', true);
      return;
    }
    state.selectedUploadFile = file;
    const selectedLabel = document.getElementById('upload-selected-name');
    selectedLabel.textContent = file.name + ' (' + formatBytes(file.size) + ')';
    selectedLabel.hidden = false;
    document.getElementById('upload-custom-name').value = file.name;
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
    if (!state.selectedUploadFile) {
      window.BerKalaApp.showToast('Pilih berkas terlebih dahulu.', true);
      return;
    }
    const customName = document.getElementById('upload-custom-name').value.trim();
    if (!customName) {
      window.BerKalaApp.showToast('Nama berkas wajib diisi.', true);
      return;
    }

    const btn = document.getElementById('btn-submit-upload');
    btn.disabled = true;
    btn.textContent = 'Mengunggah...';

    try {
      const base64Data = await readFileAsBase64(state.selectedUploadFile);
      await window.BerKalaApi.callApi('uploadFile', {
        folderId: state.currentFolderId,
        name: customName,
        mimeType: state.selectedUploadFile.type || 'application/octet-stream',
        base64Data: base64Data
      });
      window.BerKalaApp.closeModal();
      window.BerKalaApp.showToast('Berkas berhasil diunggah ke Google Drive.');
      await reloadCurrent();
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal mengunggah berkas.', true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Upload';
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

    document.getElementById('folder-name-input').value =
      mode === 'rename' && folder ? folder.name : '';
    window.BerKalaApp.openModal('modal-folder');
    document.getElementById('folder-name-input').focus();
  }

  async function submitFolder(e) {
    e.preventDefault();
    const name = document.getElementById('folder-name-input').value.trim();
    if (!name) return;

    const btn = document.getElementById('btn-submit-folder');
    btn.disabled = true;
    try {
      if (folderModalMode === 'rename' && editingFolder) {
        await window.BerKalaApi.callApi('renameFolder', {
          folderId: editingFolder.id,
          newName: name
        });
        window.BerKalaApp.showToast(
          folderIsCategory ? 'Nama kategori diperbarui.' : 'Nama folder diperbarui.'
        );
      } else {
        await window.BerKalaApi.callApi('createFolder', {
          parentId: state.currentFolderId,
          name: name
        });
        window.BerKalaApp.showToast(
          folderIsCategory ? 'Kategori baru ditambahkan.' : 'Folder baru berhasil dibuat.'
        );
      }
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

  function openMoveModal(type, item) {
    movingType = type;
    movingItem = item;
    document.getElementById('move-item-name').textContent = item.name;
    const select = document.getElementById('move-target-select');
    select.innerHTML = '';

    state.allFolders.forEach((f) => {
      if (type === 'folder' && f.id === item.id) return;
      const opt = document.createElement('option');
      opt.value = f.id;
      opt.textContent = f.path;
      select.appendChild(opt);
    });

    window.BerKalaApp.openModal('modal-move');
  }

  async function submitMove(e) {
    e.preventDefault();
    if (!movingItem) return;
    const targetId = document.getElementById('move-target-select').value;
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

  async function openPreviewModal(file) {
    revokePreviewUrl();
    state.activePreviewMeta = file;

    document.getElementById('modal-preview-title').textContent = file.name;
    document.getElementById('preview-drive-link').href = file.webViewLink || '#';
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

  function bindEvents() {
    document.getElementById('btn-files-retry').addEventListener('click', reloadCurrent);
    document.getElementById('btn-back-parent').addEventListener('click', () => {
      loadFolder(state.parentFolderId || '');
    });
    document.getElementById('btn-upload-file').addEventListener('click', openUploadModal);
    document.getElementById('btn-empty-upload').addEventListener('click', openUploadModal);
    document.getElementById('btn-new-folder').addEventListener('click', () => openFolderModal('create', null, false));
    document.getElementById('btn-empty-folder').addEventListener('click', () => openFolderModal('create', null, false));

    document.getElementById('form-upload').addEventListener('submit', submitUpload);
    document.getElementById('form-folder').addEventListener('submit', submitFolder);
    document.getElementById('form-rename-file').addEventListener('submit', submitRenameFile);
    document.getElementById('form-move').addEventListener('submit', submitMove);

    const fileInput = document.getElementById('upload-file-input');
    fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        handleSelectedUploadFile(e.target.files[0]);
      }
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
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        handleSelectedUploadFile(e.dataTransfer.files[0]);
      }
    });

    document.getElementById('btn-preview-download').addEventListener('click', () => {
      if (state.activePreviewBlobUrl && state.activePreviewMeta) {
        triggerBlobDownload(state.activePreviewBlobUrl, state.activePreviewMeta.name);
      } else if (state.activePreviewMeta) {
        triggerDirectDownload(state.activePreviewMeta);
      }
    });

    const searchInput = document.getElementById('files-search-input');
    const searchClear = document.getElementById('files-search-clear');
    searchInput.addEventListener('input', () => {
      const val = searchInput.value.trim();
      searchClear.hidden = val.length === 0;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => runSearch(val), 350);
    });
    searchClear.addEventListener('click', () => {
      searchInput.value = '';
      searchClear.hidden = true;
      runSearch('');
    });
  }

  window.BerKalaFiles = {
    bindEvents: bindEvents,
    loadInitial: () => loadFolder(''),
    revokePreviewUrl: revokePreviewUrl
  };
})(window);
