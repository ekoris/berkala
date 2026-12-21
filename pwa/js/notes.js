/**
 * BerKala - Pengelola Catatan & Label Keluarga (Google Sheets)
 */
(function (window) {
  const LABEL_COLORS = ['#1E4D3B', '#B8502D', '#2B6CB0', '#744210', '#553C9A', '#0F766E'];
  const NOTES_CACHE_KEY = 'berkala_notes_cache_v1';

  const state = {
    notes: [],
    labels: [],
    query: '',
    activeLabel: '',
    editingNote: null,
    detailNote: null,
    selectedNoteLabels: [],
    selectedLabelColor: LABEL_COLORS[0]
  };

  let searchTimer = null;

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

  function showState(mode, message) {
    document.getElementById('notes-loading').hidden = mode !== 'loading';
    document.getElementById('notes-error').hidden = mode !== 'error';
    document.getElementById('notes-empty').hidden = mode !== 'empty';
    document.getElementById('notes-grid').hidden = mode !== 'content';

    if (mode === 'error' && message) {
      document.getElementById('notes-error-msg').textContent = message;
    }
    if (mode === 'empty' && message) {
      document.getElementById('notes-empty-msg').textContent = message;
    }
  }

  function getLabelColor(name) {
    const found = state.labels.find(
      (l) => l.name.toLowerCase() === String(name).toLowerCase()
    );
    return found ? found.color : '#1E4D3B';
  }

  function renderLabelFilterBar() {
    const bar = document.getElementById('notes-label-bar');
    bar.innerHTML = '';

    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = state.activeLabel === '' ? 'label-chip active' : 'label-chip';
    allBtn.textContent = 'Semua';
    allBtn.addEventListener('click', () => {
      state.activeLabel = '';
      loadNotes();
    });
    bar.appendChild(allBtn);

    state.labels.forEach((lbl) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isActive = state.activeLabel.toLowerCase() === lbl.name.toLowerCase();
      btn.className = isActive ? 'label-chip active' : 'label-chip';

      const dot = document.createElement('span');
      dot.className = 'label-dot';
      dot.style.background = lbl.color || '#1E4D3B';

      const text = document.createElement('span');
      text.textContent = lbl.name;

      btn.append(dot, text);
      btn.addEventListener('click', () => {
        state.activeLabel = isActive ? '' : lbl.name;
        loadNotes();
      });
      bar.appendChild(btn);
    });
  }

  function createNoteIconBtn(title, svgPath, extraClass, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = extraClass ? 'note-icon-btn ' + extraClass : 'note-icon-btn';
    btn.setAttribute('aria-label', title);
    btn.title = title;
    btn.innerHTML =
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      svgPath +
      '</svg>';
    btn.addEventListener('click', onClick);
    return btn;
  }

  function copyCodeSnippet(text) {
    const clean = String(text || '');
    if (!clean) return;
    navigator.clipboard
      .writeText(clean)
      .then(() => {
        const preview = clean.length > 28 ? clean.slice(0, 28) + '...' : clean;
        window.BerKalaApp.showToast('Disalin: ' + preview);
      })
      .catch(() => {
        window.BerKalaApp.showToast('Gagal menyalin kode.', true);
      });
  }

  function renderFormattedNoteText(container, rawText) {
    container.innerHTML = '';
    const text = String(rawText || '');
    if (!text) return;

    const pattern = /```([\s\S]*?)```|`([^`\n]+)`/g;
    let lastIndex = 0;
    let match;

    while ((match = pattern.exec(text)) !== null) {
      if (match.index > lastIndex) {
        container.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
      }

      const isBlock = match[1] !== undefined;
      const codeVal = (isBlock ? match[1] : match[2]).replace(/^\n+|\n+$/g, '');
      const codeEl = document.createElement('code');
      codeEl.className = isBlock ? 'note-inline-code note-code-block' : 'note-inline-code';
      codeEl.textContent = codeVal;
      codeEl.setAttribute('title', 'Ketuk untuk menyalin');
      codeEl.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        copyCodeSnippet(codeVal);
      });
      container.appendChild(codeEl);

      lastIndex = pattern.lastIndex;
    }

    if (lastIndex < text.length) {
      container.appendChild(document.createTextNode(text.slice(lastIndex)));
    }
  }

  function setDetailEditMode(isEditing) {
    const previewEl = document.getElementById('note-detail-preview');
    const textareaEl = document.getElementById('note-detail-content');
    const toggleBtn = document.getElementById('btn-note-detail-toggle-edit');
    const saveBtn = document.getElementById('btn-note-detail-save');

    if (previewEl) previewEl.hidden = isEditing;
    if (textareaEl) textareaEl.hidden = !isEditing;
    if (saveBtn) saveBtn.hidden = !isEditing;
    if (toggleBtn) toggleBtn.textContent = isEditing ? 'Pratinjau' : 'Edit Teks';

    if (isEditing && textareaEl) {
      textareaEl.focus();
    } else if (!isEditing && previewEl && textareaEl) {
      renderFormattedNoteText(previewEl, textareaEl.value);
    }
  }

  function openNoteDetailModal(note) {
    state.detailNote = note;
    document.getElementById('note-detail-title').textContent = note.title || '(Tanpa Judul)';
    const detailPreviewEl = document.getElementById('note-detail-preview');
    const detailContentEl = document.getElementById('note-detail-content');
    detailContentEl.value = note.content || '';
    detailContentEl.placeholder = 'Tulis atau edit catatan di sini...';
    if (detailPreviewEl) {
      if (note.content) {
        renderFormattedNoteText(detailPreviewEl, note.content);
      } else {
        detailPreviewEl.textContent = '(Catatan kosong)';
      }
    }
    const copyBtn = document.getElementById('btn-note-detail-copy');
    if (copyBtn) copyBtn.textContent = 'Salin Semua';
    const saveBtn = document.getElementById('btn-note-detail-save');
    if (saveBtn) saveBtn.disabled = true;
    setDetailEditMode(false);

    const labelsEl = document.getElementById('note-detail-labels');
    labelsEl.innerHTML = '';
    if (note.labels && note.labels.length > 0) {
      labelsEl.hidden = false;
      note.labels.forEach((lblName) => {
        const pill = document.createElement('span');
        pill.className = 'note-label-pill';

        const dot = document.createElement('span');
        dot.className = 'label-dot';
        dot.style.background = getLabelColor(lblName);

        const txt = document.createElement('span');
        txt.textContent = lblName;

        pill.append(dot, txt);
        labelsEl.appendChild(pill);
      });
    } else {
      labelsEl.hidden = true;
    }

    const metaParts = [];
    if (note.updatedAt) metaParts.push('Diperbarui: ' + formatDate(note.updatedAt));
    if (note.updatedBy) metaParts.push('Oleh: ' + note.updatedBy);
    document.getElementById('note-detail-meta').textContent = metaParts.join(' | ');

    window.BerKalaApp.openModal('modal-note-detail');
  }

  function renderNotesGrid() {
    const grid = document.getElementById('notes-grid');
    grid.innerHTML = '';

    if (state.notes.length === 0) {
      const filtered = Boolean(state.query || state.activeLabel);
      showState(
        'empty',
        filtered
          ? 'Tidak ada catatan yang cocok dengan filter atau pencarian.'
          : 'Belum ada catatan keluarga. Buat catatan pertama Anda sekarang.'
      );
      return;
    }

    state.notes.forEach((note) => {
      const card = document.createElement('article');
      card.className = note.pinned ? 'note-card pinned' : 'note-card';

      const bodyBtn = document.createElement('div');
      bodyBtn.className = 'note-card-body-btn';
      bodyBtn.setAttribute('role', 'button');
      bodyBtn.setAttribute('tabindex', '0');
      bodyBtn.addEventListener('click', () => openNoteDetailModal(note));
      bodyBtn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openNoteDetailModal(note);
        }
      });

      const head = document.createElement('div');
      head.className = 'note-card-head';

      const title = document.createElement('h3');
      title.className = 'note-title';
      title.textContent = note.title || '(Tanpa Judul)';
      head.appendChild(title);

      if (note.pinned) {
        const pin = document.createElement('span');
        pin.className = 'pin-tag';
        pin.textContent = 'Disematkan';
        head.appendChild(pin);
      }

      const excerpt = document.createElement('p');
      excerpt.className = 'note-excerpt';
      renderFormattedNoteText(excerpt, note.content || '');

      bodyBtn.append(head, excerpt);
      card.appendChild(bodyBtn);

      if (note.labels && note.labels.length > 0) {
        const labelsWrap = document.createElement('div');
        labelsWrap.className = 'note-labels';
        note.labels.forEach((lblName) => {
          const pill = document.createElement('span');
          pill.className = 'note-label-pill';

          const dot = document.createElement('span');
          dot.className = 'label-dot';
          dot.style.background = getLabelColor(lblName);

          const txt = document.createElement('span');
          txt.textContent = lblName;

          pill.append(dot, txt);
          labelsWrap.appendChild(pill);
        });
        card.appendChild(labelsWrap);
      }

      const foot = document.createElement('div');
      foot.className = 'note-card-foot';

      const meta = document.createElement('span');
      meta.textContent = formatDate(note.updatedAt);

      const actions = document.createElement('div');
      actions.className = 'item-actions';

      const detailBtn = createNoteIconBtn(
        'Detail Catatan',
        '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
        '',
        () => openNoteDetailModal(note)
      );

      const pinBtn = createNoteIconBtn(
        note.pinned ? 'Lepas Sematan' : 'Sematkan Catatan',
        '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
        note.pinned ? 'active-pin' : '',
        () => togglePin(note, pinBtn)
      );

      const editBtn = createNoteIconBtn(
        'Ubah Catatan',
        '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>',
        '',
        () => openNoteModal(note)
      );

      const delBtn = createNoteIconBtn(
        'Hapus Catatan',
        '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
        'danger',
        () => confirmDeleteNote(note)
      );

      actions.append(detailBtn, pinBtn, editBtn, delBtn);
      foot.append(meta, actions);
      card.appendChild(foot);
      grid.appendChild(card);
    });

    showState('content');
  }

  async function loadNotes(options) {
    const opts = options || {};
    const skipCache = Boolean(opts.skipCache);
    const isUnfiltered = !state.query && !state.activeLabel;
    let hasCache = false;

    if (isUnfiltered && !skipCache) {
      try {
        const cached = JSON.parse(localStorage.getItem(NOTES_CACHE_KEY) || 'null');
        if (cached && Array.isArray(cached.notes)) {
          state.notes = cached.notes;
          state.labels = cached.labels || [];
          renderLabelFilterBar();
          renderNotesGrid();
          hasCache = true;
        }
      } catch (err) {
        // Abaikan cache korup
      }
    }

    if (!hasCache && !skipCache) {
      showState('loading');
    }

    try {
      const data = await window.BerKalaApi.callApi('listNotes', {
        query: state.query,
        label: state.activeLabel
      });
      if (isUnfiltered) {
        saveNotesCache();
      }
      if (window.BerKalaSync) {
        window.BerKalaSync.markSynced();
      }
      state.notes = data.notes || [];
      state.labels = data.labels || [];
      renderLabelFilterBar();
      renderNotesGrid();
    } catch (err) {
      if (!hasCache && !skipCache) {
        showState('error', err.message || 'Gagal memuat catatan dari Google Sheets.');
      } else if (!err || !err.isNetworkError) {
        window.BerKalaApp.showToast(err.message || 'Gagal menyegarkan catatan.', true);
      }
    }
  }

  function sortNotesLocal() {
    state.notes.sort((a, b) => {
      const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
      if (pinDiff !== 0) return pinDiff;
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    });
  }

  function upsertNoteLocal(saved) {
    if (!saved || !saved.id) return;
    const idx = state.notes.findIndex((n) => n.id === saved.id);
    if (idx !== -1) {
      state.notes[idx] = saved;
    } else {
      state.notes.push(saved);
    }
    sortNotesLocal();
    saveNotesCache();
    renderNotesGrid();
  }

  function saveNotesCache() {
    try {
      localStorage.setItem(
        NOTES_CACHE_KEY,
        JSON.stringify({ notes: state.notes, labels: state.labels })
      );
    } catch (err) {
      // Abaikan quota penuh
    }
  }

  async function togglePin(note, btn) {
    if (btn && btn.disabled) return;
    window.BerKalaApp.setButtonLoading(btn, true);
    const nextPinned = !note.pinned;
    try {
      const saved = await window.BerKalaApi.callApi('updateNote', {
        id: note.id,
        pinned: nextPinned
      });
      upsertNoteLocal(saved);
    } catch (err) {
      if (err && err.isNetworkError && window.BerKalaSync) {
        note.pinned = nextPinned;
        note.updatedAt = new Date().toISOString();
        window.BerKalaSync.enqueue('updateNote', { id: note.id, pinned: nextPinned });
        saveNotesCache();
        renderNotesGrid();
        window.BerKalaApp.showToast('Sematan disimpan offline (akan sinkron saat online).');
      } else {
        window.BerKalaApp.showToast(err.message || 'Gagal mengubah sematan.', true);
      }
    } finally {
      if (!btn || btn.isConnected) {
        window.BerKalaApp.setButtonLoading(btn, false);
      }
    }
  }

  /* ---- Modal Buat / Edit Catatan ---- */
  function renderNoteLabelPicker() {
    const picker = document.getElementById('note-labels-picker');
    picker.innerHTML = '';

    const allNames = state.labels.map((l) => l.name);
    state.selectedNoteLabels.forEach((sel) => {
      if (!allNames.some((n) => n.toLowerCase() === sel.toLowerCase())) {
        allNames.push(sel);
      }
    });

    if (allNames.length === 0) {
      const empty = document.createElement('span');
      empty.className = 'muted-note';
      empty.textContent = 'Belum ada label. Tambahkan di bawah.';
      picker.appendChild(empty);
      return;
    }

    allNames.forEach((name) => {
      const isSelected = state.selectedNoteLabels.some(
        (s) => s.toLowerCase() === name.toLowerCase()
      );
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = isSelected ? 'picker-chip selected' : 'picker-chip';
      btn.textContent = name;
      btn.addEventListener('click', () => {
        if (isSelected) {
          state.selectedNoteLabels = state.selectedNoteLabels.filter(
            (s) => s.toLowerCase() !== name.toLowerCase()
          );
        } else {
          state.selectedNoteLabels.push(name);
        }
        renderNoteLabelPicker();
      });
      picker.appendChild(btn);
    });
  }

  function openNoteModal(note) {
    state.editingNote = note || null;
    state.selectedNoteLabels = note && Array.isArray(note.labels) ? note.labels.slice() : [];

    document.getElementById('modal-note-title').textContent = note
      ? 'Ubah Catatan'
      : 'Catatan Baru';
    document.getElementById('note-title-input').value = note ? note.title : '';
    document.getElementById('note-content-input').value = note ? note.content : '';
    document.getElementById('note-pinned-input').checked = note ? Boolean(note.pinned) : false;
    document.getElementById('note-inline-label-input').value = '';

    renderNoteLabelPicker();
    window.BerKalaApp.openModal('modal-note');
    document.getElementById('note-title-input').focus();
  }

  function addInlineLabelToNote() {
    const input = document.getElementById('note-inline-label-input');
    const clean = input.value.trim();
    if (!clean) return;
    if (!state.selectedNoteLabels.some((s) => s.toLowerCase() === clean.toLowerCase())) {
      state.selectedNoteLabels.push(clean);
    }
    input.value = '';
    renderNoteLabelPicker();
  }

  async function submitNote(e) {
    e.preventDefault();
    const title = document.getElementById('note-title-input').value.trim();
    const content = document.getElementById('note-content-input').value.trim();
    const pinned = document.getElementById('note-pinned-input').checked;

    if (!title && !content) {
      window.BerKalaApp.showToast('Judul atau isi catatan wajib diisi.', true);
      return;
    }

    const btn = document.getElementById('btn-submit-note');
    window.BerKalaApp.setModalBusy(true);
    window.BerKalaApp.setButtonLoading(btn, true, 'Menyimpan...');

    const payload = {
      title: title,
      content: content,
      labels: state.selectedNoteLabels,
      pinned: pinned
    };

    try {
      let saved;
      if (state.editingNote) {
        payload.id = state.editingNote.id;
        saved = await window.BerKalaApi.callApi('updateNote', payload);
        window.BerKalaApp.showToast('Catatan berhasil diperbarui.');
      } else {
        saved = await window.BerKalaApi.callApi('createNote', payload);
        window.BerKalaApp.showToast('Catatan baru berhasil disimpan.');
      }
      upsertNoteLocal(saved);
      window.BerKalaApp.closeModal(true);
    } catch (err) {
      if (err && err.isNetworkError && window.BerKalaSync) {
        const now = new Date().toISOString();
        if (state.editingNote) {
          Object.assign(state.editingNote, {
            title: title,
            content: content,
            labels: state.selectedNoteLabels.slice(),
            pinned: pinned,
            updatedAt: now
          });
          window.BerKalaSync.enqueue('updateNote', payload);
          window.BerKalaApp.showToast('Perubahan catatan disimpan offline.');
        } else {
          const tempId = 'local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
          const user = window.BerKalaAuth.getCurrentUser() || {};
          state.notes.unshift({
            id: tempId,
            title: title,
            content: content,
            labels: state.selectedNoteLabels.slice(),
            pinned: pinned,
            createdAt: now,
            updatedAt: now,
            createdBy: user.name || 'Anda',
            updatedBy: user.name || 'Anda'
          });
          window.BerKalaSync.enqueue('createNote', payload, tempId);
          window.BerKalaApp.showToast('Catatan disimpan offline (akan sinkron saat online).');
        }
        saveNotesCache();
        renderNotesGrid();
        window.BerKalaApp.closeModal(true);
      } else {
        window.BerKalaApp.showToast(err.message || 'Gagal menyimpan catatan.', true);
      }
    } finally {
      window.BerKalaApp.setModalBusy(false);
      window.BerKalaApp.setButtonLoading(btn, false);
    }
  }

  function confirmDeleteNote(note) {
    window.BerKalaApp.openConfirm(
      'Hapus catatan "' + (note.title || 'Tanpa Judul') + '" secara permanen?',
      async () => {
        try {
          await window.BerKalaApi.callApi('deleteNote', { id: note.id });
          window.BerKalaApp.showToast('Catatan berhasil dihapus.');
          state.notes = state.notes.filter((n) => n.id !== note.id);
          saveNotesCache();
          renderNotesGrid();
        } catch (err) {
          if (err && err.isNetworkError && window.BerKalaSync) {
            state.notes = state.notes.filter((n) => n.id !== note.id);
            window.BerKalaSync.enqueue('deleteNote', { id: note.id });
            saveNotesCache();
            renderNotesGrid();
            window.BerKalaApp.showToast('Penghapusan catatan disimpan ke antrean offline.');
          } else {
            throw err;
          }
        }
      }
    );
  }

  /* ---- Modal Kelola Label ---- */
  function renderLabelSwatches() {
    const wrap = document.getElementById('label-color-swatches');
    wrap.innerHTML = '';
    LABEL_COLORS.forEach((hex) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = hex === state.selectedLabelColor ? 'swatch-btn selected' : 'swatch-btn';
      btn.style.background = hex;
      btn.setAttribute('aria-label', 'Pilih warna ' + hex);
      btn.addEventListener('click', () => {
        state.selectedLabelColor = hex;
        renderLabelSwatches();
      });
      wrap.appendChild(btn);
    });
  }

  function renderManageLabelsList() {
    const list = document.getElementById('labels-manage-list');
    list.innerHTML = '';
    if (state.labels.length === 0) {
      const p = document.createElement('p');
      p.className = 'muted-note';
      p.textContent = 'Belum ada label tersimpan.';
      list.appendChild(p);
      return;
    }

    state.labels.forEach((lbl) => {
      const row = document.createElement('div');
      row.className = 'label-manage-row';

      const left = document.createElement('div');
      left.style.display = 'flex';
      left.style.alignItems = 'center';
      left.style.gap = '8px';

      const dot = document.createElement('span');
      dot.className = 'label-dot';
      dot.style.background = lbl.color || '#1E4D3B';

      const name = document.createElement('strong');
      name.textContent = lbl.name;

      left.append(dot, name);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'mini-action danger';
      delBtn.textContent = 'Hapus';
      delBtn.addEventListener('click', async () => {
        window.BerKalaApp.setModalBusy(true);
        window.BerKalaApp.setButtonLoading(delBtn, true, 'Menghapus...');
        try {
          await window.BerKalaApi.callApi('deleteLabel', { id: lbl.id });
          if (state.activeLabel.toLowerCase() === lbl.name.toLowerCase()) {
            state.activeLabel = '';
          }
          window.BerKalaApp.showToast('Label "' + lbl.name + '" dihapus.');
          await loadNotes({ skipCache: true });
          renderManageLabelsList();
        } catch (err) {
          window.BerKalaApp.showToast(err.message || 'Gagal menghapus label.', true);
        } finally {
          window.BerKalaApp.setModalBusy(false);
          if (delBtn.isConnected) {
            window.BerKalaApp.setButtonLoading(delBtn, false);
          }
        }
      });

      row.append(left, delBtn);
      list.appendChild(row);
    });
  }

  function openManageLabelsModal() {
    document.getElementById('form-create-label').reset();
    renderLabelSwatches();
    renderManageLabelsList();
    window.BerKalaApp.openModal('modal-labels');
  }

  async function submitCreateLabel(e) {
    e.preventDefault();
    const name = document.getElementById('new-label-name').value.trim();
    if (!name) return;

    const btn = document.getElementById('btn-submit-label');
    window.BerKalaApp.setModalBusy(true);
    window.BerKalaApp.setButtonLoading(btn, true, 'Menyimpan...');
    try {
      await window.BerKalaApi.callApi('createLabel', {
        name: name,
        color: state.selectedLabelColor
      });
      document.getElementById('new-label-name').value = '';
      window.BerKalaApp.showToast('Label "' + name + '" dibuat.');
      await loadNotes({ skipCache: true });
      renderManageLabelsList();
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal membuat label.', true);
    } finally {
      window.BerKalaApp.setModalBusy(false);
      window.BerKalaApp.setButtonLoading(btn, false);
    }
  }

  function bindEvents() {
    document.getElementById('btn-notes-retry').addEventListener('click', loadNotes);
    document.getElementById('btn-new-note').addEventListener('click', () => openNoteModal(null));
    document.getElementById('btn-empty-note').addEventListener('click', () => openNoteModal(null));
    document.getElementById('btn-manage-labels').addEventListener('click', openManageLabelsModal);

    document.getElementById('btn-note-inline-label').addEventListener('click', addInlineLabelToNote);
    document.getElementById('form-note').addEventListener('submit', submitNote);
    document.getElementById('form-create-label').addEventListener('submit', submitCreateLabel);

    document.getElementById('btn-note-detail-edit').addEventListener('click', () => {
      if (!state.detailNote) return;
      const target = state.detailNote;
      window.BerKalaApp.closeModal();
      openNoteModal(target);
    });

    const detailPreviewEl = document.getElementById('note-detail-preview');
    const detailContentEl = document.getElementById('note-detail-content');
    const detailToggleEditBtn = document.getElementById('btn-note-detail-toggle-edit');
    const detailCopyBtn = document.getElementById('btn-note-detail-copy');
    const detailSaveBtn = document.getElementById('btn-note-detail-save');
    let cachedDetailSelection = '';

    if (detailToggleEditBtn) {
      detailToggleEditBtn.addEventListener('click', () => {
        const isCurrentlyEditing = detailContentEl && !detailContentEl.hidden;
        setDetailEditMode(!isCurrentlyEditing);
      });
    }

    function getDetailSelectedText() {
      if (detailContentEl && !detailContentEl.hidden) {
        const start = detailContentEl.selectionStart;
        const end = detailContentEl.selectionEnd;
        if (typeof start === 'number' && typeof end === 'number' && end > start) {
          return detailContentEl.value.slice(start, end);
        }
      }
      const sel = window.getSelection ? window.getSelection().toString() : '';
      return sel || '';
    }

    function syncDetailCopyLabel() {
      const sel = getDetailSelectedText();
      if (sel) {
        cachedDetailSelection = sel;
      } else if (document.activeElement === detailContentEl) {
        cachedDetailSelection = '';
      }
      if (detailCopyBtn) {
        detailCopyBtn.textContent = (sel || cachedDetailSelection) ? 'Salin Pilihan' : 'Salin Semua';
      }
    }

    [detailPreviewEl, detailContentEl].forEach((el) => {
      if (!el) return;
      ['select', 'mouseup', 'touchend', 'keyup'].forEach((evt) => {
        el.addEventListener(evt, syncDetailCopyLabel);
      });
    });

    if (detailContentEl) {
      detailContentEl.addEventListener('input', () => {
        if (detailSaveBtn && state.detailNote) {
          detailSaveBtn.disabled = detailContentEl.value === (state.detailNote.content || '');
        }
        syncDetailCopyLabel();
      });
    }

    if (detailCopyBtn) {
      detailCopyBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
      });
      detailCopyBtn.addEventListener('click', async () => {
        if (!state.detailNote) return;
        const selected = getDetailSelectedText() || cachedDetailSelection;
        const text = selected || detailContentEl.value || state.detailNote.title || '';
        try {
          await navigator.clipboard.writeText(text);
          window.BerKalaApp.showToast(
            selected ? 'Teks pilihan disalin.' : 'Semua teks catatan disalin.'
          );
        } catch (err) {
          window.BerKalaApp.showToast('Gagal menyalin teks.', true);
        }
      });
    }

    if (detailSaveBtn) {
      detailSaveBtn.addEventListener('click', async () => {
        if (!state.detailNote || !detailContentEl) return;
        const newContent = detailContentEl.value;
        const note = state.detailNote;
        const payload = {
          id: note.id,
          title: note.title || '',
          content: newContent,
          labels: Array.isArray(note.labels) ? note.labels : [],
          pinned: Boolean(note.pinned)
        };
        window.BerKalaApp.setButtonLoading(detailSaveBtn, true, 'Menyimpan...');
        try {
          const saved = await window.BerKalaApi.callApi('updateNote', payload);
          upsertNoteLocal(saved);
          state.detailNote = saved;
          detailSaveBtn.disabled = true;
          setDetailEditMode(false);
          window.BerKalaApp.showToast('Catatan berhasil disimpan.');
        } catch (err) {
          if (err && err.isNetworkError && window.BerKalaSync) {
            const now = new Date().toISOString();
            note.content = newContent;
            note.updatedAt = now;
            window.BerKalaSync.enqueue('updateNote', payload);
            saveNotesCache();
            renderNotesGrid();
            detailSaveBtn.disabled = true;
            window.BerKalaApp.showToast('Perubahan catatan disimpan offline.');
          } else {
            window.BerKalaApp.showToast(err.message || 'Gagal menyimpan catatan.', true);
          }
        } finally {
          window.BerKalaApp.setButtonLoading(detailSaveBtn, false);
        }
      });
    }

    const contentInput = document.getElementById('note-content-input');
    document.querySelectorAll('[data-note-tool]').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
      });
      btn.addEventListener('click', async () => {
        if (!contentInput) return;
        const tool = btn.getAttribute('data-note-tool');
        const start = contentInput.selectionStart || 0;
        const end = contentInput.selectionEnd || 0;
        const val = contentInput.value || '';
        const selected = val.slice(start, end);

        if (tool === 'copy') {
          const toCopy = selected || val;
          if (!toCopy) return;
          try {
            await navigator.clipboard.writeText(toCopy);
            window.BerKalaApp.showToast(
              selected ? 'Teks pilihan disalin.' : 'Semua isi catatan disalin.'
            );
          } catch (err) {
            window.BerKalaApp.showToast('Gagal menyalin teks.', true);
          }
          return;
        }

        let insert = '';
        if (tool === 'list') {
          insert = selected
            ? selected.split('\n').map((l) => (l.startsWith('- ') ? l : '- ' + l)).join('\n')
            : '- ';
        } else if (tool === 'check') {
          insert = selected
            ? selected.split('\n').map((l) => (l.startsWith('[ ] ') ? l : '[ ] ' + l)).join('\n')
            : '[ ] ';
        } else if (tool === 'code') {
          if (selected.includes('\n')) {
            insert = '```\n' + selected + '\n```';
          } else {
            insert = '`' + (selected || 'kode') + '`';
          }
        }

        contentInput.value = val.slice(0, start) + insert + val.slice(end);
        contentInput.focus();
        const cursor = start + insert.length;
        contentInput.setSelectionRange(cursor, cursor);
      });
    });

    const searchInput = document.getElementById('notes-search-input');
    const searchClear = document.getElementById('notes-search-clear');
    searchInput.addEventListener('input', () => {
      const val = searchInput.value.trim();
      searchClear.hidden = val.length === 0;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.query = val;
        loadNotes();
      }, 350);
    });
    searchClear.addEventListener('click', () => {
      searchInput.value = '';
      searchClear.hidden = true;
      state.query = '';
      loadNotes();
    });
  }

  window.BerKalaNotes = {
    bindEvents: bindEvents,
    loadInitial: loadNotes
  };
})(window);
