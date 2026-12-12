/**
 * BerKala - Autentikasi Anggota Keluarga (Per-Member PIN & Role) & Manajemen Sesi
 */

var SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 hari
var MAX_ACTIVE_SESSIONS = 30;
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
 * Menghapus sesi milik anggota tertentu (misal saat dinonaktifkan / reset PIN).
 * @param {string} memberId
 * @param {string=} exceptToken
 */
function revokeSessionsByMemberId_(memberId, exceptToken) {
  if (!memberId) return;
  var cache = CacheService.getScriptCache();
  var sessions = readSessions_();
  var kept = [];
  for (var i = 0; i < sessions.length; i++) {
    var s = sessions[i];
    if (s.memberId === memberId && s.token !== exceptToken) {
      cache.remove('berkala_sess_' + s.token);
    } else {
      kept.push(s);
    }
  }
  writeSessions_(kept);
}

/**
 * Login menggunakan PIN / Passcode (nama anggota opsional; jika dikosongkan
 * akan dicocokkan otomatis dengan anggota yang memiliki PIN tersebut).
 * @param {string} memberName
 * @param {string} passcode
 * @return {{token: string, user: {memberId: string, name: string, email: string, role: string}}}
 */
function loginWithPasscode(memberName, passcode) {
  ensureInitialized_();

  var cleanName = String(memberName || '').trim();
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

  var sheet = getMembersSheet_();
  var members = readAllMembersRaw_(sheet);
  var target = null;

  if (cleanName) {
    for (var i = 0; i < members.length; i++) {
      if (members[i].name.toLowerCase() === cleanName.toLowerCase()) {
        target = members[i];
        break;
      }
    }

    // Migrasi mulus saat login pertama kali dari Admin awal
    if (!target && members.length === 1 && members[0].name === 'Admin Keluarga') {
      var seedCandidate = computeSha256Hex_(members[0].pinSalt + ':' + cleanPasscode);
      if (seedCandidate === members[0].pinHash) {
        target = members[0];
        target.name = cleanName;
        sheet.getRange(target.rowIndex, 2).setValue(cleanName);
        sheet.getRange(target.rowIndex, 8).setValue(new Date().toISOString());
      }
    }

    if (!target) {
      cache.put(failKey, String(fails + 1), LOGIN_LOCKOUT_SECONDS);
      throw createAuthError_('Nama anggota tidak ditemukan atau PIN salah.');
    }

    if (target.status !== 'active') {
      throw createForbiddenError_('Akun anggota keluarga ini sedang dinonaktifkan oleh Admin.');
    }

    var candidateHash = computeSha256Hex_(target.pinSalt + ':' + cleanPasscode);
    if (candidateHash !== target.pinHash) {
      cache.put(failKey, String(fails + 1), LOGIN_LOCKOUT_SECONDS);
      throw createAuthError_('Nama anggota tidak ditemukan atau PIN salah.');
    }
  } else {
    var inactiveMatch = null;
    for (var j = 0; j < members.length; j++) {
      var m = members[j];
      var mHash = computeSha256Hex_(m.pinSalt + ':' + cleanPasscode);
      if (mHash === m.pinHash) {
        if (m.status === 'active') {
          target = m;
          break;
        }
        if (!inactiveMatch) {
          inactiveMatch = m;
        }
      }
    }

    if (!target) {
      if (inactiveMatch) {
        throw createForbiddenError_('Akun anggota keluarga ini sedang dinonaktifkan oleh Admin.');
      }
      cache.put(failKey, String(fails + 1), LOGIN_LOCKOUT_SECONDS);
      throw createAuthError_('PIN / Passcode salah.');
    }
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
      memberId: target.id,
      name: target.name,
      role: target.role,
      expiresAt: expiresAt
    });
    writeSessions_(sessions);
  } finally {
    lock.releaseLock();
  }

  var user = {
    memberId: target.id,
    name: target.name,
    email: target.name,
    role: target.role
  };
  cache.put('berkala_sess_' + token, JSON.stringify(user), 300);

  return {
    token: token,
    user: user
  };
}

/**
 * Memverifikasi token sesi dari frontend.
 * @param {string} token
 * @return {{memberId: string, name: string, email: string, role: string}}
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
      if (cachedUser && cachedUser.name && cachedUser.memberId) {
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
        memberId: sessions[i].memberId || '',
        name: sessions[i].name,
        email: sessions[i].name,
        role: sessions[i].role || 'admin'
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
 * Mengubah PIN milik anggota yang sedang login.
 */
function changePasscode(currentPasscode, newPasscode, currentToken, user) {
  if (!user || !user.memberId) {
    throw createAuthError_('Sesi tidak valid. Silakan masuk kembali.');
  }
  return updateOwnPin_(user.memberId, currentPasscode, newPasscode, currentToken);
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
