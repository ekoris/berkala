/**
 * BerKala - Autentikasi Passcode / PIN Keluarga & Manajemen Sesi
 */

var SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 hari
var MAX_ACTIVE_SESSIONS = 20;
var MAX_LOGIN_FAILS = 5;
var LOGIN_LOCKOUT_SECONDS = 300;

function readSessions_() {
  var raw = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.ACTIVE_SESSIONS);
  if (!raw) {
    return [];
  }
  try {
    var list = JSON.parse(raw);
    var now = Date.now();
    return Array.isArray(list)
      ? list.filter(function (s) {
          return s && s.token && Number(s.expiresAt) > now;
        })
      : [];
  } catch (err) {
    return [];
  }
}

function writeSessions_(sessions) {
  var trimmed = sessions.slice(-MAX_ACTIVE_SESSIONS);
  PropertiesService.getScriptProperties().setProperty(
    PROP_KEYS.ACTIVE_SESSIONS,
    JSON.stringify(trimmed)
  );
}

/**
 * Login menggunakan nama anggota keluarga dan PIN / Passcode keluarga.
 * @param {string} memberName
 * @param {string} passcode
 * @return {{token: string, user: {name: string, email: string}}}
 */
function loginWithPasscode(memberName, passcode) {
  ensureInitialized_();

  var cleanName = String(memberName || '').trim();
  if (!cleanName) {
    throw new Error('Nama anggota keluarga wajib diisi.');
  }

  var cleanPasscode = String(passcode || '').trim();
  if (!cleanPasscode) {
    throw new Error('PIN / Passcode keluarga wajib diisi.');
  }

  var cache = CacheService.getScriptCache();
  var failKey = 'berkala_login_fails';
  var fails = Number(cache.get(failKey) || 0);
  if (fails >= MAX_LOGIN_FAILS) {
    throw createForbiddenError_('Terlalu banyak percobaan gagal. Coba lagi dalam 5 menit.');
  }

  var props = PropertiesService.getScriptProperties();
  var salt = props.getProperty(PROP_KEYS.PASSCODE_SALT) || '';
  var storedHash = props.getProperty(PROP_KEYS.PASSCODE_HASH) || '';
  var candidateHash = computeSha256Hex_(salt + ':' + cleanPasscode);

  if (!storedHash || candidateHash !== storedHash) {
    cache.put(failKey, String(fails + 1), LOGIN_LOCKOUT_SECONDS);
    throw createAuthError_('PIN / Passcode keluarga salah.');
  }

  cache.remove(failKey);

  var token = Utilities.getUuid() + '-' + Utilities.getUuid();
  var expiresAt = Date.now() + SESSION_TTL_MS;

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }
  try {
    var sessions = readSessions_();
    sessions.push({
      token: token,
      name: cleanName,
      expiresAt: expiresAt
    });
    writeSessions_(sessions);
  } finally {
    lock.releaseLock();
  }

  var user = { name: cleanName, email: cleanName };
  cache.put('berkala_sess_' + token, JSON.stringify(user), 300);

  return {
    token: token,
    user: user
  };
}

/**
 * Memverifikasi token sesi dari frontend.
 * @param {string} token
 * @return {{name: string, email: string}}
 */
function verifySession(token) {
  if (!token || typeof token !== 'string') {
    throw createAuthError_('Sesi login tidak ditemukan. Silakan masuk kembali.');
  }

  var cache = CacheService.getScriptCache();
  var cacheKey = 'berkala_sess_' + token;
  var cachedRaw = cache.get(cacheKey);
  if (cachedRaw) {
    try {
      var cachedUser = JSON.parse(cachedRaw);
      if (cachedUser && cachedUser.name) {
        return cachedUser;
      }
    } catch (err) {
      // Abaikan cache korup
    }
  }

  var sessions = readSessions_();
  for (var i = 0; i < sessions.length; i++) {
    if (sessions[i].token === token) {
      var user = {
        name: sessions[i].name,
        email: sessions[i].name
      };
      cache.put(cacheKey, JSON.stringify(user), 300);
      return user;
    }
  }

  throw createAuthError_('Sesi login sudah berakhir atau tidak valid. Silakan masuk kembali.');
}

/**
 * Menghapus sesi aktif saat logout.
 * @param {string} token
 */
function logoutSession(token) {
  if (!token) {
    return { loggedOut: true };
  }
  CacheService.getScriptCache().remove('berkala_sess_' + token);

  var lock = LockService.getScriptLock();
  if (lock.tryLock(10000)) {
    try {
      var sessions = readSessions_().filter(function (s) {
        return s.token !== token;
      });
      writeSessions_(sessions);
    } finally {
      lock.releaseLock();
    }
  }
  return { loggedOut: true };
}

/**
 * Mengubah PIN / Passcode keluarga.
 * @param {string} currentPasscode
 * @param {string} newPasscode
 * @param {string} currentToken
 */
function changePasscode(currentPasscode, newPasscode, currentToken) {
  var props = PropertiesService.getScriptProperties();
  var salt = props.getProperty(PROP_KEYS.PASSCODE_SALT) || '';
  var storedHash = props.getProperty(PROP_KEYS.PASSCODE_HASH) || '';
  var candidateHash = computeSha256Hex_(salt + ':' + String(currentPasscode || '').trim());

  if (!storedHash || candidateHash !== storedHash) {
    throw new Error('PIN / Passcode saat ini salah.');
  }

  setPasscode_(newPasscode);

  // Pertahankan hanya sesi yang sedang digunakan
  var lock = LockService.getScriptLock();
  if (lock.tryLock(10000)) {
    try {
      var kept = readSessions_().filter(function (s) {
        return s.token === currentToken;
      });
      writeSessions_(kept);
    } finally {
      lock.releaseLock();
    }
  }

  return { changed: true };
}

function createAuthError_(message) {
  var err = new Error(message);
  err.code = 'AUTH_EXPIRED';
  return err;
}

function createForbiddenError_(message) {
  var err = new Error(message);
  err.code = 'FORBIDDEN';
  return err;
}

function createConfigError_(message) {
  var err = new Error(message);
  err.code = 'NOT_CONFIGURED';
  return err;
}
