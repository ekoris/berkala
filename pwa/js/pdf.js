/**
 * BerKala - Generator Gabung PDF (Lokal & Google Drive)
 * Mendukung multi gambar & PDF dengan urutan yang dapat diatur (drag-and-drop / panah).
 */
(function (window) {
  const MAX_FILE_BYTES = 15 * 1024 * 1024;
  let pdfLibPromise = null;
  let queueItems = []; // { uid, source: 'local'|'drive', name, mimeType, size, file?, fileId?, previewUrl? }
  let dragFromIdx = -1;
  let drivePickerSelected = new Map();
  let driveSearchTimer = null;
  let drivePickerFolderId = '';
  let drivePickerParentId = '';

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
        if (window.PDFLib) resolve(window.PDFLib);
        else reject(new Error('Library pdf-lib gagal dimuat.'));
      };
      script.onerror = () => {
        pdfLibPromise = null;
        reject(new Error('Gagal memuat library PDF dari CDN. Periksa koneksi internet.'));
      };
      document.head.appendChild(script);
    });
    return pdfLibPromise;
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function isSupportedFile(mimeType, name) {
    const mime = String(mimeType || '').toLowerCase();
    if (mime.startsWith('image/') || mime === 'application/pdf') return true;
    return /\.(pdf|png|jpe?g|webp|gif|bmp)$/i.test(String(name || ''));
  }

  function isPdfFile(mimeType, name) {
    const mime = String(mimeType || '').toLowerCase();
    return mime === 'application/pdf' || /\.pdf$/i.test(String(name || ''));
  }

  function base64ToUint8Array(base64) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  function imageSourceToJpegBytes(sourceBlob, quality, maxDim) {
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
            async (jpgBlob) => {
              URL.revokeObjectURL(url);
              if (!jpgBlob) {
                reject(new Error('Gagal memproses gambar.'));
                return;
              }
              const buf = await jpgBlob.arrayBuffer();
              resolve(new Uint8Array(buf));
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
        reject(new Error('Gagal memuat gambar.'));
      };
      img.src = url;
    });
  }

  function revokeItemPreview(item) {
    if (item && item.previewUrl) {
      URL.revokeObjectURL(item.previewUrl);
      item.previewUrl = '';
    }
  }

  function moveItem(fromIdx, toIdx) {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    if (fromIdx >= queueItems.length || toIdx >= queueItems.length) return;
    const moved = queueItems.splice(fromIdx, 1)[0];
    queueItems.splice(toIdx, 0, moved);
    renderQueue();
  }

  function addLocalFiles(fileList) {
    if (!fileList || fileList.length === 0) return;
    let added = 0;
    let skippedType = 0;
    let skippedSize = 0;

    Array.from(fileList).forEach((file) => {
      if (!isSupportedFile(file.type, file.name)) {
        skippedType++;
        return;
      }
      if (file.size > MAX_FILE_BYTES) {
        skippedSize++;
        return;
      }
      const isImg = !isPdfFile(file.type, file.name);
      queueItems.push({
        uid: 'loc-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
        source: 'local',
        name: file.name,
        mimeType: file.type || (isImg ? 'image/jpeg' : 'application/pdf'),
        size: file.size,
        file: file,
        previewUrl: isImg ? URL.createObjectURL(file) : ''
      });
      added++;
    });

    renderQueue();
    if (skippedType > 0) {
      window.BerKalaApp.showToast(
        skippedType + ' berkas dilewati (hanya mendukung gambar & PDF).',
        true
      );
    } else if (skippedSize > 0) {
      window.BerKalaApp.showToast(
        skippedSize + ' berkas dilewati karena melebihi 15 MB.',
        true
      );
    } else if (added > 0) {
      window.BerKalaApp.showToast(added + ' berkas ditambahkan ke urutan PDF.');
    }
  }

  function renderQueue() {
    const listEl = document.getElementById('pdf-tool-list');
    const emptyEl = document.getElementById('pdf-tool-empty');
    const countEl = document.getElementById('pdf-tool-count');
    const genBtn = document.getElementById('btn-pdf-tool-generate');
    const clearBtn = document.getElementById('btn-pdf-tool-clear');

    if (!listEl) return;
    listEl.innerHTML = '';

    const count = queueItems.length;
    if (countEl) countEl.textContent = count + ' berkas';
    if (emptyEl) emptyEl.hidden = count > 0;
    if (listEl) listEl.hidden = count === 0;
    if (genBtn) genBtn.disabled = count === 0;
    if (clearBtn) clearBtn.disabled = count === 0;

    queueItems.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'pdf-queue-item';
      row.draggable = true;
      row.dataset.index = String(idx);

      row.addEventListener('dragstart', (e) => {
        dragFromIdx = idx;
        row.classList.add('is-dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', String(idx));
        }
      });
      row.addEventListener('dragend', () => {
        dragFromIdx = -1;
        row.classList.remove('is-dragging');
        listEl.querySelectorAll('.is-drag-over').forEach((el) => el.classList.remove('is-drag-over'));
      });
      row.addEventListener('dragover', (e) => {
        if (dragFromIdx === -1 || dragFromIdx === idx) return;
        e.preventDefault();
        row.classList.add('is-drag-over');
      });
      row.addEventListener('dragleave', () => {
        row.classList.remove('is-drag-over');
      });
      row.addEventListener('drop', (e) => {
        if (dragFromIdx === -1) return;
        e.preventDefault();
        e.stopPropagation();
        row.classList.remove('is-drag-over');
        if (dragFromIdx !== idx) {
          moveItem(dragFromIdx, idx);
        }
        dragFromIdx = -1;
      });

      const handle = document.createElement('span');
      handle.className = 'pdf-drag-handle';
      handle.title = 'Seret untuk mengubah urutan';
      handle.textContent = '⋮⋮';

      const orderBadge = document.createElement('span');
      orderBadge.className = 'pdf-order-badge';
      orderBadge.textContent = String(idx + 1);

      let thumbEl;
      if (item.previewUrl) {
        thumbEl = document.createElement('img');
        thumbEl.className = 'pdf-queue-thumb';
        thumbEl.src = item.previewUrl;
        thumbEl.alt = item.name;
      } else {
        thumbEl = document.createElement('span');
        thumbEl.className = 'pdf-queue-thumb pdf-queue-thumb-badge';
        thumbEl.textContent = isPdfFile(item.mimeType, item.name) ? 'PDF' : 'IMG';
      }

      const info = document.createElement('div');
      info.className = 'pdf-queue-info';

      const nameEl = document.createElement('div');
      nameEl.className = 'pdf-queue-name';
      nameEl.textContent = item.name;
      nameEl.title = item.name;

      const metaEl = document.createElement('div');
      metaEl.className = 'pdf-queue-meta';
      const srcBadge = document.createElement('span');
      srcBadge.className = item.source === 'drive' ? 'pdf-source-badge is-drive' : 'pdf-source-badge';
      srcBadge.textContent = item.source === 'drive' ? 'Drive' : 'Lokal';
      const sizeSpan = document.createElement('span');
      sizeSpan.textContent = formatBytes(item.size);
      metaEl.append(srcBadge, sizeSpan);
      info.append(nameEl, metaEl);

      const actions = document.createElement('div');
      actions.className = 'export-pdf-item-actions';

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'export-pdf-mini-btn';
      upBtn.textContent = '↑';
      upBtn.setAttribute('aria-label', 'Naikkan urutan');
      upBtn.disabled = idx === 0;
      upBtn.addEventListener('click', () => moveItem(idx, idx - 1));

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'export-pdf-mini-btn';
      downBtn.textContent = '↓';
      downBtn.setAttribute('aria-label', 'Turunkan urutan');
      downBtn.disabled = idx === queueItems.length - 1;
      downBtn.addEventListener('click', () => moveItem(idx, idx + 1));

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'export-pdf-mini-btn';
      rmBtn.textContent = '×';
      rmBtn.setAttribute('aria-label', 'Hapus dari daftar');
      rmBtn.addEventListener('click', () => {
        const removed = queueItems.splice(idx, 1)[0];
        revokeItemPreview(removed);
        renderQueue();
      });

      actions.append(upBtn, downBtn, rmBtn);
      row.append(handle, orderBadge, thumbEl, info, actions);
      listEl.appendChild(row);
    });
  }

  function clearQueue() {
    queueItems.forEach(revokeItemPreview);
    queueItems = [];
    renderQueue();
  }

  async function buildMergedPdfBytes(PDFLib, rawEntries, layout, quality, maxDim) {
    const outDoc = await PDFLib.PDFDocument.create();

    for (let i = 0; i < rawEntries.length; i++) {
      const entry = rawEntries[i];
      if (isPdfFile(entry.mime, entry.name)) {
        const srcDoc = await PDFLib.PDFDocument.load(entry.rawBytes);
        const pages = await outDoc.copyPages(srcDoc, srcDoc.getPageIndices());
        pages.forEach((p) => outDoc.addPage(p));
      } else {
        const blob = new Blob([entry.rawBytes], { type: entry.mime || 'image/jpeg' });
        const jpgBytes = await imageSourceToJpegBytes(blob, quality, maxDim);
        const embeddedImg = await outDoc.embedJpg(jpgBytes);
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
      }
    }

    const pdfBytes = await outDoc.save();
    return { pdfBytes: pdfBytes, pageCount: outDoc.getPageCount() };
  }

  async function generateMergedPdf() {
    if (queueItems.length === 0) {
      window.BerKalaApp.showToast('Tambahkan minimal 1 gambar atau PDF.', true);
      return;
    }

    let outName = (document.getElementById('pdf-tool-name').value || '').trim() || 'gabungan-berkala.pdf';
    if (!/\.pdf$/i.test(outName)) outName += '.pdf';
    const layout = document.getElementById('pdf-tool-layout').value;
    const baseQuality = Number(document.getElementById('pdf-tool-quality').value) || 0.75;
    const targetBytes = Number(document.getElementById('pdf-tool-target-size').value) || 0;

    const genBtn = document.getElementById('btn-pdf-tool-generate');
    const progressEl = document.getElementById('pdf-tool-progress');
    genBtn.disabled = true;
    genBtn.textContent = 'Memproses...';
    progressEl.hidden = false;
    progressEl.textContent = 'Memuat generator PDF...';

    try {
      const PDFLib = await ensurePdfLibLoaded();
      const rawEntries = [];

      // Unduh/baca semua berkas sumber sekali saja (agar retry kompres tidak download ulang)
      for (let i = 0; i < queueItems.length; i++) {
        const item = queueItems[i];
        progressEl.textContent =
          'Membaca berkas (' + (i + 1) + '/' + queueItems.length + '): ' + item.name;

        let rawBytes;
        let mime = String(item.mimeType || '').toLowerCase();
        let fileName = item.name;

        if (item.source === 'local') {
          const buf = await item.file.arrayBuffer();
          rawBytes = new Uint8Array(buf);
        } else {
          const data = await window.BerKalaApi.callApi('downloadFile', { fileId: item.fileId });
          rawBytes = base64ToUint8Array(data.base64);
          mime = String(data.mimeType || mime).toLowerCase();
          fileName = data.name || fileName;
        }
        rawEntries.push({ name: fileName, mime: mime, rawBytes: rawBytes });
      }

      const hasImages = rawEntries.some((e) => !isPdfFile(e.mime, e.name));
      const presets =
        targetBytes > 0 && hasImages
          ? [
              { maxDim: 0, quality: baseQuality },
              { maxDim: 1600, quality: Math.min(baseQuality, 0.72) },
              { maxDim: 1280, quality: 0.62 },
              { maxDim: 1024, quality: 0.5 },
              { maxDim: 800, quality: 0.4 },
              { maxDim: 640, quality: 0.32 }
            ]
          : [{ maxDim: 0, quality: baseQuality }];

      let result = null;
      for (let p = 0; p < presets.length; p++) {
        const preset = presets[p];
        if (p === 0) {
          progressEl.textContent = 'Menggabungkan halaman PDF...';
        } else {
          progressEl.textContent =
            'Ukuran ' +
            formatBytes(result.pdfBytes.length) +
            ' > ' +
            formatBytes(targetBytes) +
            ', mengompres ulang (' +
            preset.maxDim +
            ' px, ' +
            Math.round(preset.quality * 100) +
            '%)...';
        }

        result = await buildMergedPdfBytes(
          PDFLib,
          rawEntries,
          layout,
          preset.quality,
          preset.maxDim
        );
        if (targetBytes <= 0 || result.pdfBytes.length <= targetBytes) {
          break;
        }
      }

      const outBlob = new Blob([result.pdfBytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(outBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = outName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 15000);

      const hitTarget = targetBytes > 0 && outBlob.size > targetBytes;
      const summary = hitTarget
        ? 'Selesai! ' +
          result.pageCount +
          ' halaman • ' +
          formatBytes(outBlob.size) +
          ' (ukuran minimal tercapai, melebihi target ' +
          formatBytes(targetBytes) +
          ')'
        : 'Selesai! ' +
          result.pageCount +
          ' halaman • ' +
          formatBytes(outBlob.size) +
          (targetBytes > 0 ? ' (sesuai target ≤ ' + formatBytes(targetBytes) + ')' : '');

      progressEl.textContent = summary;
      window.BerKalaApp.showToast(
        'PDF berhasil dibuat (' + formatBytes(outBlob.size) + '): ' + outName,
        hitTarget
      );
    } catch (err) {
      progressEl.textContent = err.message || 'Gagal membuat PDF.';
      window.BerKalaApp.showToast(err.message || 'Gagal membuat PDF.', true);
    } finally {
      genBtn.disabled = queueItems.length === 0;
      genBtn.textContent = 'Generate & Unduh PDF';
    }
  }

  /* ---- Drive File Picker Modal ---- */
  function syncDrivePickerButton() {
    const btn = document.getElementById('btn-pdf-drive-confirm');
    if (!btn) return;
    const n = drivePickerSelected.size;
    btn.disabled = n === 0;
    btn.textContent = n > 0 ? 'Tambahkan (' + n + ')' : 'Tambahkan';
  }

  function renderDrivePickerEntries(folders, files, isSearching) {
    const listEl = document.getElementById('pdf-drive-picker-list');
    const emptyEl = document.getElementById('pdf-drive-picker-empty');
    listEl.innerHTML = '';

    const folderList = isSearching ? [] : (folders || []);
    const supportedFiles = (files || []).filter((f) => isSupportedFile(f.mimeType, f.name));
    const hasAny = folderList.length > 0 || supportedFiles.length > 0;

    emptyEl.hidden = hasAny;
    emptyEl.textContent = isSearching
      ? 'Tidak ada gambar atau PDF yang cocok dengan pencarian.'
      : 'Folder ini belum berisi gambar atau PDF.';
    listEl.hidden = !hasAny;

    folderList.forEach((folder) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pdf-drive-folder-item';
      btn.innerHTML =
        '<svg class="folder-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6z"/></svg>';

      const meta = document.createElement('span');
      meta.className = 'pdf-queue-info';
      const nameEl = document.createElement('span');
      nameEl.className = 'pdf-queue-name';
      nameEl.textContent = folder.name;
      meta.appendChild(nameEl);

      if (folder.tags && folder.tags.length > 0) {
        const tagEl = document.createElement('span');
        tagEl.className = 'pdf-queue-meta';
        tagEl.textContent = '#' + folder.tags[0];
        meta.appendChild(tagEl);
      }
      btn.appendChild(meta);
      btn.addEventListener('click', () => loadDrivePickerFolder(folder.id));
      listEl.appendChild(btn);
    });

    supportedFiles.forEach((file) => {
      const row = document.createElement('label');
      row.className = 'pdf-drive-picker-item';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'file-select-checkbox';
      cb.checked = drivePickerSelected.has(file.id);
      cb.addEventListener('change', () => {
        if (cb.checked) drivePickerSelected.set(file.id, file);
        else drivePickerSelected.delete(file.id);
        syncDrivePickerButton();
      });

      const badge = document.createElement('span');
      badge.className = 'file-badge';
      badge.textContent = isPdfFile(file.mimeType, file.name) ? 'PDF' : 'IMG';

      const meta = document.createElement('span');
      meta.className = 'pdf-queue-info';
      const nameEl = document.createElement('span');
      nameEl.className = 'pdf-queue-name';
      nameEl.textContent = file.name;
      const subEl = document.createElement('span');
      subEl.className = 'pdf-queue-meta';
      const parts = [];
      if (file.folderPath) parts.push(file.folderPath);
      if (file.tags && file.tags.length > 0) parts.push('#' + file.tags[0]);
      parts.push(formatBytes(file.size));
      subEl.textContent = parts.join(' • ');
      meta.append(nameEl, subEl);

      row.append(cb, badge, meta);
      listEl.appendChild(row);
    });
  }

  async function loadDrivePickerFolder(folderId) {
    const loadingEl = document.getElementById('pdf-drive-picker-loading');
    const listEl = document.getElementById('pdf-drive-picker-list');
    const emptyEl = document.getElementById('pdf-drive-picker-empty');
    const bar = document.getElementById('pdf-drive-breadcrumb-bar');
    const pathEl = document.getElementById('pdf-drive-current-path');
    const backBtn = document.getElementById('btn-pdf-drive-back');

    loadingEl.hidden = false;
    listEl.hidden = true;
    emptyEl.hidden = true;

    try {
      const data = await window.BerKalaApi.callApi('listFolder', {
        folderId: folderId || ''
      });
      const current = data.currentFolder || {};
      const crumbs = Array.isArray(data.breadcrumbs) ? data.breadcrumbs : [];
      drivePickerFolderId = current.id || '';
      drivePickerParentId = crumbs.length >= 2 ? crumbs[crumbs.length - 2].id : '';

      if (bar && pathEl && backBtn) {
        const isRoot = Boolean(current.isRoot);
        bar.hidden = isRoot;
        backBtn.hidden = isRoot;
        pathEl.textContent = crumbs.map((c) => c.name).join(' / ') || 'BerKala';
      }

      renderDrivePickerEntries(data.folders || [], data.files || [], false);
    } catch (err) {
      emptyEl.textContent = err.message || 'Gagal memuat berkas dari Google Drive.';
      emptyEl.hidden = false;
    } finally {
      loadingEl.hidden = true;
    }
  }

  async function searchDriveForPicker(query) {
    const q = String(query || '').trim();
    if (!q) {
      return loadDrivePickerFolder(drivePickerFolderId);
    }

    const loadingEl = document.getElementById('pdf-drive-picker-loading');
    const listEl = document.getElementById('pdf-drive-picker-list');
    const emptyEl = document.getElementById('pdf-drive-picker-empty');
    const bar = document.getElementById('pdf-drive-breadcrumb-bar');
    if (bar) bar.hidden = true;

    loadingEl.hidden = false;
    listEl.hidden = true;
    emptyEl.hidden = true;

    try {
      const data = await window.BerKalaApi.callApi('searchDrive', { query: q, tag: '' });
      renderDrivePickerEntries([], data.files || [], true);
    } catch (err) {
      emptyEl.textContent = err.message || 'Gagal mencari berkas di Google Drive.';
      emptyEl.hidden = false;
    } finally {
      loadingEl.hidden = true;
    }
  }

  function openDrivePickerModal() {
    drivePickerSelected = new Map();
    drivePickerFolderId = '';
    drivePickerParentId = '';
    syncDrivePickerButton();
    const input = document.getElementById('pdf-drive-search-input');
    input.value = '';
    window.BerKalaApp.openModal('modal-pdf-drive-picker');
    loadDrivePickerFolder('');
  }

  function confirmDrivePickerSelection() {
    let added = 0;
    drivePickerSelected.forEach((file) => {
      queueItems.push({
        uid: 'drv-' + file.id + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        source: 'drive',
        fileId: file.id,
        name: file.name,
        mimeType: file.mimeType || '',
        size: file.size || 0,
        previewUrl: ''
      });
      added++;
    });
    window.BerKalaApp.closeModal();
    renderQueue();
    if (added > 0) {
      window.BerKalaApp.showToast(added + ' berkas dari Drive ditambahkan ke urutan PDF.');
    }
  }

  function bindEvents() {
    const fileInput = document.getElementById('pdf-tool-file-input');
    const dropzone = document.getElementById('pdf-tool-dropzone');
    if (fileInput) {
      fileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
          addLocalFiles(e.target.files);
        }
        fileInput.value = '';
      });
    }
    if (dropzone) {
      dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
      });
      dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
      dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          addLocalFiles(e.dataTransfer.files);
        }
      });
    }

    document.getElementById('btn-pdf-pick-drive').addEventListener('click', openDrivePickerModal);
    document.getElementById('btn-pdf-tool-clear').addEventListener('click', clearQueue);
    document.getElementById('btn-pdf-tool-generate').addEventListener('click', generateMergedPdf);
    document.getElementById('btn-pdf-drive-confirm').addEventListener('click', confirmDrivePickerSelection);
    document.getElementById('btn-pdf-drive-back').addEventListener('click', () => {
      loadDrivePickerFolder(drivePickerParentId || '');
    });

    const driveSearch = document.getElementById('pdf-drive-search-input');
    driveSearch.addEventListener('input', () => {
      clearTimeout(driveSearchTimer);
      driveSearchTimer = setTimeout(() => searchDriveForPicker(driveSearch.value), 350);
    });

    renderQueue();
  }

  window.BerKalaPdf = {
    bindEvents: bindEvents
  };
})(window);
