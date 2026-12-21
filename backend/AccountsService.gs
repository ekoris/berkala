/**
 * BerKala - Layanan Brankas Akun Keluarga & Pribadi (Google Sheets)
 * Password/PIN disimpan dalam bentuk terenkripsi (AES-GCM dari sisi klien).
 */

var ACCOUNTS_HEADERS = [
  'id',
  'service_name',
  'category',
  'username',
  'secret_enc',
  'url',
  'notes',
  'visibility',
  'owner_id',
  'owner_name',
  'created_at',
  'updated_at',
  'updated_by',
  'tag'
];

function normalizeAccountTag_(raw) {
  var first = String(raw || '').split(',')[0].trim();
  return first.replace(/^#+/, '').trim();
}

/**
 * Memastikan sheet Accounts tersedia beserta header-nya.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} spreadsheet
 */
function ensureAccountsSheet_(spreadsheet) {
  var sheet = spreadsheet.getSheetByName('Accounts');
  if (!sheet) {
    sheet = spreadsheet.insertSheet('Accounts');
    sheet.appendRow(ACCOUNTS_HEADERS);
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.appendRow(ACCOUNTS_HEADERS);
    sheet.setFrozenRows(1);
  } else if (sheet.getLastColumn() < ACCOUNTS_HEADERS.length) {
    sheet.getRange(1, 1, 1, ACCOUNTS_HEADERS.length).setValues([ACCOUNTS_HEADERS]);
  }
  return sheet;
}

function getAccountsSheet_() {
  var config = getConfig();
  if (!config.sheetId) {
    throw createConfigError_('SHEET_ID belum dikonfigurasi. Jalankan setupInitial() di editor GAS.');
  }
  var ss = SpreadsheetApp.openById(config.sheetId);
  return ensureAccountsSheet_(ss);
}

function mapAccountRow_(r) {
  return {
    id: String(r[0]),
    serviceName: String(r[1] || ''),
    category: String(r[2] || 'Lainnya'),
    username: String(r[3] || ''),
    secretEnc: String(r[4] || ''),
    url: String(r[5] || ''),
    notes: String(r[6] || ''),
    visibility: String(r[7] || 'family') === 'private' ? 'private' : 'family',
    ownerId: String(r[8] || ''),
    ownerName: String(r[9] || ''),
    createdAt: String(r[10] || ''),
    updatedAt: String(r[11] || ''),
    updatedBy: String(r[12] || ''),
    tag: normalizeAccountTag_(r[13] || '')
  };
}

function readAllAccounts_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return [];
  }
  var rows = sheet.getRange(2, 1, lastRow - 1, ACCOUNTS_HEADERS.length).getValues();
  return rows
    .filter(function (r) {
      return String(r[0] || '').trim() !== '';
    })
    .map(mapAccountRow_);
}

function canAccessAccount_(acc, user) {
  if (acc.visibility !== 'private') {
    return true;
  }
  if (!acc.ownerId) {
    return true;
  }
  return acc.ownerId === String((user && user.memberId) || '');
}

/**
 * Mengambil daftar akun yang boleh diakses user (keluarga + pribadi milik sendiri).
 */
function listAccounts(filters, user) {
  var sheet = getAccountsSheet_();
  var all = readAllAccounts_(sheet);

  var opts = filters || {};
  var q = String(opts.query || '').trim().toLowerCase();
  var category = String(opts.category || '').trim().toLowerCase();

  var visible = all.filter(function (acc) {
    if (!canAccessAccount_(acc, user)) {
      return false;
    }
    if (category && acc.category.toLowerCase() !== category) {
      return false;
    }
    if (q) {
      var haystack = (
        acc.serviceName +
        ' ' +
        acc.category +
        ' ' +
        acc.username +
        ' ' +
        acc.notes
      ).toLowerCase();
      if (haystack.indexOf(q) === -1) {
        return false;
      }
    }
    return true;
  });

  visible.sort(function (a, b) {
    return String(a.serviceName).localeCompare(String(b.serviceName));
  });

  return {
    accounts: visible
  };
}

/**
 * Membuat entri akun baru.
 */
function createAccount(payload, user) {
  var p = payload || {};
  var serviceName = String(p.serviceName || '').trim().toUpperCase();
  if (!serviceName) {
    throw new Error('Nama layanan wajib diisi.');
  }

  var sheet = getAccountsSheet_();
  var now = new Date().toISOString();
  var id = Utilities.getUuid();
  var visibility = String(p.visibility || 'family') === 'private' ? 'private' : 'family';
  var ownerId = String((user && user.memberId) || '');
  var ownerName = String((user && user.name) || 'Keluarga');

  var row = [
    id,
    serviceName,
    String(p.category || 'Lainnya').trim() || 'Lainnya',
    String(p.username || '').trim(),
    String(p.secretEnc || '').trim(),
    String(p.url || '').trim(),
    String(p.notes || '').trim(),
    visibility,
    ownerId,
    ownerName,
    now,
    now,
    ownerName,
    normalizeAccountTag_(p.tag)
  ];

  sheet.appendRow(row);
  return {
    account: mapAccountRow_(row)
  };
}

/**
 * Memperbarui entri akun.
 */
function updateAccount(id, payload, user) {
  var targetId = String(id || '').trim();
  if (!targetId) {
    throw new Error('ID akun wajib diisi.');
  }

  var p = payload || {};
  var serviceName = String(p.serviceName || '').trim().toUpperCase();
  if (!serviceName) {
    throw new Error('Nama layanan wajib diisi.');
  }

  var sheet = getAccountsSheet_();
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    throw new Error('Akun tidak ditemukan.');
  }

  var rows = sheet.getRange(2, 1, lastRow - 1, ACCOUNTS_HEADERS.length).getValues();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]) === targetId) {
      var existing = mapAccountRow_(rows[i]);
      if (!canAccessAccount_(existing, user)) {
        throw createAuthError_('Anda tidak memiliki izin mengubah akun pribadi ini.');
      }

      var now = new Date().toISOString();
      var visibility = String(p.visibility || existing.visibility) === 'private' ? 'private' : 'family';
      var updatedBy = String((user && user.name) || 'Keluarga');
      var ownerId = existing.ownerId || String((user && user.memberId) || '');
      var ownerName = existing.ownerName || updatedBy;

      var updatedRow = [
        targetId,
        serviceName,
        String(p.category || 'Lainnya').trim() || 'Lainnya',
        String(p.username || '').trim(),
        p.secretEnc !== undefined ? String(p.secretEnc || '').trim() : existing.secretEnc,
        String(p.url || '').trim(),
        String(p.notes || '').trim(),
        visibility,
        ownerId,
        ownerName,
        existing.createdAt || now,
        now,
        updatedBy,
        p.tag !== undefined ? normalizeAccountTag_(p.tag) : existing.tag
      ];

      sheet.getRange(i + 2, 1, 1, ACCOUNTS_HEADERS.length).setValues([updatedRow]);
      return {
        account: mapAccountRow_(updatedRow)
      };
    }
  }

  throw new Error('Akun tidak ditemukan.');
}

/**
 * Menghapus entri akun.
 */
function deleteAccount(id, user) {
  var targetId = String(id || '').trim();
  if (!targetId) {
    throw new Error('ID akun wajib diisi.');
  }

  var sheet = getAccountsSheet_();
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    throw new Error('Akun tidak ditemukan.');
  }

  var rows = sheet.getRange(2, 1, lastRow - 1, ACCOUNTS_HEADERS.length).getValues();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]) === targetId) {
      var existing = mapAccountRow_(rows[i]);
      if (!canAccessAccount_(existing, user)) {
        throw createAuthError_('Anda tidak memiliki izin menghapus akun pribadi ini.');
      }
      sheet.deleteRow(i + 2);
      return { deletedId: targetId };
    }
  }

  throw new Error('Akun tidak ditemukan.');
}
