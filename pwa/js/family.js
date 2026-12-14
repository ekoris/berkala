/**
 * BerKala - Pengelola Anggota Keluarga (Manajemen Keluarga)
 */
(function (window) {
  const FAMILY_CACHE_KEY = 'berkala_family_cache_v1';
  const state = {
    members: [],
    editingMember: null
  };

  function isCurrentUserAdmin() {
    const user = window.BerKalaAuth.getCurrentUser();
    return Boolean(user && user.role === 'admin');
  }

  function showState(mode, message) {
    document.getElementById('family-loading').hidden = mode !== 'loading';
    document.getElementById('family-error').hidden = mode !== 'error';
    document.getElementById('family-empty').hidden = mode !== 'empty';
    document.getElementById('family-list').hidden = mode !== 'content';

    if (mode === 'error' && message) {
      document.getElementById('family-error-msg').textContent = message;
    }
  }

  function renderMembers() {
    const list = document.getElementById('family-list');
    list.innerHTML = '';

    const admin = isCurrentUserAdmin();
    document.getElementById('btn-new-member').hidden = !admin;

    if (state.members.length === 0) {
      showState('empty');
      return;
    }

    const currentUser = window.BerKalaAuth.getCurrentUser() || {};

    state.members.forEach((m) => {
      const card = document.createElement('article');
      card.className = 'member-card';

      const head = document.createElement('div');
      head.className = 'member-head';

      const identity = document.createElement('div');
      identity.className = 'member-identity';

      const avatar = document.createElement('div');
      avatar.className = 'user-avatar';
      avatar.textContent = (m.name || 'BK').slice(0, 2).toUpperCase();

      const textWrap = document.createElement('div');
      const nameEl = document.createElement('h3');
      nameEl.className = 'member-name';
      const isSelf = currentUser.memberId && currentUser.memberId === m.id;
      nameEl.textContent = isSelf ? m.name + ' (Anda)' : m.name;

      const badges = document.createElement('div');
      badges.className = 'member-badges';

      const roleBadge = document.createElement('span');
      roleBadge.className = m.role === 'admin' ? 'role-badge admin' : 'role-badge';
      roleBadge.textContent = m.role === 'admin' ? 'Admin Keluarga' : 'Anggota';

      const statusPill = document.createElement('span');
      statusPill.className = m.status === 'inactive' ? 'status-pill inactive' : 'status-pill';
      statusPill.textContent = m.status === 'inactive' ? 'Nonaktif' : 'Aktif';

      badges.append(roleBadge, statusPill);
      textWrap.append(nameEl, badges);
      identity.append(avatar, textWrap);
      head.appendChild(identity);
      card.appendChild(head);

      if (admin) {
        const actions = document.createElement('div');
        actions.className = 'item-actions';

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'mini-action';
        editBtn.textContent = 'Ubah / Reset PIN';
        editBtn.addEventListener('click', () => openMemberModal(m));
        actions.appendChild(editBtn);

        if (!isSelf) {
          const toggleBtn = document.createElement('button');
          toggleBtn.type = 'button';
          toggleBtn.className = 'mini-action';
          toggleBtn.textContent = m.status === 'active' ? 'Nonaktifkan' : 'Aktifkan';
          toggleBtn.addEventListener('click', () => toggleMemberStatus(m));
          actions.appendChild(toggleBtn);

          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'mini-action danger';
          delBtn.textContent = 'Hapus';
          delBtn.addEventListener('click', () => confirmDeleteMember(m));
          actions.appendChild(delBtn);
        }

        card.appendChild(actions);
      }

      list.appendChild(card);
    });

    showState('content');
  }

  function saveMembersCache() {
    try {
      localStorage.setItem(FAMILY_CACHE_KEY, JSON.stringify({ members: state.members }));
    } catch (err) {
      // Abaikan quota penuh
    }
  }

  function upsertMemberLocal(saved) {
    if (!saved || !saved.id) return;
    const idx = state.members.findIndex((m) => m.id === saved.id);
    if (idx !== -1) {
      state.members[idx] = saved;
    } else {
      state.members.push(saved);
    }
    saveMembersCache();
    renderMembers();
  }

  async function loadMembers() {
    let hasCache = false;
    try {
      const cached = JSON.parse(localStorage.getItem(FAMILY_CACHE_KEY) || 'null');
      if (cached && Array.isArray(cached.members)) {
        state.members = cached.members;
        renderMembers();
        hasCache = true;
      }
    } catch (err) {
      // Abaikan cache korup
    }

    if (!hasCache) {
      showState('loading');
    }

    try {
      const data = await window.BerKalaApi.callApi('listMembers', {});
      try {
        localStorage.setItem(FAMILY_CACHE_KEY, JSON.stringify(data));
      } catch (err) {
        // Abaikan quota penuh
      }
      if (window.BerKalaSync) {
        window.BerKalaSync.markSynced();
      }
      state.members = data.members || [];
      renderMembers();
    } catch (err) {
      if (!hasCache) {
        showState('error', err.message || 'Gagal memuat daftar anggota keluarga.');
      }
    }
  }

  function openMemberModal(member) {
    state.editingMember = member || null;
    const isEdit = Boolean(member);

    document.getElementById('modal-member-title').textContent = isEdit
      ? 'Ubah Anggota Keluarga'
      : 'Tambah Anggota Keluarga';

    document.getElementById('member-name-input').value = isEdit ? member.name : '';
    document.getElementById('member-role-select').value = isEdit ? member.role : 'member';
    document.getElementById('member-pin-input').value = '';

    const pinInput = document.getElementById('member-pin-input');
    const pinLabel = document.getElementById('member-pin-label');
    const statusWrap = document.getElementById('member-status-wrap');
    const statusSelect = document.getElementById('member-status-select');

    if (isEdit) {
      pinInput.required = false;
      pinInput.placeholder = 'Kosongkan jika tidak ingin reset PIN';
      pinLabel.textContent = 'Reset PIN / Passcode (opsional, minimal 6 karakter)';
      statusWrap.hidden = false;
      statusSelect.value = member.status || 'active';
    } else {
      pinInput.required = true;
      pinInput.placeholder = 'Minimal 6 karakter';
      pinLabel.textContent = 'PIN / Passcode (minimal 6 karakter)';
      statusWrap.hidden = true;
    }

    window.BerKalaApp.openModal('modal-member');
    document.getElementById('member-name-input').focus();
  }

  async function submitMember(e) {
    e.preventDefault();
    const name = document.getElementById('member-name-input').value.trim();
    const role = document.getElementById('member-role-select').value;
    const pin = document.getElementById('member-pin-input').value.trim();
    const status = document.getElementById('member-status-select').value;

    if (!name) {
      window.BerKalaApp.showToast('Nama anggota wajib diisi.', true);
      return;
    }
    if (!state.editingMember && pin.length < 6) {
      window.BerKalaApp.showToast('PIN minimal 6 karakter.', true);
      return;
    }
    if (state.editingMember && pin && pin.length < 6) {
      window.BerKalaApp.showToast('PIN baru minimal 6 karakter.', true);
      return;
    }

    const btn = document.getElementById('btn-submit-member');
    window.BerKalaApp.setModalBusy(true);
    window.BerKalaApp.setButtonLoading(btn, true, 'Menyimpan...');

    try {
      let saved;
      if (state.editingMember) {
        const payload = {
          id: state.editingMember.id,
          name: name,
          role: role,
          status: status
        };
        if (pin) {
          payload.newPin = pin;
        }
        saved = await window.BerKalaApi.callApi('updateMember', payload);
        window.BerKalaApp.showToast('Data anggota keluarga diperbarui.');
      } else {
        saved = await window.BerKalaApi.callApi('createMember', {
          name: name,
          role: role,
          pin: pin
        });
        window.BerKalaApp.showToast('Anggota keluarga berhasil ditambahkan.');
      }
      upsertMemberLocal(saved);
      window.BerKalaApp.closeModal(true);
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal menyimpan data anggota.', true);
    } finally {
      window.BerKalaApp.setModalBusy(false);
      window.BerKalaApp.setButtonLoading(btn, false);
    }
  }

  async function toggleMemberStatus(member) {
    const nextStatus = member.status === 'active' ? 'inactive' : 'active';
    try {
      const saved = await window.BerKalaApi.callApi('updateMember', {
        id: member.id,
        status: nextStatus
      });
      window.BerKalaApp.showToast(
        nextStatus === 'active'
          ? member.name + ' diaktifkan kembali.'
          : member.name + ' dinonaktifkan.'
      );
      upsertMemberLocal(saved);
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal mengubah status.', true);
    }
  }

  function confirmDeleteMember(member) {
    window.BerKalaApp.openConfirm(
      'Hapus anggota "' + member.name + '" dari BerKala? Sesi login miliknya akan langsung dicabut.',
      async () => {
        await window.BerKalaApi.callApi('deleteMember', { id: member.id });
        window.BerKalaApp.showToast('Anggota keluarga dihapus.');
        state.members = state.members.filter((m) => m.id !== member.id);
        saveMembersCache();
        renderMembers();
      }
    );
  }

  function bindEvents() {
    document.getElementById('btn-family-retry').addEventListener('click', loadMembers);
    document.getElementById('btn-new-member').addEventListener('click', () => openMemberModal(null));
    document.getElementById('form-member').addEventListener('submit', submitMember);
  }

  window.BerKalaFamily = {
    bindEvents: bindEvents,
    loadInitial: loadMembers
  };
})(window);
