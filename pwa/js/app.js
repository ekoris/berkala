/**
 * BerKala - Inisialisasi Aplikasi, Navigasi, Modal, Tema & PWA Install
 */
(function (window) {
  const THEME_KEY = 'berkala_theme_v1';

  let activeModalId = '';
  let modalBusy = false;
  let lastFocusedEl = null;
  let pendingConfirmAction = null;
  let deferredInstallPrompt = null;
  let currentTab = 'files';
  let filesLoadedOnce = false;
  let notesLoadedOnce = false;
  let billsLoadedOnce = false;
  let agendaLoadedOnce = false;
  let maintenanceLoadedOnce = false;
  let familyLoadedOnce = false;
  let reminderLoadedOnce = false;

  const TAB_TITLES = {
    files: 'Berkas Keluarga',
    pdf: 'PDF Editor',
    notes: 'Catatan Keluarga',
    bills: 'Tagihan Bulanan',
    agenda: 'Agenda Keluarga',
    maintenance: 'Perawatan Berkala',
    accounts: 'Brankas Akun',
    family: 'Manajemen Keluarga',
    settings: 'Pengaturan'
  };

  const TAB_ROUTES = {
    files: '/berkas',
    pdf: '/pdf-editor',
    notes: '/catatan',
    bills: '/tagihan',
    agenda: '/agenda',
    maintenance: '/perawatan',
    accounts: '/akun',
    family: '/keluarga',
    settings: '/pengaturan'
  };

  const ROUTE_TO_TAB = {
    '/berkas': 'files',
    '/files': 'files',
    '/pdf-editor': 'pdf',
    '/gabung-pdf': 'pdf',
    '/pdf': 'pdf',
    '/catatan': 'notes',
    '/notes': 'notes',
    '/tagihan': 'bills',
    '/bills': 'bills',
    '/agenda': 'agenda',
    '/kalender': 'agenda',
    '/perawatan': 'maintenance',
    '/maintenance': 'maintenance',
    '/servis': 'maintenance',
    '/akun': 'accounts',
    '/brankas': 'accounts',
    '/accounts': 'accounts',
    '/keluarga': 'family',
    '/family': 'family',
    '/pengaturan': 'settings',
    '/settings': 'settings'
  };

  function getFilesRouteSegments() {
    const raw = (window.location.hash || '').replace(/^#/, '').trim().replace(/\/+$/, '');
    if (!raw) return [];
    const path = raw.startsWith('/') ? raw : '/' + raw;
    const match = /^\/(?:berkas|files)(?:\/(.*))?$/i.exec(path);
    if (!match || !match[1]) return [];
    return match[1]
      .split('/')
      .map((s) => {
        try {
          return decodeURIComponent(s).trim();
        } catch (err) {
          return s.trim();
        }
      })
      .filter(Boolean);
  }

  function getTabFromHash() {
    const raw = (window.location.hash || '').replace(/^#/, '').trim().toLowerCase().replace(/\/+$/, '');
    if (!raw) return 'files';
    const path = raw.startsWith('/') ? raw : '/' + raw;
    if (/^\/(?:berkas|files)(?:\/.*)?$/i.test(path)) {
      return 'files';
    }
    return ROUTE_TO_TAB[path] || 'files';
  }

  function showToast(message, isError) {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = isError ? 'toast error' : 'toast';
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      if (toast.parentNode) {
        toast.parentNode.removeChild(toast);
      }
    }, 3600);
  }

  /* ---- Button & Modal Loading Helpers ---- */
  function setButtonLoading(btn, isLoading, loadingText) {
    if (!btn) return;
    if (isLoading) {
      if (btn.dataset.origHtml === undefined) {
        btn.dataset.origHtml = btn.innerHTML;
      }
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      btn.innerHTML = '';

      const spinner = document.createElement('span');
      spinner.className = 'btn-spinner';
      spinner.setAttribute('aria-hidden', 'true');
      btn.appendChild(spinner);

      if (loadingText) {
        const label = document.createElement('span');
        label.textContent = loadingText;
        btn.appendChild(label);
      }
    } else {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      if (btn.dataset.origHtml !== undefined) {
        btn.innerHTML = btn.dataset.origHtml;
        delete btn.dataset.origHtml;
      }
    }
  }

  function setModalBusy(isBusy) {
    modalBusy = Boolean(isBusy);
    if (!activeModalId) return;
    const modal = document.getElementById(activeModalId);
    if (!modal) return;
    modal.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.disabled = modalBusy;
    });
  }

  /* ---- Modal Manager ---- */
  function openModal(modalId) {
    lastFocusedEl = document.activeElement;
    modalBusy = false;
    const backdrop = document.getElementById('modal-backdrop');
    backdrop.querySelectorAll('.modal').forEach((m) => {
      m.hidden = m.id !== modalId;
    });
    backdrop.hidden = false;
    activeModalId = modalId;
    document.body.classList.add('modal-open');
  }

  function closeModal(force) {
    if (modalBusy && !force) return;
    setModalBusy(false);
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    const backdrop = document.getElementById('modal-backdrop');
    backdrop.hidden = true;
    document.body.classList.remove('modal-open');
    backdrop.querySelectorAll('.modal').forEach((m) => {
      m.hidden = true;
    });
    if (activeModalId === 'modal-preview' && window.BerKalaFiles) {
      window.BerKalaFiles.revokePreviewUrl();
    }
    const moreBtn = document.getElementById('btn-bottom-more');
    if (moreBtn) {
      moreBtn.setAttribute('aria-expanded', 'false');
    }
    activeModalId = '';
    if (lastFocusedEl && lastFocusedEl.isConnected && typeof lastFocusedEl.focus === 'function') {
      try {
        lastFocusedEl.focus({ preventScroll: true });
      } catch (err) {
        // Abaikan jika browser tidak mendukung preventScroll
      }
    }
  }

  function openConfirm(message, onConfirm) {
    document.getElementById('confirm-message').textContent = message;
    pendingConfirmAction = onConfirm;
    openModal('modal-confirm');
  }

  /* ---- Theme ---- */
  function applyTheme(theme) {
    const resolved = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', resolved);
    localStorage.setItem(THEME_KEY, resolved);
    const moon = document.getElementById('theme-icon-moon');
    const sun = document.getElementById('theme-icon-sun');
    if (moon && sun) {
      moon.hidden = resolved === 'dark';
      sun.hidden = resolved === 'light';
    }
  }

  /* ---- Tabs ---- */
  const SECONDARY_TABS = new Set(['maintenance', 'accounts', 'pdf', 'family', 'settings']);

  function switchTab(tabName, options) {
    const opts = options || {};
    const targetTab = TAB_ROUTES[tabName] ? tabName : 'files';
    currentTab = targetTab;

    if (activeModalId === 'modal-more-menu') {
      closeModal(true);
    }

    if (targetTab !== 'pdf' && window.BerKalaPdf && typeof window.BerKalaPdf.stopScanCamera === 'function') {
      window.BerKalaPdf.stopScanCamera();
    }

    document.querySelectorAll('.tab-view').forEach((sec) => {
      sec.hidden = sec.id !== 'view-' + targetTab;
    });

    document.querySelectorAll('[data-tab]').forEach((btn) => {
      const isMatch = btn.getAttribute('data-tab') === targetTab;
      btn.classList.toggle('active', isMatch);
      if (isMatch) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    });

    const moreBtn = document.getElementById('btn-bottom-more');
    if (moreBtn) {
      moreBtn.classList.toggle('active', SECONDARY_TABS.has(targetTab));
    }

    document.getElementById('topbar-title').textContent = TAB_TITLES[targetTab] || 'BerKala';

    if (!opts.skipHash) {
      const nextHash = '#' + TAB_ROUTES[targetTab];
      if (targetTab === 'files' && opts.preserveFilesHash && getTabFromHash() === 'files') {
        // Pertahankan URL sub-folder saat inisialisasi deep link
      } else if (window.location.hash !== nextHash) {
        if (opts.replace) {
          window.history.replaceState(null, '', nextHash);
        } else {
          window.location.hash = nextHash;
        }
      }
    }

    if (targetTab === 'files') {
      const segments = getFilesRouteSegments();
      if (!filesLoadedOnce) {
        filesLoadedOnce = true;
        window.BerKalaFiles.loadInitial(segments);
      } else if (opts.resetFilesRoot) {
        window.BerKalaFiles.goToRoot({ skipHash: true });
      } else if (opts.syncFilesHash) {
        window.BerKalaFiles.syncFromHash(segments);
      }
    }

    if (targetTab === 'notes' && !notesLoadedOnce) {
      notesLoadedOnce = true;
      window.BerKalaNotes.loadInitial();
    }

    if (targetTab === 'bills' && !billsLoadedOnce) {
      billsLoadedOnce = true;
      window.BerKalaBills.loadInitial();
    }

    if (targetTab === 'agenda' && !agendaLoadedOnce) {
      agendaLoadedOnce = true;
      window.BerKalaAgenda.loadInitial();
    }

    if (targetTab === 'maintenance' && !maintenanceLoadedOnce && window.BerKalaMaintenance) {
      maintenanceLoadedOnce = true;
      window.BerKalaMaintenance.loadInitial();
    }

    if (targetTab === 'accounts' && window.BerKalaAccounts) {
      window.BerKalaAccounts.loadInitial();
    }

    if (targetTab === 'family' && !familyLoadedOnce) {
      familyLoadedOnce = true;
      window.BerKalaFamily.loadInitial();
    }

    if (targetTab === 'settings' && !reminderLoadedOnce) {
      reminderLoadedOnce = true;
      loadFinanceSettings();
      loadReminderSettings();
      window.BerKalaAgenda.refreshSettingsSummary();
    }
  }

  /* ---- PWA Install Detection ---- */
  function updateInstallUi() {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;

    const ua = window.navigator.userAgent || '';
    const isIos = /iphone|ipad|ipod/i.test(ua);

    const androidBox = document.getElementById('pwa-install-android');
    const iosBox = document.getElementById('pwa-install-ios');
    const installedNote = document.getElementById('pwa-install-installed');

    androidBox.hidden = true;
    iosBox.hidden = true;
    installedNote.hidden = true;

    if (isStandalone) {
      installedNote.hidden = false;
    } else if (deferredInstallPrompt) {
      androidBox.hidden = false;
    } else if (isIos) {
      iosBox.hidden = false;
    } else {
      installedNote.hidden = false;
    }
  }

  /* ---- Gate & App Visibility ---- */
  function renderUserInfo(user) {
    const initials = (user.name || user.email || 'BK').slice(0, 2).toUpperCase();
    const avatarHtml = user.picture
      ? '<img src="' + user.picture + '" alt="' + (user.name || 'Profil') + '">'
      : initials;

    const roleLabel = user.role === 'admin' ? 'Admin Keluarga' : 'Anggota Keluarga';

    document.getElementById('sidebar-user-avatar').innerHTML = avatarHtml;
    document.getElementById('sidebar-user-name').textContent = user.name || 'Keluarga';
    document.getElementById('sidebar-user-email').textContent = roleLabel;

    document.getElementById('settings-user-avatar').innerHTML = avatarHtml;
    document.getElementById('settings-user-name').textContent = user.name || 'Keluarga';
    document.getElementById('settings-user-email').textContent = roleLabel;
  }

  function showAuthGate(errorMessage, forceConfigEdit) {
    document.getElementById('app-boot-loading').hidden = true;
    document.getElementById('app-shell').hidden = true;
    document.getElementById('auth-gate').hidden = false;

    const cfg = window.BerKalaApi.getConfig();
    const needsSetup = forceConfigEdit || !cfg.apiUrl;

    document.getElementById('gate-setup-section').hidden = !needsSetup;
    document.getElementById('gate-login-section').hidden = needsSetup;

    document.getElementById('gate-api-url').value = cfg.apiUrl;

    const statusEl = document.getElementById('auth-gate-status');
    if (errorMessage) {
      statusEl.textContent = errorMessage;
      statusEl.hidden = false;
    } else {
      statusEl.hidden = true;
    }
  }

  function showAppShell(user) {
    document.getElementById('app-boot-loading').hidden = true;
    document.getElementById('auth-gate').hidden = true;
    document.getElementById('app-shell').hidden = false;
    renderUserInfo(user);

    const cfg = window.BerKalaApi.getConfig();
    document.getElementById('settings-api-url').value = cfg.apiUrl;

    updateInstallUi();
    if (window.BerKalaSync) {
      renderSyncStatus(window.BerKalaSync.getStatus());
      if (window.BerKalaSync.getStatus().online && window.BerKalaSync.getStatus().pendingCount > 0) {
        syncNow(false);
      }
    }
    switchTab(getTabFromHash(), { replace: true, preserveFilesHash: true });
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      let reloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloading) return;
        reloading = true;
        window.location.reload();
      });

      navigator.serviceWorker
        .register('./sw.js', { updateViaCache: 'none' })
        .catch(() => {
          // Abaikan jika browser memblokir SW di mode tertentu
        });
    }
  }

  function bindGlobalEvents() {
    document.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-tab');
        switchTab(tab, tab === 'files' ? { resetFilesRoot: true } : undefined);
      });
    });

    const bottomMoreBtn = document.getElementById('btn-bottom-more');
    if (bottomMoreBtn) {
      bottomMoreBtn.addEventListener('click', () => {
        openModal('modal-more-menu');
        bottomMoreBtn.setAttribute('aria-expanded', 'true');
      });
    }

    window.addEventListener('hashchange', () => {
      if (!document.getElementById('app-shell').hidden) {
        const nextTab = getTabFromHash();
        switchTab(nextTab, { skipHash: true, syncFilesHash: nextTab === 'files' });
      }
    });

    document.getElementById('btn-sync-now').addEventListener('click', () => syncNow(true));
    document.getElementById('btn-sync-bar-action').addEventListener('click', () => syncNow(true));

    document.getElementById('btn-theme-toggle').addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme');
      applyTheme(current === 'dark' ? 'light' : 'dark');
    });

    document.querySelectorAll('[data-set-theme]').forEach((btn) => {
      btn.addEventListener('click', () => applyTheme(btn.getAttribute('data-set-theme')));
    });

    document.getElementById('btn-topbar-logout').addEventListener('click', () => {
      filesLoadedOnce = false;
      notesLoadedOnce = false;
      billsLoadedOnce = false;
      agendaLoadedOnce = false;
      maintenanceLoadedOnce = false;
      familyLoadedOnce = false;
      reminderLoadedOnce = false;
      if (window.BerKalaAccounts) window.BerKalaAccounts.lock();
      window.BerKalaAuth.signOut();
    });
    document.getElementById('btn-settings-logout').addEventListener('click', () => {
      filesLoadedOnce = false;
      notesLoadedOnce = false;
      billsLoadedOnce = false;
      agendaLoadedOnce = false;
      maintenanceLoadedOnce = false;
      familyLoadedOnce = false;
      reminderLoadedOnce = false;
      if (window.BerKalaAccounts) window.BerKalaAccounts.lock();
      window.BerKalaAuth.signOut();
    });

    // Gate Config Form
    document.getElementById('gate-config-form').addEventListener('submit', (e) => {
      e.preventDefault();
      window.BerKalaApi.saveConfig({
        apiUrl: document.getElementById('gate-api-url').value
      });
      showAuthGate('', false);
    });

    // Gate Login Form
    document.getElementById('gate-login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const passcode = document.getElementById('login-passcode-input').value.trim();
      const statusEl = document.getElementById('auth-gate-status');
      const btn = document.getElementById('btn-login-submit');

      statusEl.hidden = true;
      btn.disabled = true;
      btn.textContent = 'Memverifikasi...';

      try {
        await window.BerKalaAuth.login(passcode);
        document.getElementById('login-passcode-input').value = '';
      } catch (err) {
        statusEl.textContent = err.message || 'Gagal masuk ke BerKala.';
        statusEl.hidden = false;
      } finally {
        btn.disabled = false;
        btn.textContent = 'Masuk ke BerKala';
      }
    });

    document.getElementById('btn-edit-gate-config').addEventListener('click', () => {
      showAuthGate('', true);
    });

    // Settings Change Passcode Form
    document.getElementById('form-change-passcode').addEventListener('submit', async (e) => {
      e.preventDefault();
      const currentPasscode = document.getElementById('current-passcode-input').value.trim();
      const newPasscode = document.getElementById('new-passcode-input').value.trim();
      const btn = document.getElementById('btn-submit-passcode');

      btn.disabled = true;
      try {
        await window.BerKalaApi.callApi('changePasscode', {
          currentPasscode: currentPasscode,
          newPasscode: newPasscode
        });
        document.getElementById('form-change-passcode').reset();
        showToast('PIN / Passcode keluarga berhasil diubah.');
      } catch (err) {
        showToast(err.message || 'Gagal mengubah PIN.', true);
      } finally {
        btn.disabled = false;
      }
    });

    // Settings Config Form
    document.getElementById('settings-config-form').addEventListener('submit', (e) => {
      e.preventDefault();
      window.BerKalaApi.saveConfig({
        apiUrl: document.getElementById('settings-api-url').value
      });
      showToast('Pengaturan koneksi disimpan.');
    });

    document.getElementById('btn-test-connection').addEventListener('click', async () => {
      const url = document.getElementById('settings-api-url').value;
      const statusEl = document.getElementById('settings-conn-status');
      statusEl.hidden = false;
      statusEl.textContent = 'Menguji koneksi ke Google Apps Script...';
      try {
        const res = await window.BerKalaApi.testConnection(url);
        statusEl.textContent =
          'Terhubung ke ' +
          res.app +
          ' v' +
          res.version +
          (res.configured ? ' (Siap digunakan).' : ' (Backend belum selesai dikonfigurasi).');
      } catch (err) {
        statusEl.textContent = 'Gagal: ' + err.message;
      }
    });

    // Keuangan: Pemasukan Bulanan
    document.getElementById('form-finance-config').addEventListener('submit', async (e) => {
      e.preventDefault();
      const defaultIncome = parseMoneyInput('finance-default-income');
      if (isNaN(defaultIncome) || defaultIncome < 0) {
        showToast('Nominal pemasukan tidak valid.', true);
        return;
      }
      const btn = document.getElementById('btn-save-finance');
      btn.disabled = true;
      try {
        const res = await window.BerKalaApi.callApi('saveFinanceConfig', {
          defaultIncome: defaultIncome
        });
        if (window.BerKalaBills && typeof window.BerKalaBills.setDefaultIncome === 'function') {
          window.BerKalaBills.setDefaultIncome(res.defaultIncome);
        }
        showToast('Nominal default pemasukan disimpan.');
      } catch (err) {
        showToast(err.message || 'Gagal menyimpan pemasukan.', true);
      } finally {
        btn.disabled = false;
      }
    });

    // Pengingat Tagihan WhatsApp
    document.getElementById('reminder-target-type').addEventListener('change', syncReminderTargetUi);

    document.getElementById('btn-load-wa-groups').addEventListener('click', async () => {
      const btn = document.getElementById('btn-load-wa-groups');
      const select = document.getElementById('reminder-group-select');
      const waBaseUrl = document.getElementById('reminder-wa-url').value.trim();
      btn.disabled = true;
      btn.textContent = 'Memuat grup...';
      try {
        const res = await window.BerKalaApi.callApi('listWaGroups', { waBaseUrl: waBaseUrl });
        const groups = res.groups || [];
        select.innerHTML = '';
        if (groups.length === 0) {
          const opt = document.createElement('option');
          opt.value = '';
          opt.textContent = 'Tidak ada grup ditemukan';
          select.appendChild(opt);
        } else {
          const placeholderOpt = document.createElement('option');
          placeholderOpt.value = '';
          placeholderOpt.textContent = '-- Pilih Grup WhatsApp --';
          select.appendChild(placeholderOpt);
          groups.forEach((g) => {
            const opt = document.createElement('option');
            opt.value = g.jid;
            opt.textContent = g.name + ' (' + g.participantsCount + ' anggota)';
            select.appendChild(opt);
          });
        }
        select.hidden = false;
      } catch (err) {
        showToast(err.message || 'Gagal memuat daftar grup WA.', true);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Muat Daftar Grup WA';
      }
    });

    document.getElementById('reminder-group-select').addEventListener('change', (e) => {
      if (e.target.value) {
        document.getElementById('reminder-target').value = e.target.value;
      }
    });

    document.getElementById('form-bill-reminder').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-save-reminder');
      btn.disabled = true;
      try {
        const res = await window.BerKalaApi.callApi('saveReminderConfig', readReminderFormPayload());
        applyReminderConfigToForm(res.config, res.triggerActive);
        showToast('Pengaturan pengingat WhatsApp disimpan.');
      } catch (err) {
        showToast(err.message || 'Gagal menyimpan pengingat.', true);
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('btn-test-reminder').addEventListener('click', async () => {
      const btn = document.getElementById('btn-test-reminder');
      btn.disabled = true;
      btn.textContent = 'Mengirim...';
      try {
        await window.BerKalaApi.callApi('testBillReminder', readReminderFormPayload());
        showToast('Pesan tes pengingat WhatsApp berhasil dikirim.');
        await loadReminderSettings();
      } catch (err) {
        showToast(err.message || 'Gagal mengirim tes WhatsApp.', true);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Tes Pengingat';
      }
    });

    document.getElementById('btn-test-monthly-broadcast').addEventListener('click', async () => {
      const btn = document.getElementById('btn-test-monthly-broadcast');
      btn.disabled = true;
      btn.textContent = 'Mengirim 3 pesan (~45 dtk)...';
      try {
        const res = await window.BerKalaApi.callApi(
          'testBillReminder',
          Object.assign(readReminderFormPayload(), { mode: 'monthly_start' })
        );
        const count = res && res.messageCount ? res.messageCount : 3;
        showToast(`Broadcast awal bulan (${count} pesan) berhasil dikirim ke WhatsApp.`);
        await loadReminderSettings();
      } catch (err) {
        showToast(err.message || 'Gagal mengirim broadcast awal bulan.', true);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Tes Broadcast Awal Bulan';
      }
    });

    // Modal close handlers
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', closeModal);
    });
    document.getElementById('modal-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'modal-backdrop') {
        closeModal();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && activeModalId) {
        closeModal();
      }
    });

    document.getElementById('btn-confirm-ok').addEventListener('click', async () => {
      if (typeof pendingConfirmAction !== 'function') return;
      const btn = document.getElementById('btn-confirm-ok');
      setModalBusy(true);
      setButtonLoading(btn, true, 'Menghapus...');
      try {
        await pendingConfirmAction();
        closeModal(true);
      } catch (err) {
        showToast(err.message || 'Gagal menjalankan aksi.', true);
      } finally {
        setModalBusy(false);
        setButtonLoading(btn, false);
        pendingConfirmAction = null;
      }
    });

    // PWA beforeinstallprompt
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      updateInstallUi();
    });

    document.getElementById('btn-install-pwa').addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      updateInstallUi();
    });

    // Blokir pinch-zoom agar PWA terasa seperti aplikasi native di iOS & Android
    ['gesturestart', 'gesturechange', 'gestureend'].forEach((evtName) => {
      document.addEventListener(evtName, (e) => {
        e.preventDefault();
      });
    });

    document.addEventListener(
      'touchmove',
      (e) => {
        if (e.touches && e.touches.length > 1) {
          e.preventDefault();
        }
      },
      { passive: false }
    );
  }

  /* ---- Indonesian Money Formatter Helpers ---- */
  function formatMoneyDigits(raw) {
    const digits = String(raw === undefined || raw === null ? '' : raw)
      .replace(/\D/g, '')
      .replace(/^0+(?=\d)/, '');
    if (!digits) return '';
    return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  function parseMoneyInput(valOrId) {
    let raw = valOrId;
    if (typeof valOrId === 'string') {
      const el = document.getElementById(valOrId);
      if (el) raw = el.value;
    } else if (valOrId && valOrId.value !== undefined) {
      raw = valOrId.value;
    }
    const digits = String(raw || '').replace(/\D/g, '');
    return digits ? Math.round(Number(digits)) : 0;
  }

  function setMoneyInputValue(elOrId, numValue, showZero) {
    const el = typeof elOrId === 'string' ? document.getElementById(elOrId) : elOrId;
    if (!el) return;
    const num = Math.max(0, Math.round(Number(numValue) || 0));
    el.value = num > 0 ? formatMoneyDigits(num) : showZero ? '0' : '';
  }

  function bindMoneyInputs() {
    document.querySelectorAll('[data-money-input]').forEach((input) => {
      input.addEventListener('input', () => {
        const raw = input.value;
        const caret = input.selectionStart !== null ? input.selectionStart : raw.length;
        const digitsBefore = raw.slice(0, caret).replace(/\D/g, '').length;
        const formatted = formatMoneyDigits(raw);
        input.value = formatted;

        if (typeof input.setSelectionRange === 'function') {
          let newPos = 0;
          let seenDigits = 0;
          while (newPos < formatted.length && seenDigits < digitsBefore) {
            if (/\d/.test(formatted[newPos])) {
              seenDigits++;
            }
            newPos++;
          }
          input.setSelectionRange(newPos, newPos);
        }
      });

      input.addEventListener('blur', () => {
        input.value = formatMoneyDigits(input.value);
      });
    });
  }

  /* ---- Offline & Sync UI ---- */
  function renderSyncStatus(status) {
    const bar = document.getElementById('sync-status-bar');
    const textEl = document.getElementById('sync-status-text');
    const actionBtn = document.getElementById('btn-sync-bar-action');
    const topBtn = document.getElementById('btn-sync-now');
    if (!bar || !textEl || !actionBtn) return;

    bar.classList.remove('is-offline', 'is-pending', 'is-syncing');
    if (topBtn) {
      topBtn.classList.remove('is-offline', 'is-pending', 'is-syncing');
    }

    if (status.syncing) {
      bar.hidden = false;
      bar.classList.add('is-syncing');
      textEl.textContent = 'Menyinkronkan data dengan Google Drive & Sheets...';
      actionBtn.hidden = true;
      if (topBtn) topBtn.classList.add('is-syncing');
      return;
    }

    if (!status.online) {
      bar.hidden = false;
      bar.classList.add('is-offline');
      textEl.textContent =
        status.pendingCount > 0
          ? 'Offline • ' + status.pendingCount + ' perubahan menunggu koneksi'
          : 'Offline • Menampilkan data tersimpan di perangkat';
      actionBtn.hidden = true;
      if (topBtn) topBtn.classList.add('is-offline');
      return;
    }

    if (status.pendingCount > 0) {
      bar.hidden = false;
      bar.classList.add('is-pending');
      textEl.textContent = status.pendingCount + ' perubahan offline siap disinkronkan';
      actionBtn.hidden = false;
      if (topBtn) topBtn.classList.add('is-pending');
      return;
    }

    bar.hidden = true;
    actionBtn.hidden = true;
  }

  async function syncNow(isManual) {
    if (!window.BerKalaSync) {
      return refreshActiveTab();
    }
    const status = window.BerKalaSync.getStatus();
    if (!status.online) {
      if (isManual) {
        showToast('Anda sedang offline. Data tetap tersimpan secara lokal.', true);
      }
      return;
    }

    const topBtn = document.getElementById('btn-sync-now');
    if (topBtn) topBtn.classList.add('is-syncing');

    try {
      const flushRes = await window.BerKalaSync.flushOutbox();
      await refreshActiveTab();
      if (isManual) {
        if (flushRes.flushed > 0) {
          showToast(flushRes.flushed + ' perubahan offline berhasil disinkronkan.');
        } else {
          showToast('Data berhasil disinkronkan dari Google Drive & Sheets.');
        }
      } else if (flushRes.flushed > 0) {
        showToast(flushRes.flushed + ' perubahan offline otomatis disinkronkan.');
      }
    } catch (err) {
      if (isManual) {
        showToast(err.message || 'Gagal menyinkronkan data.', true);
      }
    } finally {
      if (topBtn && !window.BerKalaSync.getStatus().syncing) {
        topBtn.classList.remove('is-syncing');
      }
    }
  }

  /* ---- Pull to Refresh (All Tabs) ---- */
  async function refreshActiveTab() {
    if (window.BerKalaSync && window.BerKalaSync.getStatus().online && window.BerKalaSync.getStatus().pendingCount > 0) {
      await window.BerKalaSync.flushOutbox();
    }
    switch (currentTab) {
      case 'files':
        return window.BerKalaFiles.refresh();
      case 'notes':
        return window.BerKalaNotes.loadInitial();
      case 'bills':
        return window.BerKalaBills.loadInitial();
      case 'agenda':
        return window.BerKalaAgenda.loadInitial({ skipCache: true });
      case 'maintenance':
        return window.BerKalaMaintenance ? window.BerKalaMaintenance.loadInitial({ skipCache: true }) : Promise.resolve();
      case 'family':
        return window.BerKalaFamily.loadInitial();
      case 'settings':
        return Promise.all([
          loadFinanceSettings(),
          loadReminderSettings(),
          window.BerKalaAgenda.refreshSettingsSummary()
        ]);
      default:
        return Promise.resolve();
    }
  }

  function initPullToRefresh() {
    const mainWrap = document.querySelector('.main-wrap');
    const indicator = document.getElementById('ptr-indicator');
    const labelEl = document.getElementById('ptr-label');
    const spinnerEl = indicator ? indicator.querySelector('.ptr-spinner') : null;
    if (!mainWrap || !indicator || !labelEl) return;

    const THRESHOLD = 48;
    const MAX_PULL = 72;
    let tracking = false;
    let pulling = false;
    let startX = 0;
    let startY = 0;
    let pullDist = 0;
    let refreshing = false;

    function resetIndicator() {
      indicator.classList.remove('is-dragging', 'is-ready', 'is-refreshing');
      indicator.style.height = '';
      indicator.style.opacity = '';
      if (spinnerEl) {
        spinnerEl.style.transform = '';
      }
      labelEl.textContent = 'Tarik untuk memuat ulang';
      pullDist = 0;
      pulling = false;
      tracking = false;
    }

    mainWrap.addEventListener(
      'touchstart',
      (e) => {
        if (refreshing || activeModalId) return;
        const appShell = document.getElementById('app-shell');
        if (!appShell || appShell.hidden) return;
        if (e.touches.length !== 1) return;
        const scrollTop = Math.max(
          window.scrollY || 0,
          document.documentElement.scrollTop || 0,
          mainWrap.scrollTop || 0
        );
        if (scrollTop > 2) return;

        tracking = true;
        pulling = false;
        pullDist = 0;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
      },
      { passive: true }
    );

    mainWrap.addEventListener(
      'touchmove',
      (e) => {
        if (!tracking || refreshing || activeModalId || e.touches.length !== 1) return;
        const dx = e.touches[0].clientX - startX;
        const dy = e.touches[0].clientY - startY;

        if (!pulling) {
          if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 8) {
            tracking = false;
            return;
          }
          if (dy <= 10) return;
          const scrollTop = Math.max(
            window.scrollY || 0,
            document.documentElement.scrollTop || 0,
            mainWrap.scrollTop || 0
          );
          if (scrollTop > 2) {
            tracking = false;
            return;
          }
          pulling = true;
          indicator.classList.add('is-dragging');
        }

        if (dy <= 0) {
          resetIndicator();
          return;
        }

        e.preventDefault();
        pullDist = Math.min(MAX_PULL, (dy - 10) * 0.45);
        const ready = pullDist >= THRESHOLD;

        indicator.style.height = Math.round(pullDist) + 'px';
        indicator.style.opacity = String(Math.min(1, pullDist / THRESHOLD));
        indicator.classList.toggle('is-ready', ready);
        labelEl.textContent = ready ? 'Lepas untuk memuat ulang' : 'Tarik untuk memuat ulang';
        if (spinnerEl) {
          spinnerEl.style.transform = 'rotate(' + Math.round(pullDist * 4) + 'deg)';
        }
      },
      { passive: false }
    );

    async function handleTouchEnd() {
      if (!tracking) return;
      const shouldRefresh = pulling && pullDist >= THRESHOLD && !refreshing;
      tracking = false;
      indicator.classList.remove('is-dragging');

      if (!shouldRefresh) {
        resetIndicator();
        return;
      }

      refreshing = true;
      indicator.style.height = '';
      indicator.style.opacity = '';
      indicator.classList.remove('is-ready');
      indicator.classList.add('is-refreshing');
      labelEl.textContent = 'Memuat ulang...';

      try {
        await refreshActiveTab();
      } catch (err) {
        // Error sudah ditangani masing-masing tab
      } finally {
        refreshing = false;
        resetIndicator();
      }
    }

    mainWrap.addEventListener('touchend', handleTouchEnd, { passive: true });
    mainWrap.addEventListener('touchcancel', resetIndicator, { passive: true });
  }

  async function bootstrap() {
    applyTheme(localStorage.getItem(THEME_KEY) || 'light');
    registerServiceWorker();
    bindGlobalEvents();
    bindMoneyInputs();
    initPullToRefresh();
    if (window.BerKalaSync) {
      window.BerKalaSync.onStatusChange(renderSyncStatus);
      renderSyncStatus(window.BerKalaSync.getStatus());
      window.addEventListener('online', () => {
        const st = window.BerKalaSync.getStatus();
        if (st.pendingCount > 0) {
          syncNow(false);
        }
      });
    }
    window.BerKalaFiles.bindEvents();
    if (window.BerKalaPdf) {
      window.BerKalaPdf.bindEvents();
    }
    window.BerKalaNotes.bindEvents();
    window.BerKalaBills.bindEvents();
    window.BerKalaAgenda.bindEvents();
    if (window.BerKalaMaintenance) {
      window.BerKalaMaintenance.bindEvents();
    }
    if (window.BerKalaAccounts) {
      window.BerKalaAccounts.bindEvents();
    }
    window.BerKalaFamily.bindEvents();

    const authenticated = await window.BerKalaAuth.init({
      onAuthenticated: showAppShell,
      onSignedOut: (msg) => showAuthGate(msg, false)
    });

    if (!authenticated) {
      showAuthGate('', false);
    }
  }

  window.BerKalaApp = {
    openModal: openModal,
    closeModal: closeModal,
    openConfirm: openConfirm,
    showToast: showToast,
    setButtonLoading: setButtonLoading,
    setModalBusy: setModalBusy,
    formatMoneyDigits: formatMoneyDigits,
    parseMoneyInput: parseMoneyInput,
    setMoneyInputValue: setMoneyInputValue
  };

  function syncReminderTargetUi() {
    const type = document.getElementById('reminder-target-type').value;
    const targetInput = document.getElementById('reminder-target');
    const picker = document.getElementById('reminder-group-picker');
    if (type === 'group') {
      targetInput.placeholder = '120363023456789012@g.us';
      picker.hidden = false;
    } else {
      targetInput.placeholder = '081234567890 (pisah koma jika lebih dari 1)';
      picker.hidden = true;
    }
  }

  function readReminderFormPayload() {
    const daysRaw = document.getElementById('reminder-days-before').value || '0';
    return {
      enabled: document.getElementById('reminder-enabled').checked,
      targetType: document.getElementById('reminder-target-type').value,
      target: document.getElementById('reminder-target').value.trim(),
      sendHour: Number(document.getElementById('reminder-send-hour').value || 5),
      daysBefore: daysRaw.split(',').map((d) => Number(d.trim())),
      includeOverdue: document.getElementById('reminder-include-overdue').checked,
      includeMonthlyStart: document.getElementById('reminder-include-monthly-start').checked,
      includeMaintenance: document.getElementById('reminder-include-maintenance').checked,
      waBaseUrl: document.getElementById('reminder-wa-url').value.trim()
    };
  }

  function applyReminderConfigToForm(cfg, triggerActive) {
    if (!cfg) return;
    document.getElementById('reminder-enabled').checked = Boolean(cfg.enabled);
    document.getElementById('reminder-target-type').value = cfg.targetType || 'phone';
    document.getElementById('reminder-target').value = cfg.target || '';
    document.getElementById('reminder-send-hour').value = String(
      cfg.sendHour !== undefined ? cfg.sendHour : 5
    );
    const daysKey = Array.isArray(cfg.daysBefore) && cfg.daysBefore.length > 0
      ? cfg.daysBefore.join(',')
      : '0';
    const daysSelect = document.getElementById('reminder-days-before');
    if ([...daysSelect.options].some((o) => o.value === daysKey)) {
      daysSelect.value = daysKey;
    } else {
      daysSelect.value = '0';
    }
    document.getElementById('reminder-include-overdue').checked =
      cfg.includeOverdue !== false;
    document.getElementById('reminder-include-monthly-start').checked =
      cfg.includeMonthlyStart !== false;
    document.getElementById('reminder-include-maintenance').checked =
      cfg.includeMaintenance !== false;
    document.getElementById('reminder-wa-url').value =
      cfg.waBaseUrl || 'https://service-wa.lingkara.my.id';
    syncReminderTargetUi();

    const noteEl = document.getElementById('reminder-status-note');
    const parts = [];
    if (cfg.enabled) {
      parts.push(triggerActive ? 'Jadwal harian aktif.' : 'Jadwal belum aktif (simpan ulang untuk mengaktifkan trigger).');
    } else {
      parts.push('Pengingat otomatis nonaktif.');
    }
    if (cfg.lastResult) {
      parts.push('Terakhir: ' + cfg.lastResult);
    }
    noteEl.textContent = parts.join(' ');
    noteEl.hidden = false;
  }

  async function loadFinanceSettings() {
    const loadingEl = document.getElementById('finance-loading');
    const formEl = document.getElementById('form-finance-config');
    loadingEl.hidden = false;
    formEl.hidden = true;
    try {
      const res = await window.BerKalaApi.callApi('getFinanceConfig', {});
      setMoneyInputValue('finance-default-income', res.defaultIncome, false);
    } catch (err) {
      // Abaikan jika belum tersedia
    } finally {
      loadingEl.hidden = true;
      formEl.hidden = false;
    }
  }

  async function loadReminderSettings() {
    const loadingEl = document.getElementById('reminder-loading');
    const formEl = document.getElementById('form-bill-reminder');
    loadingEl.hidden = false;
    formEl.hidden = true;
    try {
      const res = await window.BerKalaApi.callApi('getReminderConfig', {});
      applyReminderConfigToForm(res.config, res.triggerActive);
    } catch (err) {
      const noteEl = document.getElementById('reminder-status-note');
      noteEl.textContent = 'Gagal memuat konfigurasi pengingat: ' + err.message;
      noteEl.hidden = false;
    } finally {
      loadingEl.hidden = true;
      formEl.hidden = false;
    }
  }

  document.addEventListener('DOMContentLoaded', bootstrap);
})(window);
