/**
 * BerKala - Brankas Akun Keluarga & Pribadi (Terenkripsi AES-GCM Client-Side)
 */
(function (window) {
  const ACCOUNTS_CACHE_KEY = 'berkala_accounts_cache_v1';
  const CATEGORIES = ['Website', 'SSH & Server', 'Lainnya'];
  const AUTO_LOCK_MS = 5 * 60 * 1000;

  const state = {
    accounts: [],
    query: '',
    activeCategory: '',
    activeTag: '',
    collapsedGroups: new Set(),
    editingAccount: null,
    vaultPassphrase: '',
    unlocked: false,
    loadedOnce: false
  };

  let searchTimer = null;
  let autoLockTimer = null;

  /* ---- Web Crypto (AES-GCM + PBKDF2) ---- */
  function bytesToBase64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  async function deriveAesKey(passphrase, saltBytes) {
    const enc = new TextEncoder();
    const keyMaterial = await window.crypto.subtle.importKey(
      'raw',
      enc.encode(passphrase),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );
    return window.crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: saltBytes,
        iterations: 120000,
        hash: 'SHA-256'
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function encryptSecret(plainText, passphrase) {
    const text = String(plainText || '');
    if (!text) return '';
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error('Browser tidak mendukung enkripsi Web Crypto.');
    }
    const salt = window.crypto.getRandomValues(new Uint8Array(16));
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesKey(passphrase, salt);
    const enc = new TextEncoder();
    const cipherBuf = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv },
      key,
      enc.encode(text)
    );
    return JSON.stringify({
      v: 1,
      s: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      ct: bytesToBase64(new Uint8Array(cipherBuf))
    });
  }

  async function decryptSecret(secretEnc, passphrase) {
    const raw = String(secretEnc || '').trim();
    if (!raw) return '';
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error('Browser tidak mendukung enkripsi Web Crypto.');
    }
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch (err) {
      throw new Error('Format data terenkripsi tidak valid.');
    }
    if (!payload || !payload.s || !payload.iv || !payload.ct) {
      throw new Error('Data terenkripsi tidak lengkap.');
    }
    const salt = base64ToBytes(payload.s);
    const iv = base64ToBytes(payload.iv);
    const ct = base64ToBytes(payload.ct);
    const key = await deriveAesKey(passphrase, salt);
    const plainBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv },
      key,
      ct
    );
    return new TextDecoder().decode(plainBuf);
  }

  function generateRandomPassword(length) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*?';
    const len = length || 16;
    const random = window.crypto.getRandomValues(new Uint32Array(len));
    let out = '';
    for (let i = 0; i < len; i++) {
      out += chars[random[i] % chars.length];
    }
    return out;
  }

  /* ---- Auto-Lock & UI State ---- */
  function touchAutoLock() {
    if (autoLockTimer) clearTimeout(autoLockTimer);
    if (!state.unlocked) return;
    autoLockTimer = setTimeout(() => {
      lockVault(true);
    }, AUTO_LOCK_MS);
  }

  function lockVault(isTimeout) {
    state.vaultPassphrase = '';
    state.unlocked = false;
    if (autoLockTimer) {
      clearTimeout(autoLockTimer);
      autoLockTimer = null;
    }
    const pinInput = document.getElementById('accounts-vault-pin');
    if (pinInput) pinInput.value = '';
    renderVaultView();
    if (isTimeout) {
      window.BerKalaApp.showToast('Brankas Akun terkunci otomatis karena tidak aktif.');
    }
  }

  function showState(mode, message) {
    document.getElementById('accounts-loading').hidden = mode !== 'loading';
    document.getElementById('accounts-error').hidden = mode !== 'error';
    document.getElementById('accounts-empty').hidden = mode !== 'empty';
    document.getElementById('accounts-grid').hidden = mode !== 'content';

    if (mode === 'error' && message) {
      document.getElementById('accounts-error-msg').textContent = message;
    }
    if (mode === 'empty' && message) {
      document.getElementById('accounts-empty-msg').textContent = message;
    }
  }

  function renderVaultView() {
    const lockGate = document.getElementById('accounts-lock-gate');
    const vaultBody = document.getElementById('accounts-vault-body');
    if (!lockGate || !vaultBody) return;

    lockGate.hidden = state.unlocked;
    vaultBody.hidden = !state.unlocked;
  }

  function normalizeCategory(cat) {
    const val = String(cat || '').trim();
    return CATEGORIES.indexOf(val) !== -1 ? val : 'Lainnya';
  }

  function normalizeTag(raw) {
    const first = String(raw || '').split(',')[0].trim();
    return first.replace(/^#+/, '').trim();
  }

  function getAvailableTags() {
    const seen = new Map();
    (state.accounts || []).forEach((acc) => {
      const t = normalizeTag(acc.tag);
      if (!t) return;
      const key = t.toLowerCase();
      if (!seen.has(key)) {
        seen.set(key, t);
      }
    });
    return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
  }

  function renderTagFilterBar() {
    const bar = document.getElementById('accounts-tag-bar');
    if (!bar) return;
    bar.innerHTML = '';

    const tags = getAvailableTags();
    if (tags.length === 0 && !state.activeTag) {
      bar.hidden = true;
      return;
    }

    bar.hidden = false;

    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = state.activeTag === '' ? 'label-chip active' : 'label-chip';
    allBtn.textContent = 'Semua Tag';
    allBtn.addEventListener('click', () => {
      state.activeTag = '';
      renderTagFilterBar();
      renderAccountsList();
    });
    bar.appendChild(allBtn);

    tags.forEach((tagName) => {
      const isActive = state.activeTag.toLowerCase() === tagName.toLowerCase();
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = isActive ? 'label-chip active' : 'label-chip';
      btn.textContent = '#' + tagName;
      btn.addEventListener('click', () => {
        state.activeTag = isActive ? '' : tagName;
        renderTagFilterBar();
        renderAccountsList();
      });
      bar.appendChild(btn);
    });
  }

  function renderTagSuggestions() {
    const wrap = document.getElementById('account-tag-suggestions');
    const input = document.getElementById('account-tag-input');
    if (!wrap || !input) return;
    wrap.innerHTML = '';

    const defaults = ['pekerjaan', 'pribadi'];
    const merged = [];
    const seen = new Set();
    [...defaults, ...getAvailableTags()].forEach((t) => {
      const key = t.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(t);
      }
    });

    merged.slice(0, 10).forEach((tagName) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tag-suggestion-btn';
      btn.textContent = '#' + tagName;
      btn.addEventListener('click', () => {
        input.value = tagName;
      });
      wrap.appendChild(btn);
    });
  }

  function renderCategoryFilterBar() {
    const bar = document.getElementById('accounts-category-bar');
    if (!bar) return;
    bar.innerHTML = '';

    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = state.activeCategory === '' ? 'label-chip active' : 'label-chip';
    allBtn.textContent = 'Semua';
    allBtn.addEventListener('click', () => {
      state.activeCategory = '';
      renderCategoryFilterBar();
      renderAccountsList();
    });
    bar.appendChild(allBtn);

    CATEGORIES.forEach((cat) => {
      const isActive = state.activeCategory === cat;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = isActive ? 'label-chip active' : 'label-chip';
      btn.textContent = cat;
      btn.addEventListener('click', () => {
        state.activeCategory = isActive ? '' : cat;
        renderCategoryFilterBar();
        renderAccountsList();
      });
      bar.appendChild(btn);
    });
  }

  function getFilteredAccounts() {
    const q = state.query.trim().toLowerCase();
    const cat = state.activeCategory;
    const tagFilter = state.activeTag.trim().toLowerCase();
    return (state.accounts || []).filter((acc) => {
      if (cat && normalizeCategory(acc.category) !== cat) return false;
      if (tagFilter && normalizeTag(acc.tag).toLowerCase() !== tagFilter) return false;
      if (q) {
        const hay = [acc.serviceName, acc.category, acc.tag, acc.username, acc.url, acc.notes]
          .join(' ')
          .toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  async function copyText(text, label) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      window.BerKalaApp.showToast((label || 'Teks') + ' disalin ke clipboard.');
    } catch (err) {
      window.BerKalaApp.showToast('Gagal menyalin ke clipboard.', true);
    }
  }

  function createCopyFieldRow(labelText, valueText, copyLabel) {
    const row = document.createElement('div');
    row.className = 'account-field-row';
    const label = document.createElement('span');
    label.className = 'account-field-label';
    label.textContent = labelText;
    const val = document.createElement('code');
    val.className = 'account-field-value';
    val.textContent = valueText;
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-secondary btn-xs';
    copyBtn.textContent = 'Salin';
    copyBtn.addEventListener('click', () => {
      touchAutoLock();
      copyText(valueText, copyLabel);
    });
    row.append(label, val, copyBtn);
    return row;
  }

  function isWebUrl(val) {
    const s = String(val || '').trim();
    if (!s) return false;
    if (/^https?:\/\//i.test(s)) return true;
    return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(?:[/:?#]|$)/i.test(s);
  }

  function createActionIconSvg(type) {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('account-action-svg');

    if (type === 'open') {
      svg.innerHTML =
        '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>' +
        '<polyline points="15 3 21 3 21 9"/>' +
        '<line x1="10" y1="14" x2="21" y2="3"/>';
    } else if (type === 'edit') {
      svg.innerHTML =
        '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>' +
        '<path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>';
    } else {
      svg.innerHTML =
        '<polyline points="3 6 5 6 21 6"/>' +
        '<path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>' +
        '<path d="M10 11v6"/>' +
        '<path d="M14 11v6"/>' +
        '<path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>';
    }
    return svg;
  }

  function buildAccountCard(acc) {
    const card = document.createElement('article');
    card.className = 'account-card';

    const head = document.createElement('div');
    head.className = 'account-card-head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'account-title-wrap';
    const title = document.createElement('h3');
    title.className = 'account-title';
    title.textContent = String(acc.serviceName || '').toUpperCase();

    const badges = document.createElement('div');
    badges.className = 'account-badges';
    const visBadge = document.createElement('span');
    visBadge.className =
      acc.visibility === 'private' ? 'account-badge is-private' : 'account-badge is-family';
    visBadge.textContent = acc.visibility === 'private' ? 'Pribadi' : 'Keluarga';
    badges.append(visBadge);
    titleWrap.append(title, badges);
    head.appendChild(titleWrap);
    card.appendChild(head);

    if (acc.url) {
      card.appendChild(createCopyFieldRow('Host / IP', acc.url, 'Host / IP'));
    }

    if (acc.username) {
      card.appendChild(createCopyFieldRow('Username', acc.username, 'Username'));
    }

    if (acc.secretEnc) {
      const secRow = document.createElement('div');
      secRow.className = 'account-field-row';
      const label = document.createElement('span');
      label.className = 'account-field-label';
      label.textContent = 'Sandi / PIN';
      const val = document.createElement('code');
      val.className = 'account-field-value';
      val.textContent = '••••••••••••';
      let revealed = false;
      let cachedPlain = '';

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'btn btn-ghost btn-xs';
      toggleBtn.textContent = 'Lihat';
      toggleBtn.addEventListener('click', async () => {
        touchAutoLock();
        if (revealed) {
          revealed = false;
          val.textContent = '••••••••••••';
          toggleBtn.textContent = 'Lihat';
          return;
        }
        try {
          if (!cachedPlain) {
            cachedPlain = await decryptSecret(acc.secretEnc, state.vaultPassphrase);
          }
          revealed = true;
          val.textContent = cachedPlain;
          toggleBtn.textContent = 'Sembunyi';
        } catch (err) {
          window.BerKalaApp.showToast('PIN Brankas tidak cocok untuk akun ini.', true);
        }
      });

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn btn-secondary btn-xs';
      copyBtn.textContent = 'Salin';
      copyBtn.addEventListener('click', async () => {
        touchAutoLock();
        try {
          if (!cachedPlain) {
            cachedPlain = await decryptSecret(acc.secretEnc, state.vaultPassphrase);
          }
          copyText(cachedPlain, 'Sandi');
        } catch (err) {
          window.BerKalaApp.showToast('PIN Brankas tidak cocok untuk akun ini.', true);
        }
      });

      secRow.append(label, val, toggleBtn, copyBtn);
      card.appendChild(secRow);
    }

    if (acc.notes) {
      const noteEl = document.createElement('p');
      noteEl.className = 'account-notes';
      noteEl.textContent = acc.notes;
      card.appendChild(noteEl);
    }

    const footer = document.createElement('div');
    footer.className = 'account-card-footer';
    if (isWebUrl(acc.url)) {
      const link = document.createElement('a');
      link.className = 'account-icon-btn';
      link.href = /^https?:\/\//i.test(acc.url) ? acc.url : 'https://' + acc.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.setAttribute('aria-label', 'Buka link');
      link.setAttribute('title', 'Buka');
      link.appendChild(createActionIconSvg('open'));
      footer.appendChild(link);
    }
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'account-icon-btn';
    editBtn.setAttribute('aria-label', 'Edit akun');
    editBtn.setAttribute('title', 'Edit');
    editBtn.appendChild(createActionIconSvg('edit'));
    editBtn.addEventListener('click', () => openAccountModal(acc));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'account-icon-btn text-danger';
    delBtn.setAttribute('aria-label', 'Hapus akun');
    delBtn.setAttribute('title', 'Hapus');
    delBtn.appendChild(createActionIconSvg('delete'));
    delBtn.addEventListener('click', () => confirmDeleteAccount(acc));

    footer.append(editBtn, delBtn);
    card.appendChild(footer);

    return card;
  }

  function createChevronSvg() {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('accounts-chevron-svg');
    svg.innerHTML = '<polyline points="6 9 12 15 18 9"/>';
    return svg;
  }

  function createCollapsibleSection(groupKey, headerClass, labelText, countText, contentEl) {
    const isSearching = Boolean(state.query.trim());
    const isCollapsed = !isSearching && state.collapsedGroups.has(groupKey);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = headerClass + ' accounts-collapse-btn';
    btn.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');

    const left = document.createElement('span');
    left.className = 'accounts-collapse-left';
    const labelSpan = document.createElement('span');
    labelSpan.textContent = labelText;
    const countSpan = document.createElement('span');
    countSpan.className = 'file-tag-group-count';
    countSpan.textContent = String(countText);
    left.append(labelSpan, countSpan);

    const chevron = createChevronSvg();
    btn.append(left, chevron);

    contentEl.hidden = isCollapsed;
    if (isCollapsed) {
      btn.classList.add('is-collapsed');
    }

    btn.addEventListener('click', () => {
      const nextCollapsed = !contentEl.hidden;
      contentEl.hidden = nextCollapsed;
      btn.classList.toggle('is-collapsed', nextCollapsed);
      btn.setAttribute('aria-expanded', nextCollapsed ? 'false' : 'true');
      if (nextCollapsed) {
        state.collapsedGroups.add(groupKey);
      } else {
        state.collapsedGroups.delete(groupKey);
      }
    });

    return btn;
  }

  function renderAccountsList() {
    if (!state.unlocked) return;
    const container = document.getElementById('accounts-grid');
    container.innerHTML = '';

    const items = getFilteredAccounts();
    if (items.length === 0) {
      showState(
        'empty',
        state.query || state.activeCategory || state.activeTag
          ? 'Tidak ada akun yang cocok dengan filter atau pencarian ini.'
          : 'Belum ada akun tersimpan. Ketuk + Tambah Akun untuk mulai.'
      );
      return;
    }

    CATEGORIES.forEach((catName) => {
      const groupItems = items.filter((acc) => normalizeCategory(acc.category) === catName);
      if (groupItems.length === 0) return;

      const section = document.createElement('div');
      section.className = 'accounts-group';

      const bodyWrap = document.createElement('div');
      bodyWrap.className = 'accounts-group-body';

      const catKey = 'cat:' + catName;
      const headerBtn = createCollapsibleSection(
        catKey,
        'file-tag-group-header',
        catName,
        groupItems.length,
        bodyWrap
      );
      section.appendChild(headerBtn);

      const hasAnyTag = groupItems.some((acc) => Boolean(normalizeTag(acc.tag)));
      if (!hasAnyTag) {
        const grid = document.createElement('div');
        grid.className = 'accounts-grid-items';
        groupItems.forEach((acc) => {
          grid.appendChild(buildAccountCard(acc));
        });
        bodyWrap.appendChild(grid);
      } else {
        const tagMap = new Map();
        groupItems.forEach((acc) => {
          const t = normalizeTag(acc.tag);
          const key = t ? t.toLowerCase() : '__none__';
          if (!tagMap.has(key)) {
            tagMap.set(key, {
              tag: t,
              label: t ? t : 'Tanpa Tag',
              items: []
            });
          }
          tagMap.get(key).items.push(acc);
        });

        const subGroups = Array.from(tagMap.values()).sort((a, b) => {
          if (!a.tag && b.tag) return 1;
          if (a.tag && !b.tag) return -1;
          return a.label.localeCompare(b.label);
        });

        subGroups.forEach((sub) => {
          const subWrap = document.createElement('div');
          subWrap.className = 'accounts-subgroup';

          const grid = document.createElement('div');
          grid.className = 'accounts-grid-items';
          sub.items.forEach((acc) => {
            grid.appendChild(buildAccountCard(acc));
          });

          const subKey = 'sub:' + catName + ':' + (sub.tag || '__none__');
          const subLabel = sub.tag ? sub.label : 'Tanpa Tag';
          const subBtn = createCollapsibleSection(
            subKey,
            'accounts-subgroup-header',
            subLabel,
            sub.items.length,
            grid
          );

          subWrap.append(subBtn, grid);
          bodyWrap.appendChild(subWrap);
        });
      }

      section.appendChild(bodyWrap);
      container.appendChild(section);
    });

    showState('content');
  }

  async function loadAccounts() {
    if (!state.unlocked) return;
    showState('loading');
    try {
      const data = await window.BerKalaApi.callApi('listAccounts', {});
      state.accounts = data.accounts || [];
      state.loadedOnce = true;
      try {
        localStorage.setItem(ACCOUNTS_CACHE_KEY, JSON.stringify(state.accounts));
      } catch (err) {
        // Abaikan kuota storage penuh
      }
      renderCategoryFilterBar();
      renderTagFilterBar();
      renderAccountsList();
    } catch (err) {
      let cached = [];
      try {
        cached = JSON.parse(localStorage.getItem(ACCOUNTS_CACHE_KEY) || '[]');
      } catch (e) {
        cached = [];
      }
      if (Array.isArray(cached) && cached.length > 0) {
        state.accounts = cached;
        renderCategoryFilterBar();
        renderTagFilterBar();
        renderAccountsList();
        window.BerKalaApp.showToast('Menampilkan cache offline Brankas Akun.');
      } else {
        showState('error', err.message || 'Gagal memuat Brankas Akun.');
      }
    }
  }

  async function openAccountModal(account) {
    touchAutoLock();
    state.editingAccount = account || null;
    const isEdit = Boolean(account);

    document.getElementById('modal-account-title').textContent = isEdit
      ? 'Ubah Akun'
      : 'Tambah Akun Baru';
    document.getElementById('account-service-input').value = isEdit
      ? String(account.serviceName || '').toUpperCase()
      : '';
    document.getElementById('account-category-select').value = isEdit
      ? normalizeCategory(account.category)
      : state.activeCategory || 'Website';
    document.getElementById('account-tag-input').value = isEdit
      ? normalizeTag(account.tag)
      : state.activeTag || '';
    renderTagSuggestions();
    document.getElementById('account-visibility-select').value = isEdit
      ? account.visibility || 'family'
      : 'family';
    document.getElementById('account-username-input').value = isEdit ? account.username || '' : '';
    document.getElementById('account-url-input').value = isEdit ? account.url || '' : '';
    document.getElementById('account-notes-input').value = isEdit ? account.notes || '' : '';

    const secretInput = document.getElementById('account-secret-input');
    secretInput.type = 'password';
    document.getElementById('btn-toggle-account-secret').textContent = 'Lihat';
    secretInput.value = '';
    secretInput.placeholder = isEdit && account.secretEnc
      ? 'Kosongkan jika tidak ingin mengubah sandi'
      : 'Password atau PIN';

    if (isEdit && account.secretEnc) {
      try {
        secretInput.value = await decryptSecret(account.secretEnc, state.vaultPassphrase);
      } catch (err) {
        // Jika kunci berbeda, biarkan kosong dengan placeholder agar bisa ditimpa jika perlu
      }
    }

    window.BerKalaApp.openModal('modal-account');
    document.getElementById('account-service-input').focus();
  }

  async function submitAccountForm(e) {
    e.preventDefault();
    touchAutoLock();
    const serviceInput = document.getElementById('account-service-input');
    const serviceName = serviceInput.value.trim().toUpperCase();
    serviceInput.value = serviceName;
    if (!serviceName) {
      window.BerKalaApp.showToast('Nama layanan wajib diisi.', true);
      return;
    }

    const btn = document.getElementById('btn-save-account');
    const prevText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Menyimpan...';
    window.BerKalaApp.setModalBusy(true);

    try {
      const plainSecret = document.getElementById('account-secret-input').value;
      let secretEnc;
      if (plainSecret) {
        secretEnc = await encryptSecret(plainSecret, state.vaultPassphrase);
      } else if (state.editingAccount && state.editingAccount.secretEnc) {
        secretEnc = state.editingAccount.secretEnc;
      } else {
        secretEnc = '';
      }

      const payload = {
        serviceName: serviceName,
        category: document.getElementById('account-category-select').value,
        tag: normalizeTag(document.getElementById('account-tag-input').value),
        visibility: document.getElementById('account-visibility-select').value,
        username: document.getElementById('account-username-input').value.trim(),
        secretEnc: secretEnc,
        url: document.getElementById('account-url-input').value.trim(),
        notes: document.getElementById('account-notes-input').value.trim()
      };

      if (state.editingAccount) {
        await window.BerKalaApi.callApi('updateAccount', {
          id: state.editingAccount.id,
          ...payload
        });
        window.BerKalaApp.showToast('Akun berhasil diperbarui.');
      } else {
        await window.BerKalaApi.callApi('createAccount', payload);
        window.BerKalaApp.showToast('Akun berhasil disimpan ke Brankas.');
      }

      window.BerKalaApp.closeModal(true);
      await loadAccounts();
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal menyimpan akun.', true);
    } finally {
      window.BerKalaApp.setModalBusy(false);
      btn.disabled = false;
      btn.textContent = prevText;
    }
  }

  function confirmDeleteAccount(account) {
    touchAutoLock();
    window.BerKalaApp.openConfirm(
      'Hapus akun "' + account.serviceName + '" dari Brankas?',
      async () => {
        try {
          await window.BerKalaApi.callApi('deleteAccount', { id: account.id });
          window.BerKalaApp.showToast('Akun dihapus.');
          await loadAccounts();
        } catch (err) {
          window.BerKalaApp.showToast(err.message || 'Gagal menghapus akun.', true);
        }
      }
    );
  }

  function bindEvents() {
    const unlockForm = document.getElementById('accounts-unlock-form');
    if (unlockForm) {
      unlockForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const pin = document.getElementById('accounts-vault-pin').value;
        if (!pin || pin.length < 4) {
          window.BerKalaApp.showToast('Masukkan PIN / Sandi Brankas minimal 4 karakter.', true);
          return;
        }
        state.vaultPassphrase = pin;
        state.unlocked = true;
        touchAutoLock();
        renderVaultView();
        loadAccounts();
      });
    }

    const lockBtn = document.getElementById('btn-lock-vault');
    if (lockBtn) {
      lockBtn.addEventListener('click', () => {
        lockVault(false);
        window.BerKalaApp.showToast('Brankas Akun dikunci.');
      });
    }

    const addBtn = document.getElementById('btn-new-account');
    if (addBtn) {
      addBtn.addEventListener('click', () => openAccountModal(null));
    }

    const retryBtn = document.getElementById('btn-accounts-retry');
    if (retryBtn) {
      retryBtn.addEventListener('click', loadAccounts);
    }

    const searchInput = document.getElementById('accounts-search-input');
    const searchClear = document.getElementById('accounts-search-clear');
    if (searchInput && searchClear) {
      searchInput.addEventListener('input', () => {
        touchAutoLock();
        const val = searchInput.value.trim();
        searchClear.hidden = val.length === 0;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          state.query = val;
          renderAccountsList();
        }, 200);
      });
      searchClear.addEventListener('click', () => {
        searchInput.value = '';
        searchClear.hidden = true;
        state.query = '';
        renderAccountsList();
      });
    }

    const genBtn = document.getElementById('btn-generate-account-secret');
    if (genBtn) {
      genBtn.addEventListener('click', () => {
        const input = document.getElementById('account-secret-input');
        input.value = generateRandomPassword(16);
        input.type = 'text';
        document.getElementById('btn-toggle-account-secret').textContent = 'Sembunyi';
      });
    }

    const toggleSecretBtn = document.getElementById('btn-toggle-account-secret');
    if (toggleSecretBtn) {
      toggleSecretBtn.addEventListener('click', () => {
        const input = document.getElementById('account-secret-input');
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        toggleSecretBtn.textContent = show ? 'Sembunyi' : 'Lihat';
      });
    }

    const serviceInput = document.getElementById('account-service-input');
    if (serviceInput) {
      serviceInput.addEventListener('input', () => {
        const start = serviceInput.selectionStart;
        const end = serviceInput.selectionEnd;
        const upper = serviceInput.value.toUpperCase();
        if (serviceInput.value !== upper) {
          serviceInput.value = upper;
          if (typeof start === 'number' && typeof end === 'number') {
            serviceInput.setSelectionRange(start, end);
          }
        }
      });
    }

    const accountForm = document.getElementById('form-account');
    if (accountForm) {
      accountForm.addEventListener('submit', submitAccountForm);
    }
  }

  window.BerKalaAccounts = {
    bindEvents: bindEvents,
    loadInitial: () => {
      renderVaultView();
      if (state.unlocked) {
        loadAccounts();
      }
    },
    lock: () => lockVault(false),
    refresh: () => {
      if (state.unlocked) return loadAccounts();
    }
  };
})(window);
