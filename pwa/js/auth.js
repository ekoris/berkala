/**
 * BerKala - Autentikasi Passcode / PIN Keluarga
 */
(function (window) {
  const TOKEN_KEY = 'berkala_session_token_v1';
  const USER_KEY = 'berkala_user_v1';

  let onAuthenticatedCallback = null;
  let onSignedOutCallback = null;

  function getToken() {
    return localStorage.getItem(TOKEN_KEY) || '';
  }

  function getCurrentUser() {
    try {
      return JSON.parse(localStorage.getItem(USER_KEY) || 'null');
    } catch (err) {
      return null;
    }
  }

  function clearSession() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem('berkala_drive_cache_v1');
    localStorage.removeItem('berkala_notes_cache_v1');
    localStorage.removeItem('berkala_agenda_cache_v1');
    localStorage.removeItem('berkala_family_cache_v1');
    localStorage.removeItem('berkala_offline_outbox_v1');
    localStorage.removeItem('berkala_last_sync_v1');
    Object.keys(localStorage).forEach((k) => {
      if (k.startsWith('berkala_bills_cache_v1_')) {
        localStorage.removeItem(k);
      }
    });
  }

  function handleAuthExpired(message) {
    clearSession();
    if (typeof onSignedOutCallback === 'function') {
      onSignedOutCallback(message || 'Sesi Anda telah berakhir. Silakan masuk kembali.');
    }
  }

  async function login(passcode) {
    const data = await window.BerKalaApi.callApi(
      'login',
      { passcode: passcode },
      { skipAuth: true }
    );
    localStorage.setItem(TOKEN_KEY, data.token);
    localStorage.setItem(USER_KEY, JSON.stringify(data.user));
    if (typeof onAuthenticatedCallback === 'function') {
      onAuthenticatedCallback(data.user);
    }
    return data.user;
  }

  async function signOut() {
    const token = getToken();
    if (token) {
      try {
        await window.BerKalaApi.callApi('logout', {});
      } catch (err) {
        // Abaikan error network saat logout
      }
    }
    clearSession();
    if (typeof onSignedOutCallback === 'function') {
      onSignedOutCallback('');
    }
  }

  async function init(callbacks) {
    onAuthenticatedCallback = callbacks.onAuthenticated;
    onSignedOutCallback = callbacks.onSignedOut;

    const token = getToken();
    const cachedUser = getCurrentUser();
    if (token && cachedUser) {
      if (navigator.onLine === false) {
        if (typeof onAuthenticatedCallback === 'function') {
          onAuthenticatedCallback(cachedUser);
        }
        return true;
      }
      try {
        const data = await window.BerKalaApi.callApi('getProfile', {});
        localStorage.setItem(USER_KEY, JSON.stringify(data.user));
        if (typeof onAuthenticatedCallback === 'function') {
          onAuthenticatedCallback(data.user);
        }
        return true;
      } catch (err) {
        if (err && (err.code === 'AUTH_EXPIRED' || err.code === 'FORBIDDEN')) {
          clearSession();
          return false;
        }
        // Saat offline atau server tidak terjangkau, tetap gunakan sesi & cache lokal
        if (typeof onAuthenticatedCallback === 'function') {
          onAuthenticatedCallback(cachedUser);
        }
        return true;
      }
    }
    return false;
  }

  window.BerKalaAuth = {
    init: init,
    login: login,
    getToken: getToken,
    getCurrentUser: getCurrentUser,
    handleAuthExpired: handleAuthExpired,
    signOut: signOut
  };
})(window);
