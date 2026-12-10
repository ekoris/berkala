/**
 * BerKala - Layanan Manajemen Anggota Keluarga (Google Sheets: Members)
 */

var MEMBERS_HEADERS = [
  'id',
  'name',
  'role',
  'pin_salt',
  'pin_hash',
  'status',
  'created_at',
  'updated_at'
];

/**
 * Memastikan sheet Members tersedia dan minimal memiliki 1 Admin awal.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} spreadsheet
 */
function ensureMembersSheet_(spreadsheet) {
  var sheet = spreadsheet.getSheetByName('Members');
  if (!sheet) {
    sheet = spreadsheet.insertSheet('Members');
    sheet.appendRow(MEMBERS_HEADERS);
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.appendRow(MEMBERS_HEADERS);
    sheet.setFrozenRows(1);
  }

  if (sheet.getLastRow() < 2) {
    var props = PropertiesService.getScriptProperties();
    var salt = props.getProperty(PROP_KEYS.PASSCODE_SALT) || '';
    var hash = props.getProperty(PROP_KEYS.PASSCODE_HASH) || '';
    if (!salt || !hash) {
      setPasscode_(DEFAULT_INITIAL_PASSCODE);
      salt = props.getProperty(PROP_KEYS.PASSCODE_SALT) || '';
      hash = props.getProperty(PROP_KEYS.PASSCODE_HASH) || '';
    }
    var now = new Date().toISOString();
    sheet.appendRow([
      Utilities.getUuid(),
      'Admin Keluarga',
      'admin',
      salt,
      hash,
      'active',
      now,
      now
    ]);
  }
}

function getMembersSheet_() {
  var cfg = getConfig();
  if (!cfg.sheetId) {
    throw createConfigError_('SHEET_ID belum dikonfigurasi.');
  }
  var ss = SpreadsheetApp.openById(cfg.sheetId);
  ensureMembersSheet_(ss);
  return ss.getSheetByName('Members');
}

function readAllMembersRaw_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return [];
  }
  var rows = sheet.getRange(2, 1, lastRow - 1, 8).getValues();
  var result = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (!String(r[0] || '').trim()) {
      continue;
    }
    result.push({
      rowIndex: i + 2,
      id: String(r[0]),
      name: String(r[1] || ''),
      role: String(r[2] || 'member') === 'admin' ? 'admin' : 'member',
      pinSalt: String(r[3] || ''),
      pinHash: String(r[4] || ''),
      status: String(r[5] || 'active') === 'inactive' ? 'inactive' : 'active',
      createdAt: String(r[6] || ''),
      updatedAt: String(r[7] || '')
    });
  }
  return result;
}

function sanitizeMember_(m) {
  return {
    id: m.id,
    name: m.name,
    role: m.role,
    status: m.status,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt
  };
}

function assertAdmin_(actor) {
  if (!actor || actor.role !== 'admin') {
    throw createForbiddenError_('Akses ditolak: fitur ini hanya untuk Admin Keluarga.');
  }
}

function countActiveAdmins_(members) {
  return members.filter(function (m) {
    return m.role === 'admin' && m.status === 'active';
  }).length;
}

/**
 * Menampilkan daftar anggota keluarga (tanpa hash/salt PIN).
 */
function listMembers() {
  ensureInitialized_();
  var sheet = getMembersSheet_();
  var members = readAllMembersRaw_(sheet).map(sanitizeMember_);
  members.sort(function (a, b) {
    if (a.role !== b.role) {
      return a.role === 'admin' ? -1 : 1;
    }
    return a.name.localeCompare(b.name);
  });
  return { members: members };
}

/**
 * Menambahkan anggota keluarga baru (khusus Admin).
 */
function createMember(data, actor) {
  assertAdmin_(actor);

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var payload = data || {};
    var name = String(payload.name || '').trim();
    var role = String(payload.role || 'member').trim() === 'admin' ? 'admin' : 'member';
    var pin = String(payload.pin || '').trim();

    if (!name) {
      throw new Error('Nama anggota keluarga wajib diisi.');
    }
    if (pin.length < 6) {
      throw new Error('PIN / Passcode minimal 6 karakter.');
    }

    var sheet = getMembersSheet_();
    var existing = readAllMembersRaw_(sheet);
    var duplicate = existing.some(function (m) {
      return m.name.toLowerCase() === name.toLowerCase();
    });
    if (duplicate) {
      throw new Error('Nama anggota "' + name + '" sudah terdaftar.');
    }

    var id = Utilities.getUuid();
    var salt = Utilities.getUuid();
    var hash = computeSha256Hex_(salt + ':' + pin);
    var now = new Date().toISOString();

    sheet.appendRow([id, name, role, salt, hash, 'active', now, now]);

    return {
      id: id,
      name: name,
      role: role,
      status: 'active',
      createdAt: now,
      updatedAt: now
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Memperbarui data, peran, status, atau mereset PIN anggota keluarga (khusus Admin).
 */
function updateMember(id, data, actor) {
  assertAdmin_(actor);
  if (!id) {
    throw new Error('ID anggota wajib disertakan.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var sheet = getMembersSheet_();
    var members = readAllMembersRaw_(sheet);
    var target = null;
    for (var i = 0; i < members.length; i++) {
      if (members[i].id === String(id)) {
        target = members[i];
        break;
      }
    }
    if (!target) {
      throw new Error('Anggota keluarga tidak ditemukan.');
    }

    var payload = data || {};
    var nextName = payload.name !== undefined ? String(payload.name).trim() : target.name;
    if (!nextName) {
      throw new Error('Nama anggota keluarga tidak boleh kosong.');
    }

    var duplicate = members.some(function (m) {
      return m.id !== target.id && m.name.toLowerCase() === nextName.toLowerCase();
    });
    if (duplicate) {
      throw new Error('Nama anggota "' + nextName + '" sudah digunakan.');
    }

    var nextRole =
      payload.role !== undefined
        ? String(payload.role).trim() === 'admin'
          ? 'admin'
          : 'member'
        : target.role;

    var nextStatus =
      payload.status !== undefined
        ? String(payload.status).trim() === 'inactive'
          ? 'inactive'
          : 'active'
        : target.status;

    if (actor.memberId === target.id) {
      if (nextStatus !== 'active') {
        throw new Error('Anda tidak dapat menonaktifkan akun Anda sendiri.');
      }
      if (nextRole !== 'admin') {
        throw new Error('Anda tidak dapat menurunkan peran Admin akun Anda sendiri.');
      }
    }

    // Pastikan selalu ada minimal 1 admin aktif
    var simulated = members.map(function (m) {
      if (m.id !== target.id) return m;
      return { role: nextRole, status: nextStatus };
    });
    if (countActiveAdmins_(simulated) < 1) {
      throw new Error('Harus ada minimal 1 Admin Keluarga yang aktif.');
    }

    var nextSalt = target.pinSalt;
    var nextHash = target.pinHash;
    var pinReset = false;
    if (payload.newPin !== undefined && String(payload.newPin).trim() !== '') {
      var cleanPin = String(payload.newPin).trim();
      if (cleanPin.length < 6) {
        throw new Error('PIN baru minimal 6 karakter.');
      }
      nextSalt = Utilities.getUuid();
      nextHash = computeSha256Hex_(nextSalt + ':' + cleanPin);
      pinReset = true;
    }

    var now = new Date().toISOString();
    sheet
      .getRange(target.rowIndex, 2, 1, 7)
      .setValues([[nextName, nextRole, nextSalt, nextHash, nextStatus, target.createdAt, now]]);

    if (nextStatus === 'inactive' || pinReset) {
      revokeSessionsByMemberId_(target.id);
    }

    return {
      id: target.id,
      name: nextName,
      role: nextRole,
      status: nextStatus,
      createdAt: target.createdAt,
      updatedAt: now
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Menghapus anggota keluarga (khusus Admin).
 */
function deleteMember(id, actor) {
  assertAdmin_(actor);
  if (!id) {
    throw new Error('ID anggota wajib disertakan.');
  }
  if (actor.memberId === String(id)) {
    throw new Error('Anda tidak dapat menghapus akun Anda sendiri.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var sheet = getMembersSheet_();
    var members = readAllMembersRaw_(sheet);
    var target = null;
    for (var i = 0; i < members.length; i++) {
      if (members[i].id === String(id)) {
        target = members[i];
        break;
      }
    }
    if (!target) {
      throw new Error('Anggota keluarga tidak ditemukan.');
    }

    var remaining = members.filter(function (m) {
      return m.id !== target.id;
    });
    if (countActiveAdmins_(remaining) < 1) {
      throw new Error('Tidak dapat menghapus satu-satunya Admin Keluarga yang aktif.');
    }

    sheet.deleteRow(target.rowIndex);
    revokeSessionsByMemberId_(target.id);

    return { id: target.id, deleted: true };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Mengubah PIN milik anggota yang sedang login.
 */
function updateOwnPin_(memberId, currentPin, newPin, currentToken) {
  var cleanNew = String(newPin || '').trim();
  if (cleanNew.length < 6) {
    throw new Error('PIN baru minimal 6 karakter.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var sheet = getMembersSheet_();
    var members = readAllMembersRaw_(sheet);
    var target = null;
    for (var i = 0; i < members.length; i++) {
      if (members[i].id === String(memberId)) {
        target = members[i];
        break;
      }
    }
    if (!target) {
      throw new Error('Data anggota tidak ditemukan.');
    }

    var candidateHash = computeSha256Hex_(
      target.pinSalt + ':' + String(currentPin || '').trim()
    );
    if (candidateHash !== target.pinHash) {
      throw new Error('PIN saat ini salah.');
    }

    var nextSalt = Utilities.getUuid();
    var nextHash = computeSha256Hex_(nextSalt + ':' + cleanNew);
    var now = new Date().toISOString();

    sheet.getRange(target.rowIndex, 4, 1, 2).setValues([[nextSalt, nextHash]]);
    sheet.getRange(target.rowIndex, 8).setValue(now);

    revokeSessionsByMemberId_(target.id, currentToken);
    return { changed: true };
  } finally {
    lock.releaseLock();
  }
}
