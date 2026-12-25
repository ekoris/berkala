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

    if (navigator.onLine === false) {
      const offErr = new Error('Anda sedang offline. Data disimpan secara lokal.');
      offErr.code = 'OFFLINE';
      offErr.isNetworkError = true;
      offErr.isOffline = true;
      throw offErr;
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
      const err = new Error(
        navigator.onLine
          ? 'Gagal terhubung ke server Google Apps Script. Periksa URL Web App.'
          : 'Anda sedang offline. Data disimpan secara lokal.'
      );
      err.code = navigator.onLine ? 'NETWORK_ERROR' : 'OFFLINE';
      err.isNetworkError = true;
      err.isOffline = !navigator.onLine;
      throw err;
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

  /* ---- Offline Storage & Outbox Sync ---- */
  const OUTBOX_KEY = 'berkala_offline_outbox_v1';
  const LAST_SYNC_KEY = 'berkala_last_sync_v1';
  const listeners = [];
  let isSyncing = false;

  function getOutbox() {
    try {
      const list = JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (err) {
      return [];
    }
  }

  function saveOutbox(list) {
    try {
      localStorage.setItem(OUTBOX_KEY, JSON.stringify(list || []));
    } catch (err) {
      // Abaikan quota penuh
    }
    notifyStatus();
  }

  function getLastSyncAt() {
    const raw = localStorage.getItem(LAST_SYNC_KEY);
    return raw ? Number(raw) || 0 : 0;
  }

  function markSynced() {
    try {
      localStorage.setItem(LAST_SYNC_KEY, String(Date.now()));
    } catch (err) {
      // Abaikan
    }
    notifyStatus();
  }

  function getStatus() {
    return {
      online: navigator.onLine !== false,
      syncing: isSyncing,
      pendingCount: getOutbox().length,
      lastSyncAt: getLastSyncAt()
    };
  }

  function notifyStatus() {
    const status = getStatus();
    listeners.forEach((fn) => {
      try {
        fn(status);
      } catch (err) {
        // Abaikan listener error
      }
    });
  }

  function onStatusChange(fn) {
    if (typeof fn === 'function') {
      listeners.push(fn);
    }
  }

  function enqueue(action, payload, tempId) {
    const list = getOutbox();
    const item = {
      id: 'q-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      action: action,
      payload: payload || {},
      tempId: tempId || '',
      createdAt: Date.now()
    };
    list.push(item);
    saveOutbox(list);
    return item;
  }

  function clearOutbox() {
    localStorage.removeItem(OUTBOX_KEY);
    localStorage.removeItem(LAST_SYNC_KEY);
    notifyStatus();
  }

  async function flushOutbox() {
    if (isSyncing || navigator.onLine === false) {
      return { flushed: 0, failed: 0, remaining: getOutbox().length };
    }
    const queue = getOutbox();
    if (queue.length === 0) {
      return { flushed: 0, failed: 0, remaining: 0 };
    }

    isSyncing = true;
    notifyStatus();

    const idMap = {};
    const remaining = [];
    let flushed = 0;
    let failed = 0;
    let stoppedByNetwork = false;

    for (let i = 0; i < queue.length; i++) {
      const entry = queue[i];
      if (stoppedByNetwork) {
        remaining.push(entry);
        continue;
      }

      const payload = Object.assign({}, entry.payload || {});
      if (payload.id && idMap[payload.id]) {
        payload.id = idMap[payload.id];
      }
      if (payload.billId && idMap[payload.billId]) {
        payload.billId = idMap[payload.billId];
      }
      if (payload.itemId && idMap[payload.itemId]) {
        payload.itemId = idMap[payload.itemId];
      }

      try {
        const res = await callApi(entry.action, payload);
        flushed++;
        if (entry.tempId) {
          if (entry.action === 'createNote' && res && res.id) {
            idMap[entry.tempId] = res.id;
          } else if (entry.action === 'createBillMaster' && res && res.id) {
            idMap[entry.tempId] = res.id;
          } else if (entry.action === 'createAgenda' && res && res.agenda && res.agenda.id) {
            idMap[entry.tempId] = res.agenda.id;
          } else if (entry.action === 'createMaintenanceItem' && res && res.item && res.item.id) {
            idMap[entry.tempId] = res.item.id;
          }
        }
      } catch (err) {
        if (err && err.isNetworkError) {
          stoppedByNetwork = true;
          remaining.push(entry);
        } else {
          failed++;
        }
      }
    }

    isSyncing = false;
    saveOutbox(remaining);
    if (flushed > 0) {
      markSynced();
    }
    return { flushed: flushed, failed: failed, remaining: remaining.length };
  }

  window.addEventListener('online', notifyStatus);
  window.addEventListener('offline', notifyStatus);

  window.BerKalaApi = {
    getConfig: getConfig,
    saveConfig: saveConfig,
    testConnection: testConnection,
    callApi: callApi
  };

  window.BerKalaSync = {
    getStatus: getStatus,
    onStatusChange: onStatusChange,
    enqueue: enqueue,
    clearOutbox: clearOutbox,
    markSynced: markSynced,
    flushOutbox: flushOutbox
  };
})(window);
