/**
 * BerKala - Konfigurasi & Inisialisasi Awal
 *
 * Script Properties yang digunakan:
 * - ROOT_FOLDER_ID  : ID folder utama "BerKala - Arsip Keluarga" di Google Drive
 * - SHEET_ID        : ID Google Spreadsheet "BerKala - Database Catatan"
 * - PASSCODE_SALT   : Salt acak untuk hashing PIN / Passcode keluarga
 * - PASSCODE_HASH   : SHA-256 hash dari salt + ':' + passcode
 * - ACTIVE_SESSIONS : Daftar sesi login aktif (JSON array)
 */

var PROP_KEYS = {
  ROOT_FOLDER_ID: 'ROOT_FOLDER_ID',
  SHEET_ID: 'SHEET_ID',
  PASSCODE_SALT: 'PASSCODE_SALT',
  PASSCODE_HASH: 'PASSCODE_HASH',
  ACTIVE_SESSIONS: 'ACTIVE_SESSIONS'
};

var DEFAULT_INITIAL_PASSCODE = 'berkala2026';

var STARTER_FOLDERS = ['Ayah', 'Mama', 'Kala'];

var STARTER_LABELS = [
  { name: 'Penting', color: '#B8502D' },
  { name: 'Keuangan', color: '#1E4D3B' },
  { name: 'Kesehatan', color: '#2B6CB0' },
  { name: 'Rumah', color: '#744210' },
  { name: 'Pendidikan', color: '#553C9A' }
];

var NOTES_HEADERS = [
  'id',
  'title',
  'content',
  'labels_json',
  'pinned',
  'created_at',
  'updated_at',
  'created_by',
  'updated_by'
];

var LABELS_HEADERS = ['id', 'name', 'color', 'created_at'];

/**
 * Menghitung SHA-256 hex digest.
 * @param {string} input
 * @return {string}
 */
function computeSha256Hex_(input) {
  var rawBytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(input),
    Utilities.Charset.UTF_8
  );
  return rawBytes
    .map(function (b) {
      var v = b < 0 ? b + 256 : b;
      return ('0' + v.toString(16)).slice(-2);
    })
    .join('');
}

/**
 * Mengambil konfigurasi aktif dari Script Properties.
 * @return {{rootFolderId: string, sheetId: string, hasPasscode: boolean}}
 */
function getConfig() {
  var props = PropertiesService.getScriptProperties();
  return {
    rootFolderId: (props.getProperty(PROP_KEYS.ROOT_FOLDER_ID) || '').trim(),
    sheetId: (props.getProperty(PROP_KEYS.SHEET_ID) || '').trim(),
    hasPasscode: Boolean((props.getProperty(PROP_KEYS.PASSCODE_HASH) || '').trim())
  };
}

/**
 * Menyimpan PIN / Passcode baru dengan salt acak + SHA-256.
 * @param {string} plainPasscode
 */
function setPasscode_(plainPasscode) {
  var clean = String(plainPasscode || '').trim();
  if (clean.length < 6) {
    throw new Error('PIN / Passcode minimal 6 karakter.');
  }
  var salt = Utilities.getUuid();
  var hash = computeSha256Hex_(salt + ':' + clean);
  var props = PropertiesService.getScriptProperties();
  props.setProperty(PROP_KEYS.PASSCODE_SALT, salt);
  props.setProperty(PROP_KEYS.PASSCODE_HASH, hash);
}

/**
 * Memastikan folder Drive, Spreadsheet, dan Passcode awal sudah tersedia.
 * Aman dipanggil berkali-kali (idempoten).
 */
function ensureInitialized_() {
  var cfg = getConfig();
  if (!cfg.rootFolderId || !cfg.sheetId || !cfg.hasPasscode) {
    setupInitial();
  }
}

/**
 * Inisialisasi folder utama di Google Drive, Spreadsheet database catatan,
 * dan PIN / Passcode awal keluarga ("berkala2026").
 */
function setupInitial() {
  var props = PropertiesService.getScriptProperties();
  var rootFolderId = props.getProperty(PROP_KEYS.ROOT_FOLDER_ID);
  var rootFolder = null;

  if (rootFolderId) {
    try {
      rootFolder = DriveApp.getFolderById(rootFolderId);
    } catch (err) {
      rootFolder = null;
    }
  }

  if (!rootFolder) {
    rootFolder = DriveApp.createFolder('BerKala - Arsip Keluarga');
    rootFolderId = rootFolder.getId();
    props.setProperty(PROP_KEYS.ROOT_FOLDER_ID, rootFolderId);

    STARTER_FOLDERS.forEach(function (folderName) {
      rootFolder.createFolder(folderName);
    });
    Logger.log('Folder utama dibuat: BerKala - Arsip Keluarga (' + rootFolderId + ')');
  }

  var sheetId = props.getProperty(PROP_KEYS.SHEET_ID);
  var spreadsheet = null;

  if (sheetId) {
    try {
      spreadsheet = SpreadsheetApp.openById(sheetId);
    } catch (err) {
      spreadsheet = null;
    }
  }

  if (!spreadsheet) {
    spreadsheet = SpreadsheetApp.create('BerKala - Database Catatan');
    sheetId = spreadsheet.getId();
    props.setProperty(PROP_KEYS.SHEET_ID, sheetId);

    var sheetFile = DriveApp.getFileById(sheetId);
    sheetFile.moveTo(rootFolder);

    var notesSheet = spreadsheet.getSheets()[0];
    notesSheet.setName('Notes');
    notesSheet.appendRow(NOTES_HEADERS);
    notesSheet.setFrozenRows(1);

    var labelsSheet = spreadsheet.insertSheet('Labels');
    labelsSheet.appendRow(LABELS_HEADERS);
    labelsSheet.setFrozenRows(1);

    var now = new Date().toISOString();
    STARTER_LABELS.forEach(function (lbl) {
      labelsSheet.appendRow([Utilities.getUuid(), lbl.name, lbl.color, now]);
    });

    Logger.log('Spreadsheet database dibuat: BerKala - Database Catatan (' + sheetId + ')');
  } else {
    ensureSheetsSchema_(spreadsheet);
  }

  if (!props.getProperty(PROP_KEYS.PASSCODE_HASH)) {
    setPasscode_(DEFAULT_INITIAL_PASSCODE);
    Logger.log('PIN / Passcode awal disetel ke: ' + DEFAULT_INITIAL_PASSCODE + ' (segera ubah di Pengaturan PWA).');
  }

  if (spreadsheet) {
    ensureMembersSheet_(spreadsheet);
    ensureBillsSheets_(spreadsheet);
    ensureAgendasSheet_(spreadsheet);
    ensureAccountsSheet_(spreadsheet);
    ensureMaintenanceSheets_(spreadsheet);
  }
}

/**
 * Memastikan sheet Notes, Labels, dan Members tersedia beserta header-nya.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} spreadsheet
 */
function ensureSheetsSchema_(spreadsheet) {
  var notesSheet = spreadsheet.getSheetByName('Notes');
  if (!notesSheet) {
    notesSheet = spreadsheet.insertSheet('Notes');
    notesSheet.appendRow(NOTES_HEADERS);
    notesSheet.setFrozenRows(1);
  } else if (notesSheet.getLastRow() === 0) {
    notesSheet.appendRow(NOTES_HEADERS);
    notesSheet.setFrozenRows(1);
  }

  var labelsSheet = spreadsheet.getSheetByName('Labels');
  if (!labelsSheet) {
    labelsSheet = spreadsheet.insertSheet('Labels');
    labelsSheet.appendRow(LABELS_HEADERS);
    labelsSheet.setFrozenRows(1);
  } else if (labelsSheet.getLastRow() === 0) {
    labelsSheet.appendRow(LABELS_HEADERS);
    labelsSheet.setFrozenRows(1);
  }

  ensureMembersSheet_(spreadsheet);
  ensureBillsSheets_(spreadsheet);
  ensureAgendasSheet_(spreadsheet);
  ensureAccountsSheet_(spreadsheet);
  ensureMaintenanceSheets_(spreadsheet);
}
