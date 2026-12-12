/**
 * BerKala - Inisialisasi Aplikasi, Navigasi, Modal, Tema & PWA Install
 */
(function (window) {
  const THEME_KEY = 'berkala_theme_v1';

  let activeModalId = '';
  let lastFocusedEl = null;
  let pendingConfirmAction = null;
  let deferredInstallPrompt = null;
  let notesLoadedOnce = false;
  let billsLoadedOnce = false;
  let familyLoadedOnce = false;

  const TAB_TITLES = {
    files: 'Berkas Keluarga',
    notes: 'Catatan Keluarga',
    bills: 'Tagihan Bulanan',
    family: 'Manajemen Keluarga',
    settings: 'Pengaturan'
  };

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

  /* ---- Modal Manager ---- */
  function openModal(modalId) {
    lastFocusedEl = document.activeElement;
    const backdrop = document.getElementById('modal-backdrop');
    backdrop.querySelectorAll('.modal').forEach((m) => {
      m.hidden = m.id !== modalId;
    });
    backdrop.hidden = false;
    activeModalId = modalId;
  }

  function closeModal() {
    const backdrop = document.getElementById('modal-backdrop');
    backdrop.hidden = true;
    backdrop.querySelectorAll('.modal').forEach((m) => {
      m.hidden = true;
    });
    if (activeModalId === 'modal-preview' && window.BerKalaFiles) {
      window.BerKalaFiles.revokePreviewUrl();
    }
    activeModalId = '';
    if (lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
      lastFocusedEl.focus();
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
  function switchTab(tabName) {
    document.querySelectorAll('.tab-view').forEach((sec) => {
      sec.hidden = sec.id !== 'view-' + tabName;
    });

    document.querySelectorAll('[data-tab]').forEach((btn) => {
      const isMatch = btn.getAttribute('data-tab') === tabName;
      btn.classList.toggle('active', isMatch);
      if (isMatch) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    });

    document.getElementById('topbar-title').textContent = TAB_TITLES[tabName] || 'BerKala';

    if (tabName === 'notes' && !notesLoadedOnce) {
      notesLoadedOnce = true;
      window.BerKalaNotes.loadInitial();
    }

    if (tabName === 'bills' && !billsLoadedOnce) {
      billsLoadedOnce = true;
      window.BerKalaBills.loadInitial();
    }

    if (tabName === 'family' && !familyLoadedOnce) {
      familyLoadedOnce = true;
      window.BerKalaFamily.loadInitial();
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
    document.getElementById('auth-gate').hidden = true;
    document.getElementById('app-shell').hidden = false;
    renderUserInfo(user);

    const cfg = window.BerKalaApi.getConfig();
    document.getElementById('settings-api-url').value = cfg.apiUrl;

    updateInstallUi();
    switchTab('files');
    window.BerKalaFiles.loadInitial();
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
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
    });

    document.getElementById('btn-theme-toggle').addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme');
      applyTheme(current === 'dark' ? 'light' : 'dark');
    });

    document.querySelectorAll('[data-set-theme]').forEach((btn) => {
      btn.addEventListener('click', () => applyTheme(btn.getAttribute('data-set-theme')));
    });

    document.getElementById('btn-topbar-logout').addEventListener('click', () => {
      notesLoadedOnce = false;
      billsLoadedOnce = false;
      familyLoadedOnce = false;
      window.BerKalaAuth.signOut();
    });
    document.getElementById('btn-settings-logout').addEventListener('click', () => {
      notesLoadedOnce = false;
      billsLoadedOnce = false;
      familyLoadedOnce = false;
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
      const name = document.getElementById('login-name-input').value.trim();
      const passcode = document.getElementById('login-passcode-input').value.trim();
      const statusEl = document.getElementById('auth-gate-status');
      const btn = document.getElementById('btn-login-submit');

      statusEl.hidden = true;
      btn.disabled = true;
      btn.textContent = 'Memverifikasi...';

      try {
        await window.BerKalaAuth.login(name, passcode);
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
      btn.disabled = true;
      try {
        await pendingConfirmAction();
        closeModal();
      } catch (err) {
        showToast(err.message || 'Gagal menjalankan aksi.', true);
      } finally {
        btn.disabled = false;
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
  }

  async function bootstrap() {
    applyTheme(localStorage.getItem(THEME_KEY) || 'light');
    registerServiceWorker();
    bindGlobalEvents();
    window.BerKalaFiles.bindEvents();
    window.BerKalaNotes.bindEvents();
    window.BerKalaBills.bindEvents();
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
    showToast: showToast
  };

  document.addEventListener('DOMContentLoaded', bootstrap);
})(window);
