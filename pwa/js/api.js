/**
 * BerKala - API Client untuk Google Apps Script Web App
 * Menggunakan Content-Type text/plain;charset=utf-8 agar tidak memicu CORS preflight.
 */
(function (window) {
  const CONFIG_STORAGE_KEY = 'berkala_config_v1';

  function getConfig() {
    const defaults = window.BERKALA_DEFAULT_CONFIG || {};
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(CONFIG_STORAGE_KEY) || '{}');
    } catch (err) {
      saved = {};
    }
    return {
      apiUrl: (saved.apiUrl || defaults.apiUrl || '').trim(),
      appName: defaults.appName || 'BerKala'
    };
  }

  function saveConfig(partial) {
    const current = getConfig();
    const next = {
      apiUrl: partial.apiUrl !== undefined ? String(partial.apiUrl).trim() : current.apiUrl
    };
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(next));
    return getConfig();
  }

  async function testConnection(customUrl) {
    const url = (customUrl || getConfig().apiUrl || '').trim();
    if (!url) {
      throw new Error('URL Web App Google Apps Script belum diisi.');
    }

    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow'
    });

    if (!res.ok) {
      throw new Error('Server mengembalikan status HTTP ' + res.status);
    }

    const json = await res.json();
    if (!json || !json.ok) {
      throw new Error((json && json.error) || 'Respon server tidak valid.');
    }
    return json;
  }

  async function callApi(action, payload, options) {
    const cfg = getConfig();
    if (!cfg.apiUrl) {
      throw new Error('URL Web App Google Apps Script belum dikonfigurasi.');
    }

    const skipAuth = Boolean(options && options.skipAuth);
    const token = window.BerKalaAuth ? window.BerKalaAuth.getToken() : '';

    if (!skipAuth && !token) {
      if (window.BerKalaAuth) {
        window.BerKalaAuth.handleAuthExpired('Sesi login tidak ditemukan.');
      }
      throw new Error('Sesi login tidak ditemukan.');
    }

    let res;
    try {
      res = await fetch(cfg.apiUrl, {
        method: 'POST',
        redirect: 'follow',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8'
        },
        body: JSON.stringify({
          action: action,
          token: token,
          payload: payload || {}
        })
      });
    } catch (networkErr) {
      throw new Error(
        navigator.onLine
          ? 'Gagal terhubung ke server Google Apps Script. Periksa URL Web App.'
          : 'Anda sedang offline. Periksa koneksi internet Anda.'
      );
    }

    if (!res.ok) {
      throw new Error('Gagal memanggil server (HTTP ' + res.status + ').');
    }

    const json = await res.json();
    if (!json || !json.ok) {
      const errCode = json && json.code ? json.code : 'SERVER_ERROR';
      const errMsg = (json && json.error) || 'Terjadi kesalahan pada server.';
      if (!skipAuth && (errCode === 'AUTH_EXPIRED' || errCode === 'FORBIDDEN')) {
        if (window.BerKalaAuth) {
          window.BerKalaAuth.handleAuthExpired(errMsg);
        }
      }
      const err = new Error(errMsg);
      err.code = errCode;
      throw err;
    }

    return json.data;
  }

  window.BerKalaApi = {
    getConfig: getConfig,
    saveConfig: saveConfig,
    testConnection: testConnection,
    callApi: callApi
  };
})(window);
