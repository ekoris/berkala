/**
 * BerKala - Generator Gabung PDF (Lokal & Google Drive)
 * Mendukung multi gambar & PDF dengan urutan yang dapat diatur (drag-and-drop / panah).
 */
(function (window) {
  const MAX_FILE_BYTES = 15 * 1024 * 1024;
  let pdfLibPromise = null;
  let pdfJsPromise = null;
  let queueItems = []; // { uid, source: 'local'|'drive', name, mimeType, size, file?, fileId?, previewUrl? }
  let dragFromIdx = -1;
  let drivePickerSelected = new Map();
  let drivePickerMode = 'merge'; // 'merge' | 'compress'
  let compressSourceItem = null; // { source: 'local'|'drive', name, size, file?, fileId? }
  let driveSearchTimer = null;
  let drivePickerFolderId = '';
  let drivePickerParentId = '';

  function ensurePdfJsLoaded() {
    if (window.pdfjsLib) {
      return Promise.resolve(window.pdfjsLib);
    }
    if (pdfJsPromise) {
      return pdfJsPromise;
    }
    pdfJsPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
      script.async = true;
      script.onload = () => {
        if (window.pdfjsLib) {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc =
            'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
          resolve(window.pdfjsLib);
        } else {
          reject(new Error('Library pdf.js gagal dimuat.'));
        }
      };
      script.onerror = () => {
        pdfJsPromise = null;
        reject(new Error('Gagal memuat pdf.js dari CDN. Periksa koneksi internet.'));
      };
      document.head.appendChild(script);
    });
    return pdfJsPromise;
  }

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
      if (drivePickerMode === 'compress' && !isPdfFile(file.mimeType, file.name)) {
        return;
      }
      const row = document.createElement('label');
      row.className = 'pdf-drive-picker-item';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'file-select-checkbox';
      cb.checked = drivePickerSelected.has(file.id);
      cb.addEventListener('change', () => {
        if (drivePickerMode === 'compress') {
          drivePickerSelected.clear();
          if (cb.checked) {
            drivePickerSelected.set(file.id, file);
            listEl.querySelectorAll('input[type="checkbox"]').forEach((other) => {
              if (other !== cb) other.checked = false;
            });
          }
        } else {
          if (cb.checked) drivePickerSelected.set(file.id, file);
          else drivePickerSelected.delete(file.id);
        }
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

  function openDrivePickerModal(mode) {
    drivePickerMode = mode === 'compress' ? 'compress' : 'merge';
    drivePickerSelected = new Map();
    drivePickerFolderId = '';
    drivePickerParentId = '';
    syncDrivePickerButton();
    const input = document.getElementById('pdf-drive-search-input');
    input.value = '';
    document.getElementById('modal-pdf-drive-picker-title').textContent =
      drivePickerMode === 'compress' ? 'Pilih File PDF dari Drive' : 'Ambil Berkas dari Drive';
    window.BerKalaApp.openModal('modal-pdf-drive-picker');
    loadDrivePickerFolder('');
  }

  function confirmDrivePickerSelection() {
    if (drivePickerMode === 'compress') {
      const chosen = Array.from(drivePickerSelected.values())[0];
      if (!chosen) return;
      compressSourceItem = {
        source: 'drive',
        fileId: chosen.id,
        name: chosen.name,
        size: chosen.size || 0
      };
      syncCompressSourceUi();
      window.BerKalaApp.closeModal();
      return;
    }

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

  /* ---- Kompres PDF (pdf.js render -> JPEG -> pdf-lib rebuild) ---- */
  function setPdfEditorMode(mode) {
    const resolved = mode === 'compress' ? 'compress' : mode === 'scan' ? 'scan' : 'merge';
    const mergeBtn = document.getElementById('btn-pdf-mode-merge');
    const compressBtn = document.getElementById('btn-pdf-mode-compress');
    const scanBtn = document.getElementById('btn-pdf-mode-scan');
    const mergePanel = document.getElementById('pdf-merge-panel');
    const compressPanel = document.getElementById('pdf-compress-panel');
    const scanPanel = document.getElementById('pdf-scan-panel');

    if (mergeBtn) {
      mergeBtn.classList.toggle('active', resolved === 'merge');
      mergeBtn.setAttribute('aria-selected', resolved === 'merge' ? 'true' : 'false');
    }
    if (compressBtn) {
      compressBtn.classList.toggle('active', resolved === 'compress');
      compressBtn.setAttribute('aria-selected', resolved === 'compress' ? 'true' : 'false');
    }
    if (scanBtn) {
      scanBtn.classList.toggle('active', resolved === 'scan');
      scanBtn.setAttribute('aria-selected', resolved === 'scan' ? 'true' : 'false');
    }
    if (mergePanel) mergePanel.hidden = resolved !== 'merge';
    if (compressPanel) compressPanel.hidden = resolved !== 'compress';
    if (scanPanel) scanPanel.hidden = resolved !== 'scan';

    if (resolved !== 'scan') {
      stopScanCamera();
    }
  }

  function syncCompressSourceUi() {
    const nameEl = document.getElementById('pdf-compress-selected-name');
    const clearBtn = document.getElementById('btn-pdf-compress-clear');
    const runBtn = document.getElementById('btn-pdf-compress-run');
    const overwriteBtn = document.getElementById('btn-pdf-compress-overwrite');
    const progressEl = document.getElementById('pdf-compress-progress');

    if (!compressSourceItem) {
      if (nameEl) {
        nameEl.hidden = true;
        nameEl.textContent = '';
      }
      if (clearBtn) clearBtn.disabled = true;
      if (runBtn) runBtn.disabled = true;
      if (overwriteBtn) {
        overwriteBtn.hidden = true;
        overwriteBtn.disabled = true;
      }
      if (progressEl) {
        progressEl.hidden = true;
        progressEl.textContent = '';
      }
      return;
    }

    if (nameEl) {
      nameEl.textContent =
        compressSourceItem.name +
        ' (' +
        formatBytes(compressSourceItem.size) +
        ' • ' +
        (compressSourceItem.source === 'drive' ? 'Drive' : 'Lokal') +
        ')';
      nameEl.hidden = false;
    }
    if (clearBtn) clearBtn.disabled = false;
    if (runBtn) runBtn.disabled = false;
    if (overwriteBtn) {
      const isDrive = compressSourceItem.source === 'drive';
      overwriteBtn.hidden = !isDrive;
      overwriteBtn.disabled = !isDrive;
    }
  }

  function selectLocalPdfForCompress(file) {
    if (!file) return;
    if (!isPdfFile(file.type, file.name)) {
      window.BerKalaApp.showToast('Pilih berkas PDF (.pdf).', true);
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      window.BerKalaApp.showToast('Ukuran PDF melebihi batas maksimal 15 MB.', true);
      return;
    }
    compressSourceItem = {
      source: 'local',
      name: file.name,
      size: file.size,
      file: file
    };
    syncCompressSourceUi();
  }

  function uint8ToBase64(bytes) {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = bytes.subarray(i, i + chunkSize);
      binary += String.fromCharCode.apply(null, slice);
    }
    return btoa(binary);
  }

  async function renderCompressedPdfBytes(pdfjsLib, PDFLib, sourceBytes, scale, quality, progressEl) {
    const srcDoc = await pdfjsLib.getDocument({ data: sourceBytes.slice() }).promise;
    const outDoc = await PDFLib.PDFDocument.create();
    const numPages = srcDoc.numPages;

    for (let p = 1; p <= numPages; p++) {
      if (progressEl) {
        progressEl.textContent =
          'Merender halaman ' + p + '/' + numPages + ' (skala ' + scale + '×, ' + Math.round(quality * 100) + '%)...';
      }
      const page = await srcDoc.getPage(p);
      const baseViewport = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, viewport: viewport }).promise;

      const jpgBlob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Gagal mengompres halaman ' + p))),
          'image/jpeg',
          quality
        );
      });
      const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
      const embeddedImg = await outDoc.embedJpg(jpgBytes);
      const outPage = outDoc.addPage([baseViewport.width, baseViewport.height]);
      outPage.drawImage(embeddedImg, {
        x: 0,
        y: 0,
        width: baseViewport.width,
        height: baseViewport.height
      });

      canvas.width = 0;
      canvas.height = 0;
    }

    const bytes = await outDoc.save();
    return { pdfBytes: bytes, pageCount: numPages };
  }

  async function runPdfCompression(overwriteDrive) {
    if (!compressSourceItem) return;

    const baseQuality = Number(document.getElementById('pdf-compress-quality').value) || 0.65;
    const baseScale = Number(document.getElementById('pdf-compress-scale').value) || 1.35;
    const targetBytes = Number(document.getElementById('pdf-compress-target-size').value) || 0;

    const runBtn = document.getElementById('btn-pdf-compress-run');
    const overwriteBtn = document.getElementById('btn-pdf-compress-overwrite');
    const progressEl = document.getElementById('pdf-compress-progress');

    runBtn.disabled = true;
    overwriteBtn.disabled = true;
    progressEl.hidden = false;
    progressEl.textContent = 'Memuat mesin kompresi PDF...';

    try {
      const [pdfjsLib, PDFLib] = await Promise.all([
        ensurePdfJsLoaded(),
        ensurePdfLibLoaded()
      ]);

      progressEl.textContent = 'Membaca file PDF...';
      let rawBytes;
      if (compressSourceItem.source === 'local') {
        rawBytes = new Uint8Array(await compressSourceItem.file.arrayBuffer());
      } else {
        const data = await window.BerKalaApi.callApi('downloadFile', {
          fileId: compressSourceItem.fileId
        });
        rawBytes = base64ToUint8Array(data.base64);
      }

      const origSize = rawBytes.length;
      const presets =
        targetBytes > 0
          ? [
              { scale: baseScale, quality: baseQuality },
              { scale: Math.min(baseScale, 1.25), quality: Math.min(baseQuality, 0.58) },
              { scale: 1.05, quality: 0.48 },
              { scale: 0.9, quality: 0.4 },
              { scale: 0.75, quality: 0.32 }
            ]
          : [{ scale: baseScale, quality: baseQuality }];

      let result = null;
      for (let i = 0; i < presets.length; i++) {
        const pr = presets[i];
        if (i > 0) {
          progressEl.textContent =
            'Ukuran ' +
            formatBytes(result.pdfBytes.length) +
            ' > ' +
            formatBytes(targetBytes) +
            ', mengompres ulang...';
        }
        result = await renderCompressedPdfBytes(
          pdfjsLib,
          PDFLib,
          rawBytes,
          pr.scale,
          pr.quality,
          progressEl
        );
        if (targetBytes <= 0 || result.pdfBytes.length <= targetBytes) {
          break;
        }
      }

      const newSize = result.pdfBytes.length;
      const pct = origSize > 0 ? Math.round(((origSize - newSize) / origSize) * 100) : 0;
      const savingMsg =
        pct > 0
          ? formatBytes(origSize) + ' → ' + formatBytes(newSize) + ' (hemat ' + pct + '%)'
          : formatBytes(origSize) + ' → ' + formatBytes(newSize);

      if (overwriteDrive && compressSourceItem.source === 'drive') {
        progressEl.textContent = 'Menyimpan ke Google Drive...';
        const b64 = uint8ToBase64(result.pdfBytes);
        await window.BerKalaApi.callApi('overwriteFileContent', {
          fileId: compressSourceItem.fileId,
          base64Data: b64,
          mimeType: 'application/pdf'
        });
        compressSourceItem.size = newSize;
        syncCompressSourceUi();
        progressEl.textContent = 'Tersimpan di Drive! ' + savingMsg;
        window.BerKalaApp.showToast('PDF dikompres & disimpan ke Drive (' + savingMsg + ').');
        return;
      }

      const baseName = (compressSourceItem.name || 'dokumen').replace(/\.pdf$/i, '') || 'dokumen';
      const outName = baseName + '-kompres.pdf';
      const blob = new Blob([result.pdfBytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = outName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 15000);

      progressEl.textContent = 'Selesai! ' + result.pageCount + ' halaman • ' + savingMsg;
      window.BerKalaApp.showToast('PDF kompres diunduh (' + savingMsg + ').');
    } catch (err) {
      progressEl.textContent = err.message || 'Gagal mengompres PDF.';
      window.BerKalaApp.showToast(err.message || 'Gagal mengompres PDF.', true);
    } finally {
      syncCompressSourceUi();
    }
  }

  /* ---- Scan Dokumen (Kamera / Galeri -> Koreksi Perspektif & Filter -> PDF) ---- */
  const SCAN_MAX_DIM = 1800;
  const SCAN_FILTER_LABELS = {
    document: 'Dokumen',
    bw: 'Hitam Putih',
    grayscale: 'Skala Abu',
    original: 'Asli'
  };

  let scanPages = [];
  let scanCameraStream = null;
  let scanFacingMode = 'environment';
  let scanEditState = null;

  function defaultScanCorners() {
    return [
      { x: 0.06, y: 0.06 },
      { x: 0.94, y: 0.06 },
      { x: 0.94, y: 0.94 },
      { x: 0.06, y: 0.94 }
    ];
  }

  function fullScanCorners() {
    return [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 }
    ];
  }

  function cloneCorners(corners) {
    return (corners || defaultScanCorners()).map((p) => ({
      x: Math.max(0, Math.min(1, Number(p.x) || 0)),
      y: Math.max(0, Math.min(1, Number(p.y) || 0))
    }));
  }

  function loadImageFromBlob(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Gagal memuat gambar scan.'));
      };
      img.src = url;
    });
  }

  function createRotatedSourceCanvas(img, rotation, maxDim) {
    const rot = ((rotation % 360) + 360) % 360;
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    const swap = rot === 90 || rot === 270;
    let targetW = swap ? natH : natW;
    let targetH = swap ? natW : natH;

    if (maxDim > 0 && Math.max(targetW, targetH) > maxDim) {
      const scale = maxDim / Math.max(targetW, targetH);
      targetW = Math.max(1, Math.round(targetW * scale));
      targetH = Math.max(1, Math.round(targetH * scale));
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);

    ctx.save();
    ctx.translate(targetW / 2, targetH / 2);
    ctx.rotate((rot * Math.PI) / 180);
    const drawW = swap ? targetH : targetW;
    const drawH = swap ? targetW : targetH;
    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();
    return canvas;
  }

  function detectDocumentCorners(srcCanvas) {
    const maxSample = 260;
    const scale = Math.min(1, maxSample / Math.max(srcCanvas.width, srcCanvas.height));
    const w = Math.max(24, Math.round(srcCanvas.width * scale));
    const h = Math.max(24, Math.round(srcCanvas.height * scale));

    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    const ctx = tmp.getContext('2d');
    ctx.drawImage(srcCanvas, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;

    const gray = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const idx = i * 4;
      gray[i] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    }

    const grad = new Float32Array(w * h);
    let sum = 0;
    let sumSq = 0;
    let count = 0;
    const margin = 4;

    for (let y = margin; y < h - margin; y++) {
      for (let x = margin; x < w - margin; x++) {
        const i = y * w + x;
        const gx =
          -gray[i - w - 1] + gray[i - w + 1] -
          2 * gray[i - 1] + 2 * gray[i + 1] -
          gray[i + w - 1] + gray[i + w + 1];
        const gy =
          -gray[i - w - 1] - 2 * gray[i - w] - gray[i - w + 1] +
          gray[i + w - 1] + 2 * gray[i + w] + gray[i + w + 1];
        const mag = Math.sqrt(gx * gx + gy * gy);
        grad[i] = mag;
        sum += mag;
        sumSq += mag * mag;
        count++;
      }
    }

    if (count === 0) return defaultScanCorners();
    const mean = sum / count;
    const std = Math.sqrt(Math.max(0, sumSq / count - mean * mean));
    const thresh = Math.max(45, mean + 1.5 * std);

    let tl = null;
    let tr = null;
    let br = null;
    let bl = null;
    let minSum = Infinity;
    let maxSum = -Infinity;
    let maxDiff = -Infinity;
    let minDiff = Infinity;

    for (let y = margin; y < h - margin; y++) {
      for (let x = margin; x < w - margin; x++) {
        if (grad[y * w + x] < thresh) continue;
        const s = x + y;
        const d = x - y;
        if (s < minSum) { minSum = s; tl = { x: x / w, y: y / h }; }
        if (s > maxSum) { maxSum = s; br = { x: x / w, y: y / h }; }
        if (d > maxDiff) { maxDiff = d; tr = { x: x / w, y: y / h }; }
        if (d < minDiff) { minDiff = d; bl = { x: x / w, y: y / h }; }
      }
    }

    if (!tl || !tr || !br || !bl) return defaultScanCorners();
    const pts = [tl, tr, br, bl];

    // Validasi luas poligon menggunakan shoelace formula
    let area = 0;
    for (let i = 0; i < 4; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % 4];
      area += a.x * b.y - b.x * a.y;
    }
    area = Math.abs(area) / 2;

    if (area < 0.16 || area > 0.96) {
      return defaultScanCorners();
    }
    return pts;
  }

  function solveLinearSystem(A, b) {
    const n = b.length;
    const M = A.map((row, i) => row.slice().concat(b[i]));

    for (let col = 0; col < n; col++) {
      let maxRow = col;
      let maxVal = Math.abs(M[col][col]);
      for (let r = col + 1; r < n; r++) {
        const val = Math.abs(M[r][col]);
        if (val > maxVal) {
          maxVal = val;
          maxRow = r;
        }
      }
      if (maxVal < 1e-10) return null;
      if (maxRow !== col) {
        const tmp = M[col];
        M[col] = M[maxRow];
        M[maxRow] = tmp;
      }

      const pivot = M[col][col];
      for (let j = col; j <= n; j++) M[col][j] /= pivot;

      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const factor = M[r][col];
        if (factor === 0) continue;
        for (let j = col; j <= n; j++) {
          M[r][j] -= factor * M[col][j];
        }
      }
    }

    return M.map((row) => row[n]);
  }

  function computeHomography(dstPts, srcPts) {
    const A = [];
    const b = [];
    for (let i = 0; i < 4; i++) {
      const u = dstPts[i].x;
      const v = dstPts[i].y;
      const x = srcPts[i].x;
      const y = srcPts[i].y;
      A.push([u, v, 1, 0, 0, 0, -x * u, -x * v]);
      b.push(x);
      A.push([0, 0, 0, u, v, 1, -y * u, -y * v]);
      b.push(y);
    }
    const h = solveLinearSystem(A, b);
    if (!h) return null;
    return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  }

  function warpPerspective(srcCanvas, normCorners, maxOutDim) {
    const sw = srcCanvas.width;
    const sh = srcCanvas.height;
    const srcPts = cloneCorners(normCorners).map((p) => ({
      x: p.x * (sw - 1),
      y: p.y * (sh - 1)
    }));

    const dist = (p1, p2) => Math.hypot(p2.x - p1.x, p2.y - p1.y);
    let outW = Math.round(Math.max(dist(srcPts[0], srcPts[1]), dist(srcPts[3], srcPts[2])));
    let outH = Math.round(Math.max(dist(srcPts[0], srcPts[3]), dist(srcPts[1], srcPts[2])));

    if (outW < 32 || outH < 32) {
      const fallback = document.createElement('canvas');
      fallback.width = sw;
      fallback.height = sh;
      fallback.getContext('2d').drawImage(srcCanvas, 0, 0);
      return fallback;
    }

    if (maxOutDim > 0 && Math.max(outW, outH) > maxOutDim) {
      const scale = maxOutDim / Math.max(outW, outH);
      outW = Math.max(32, Math.round(outW * scale));
      outH = Math.max(32, Math.round(outH * scale));
    }

    const dstPts = [
      { x: 0, y: 0 },
      { x: outW - 1, y: 0 },
      { x: outW - 1, y: outH - 1 },
      { x: 0, y: outH - 1 }
    ];

    const H = computeHomography(dstPts, srcPts);
    if (!H) {
      const fallback = document.createElement('canvas');
      fallback.width = sw;
      fallback.height = sh;
      fallback.getContext('2d').drawImage(srcCanvas, 0, 0);
      return fallback;
    }

    const srcCtx = srcCanvas.getContext('2d');
    const srcData = srcCtx.getImageData(0, 0, sw, sh).data;

    const outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const outCtx = outCanvas.getContext('2d');
    const outImg = outCtx.createImageData(outW, outH);
    const dstData = outImg.data;

    const [h0, h1, h2, h3, h4, h5, h6, h7] = H;
    const maxSx = sw - 1;
    const maxSy = sh - 1;

    for (let v = 0; v < outH; v++) {
      const h1v = h1 * v + h2;
      const h4v = h4 * v + h5;
      const h7v = h7 * v + 1;
      for (let u = 0; u < outW; u++) {
        const denom = h6 * u + h7v;
        if (Math.abs(denom) < 1e-8) continue;
        let sx = (h0 * u + h1v) / denom;
        let sy = (h3 * u + h4v) / denom;
        if (sx < 0) sx = 0;
        else if (sx > maxSx) sx = maxSx;
        if (sy < 0) sy = 0;
        else if (sy > maxSy) sy = maxSy;

        const x0 = sx | 0;
        const y0 = sy | 0;
        const x1 = x0 < maxSx ? x0 + 1 : x0;
        const y1 = y0 < maxSy ? y0 + 1 : y0;
        const fx = sx - x0;
        const fy = sy - y0;
        const ifx = 1 - fx;
        const ify = 1 - fy;

        const i00 = (y0 * sw + x0) * 4;
        const i10 = (y0 * sw + x1) * 4;
        const i01 = (y1 * sw + x0) * 4;
        const i11 = (y1 * sw + x1) * 4;

        const w00 = ifx * ify;
        const w10 = fx * ify;
        const w01 = ifx * fy;
        const w11 = fx * fy;

        const outIdx = (v * outW + u) * 4;
        dstData[outIdx] = srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11;
        dstData[outIdx + 1] = srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11;
        dstData[outIdx + 2] = srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11;
        dstData[outIdx + 3] = 255;
      }
    }

    outCtx.putImageData(outImg, 0, 0);
    return outCanvas;
  }

  function percentileFromHistogram(hist, total, pct) {
    const target = total * pct;
    let acc = 0;
    for (let i = 0; i < hist.length; i++) {
      acc += hist[i];
      if (acc >= target) return i;
    }
    return hist.length - 1;
  }

  function applyScanFilter(canvas, filter) {
    if (!filter || filter === 'original') return canvas;

    const w = canvas.width;
    const h = canvas.height;
    const ctx = canvas.getContext('2d');
    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    const total = w * h;

    if (filter === 'grayscale') {
      const hist = new Uint32Array(256);
      const lum = new Uint8Array(total);
      for (let i = 0; i < total; i++) {
        const idx = i * 4;
        const y = Math.round(0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2]);
        lum[i] = y;
        hist[y]++;
      }
      const low = percentileFromHistogram(hist, total, 0.02);
      const high = Math.max(low + 20, percentileFromHistogram(hist, total, 0.98));
      const span = high - low;
      for (let i = 0; i < total; i++) {
        const v = Math.max(0, Math.min(255, Math.round(((lum[i] - low) * 255) / span)));
        const idx = i * 4;
        d[idx] = v;
        d[idx + 1] = v;
        d[idx + 2] = v;
      }
      ctx.putImageData(imgData, 0, 0);
      return canvas;
    }

    if (filter === 'document') {
      const hist = new Uint32Array(256);
      const lum = new Uint8Array(total);
      for (let i = 0; i < total; i++) {
        const idx = i * 4;
        const y = Math.round(0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2]);
        lum[i] = y;
        hist[y]++;
      }
      const blackPt = percentileFromHistogram(hist, total, 0.03);
      const whitePt = Math.max(blackPt + 30, percentileFromHistogram(hist, total, 0.88));
      const span = whitePt - blackPt;

      for (let i = 0; i < total; i++) {
        const idx = i * 4;
        const y = lum[i];
        let targetY = ((y - blackPt) * 255) / span;
        if (targetY < 0) targetY = 0;
        else if (targetY > 255) targetY = 255;

        // Kurva S ringan agar kertas putih bersih & tinta tetap pekat
        const norm = targetY / 255;
        const boosted = norm > 0.72 ? Math.min(1, norm + (1 - norm) * 0.45) : Math.pow(norm, 1.08);
        const finalY = boosted * 255;

        const ratio = y > 4 ? finalY / y : 0;
        let r = d[idx] * ratio;
        let g = d[idx + 1] * ratio;
        let b = d[idx + 2] * ratio;

        if (finalY > 235) {
          const blend = (finalY - 235) / 20;
          r = r + (255 - r) * blend * 0.65;
          g = g + (255 - g) * blend * 0.65;
          b = b + (255 - b) * blend * 0.65;
        }

        d[idx] = Math.max(0, Math.min(255, Math.round(r)));
        d[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
        d[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      }
      ctx.putImageData(imgData, 0, 0);
      return canvas;
    }

    if (filter === 'bw') {
      // Adaptive threshold menggunakan integral image O(W * H)
      const iw = w + 1;
      const integral = new Float64Array(iw * (h + 1));
      const lum = new Uint8Array(total);

      for (let y = 0; y < h; y++) {
        let rowSum = 0;
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          const idx = i * 4;
          const gray = Math.round(0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2]);
          lum[i] = gray;
          rowSum += gray;
          integral[(y + 1) * iw + (x + 1)] = integral[y * iw + (x + 1)] + rowSum;
        }
      }

      const r = Math.max(10, Math.round(Math.min(w, h) / 28));
      const bias = 11;
      const ramp = 14;

      for (let y = 0; y < h; y++) {
        const y1 = Math.max(0, y - r);
        const y2 = Math.min(h - 1, y + r);
        for (let x = 0; x < w; x++) {
          const x1 = Math.max(0, x - r);
          const x2 = Math.min(w - 1, x + r);
          const area = (x2 - x1 + 1) * (y2 - y1 + 1);
          const sum =
            integral[(y2 + 1) * iw + (x2 + 1)] -
            integral[y1 * iw + (x2 + 1)] -
            integral[(y2 + 1) * iw + x1] +
            integral[y1 * iw + x1];
          const localMean = sum / area;
          const diff = lum[y * w + x] - (localMean - bias);
          let val;
          if (diff <= -ramp) val = 0;
          else if (diff >= ramp) val = 255;
          else val = Math.round(((diff + ramp) / (2 * ramp)) * 255);

          const idx = (y * w + x) * 4;
          d[idx] = val;
          d[idx + 1] = val;
          d[idx + 2] = val;
        }
      }
      ctx.putImageData(imgData, 0, 0);
      return canvas;
    }

    return canvas;
  }

  async function processScanPage(sourceBlob, corners, rotation, filter, maxDim) {
    const img = await loadImageFromBlob(sourceBlob);
    const rotated = createRotatedSourceCanvas(img, rotation, maxDim || SCAN_MAX_DIM);
    const warped = warpPerspective(rotated, corners, maxDim || SCAN_MAX_DIM);
    const filtered = applyScanFilter(warped, filter);
    const blob = await new Promise((resolve, reject) => {
      filtered.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Gagal menyimpan hasil scan.'))),
        'image/jpeg',
        0.9
      );
    });
    return {
      blob: blob,
      width: filtered.width,
      height: filtered.height
    };
  }

  function revokeScanPagePreview(page) {
    if (page && page.previewUrl) {
      URL.revokeObjectURL(page.previewUrl);
      page.previewUrl = '';
    }
  }

  function renderScanPages() {
    const listEl = document.getElementById('pdf-scan-list');
    const emptyEl = document.getElementById('pdf-scan-empty');
    const countEl = document.getElementById('pdf-scan-count');
    const clearBtn = document.getElementById('btn-pdf-scan-clear');
    const genBtn = document.getElementById('btn-pdf-scan-generate');
    const toMergeBtn = document.getElementById('btn-pdf-scan-to-merge');

    if (!listEl) return;
    listEl.innerHTML = '';

    const count = scanPages.length;
    if (countEl) countEl.textContent = count + ' halaman';
    if (emptyEl) emptyEl.hidden = count > 0;
    listEl.hidden = count === 0;
    if (clearBtn) clearBtn.disabled = count === 0;
    if (genBtn) genBtn.disabled = count === 0;
    if (toMergeBtn) toMergeBtn.disabled = count === 0;

    scanPages.forEach((page, idx) => {
      const card = document.createElement('div');
      card.className = 'pdf-scan-card';

      const thumbWrap = document.createElement('div');
      thumbWrap.className = 'pdf-scan-thumb-wrap';
      thumbWrap.title = 'Ketuk untuk edit sudut & filter';
      thumbWrap.addEventListener('click', () => openScanEditModal(idx));

      const img = document.createElement('img');
      img.className = 'pdf-scan-thumb';
      img.src = page.previewUrl;
      img.alt = 'Halaman scan ' + (idx + 1);

      const badge = document.createElement('span');
      badge.className = 'pdf-scan-page-badge';
      badge.textContent = String(idx + 1);

      thumbWrap.append(img, badge);

      const meta = document.createElement('div');
      meta.className = 'pdf-scan-card-meta';
      const filterTag = document.createElement('span');
      filterTag.className = 'pdf-scan-filter-tag';
      filterTag.textContent = SCAN_FILTER_LABELS[page.filter] || 'Dokumen';
      const sizeEl = document.createElement('span');
      sizeEl.textContent = formatBytes(page.size);
      meta.append(filterTag, sizeEl);

      const actions = document.createElement('div');
      actions.className = 'pdf-scan-card-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-secondary pdf-scan-edit-btn';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', () => openScanEditModal(idx));

      const rotBtn = document.createElement('button');
      rotBtn.type = 'button';
      rotBtn.className = 'export-pdf-mini-btn';
      rotBtn.textContent = '↻';
      rotBtn.title = 'Putar 90°';
      rotBtn.setAttribute('aria-label', 'Putar 90 derajat');
      rotBtn.addEventListener('click', () => quickRotateScanPage(idx));

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'export-pdf-mini-btn';
      upBtn.textContent = '←';
      upBtn.setAttribute('aria-label', 'Geser halaman ke kiri');
      upBtn.disabled = idx === 0;
      upBtn.addEventListener('click', () => moveScanPage(idx, idx - 1));

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'export-pdf-mini-btn';
      downBtn.textContent = '→';
      downBtn.setAttribute('aria-label', 'Geser halaman ke kanan');
      downBtn.disabled = idx === scanPages.length - 1;
      downBtn.addEventListener('click', () => moveScanPage(idx, idx + 1));

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'export-pdf-mini-btn';
      rmBtn.textContent = '×';
      rmBtn.setAttribute('aria-label', 'Hapus halaman');
      rmBtn.addEventListener('click', () => {
        const removed = scanPages.splice(idx, 1)[0];
        revokeScanPagePreview(removed);
        renderScanPages();
      });

      actions.append(editBtn, rotBtn, upBtn, downBtn, rmBtn);
      card.append(thumbWrap, meta, actions);
      listEl.appendChild(card);
    });
  }

  function moveScanPage(fromIdx, toIdx) {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    if (fromIdx >= scanPages.length || toIdx >= scanPages.length) return;
    const moved = scanPages.splice(fromIdx, 1)[0];
    scanPages.splice(toIdx, 0, moved);
    renderScanPages();
  }

  async function quickRotateScanPage(idx) {
    const page = scanPages[idx];
    if (!page) return;
    const nextRotation = (page.rotation + 90) % 360;
    const rotatedCorners = page.corners.map((p) => ({ x: 1 - p.y, y: p.x }));
    const reordered = [rotatedCorners[3], rotatedCorners[0], rotatedCorners[1], rotatedCorners[2]];
    try {
      const processed = await processScanPage(
        page.sourceBlob,
        reordered,
        nextRotation,
        page.filter,
        SCAN_MAX_DIM
      );
      revokeScanPagePreview(page);
      page.rotation = nextRotation;
      page.corners = reordered;
      page.processedBlob = processed.blob;
      page.previewUrl = URL.createObjectURL(processed.blob);
      page.width = processed.width;
      page.height = processed.height;
      page.size = processed.blob.size;
      renderScanPages();
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal memutar halaman.', true);
    }
  }

  function clearScanPages() {
    scanPages.forEach(revokeScanPagePreview);
    scanPages = [];
    renderScanPages();
  }

  /* ---- Live Camera Controls ---- */
  function stopScanCamera() {
    if (scanCameraStream) {
      scanCameraStream.getTracks().forEach((t) => t.stop());
      scanCameraStream = null;
    }
    const video = document.getElementById('pdf-scan-video');
    if (video) {
      video.srcObject = null;
    }
    const box = document.getElementById('pdf-scan-camera-box');
    if (box) {
      box.hidden = true;
    }
  }

  async function startScanCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      window.BerKalaApp.showToast(
        'Kamera langsung tidak didukung browser ini. Gunakan "Foto Kamera HP" atau "Pilih dari Galeri".',
        true
      );
      return;
    }

    stopScanCamera();
    const box = document.getElementById('pdf-scan-camera-box');
    const video = document.getElementById('pdf-scan-video');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: scanFacingMode },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        },
        audio: false
      });
      scanCameraStream = stream;
      video.srcObject = stream;
      box.hidden = false;
      await video.play().catch(() => {});
    } catch (err) {
      stopScanCamera();
      window.BerKalaApp.showToast(
        'Gagal mengakses kamera. Pastikan izin kamera aktif atau gunakan tombol "Foto Kamera HP".',
        true
      );
    }
  }

  function switchScanCamera() {
    scanFacingMode = scanFacingMode === 'environment' ? 'user' : 'environment';
    startScanCamera();
  }

  function captureFromVideo() {
    const video = document.getElementById('pdf-scan-video');
    if (!video || !video.videoWidth || !video.videoHeight) {
      window.BerKalaApp.showToast('Kamera belum siap. Tunggu sebentar.', true);
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          window.BerKalaApp.showToast('Gagal mengambil gambar dari kamera.', true);
          return;
        }
        stopScanCamera();
        openScanEditForNewBlob(blob);
      },
      'image/jpeg',
      0.92
    );
  }

  /* ---- Scan Edit Modal (4-Corner Crop & Filter) ---- */
  function syncScanEditToolbarUi() {
    if (!scanEditState) return;
    const isCrop = scanEditState.viewMode === 'crop';
    const cropBtn = document.getElementById('btn-scan-view-crop');
    const previewBtn = document.getElementById('btn-scan-view-preview');
    const hintEl = document.getElementById('pdf-scan-edit-hint');
    const canvas = document.getElementById('pdf-scan-edit-canvas');

    if (cropBtn) cropBtn.classList.toggle('active', isCrop);
    if (previewBtn) previewBtn.classList.toggle('active', !isCrop);
    if (canvas) canvas.style.cursor = isCrop ? 'crosshair' : 'default';
    if (hintEl) {
      hintEl.textContent = isCrop
        ? 'Seret 4 titik sudut ke tepi kertas dokumen, lalu pilih filter yang diinginkan.'
        : 'Pratinjau hasil koreksi perspektif dan filter. Ketuk "Atur Sudut" untuk mengubah potongan.';
    }

    document.querySelectorAll('.pdf-scan-filter-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-scan-filter') === scanEditState.filter);
    });
  }

  function renderScanEditCanvas() {
    if (!scanEditState) return;
    const canvas = document.getElementById('pdf-scan-edit-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    if (scanEditState.viewMode === 'preview') {
      const warped = warpPerspective(scanEditState.srcCanvas, scanEditState.corners, 900);
      const filtered = applyScanFilter(warped, scanEditState.filter);
      canvas.width = filtered.width;
      canvas.height = filtered.height;
      ctx.drawImage(filtered, 0, 0);
      return;
    }

    const src = scanEditState.srcCanvas;
    const maxPreview = 900;
    const scale = Math.min(1, maxPreview / Math.max(src.width, src.height));
    const cw = Math.max(1, Math.round(src.width * scale));
    const ch = Math.max(1, Math.round(src.height * scale));
    canvas.width = cw;
    canvas.height = ch;

    ctx.drawImage(src, 0, 0, cw, ch);

    const pts = scanEditState.corners.map((p) => ({ x: p.x * cw, y: p.y * ch }));

    // Overlay gelap di luar area poligon
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
    ctx.beginPath();
    ctx.rect(0, 0, cw, ch);
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[3].x, pts[3].y);
    ctx.lineTo(pts[2].x, pts[2].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.closePath();
    ctx.fill('evenodd');
    ctx.restore();

    // Garis tepi poligon
    ctx.save();
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = Math.max(2.5, cw * 0.004);
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.lineTo(pts[2].x, pts[2].y);
    ctx.lineTo(pts[3].x, pts[3].y);
    ctx.closePath();
    ctx.stroke();

    // Titik sudut yang dapat diseret
    const radius = Math.max(11, Math.round(cw * 0.022));
    pts.forEach((pt, idx) => {
      const isActive = scanEditState.dragCornerIdx === idx;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = isActive ? '#16a34a' : '#22c55e';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    });
    ctx.restore();
  }

  async function openScanEditForNewBlob(blob) {
    try {
      const img = await loadImageFromBlob(blob);
      const srcCanvas = createRotatedSourceCanvas(img, 0, 1200);
      const corners = detectDocumentCorners(srcCanvas);

      scanEditState = {
        pageIndex: -1,
        sourceBlob: blob,
        img: img,
        srcCanvas: srcCanvas,
        rotation: 0,
        corners: corners,
        filter: 'document',
        viewMode: 'crop',
        dragCornerIdx: -1
      };

      document.getElementById('modal-pdf-scan-edit-title').textContent = 'Atur Hasil Scan Baru';
      syncScanEditToolbarUi();
      renderScanEditCanvas();
      window.BerKalaApp.openModal('modal-pdf-scan-edit');
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal membuka gambar scan.', true);
    }
  }

  async function openScanEditModal(idx) {
    const page = scanPages[idx];
    if (!page) return;
    try {
      const img = await loadImageFromBlob(page.sourceBlob);
      const srcCanvas = createRotatedSourceCanvas(img, page.rotation, 1200);

      scanEditState = {
        pageIndex: idx,
        sourceBlob: page.sourceBlob,
        img: img,
        srcCanvas: srcCanvas,
        rotation: page.rotation,
        corners: cloneCorners(page.corners),
        filter: page.filter,
        viewMode: 'crop',
        dragCornerIdx: -1
      };

      document.getElementById('modal-pdf-scan-edit-title').textContent =
        'Edit Halaman Scan ' + (idx + 1);
      syncScanEditToolbarUi();
      renderScanEditCanvas();
      window.BerKalaApp.openModal('modal-pdf-scan-edit');
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal memuat halaman scan.', true);
    }
  }

  function rotateScanEdit(delta) {
    if (!scanEditState) return;
    const nextRot = (scanEditState.rotation + delta + 360) % 360;
    const c = scanEditState.corners;
    let rotated;
    if (delta > 0) {
      // 90 deg CW: (x, y) -> (1 - y, x)
      const mapped = c.map((p) => ({ x: 1 - p.y, y: p.x }));
      rotated = [mapped[3], mapped[0], mapped[1], mapped[2]];
    } else {
      // 90 deg CCW: (x, y) -> (y, 1 - x)
      const mapped = c.map((p) => ({ x: p.y, y: 1 - p.x }));
      rotated = [mapped[1], mapped[2], mapped[3], mapped[0]];
    }
    scanEditState.rotation = nextRot;
    scanEditState.corners = rotated;
    scanEditState.srcCanvas = createRotatedSourceCanvas(scanEditState.img, nextRot, 1200);
    renderScanEditCanvas();
  }

  async function applyScanEditAndSave() {
    if (!scanEditState) return;
    const btn = document.getElementById('btn-pdf-scan-edit-apply');
    btn.disabled = true;
    btn.textContent = 'Memproses...';

    try {
      const processed = await processScanPage(
        scanEditState.sourceBlob,
        scanEditState.corners,
        scanEditState.rotation,
        scanEditState.filter,
        SCAN_MAX_DIM
      );
      const previewUrl = URL.createObjectURL(processed.blob);

      if (scanEditState.pageIndex >= 0 && scanPages[scanEditState.pageIndex]) {
        const existing = scanPages[scanEditState.pageIndex];
        revokeScanPagePreview(existing);
        existing.corners = cloneCorners(scanEditState.corners);
        existing.rotation = scanEditState.rotation;
        existing.filter = scanEditState.filter;
        existing.processedBlob = processed.blob;
        existing.previewUrl = previewUrl;
        existing.width = processed.width;
        existing.height = processed.height;
        existing.size = processed.blob.size;
      } else {
        scanPages.push({
          uid: 'scn-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
          sourceBlob: scanEditState.sourceBlob,
          corners: cloneCorners(scanEditState.corners),
          rotation: scanEditState.rotation,
          filter: scanEditState.filter,
          processedBlob: processed.blob,
          previewUrl: previewUrl,
          width: processed.width,
          height: processed.height,
          size: processed.blob.size
        });
      }

      scanEditState = null;
      window.BerKalaApp.closeModal();
      renderScanPages();
      window.BerKalaApp.showToast('Halaman scan disimpan.');
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal menyimpan hasil scan.', true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Simpan Halaman';
    }
  }

  async function handleScanFiles(fileList) {
    if (!fileList || fileList.length === 0) return;
    const imageFiles = Array.from(fileList).filter((f) => {
      const mime = String(f.type || '').toLowerCase();
      return mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name || '');
    });

    if (imageFiles.length === 0) {
      window.BerKalaApp.showToast('Pilih berkas gambar (JPG, PNG, WEBP).', true);
      return;
    }

    if (imageFiles.length === 1) {
      await openScanEditForNewBlob(imageFiles[0]);
      return;
    }

    const progressEl = document.getElementById('pdf-scan-progress');
    if (progressEl) {
      progressEl.hidden = false;
    }

    let added = 0;
    for (let i = 0; i < imageFiles.length; i++) {
      if (progressEl) {
        progressEl.textContent = 'Memproses scan (' + (i + 1) + '/' + imageFiles.length + ')...';
      }
      try {
        const file = imageFiles[i];
        const img = await loadImageFromBlob(file);
        const srcCanvas = createRotatedSourceCanvas(img, 0, SCAN_MAX_DIM);
        const corners = detectDocumentCorners(srcCanvas);
        const processed = await processScanPage(file, corners, 0, 'document', SCAN_MAX_DIM);
        scanPages.push({
          uid: 'scn-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
          sourceBlob: file,
          corners: corners,
          rotation: 0,
          filter: 'document',
          processedBlob: processed.blob,
          previewUrl: URL.createObjectURL(processed.blob),
          width: processed.width,
          height: processed.height,
          size: processed.blob.size
        });
        added++;
      } catch (err) {
        // Lanjutkan ke berkas berikutnya
      }
    }

    if (progressEl) {
      progressEl.hidden = true;
      progressEl.textContent = '';
    }
    renderScanPages();
    if (added > 0) {
      window.BerKalaApp.showToast(
        added + ' halaman berhasil di-scan. Ketuk "Edit" pada halaman untuk menyesuaikan sudut.'
      );
    } else {
      window.BerKalaApp.showToast('Gagal memproses gambar yang dipilih.', true);
    }
  }

  async function generateScannedPdf() {
    if (scanPages.length === 0) {
      window.BerKalaApp.showToast('Tambahkan minimal 1 halaman scan.', true);
      return;
    }

    let outName = (document.getElementById('pdf-scan-name').value || '').trim() || 'scan-dokumen.pdf';
    if (!/\.pdf$/i.test(outName)) outName += '.pdf';
    const layout = document.getElementById('pdf-scan-layout').value;
    const baseQuality = Number(document.getElementById('pdf-scan-quality').value) || 0.75;
    const targetBytes = Number(document.getElementById('pdf-scan-target-size').value) || 0;

    const genBtn = document.getElementById('btn-pdf-scan-generate');
    const progressEl = document.getElementById('pdf-scan-progress');
    genBtn.disabled = true;
    genBtn.textContent = 'Membuat PDF...';
    progressEl.hidden = false;
    progressEl.textContent = 'Memuat generator PDF...';

    try {
      const PDFLib = await ensurePdfLibLoaded();
      const rawEntries = [];
      for (let i = 0; i < scanPages.length; i++) {
        progressEl.textContent = 'Menyiapkan halaman ' + (i + 1) + '/' + scanPages.length + '...';
        const buf = await scanPages[i].processedBlob.arrayBuffer();
        rawEntries.push({
          name: 'scan-' + (i + 1) + '.jpg',
          mime: 'image/jpeg',
          rawBytes: new Uint8Array(buf)
        });
      }

      const presets =
        targetBytes > 0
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
        const pr = presets[p];
        if (p === 0) {
          progressEl.textContent = 'Menyusun halaman PDF...';
        } else {
          progressEl.textContent =
            'Ukuran ' +
            formatBytes(result.pdfBytes.length) +
            ' > ' +
            formatBytes(targetBytes) +
            ', mengompres ulang...';
        }
        result = await buildMergedPdfBytes(PDFLib, rawEntries, layout, pr.quality, pr.maxDim);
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
      progressEl.textContent =
        'Selesai! ' +
        result.pageCount +
        ' halaman • ' +
        formatBytes(outBlob.size) +
        (hitTarget ? ' (melebihi target ' + formatBytes(targetBytes) + ')' : '');
      window.BerKalaApp.showToast('PDF scan berhasil diunduh (' + formatBytes(outBlob.size) + ').', hitTarget);
    } catch (err) {
      progressEl.textContent = err.message || 'Gagal membuat PDF scan.';
      window.BerKalaApp.showToast(err.message || 'Gagal membuat PDF scan.', true);
    } finally {
      genBtn.disabled = scanPages.length === 0;
      genBtn.textContent = 'Buat & Unduh PDF';
    }
  }

  function sendScannedPagesToMerge() {
    if (scanPages.length === 0) return;
    scanPages.forEach((page, idx) => {
      const fileName = 'scan-halaman-' + (idx + 1) + '.jpg';
      const file = new File([page.processedBlob], fileName, { type: 'image/jpeg' });
      queueItems.push({
        uid: 'scn-mrg-' + Date.now() + '-' + idx + '-' + Math.random().toString(36).slice(2, 6),
        source: 'local',
        name: fileName,
        mimeType: 'image/jpeg',
        size: file.size,
        file: file,
        previewUrl: URL.createObjectURL(file)
      });
    });
    renderQueue();
    setPdfEditorMode('merge');
    window.BerKalaApp.showToast(scanPages.length + ' halaman scan dikirim ke Gabung PDF.');
  }

  function getScanCanvasNormalizedPos(canvas, clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    return { x: x, y: y, rectW: rect.width, rectH: rect.height };
  }

  function bindScanEditCanvasEvents() {
    const canvas = document.getElementById('pdf-scan-edit-canvas');
    if (!canvas) return;

    canvas.addEventListener('pointerdown', (e) => {
      if (!scanEditState || scanEditState.viewMode !== 'crop') return;
      const pos = getScanCanvasNormalizedPos(canvas, e.clientX, e.clientY);
      const hitRadiusSq = 34 * 34;
      let bestIdx = -1;
      let bestDistSq = hitRadiusSq;

      scanEditState.corners.forEach((pt, idx) => {
        const dx = (pt.x - pos.x) * pos.rectW;
        const dy = (pt.y - pos.y) * pos.rectH;
        const distSq = dx * dx + dy * dy;
        if (distSq <= bestDistSq) {
          bestDistSq = distSq;
          bestIdx = idx;
        }
      });

      if (bestIdx >= 0) {
        scanEditState.dragCornerIdx = bestIdx;
        if (canvas.setPointerCapture) {
          try {
            canvas.setPointerCapture(e.pointerId);
          } catch (err) {
            // Abaikan
          }
        }
        renderScanEditCanvas();
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!scanEditState || scanEditState.dragCornerIdx < 0 || scanEditState.viewMode !== 'crop') return;
      const pos = getScanCanvasNormalizedPos(canvas, e.clientX, e.clientY);
      scanEditState.corners[scanEditState.dragCornerIdx] = { x: pos.x, y: pos.y };
      renderScanEditCanvas();
    });

    const endDrag = (e) => {
      if (!scanEditState || scanEditState.dragCornerIdx < 0) return;
      scanEditState.dragCornerIdx = -1;
      if (canvas.releasePointerCapture) {
        try {
          canvas.releasePointerCapture(e.pointerId);
        } catch (err) {
          // Abaikan
        }
      }
      renderScanEditCanvas();
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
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

    document.getElementById('btn-pdf-mode-merge').addEventListener('click', () => setPdfEditorMode('merge'));
    document.getElementById('btn-pdf-mode-compress').addEventListener('click', () => setPdfEditorMode('compress'));
    document.getElementById('btn-pdf-mode-scan').addEventListener('click', () => setPdfEditorMode('scan'));
    document.getElementById('btn-pdf-pick-drive').addEventListener('click', () => openDrivePickerModal('merge'));
    document.getElementById('btn-pdf-compress-pick-drive').addEventListener('click', () => openDrivePickerModal('compress'));
    document.getElementById('btn-pdf-tool-clear').addEventListener('click', clearQueue);
    document.getElementById('btn-pdf-tool-generate').addEventListener('click', generateMergedPdf);
    document.getElementById('btn-pdf-drive-confirm').addEventListener('click', confirmDrivePickerSelection);
    document.getElementById('btn-pdf-drive-back').addEventListener('click', () => {
      loadDrivePickerFolder(drivePickerParentId || '');
    });

    const compressInput = document.getElementById('pdf-compress-file-input');
    const compressDropzone = document.getElementById('pdf-compress-dropzone');
    if (compressInput) {
      compressInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
          selectLocalPdfForCompress(e.target.files[0]);
        }
        compressInput.value = '';
      });
    }
    if (compressDropzone) {
      compressDropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        compressDropzone.classList.add('dragover');
      });
      compressDropzone.addEventListener('dragleave', () => compressDropzone.classList.remove('dragover'));
      compressDropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        compressDropzone.classList.remove('dragover');
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
          selectLocalPdfForCompress(e.dataTransfer.files[0]);
        }
      });
    }
    document.getElementById('btn-pdf-compress-clear').addEventListener('click', () => {
      compressSourceItem = null;
      syncCompressSourceUi();
    });
    document.getElementById('btn-pdf-compress-run').addEventListener('click', () => runPdfCompression(false));
    document.getElementById('btn-pdf-compress-overwrite').addEventListener('click', () => runPdfCompression(true));

    const driveSearch = document.getElementById('pdf-drive-search-input');
    driveSearch.addEventListener('input', () => {
      clearTimeout(driveSearchTimer);
      driveSearchTimer = setTimeout(() => searchDriveForPicker(driveSearch.value), 350);
    });

    // Scan Dokumen events
    const scanNameInput = document.getElementById('pdf-scan-name');
    if (scanNameInput) {
      const now = new Date();
      const ymd =
        String(now.getFullYear()) +
        String(now.getMonth() + 1).padStart(2, '0') +
        String(now.getDate()).padStart(2, '0');
      scanNameInput.value = 'scan-berkala-' + ymd + '.pdf';
    }

    document.getElementById('btn-pdf-scan-camera').addEventListener('click', startScanCamera);
    document.getElementById('btn-pdf-scan-switch-cam').addEventListener('click', switchScanCamera);
    document.getElementById('btn-pdf-scan-snap').addEventListener('click', captureFromVideo);
    document.getElementById('btn-pdf-scan-close-cam').addEventListener('click', stopScanCamera);
    document.getElementById('btn-pdf-scan-clear').addEventListener('click', clearScanPages);
    document.getElementById('btn-pdf-scan-generate').addEventListener('click', generateScannedPdf);
    document.getElementById('btn-pdf-scan-to-merge').addEventListener('click', sendScannedPagesToMerge);

    const captureInput = document.getElementById('pdf-scan-capture-input');
    if (captureInput) {
      captureInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
          handleScanFiles(e.target.files);
        }
        captureInput.value = '';
      });
    }
    const galleryInput = document.getElementById('pdf-scan-gallery-input');
    if (galleryInput) {
      galleryInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
          handleScanFiles(e.target.files);
        }
        galleryInput.value = '';
      });
    }

    document.getElementById('btn-scan-view-crop').addEventListener('click', () => {
      if (!scanEditState) return;
      scanEditState.viewMode = 'crop';
      syncScanEditToolbarUi();
      renderScanEditCanvas();
    });
    document.getElementById('btn-scan-view-preview').addEventListener('click', () => {
      if (!scanEditState) return;
      scanEditState.viewMode = 'preview';
      syncScanEditToolbarUi();
      renderScanEditCanvas();
    });
    document.getElementById('btn-scan-rotate-left').addEventListener('click', () => rotateScanEdit(-90));
    document.getElementById('btn-scan-rotate-right').addEventListener('click', () => rotateScanEdit(90));
    document.getElementById('btn-scan-auto-corners').addEventListener('click', () => {
      if (!scanEditState) return;
      scanEditState.corners = detectDocumentCorners(scanEditState.srcCanvas);
      scanEditState.viewMode = 'crop';
      syncScanEditToolbarUi();
      renderScanEditCanvas();
    });
    document.getElementById('btn-scan-reset-corners').addEventListener('click', () => {
      if (!scanEditState) return;
      scanEditState.corners = fullScanCorners();
      scanEditState.viewMode = 'crop';
      syncScanEditToolbarUi();
      renderScanEditCanvas();
    });

    document.querySelectorAll('.pdf-scan-filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!scanEditState) return;
        scanEditState.filter = btn.getAttribute('data-scan-filter') || 'document';
        scanEditState.viewMode = 'preview';
        syncScanEditToolbarUi();
        renderScanEditCanvas();
      });
    });

    document.getElementById('btn-pdf-scan-edit-apply').addEventListener('click', applyScanEditAndSave);
    bindScanEditCanvasEvents();

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        stopScanCamera();
      }
    });

    renderQueue();
    renderScanPages();
  }

  window.BerKalaPdf = {
    bindEvents: bindEvents,
    stopScanCamera: stopScanCamera
  };
})(window);
