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
      excerpt.textContent = note.content || '';

      card.append(head, excerpt);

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

      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = 'mini-action';
      pinBtn.textContent = note.pinned ? 'Lepas' : 'Sematkan';
      pinBtn.addEventListener('click', () => togglePin(note));

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'mini-action';
      editBtn.textContent = 'Ubah';
      editBtn.addEventListener('click', () => openNoteModal(note));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'mini-action danger';
      delBtn.textContent = 'Hapus';
      delBtn.addEventListener('click', () => confirmDeleteNote(note));

      actions.append(pinBtn, editBtn, delBtn);
      foot.append(meta, actions);
      card.appendChild(foot);
      grid.appendChild(card);
    });

    showState('content');
  }

  async function loadNotes() {
    const isUnfiltered = !state.query && !state.activeLabel;
    let hasCache = false;

    if (isUnfiltered) {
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

    if (!hasCache) {
      showState('loading');
    }

    try {
      const data = await window.BerKalaApi.callApi('listNotes', {
        query: state.query,
        label: state.activeLabel
      });
      if (isUnfiltered) {
        try {
          localStorage.setItem(NOTES_CACHE_KEY, JSON.stringify(data));
        } catch (err) {
          // Abaikan quota penuh
        }
      }
      state.notes = data.notes || [];
      state.labels = data.labels || [];
      renderLabelFilterBar();
      renderNotesGrid();
    } catch (err) {
      if (!hasCache) {
        showState('error', err.message || 'Gagal memuat catatan dari Google Sheets.');
      }
    }
  }

  async function togglePin(note) {
    try {
      await window.BerKalaApi.callApi('updateNote', {
        id: note.id,
        pinned: !note.pinned
      });
      await loadNotes();
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal mengubah sematan.', true);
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
    btn.disabled = true;

    try {
      const payload = {
        title: title,
        content: content,
        labels: state.selectedNoteLabels,
        pinned: pinned
      };
      if (state.editingNote) {
        payload.id = state.editingNote.id;
        await window.BerKalaApi.callApi('updateNote', payload);
        window.BerKalaApp.showToast('Catatan berhasil diperbarui.');
      } else {
        await window.BerKalaApi.callApi('createNote', payload);
        window.BerKalaApp.showToast('Catatan baru berhasil disimpan.');
      }
      window.BerKalaApp.closeModal();
      await loadNotes();
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal menyimpan catatan.', true);
    } finally {
      btn.disabled = false;
    }
  }

  function confirmDeleteNote(note) {
    window.BerKalaApp.openConfirm(
      'Hapus catatan "' + (note.title || 'Tanpa Judul') + '" secara permanen?',
      async () => {
        await window.BerKalaApi.callApi('deleteNote', { id: note.id });
        window.BerKalaApp.showToast('Catatan berhasil dihapus.');
        await loadNotes();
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
        delBtn.disabled = true;
        try {
          await window.BerKalaApi.callApi('deleteLabel', { id: lbl.id });
          if (state.activeLabel.toLowerCase() === lbl.name.toLowerCase()) {
            state.activeLabel = '';
          }
          window.BerKalaApp.showToast('Label "' + lbl.name + '" dihapus.');
          await loadNotes();
          renderManageLabelsList();
        } catch (err) {
          window.BerKalaApp.showToast(err.message || 'Gagal menghapus label.', true);
          delBtn.disabled = false;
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
    btn.disabled = true;
    try {
      await window.BerKalaApi.callApi('createLabel', {
        name: name,
        color: state.selectedLabelColor
      });
      document.getElementById('new-label-name').value = '';
      window.BerKalaApp.showToast('Label "' + name + '" dibuat.');
      await loadNotes();
      renderManageLabelsList();
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal membuat label.', true);
    } finally {
      btn.disabled = false;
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
