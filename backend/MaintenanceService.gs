/**
 * BerKala - Layanan Perawatan Berkala (Maintenance & Service Log)
 * Disimpan di Google Sheets: MaintenanceItems & MaintenanceLogs
 */

var MAINTENANCE_ITEMS_HEADERS = [
  'id',
  'name',
  'asset_name',
  'category',
  'interval_value',
  'interval_unit',
  'meter_interval',
  'meter_unit',
  'last_done_date',
  'last_meter',
  'next_due_date',
  'next_meter',
  'last_cost',
  'vendor',
  'notes',
  'created_at',
  'updated_at',
  'updated_by'
];

var MAINTENANCE_LOGS_HEADERS = [
  'id',
  'item_id',
  'done_date',
  'meter_reading',
  'cost',
  'vendor',
  'notes',
  'created_at',
  'created_by',
  'updated_at'
];

var MAINTENANCE_CATEGORIES = [
  'Kendaraan',
  'Rumah & AC',
  'Elektronik',
  'Kesehatan',
  'Lainnya'
];

/**
 * Memastikan sheet MaintenanceItems dan MaintenanceLogs tersedia beserta header-nya.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} spreadsheet
 */
function ensureMaintenanceSheets_(spreadsheet) {
  var itemsSheet = spreadsheet.getSheetByName('MaintenanceItems');
  if (!itemsSheet) {
    itemsSheet = spreadsheet.insertSheet('MaintenanceItems');
    itemsSheet.appendRow(MAINTENANCE_ITEMS_HEADERS);
    itemsSheet.setFrozenRows(1);
  } else if (itemsSheet.getLastRow() === 0) {
    itemsSheet.appendRow(MAINTENANCE_ITEMS_HEADERS);
    itemsSheet.setFrozenRows(1);
  } else if (itemsSheet.getLastColumn() < MAINTENANCE_ITEMS_HEADERS.length) {
    itemsSheet
      .getRange(1, 1, 1, MAINTENANCE_ITEMS_HEADERS.length)
      .setValues([MAINTENANCE_ITEMS_HEADERS]);
  }

  var logsSheet = spreadsheet.getSheetByName('MaintenanceLogs');
  if (!logsSheet) {
    logsSheet = spreadsheet.insertSheet('MaintenanceLogs');
    logsSheet.appendRow(MAINTENANCE_LOGS_HEADERS);
    logsSheet.setFrozenRows(1);
  } else if (logsSheet.getLastRow() === 0) {
    logsSheet.appendRow(MAINTENANCE_LOGS_HEADERS);
    logsSheet.setFrozenRows(1);
  } else if (logsSheet.getLastColumn() < MAINTENANCE_LOGS_HEADERS.length) {
    logsSheet
      .getRange(1, 1, 1, MAINTENANCE_LOGS_HEADERS.length)
      .setValues([MAINTENANCE_LOGS_HEADERS]);
  }
}

function getMaintenanceContext_() {
  var cfg = getConfig();
  if (!cfg.sheetId) {
    throw createConfigError_('SHEET_ID belum dikonfigurasi. Jalankan setupInitial() di editor GAS.');
  }
  var ss = SpreadsheetApp.openById(cfg.sheetId);
  ensureMaintenanceSheets_(ss);
  return {
    ss: ss,
    itemsSheet: ss.getSheetByName('MaintenanceItems'),
    logsSheet: ss.getSheetByName('MaintenanceLogs')
  };
}

function normalizeYmd_(raw) {
  var clean = String(raw || '').replace(/^'/, '').trim();
  if (!clean) {
    return '';
  }
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(clean)) {
    throw new Error('Format tanggal tidak valid. Gunakan format YYYY-MM-DD.');
  }
  var parts = clean.split('-');
  var y = parseInt(parts[0], 10);
  var m = parseInt(parts[1], 10);
  var d = parseInt(parts[2], 10);
  var dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() + 1 !== m ||
    dt.getUTCDate() !== d
  ) {
    throw new Error('Tanggal kalender tidak valid: ' + clean);
  }
  return clean;
}

function formatYmdCell_(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  return String(val || '').replace(/^'/, '').trim();
}

function addIntervalToDate_(ymd, value, unit) {
  var cleanYmd = normalizeYmd_(ymd);
  var val = Math.round(Number(value) || 0);
  var u = normalizeIntervalUnit_(unit);
  if (!cleanYmd || val <= 0 || !u) {
    return '';
  }

  var parts = cleanYmd.split('-');
  var y = parseInt(parts[0], 10);
  var m = parseInt(parts[1], 10);
  var d = parseInt(parts[2], 10);

  if (u === 'days') {
    var dtDays = new Date(Date.UTC(y, m - 1, d + val));
    return formatUtcYmd_(dtDays);
  }
  if (u === 'weeks') {
    var dtWeeks = new Date(Date.UTC(y, m - 1, d + val * 7));
    return formatUtcYmd_(dtWeeks);
  }
  if (u === 'months') {
    var totalMonths = m - 1 + val;
    var targetYear = y + Math.floor(totalMonths / 12);
    var targetMonthIdx = ((totalMonths % 12) + 12) % 12;
    var daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonthIdx + 1, 0)).getUTCDate();
    var clampedDay = Math.min(d, daysInTargetMonth);
    return formatUtcYmd_(new Date(Date.UTC(targetYear, targetMonthIdx, clampedDay)));
  }
  if (u === 'years') {
    var targetYearY = y + val;
    var daysInFebOrMonth = new Date(Date.UTC(targetYearY, m, 0)).getUTCDate();
    var clampedDayY = Math.min(d, daysInFebOrMonth);
    return formatUtcYmd_(new Date(Date.UTC(targetYearY, m - 1, clampedDayY)));
  }
  return '';
}

function formatUtcYmd_(dt) {
  var y = dt.getUTCFullYear();
  var m = ('0' + (dt.getUTCMonth() + 1)).slice(-2);
  var d = ('0' + dt.getUTCDate()).slice(-2);
  return y + '-' + m + '-' + d;
}

function normalizeMaintenanceCategory_(val) {
  var clean = String(val || '').trim();
  for (var i = 0; i < MAINTENANCE_CATEGORIES.length; i++) {
    if (MAINTENANCE_CATEGORIES[i].toLowerCase() === clean.toLowerCase()) {
      return MAINTENANCE_CATEGORIES[i];
    }
  }
  return 'Lainnya';
}

function normalizeIntervalUnit_(val) {
  var clean = String(val || '').trim().toLowerCase();
  if (clean === 'days' || clean === 'weeks' || clean === 'months' || clean === 'years') {
    return clean;
  }
  return '';
}

function parseOptionalMeter_(val) {
  if (val === '' || val === null || val === undefined) {
    return '';
  }
  var num = Number(val);
  if (isNaN(num) || num < 0) {
    return '';
  }
  return Math.round(num);
}

function parseMaintNonNegInt_(val) {
  if (val === '' || val === null || val === undefined) {
    return 0;
  }
  var num = Number(val);
  if (isNaN(num) || num < 0) {
    return 0;
  }
  return Math.round(num);
}

function mapMaintenanceItemRow_(r, rowIndex) {
  return {
    rowIndex: rowIndex,
    id: String(r[0]),
    name: String(r[1] || ''),
    assetName: String(r[2] || ''),
    category: normalizeMaintenanceCategory_(r[3]),
    intervalValue: parseMaintNonNegInt_(r[4]),
    intervalUnit: normalizeIntervalUnit_(r[5]),
    meterInterval: parseMaintNonNegInt_(r[6]),
    meterUnit: String(r[7] || '').trim(),
    lastDoneDate: formatYmdCell_(r[8]),
    lastMeter: parseOptionalMeter_(r[9]),
    nextDueDate: formatYmdCell_(r[10]),
    nextMeter: parseOptionalMeter_(r[11]),
    lastCost: parseMaintNonNegInt_(r[12]),
    vendor: String(r[13] || ''),
    notes: String(r[14] || ''),
    createdAt: String(r[15] || ''),
    updatedAt: String(r[16] || ''),
    updatedBy: String(r[17] || '')
  };
}

function sanitizeMaintenanceItem_(m) {
  return {
    id: m.id,
    name: m.name,
    assetName: m.assetName,
    category: m.category,
    intervalValue: m.intervalValue,
    intervalUnit: m.intervalUnit,
    meterInterval: m.meterInterval,
    meterUnit: m.meterUnit,
    lastDoneDate: m.lastDoneDate,
    lastMeter: m.lastMeter,
    nextDueDate: m.nextDueDate,
    nextMeter: m.nextMeter,
    lastCost: m.lastCost,
    vendor: m.vendor,
    notes: m.notes,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
    updatedBy: m.updatedBy
  };
}

function itemToRowValues_(m) {
  return [
    m.id,
    escapeSheetText_(m.name),
    escapeSheetText_(m.assetName),
    escapeSheetText_(m.category),
    m.intervalValue,
    m.intervalUnit,
    m.meterInterval,
    escapeSheetText_(m.meterUnit),
    m.lastDoneDate ? "'" + m.lastDoneDate : '',
    m.lastMeter === '' ? '' : m.lastMeter,
    m.nextDueDate ? "'" + m.nextDueDate : '',
    m.nextMeter === '' ? '' : m.nextMeter,
    m.lastCost,
    escapeSheetText_(m.vendor),
    escapeSheetText_(m.notes),
    m.createdAt,
    m.updatedAt,
    m.updatedBy
  ];
}

function mapMaintenanceLogRow_(r, rowIndex) {
  return {
    rowIndex: rowIndex,
    id: String(r[0]),
    itemId: String(r[1] || ''),
    doneDate: formatYmdCell_(r[2]),
    meterReading: parseOptionalMeter_(r[3]),
    cost: parseMaintNonNegInt_(r[4]),
    vendor: String(r[5] || ''),
    notes: String(r[6] || ''),
    createdAt: String(r[7] || ''),
    createdBy: String(r[8] || ''),
    updatedAt: String(r[9] || '')
  };
}

function sanitizeMaintenanceLog_(l) {
  return {
    id: l.id,
    itemId: l.itemId,
    doneDate: l.doneDate,
    meterReading: l.meterReading,
    cost: l.cost,
    vendor: l.vendor,
    notes: l.notes,
    createdAt: l.createdAt,
    createdBy: l.createdBy,
    updatedAt: l.updatedAt
  };
}

function readAllMaintenanceItems_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return [];
  }
  var rows = sheet.getRange(2, 1, lastRow - 1, MAINTENANCE_ITEMS_HEADERS.length).getValues();
  var list = [];
  for (var i = 0; i < rows.length; i++) {
    if (!String(rows[i][0] || '').trim()) {
      continue;
    }
    list.push(mapMaintenanceItemRow_(rows[i], i + 2));
  }
  return list;
}

function readAllMaintenanceLogs_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return [];
  }
  var rows = sheet.getRange(2, 1, lastRow - 1, MAINTENANCE_LOGS_HEADERS.length).getValues();
  var list = [];
  for (var i = 0; i < rows.length; i++) {
    if (!String(rows[i][0] || '').trim()) {
      continue;
    }
    list.push(mapMaintenanceLogRow_(rows[i], i + 2));
  }
  return list;
}

function sortLogsDesc_(a, b) {
  if (a.doneDate !== b.doneDate) {
    return a.doneDate > b.doneDate ? -1 : 1;
  }
  if (a.createdAt !== b.createdAt) {
    return a.createdAt > b.createdAt ? -1 : 1;
  }
  return 0;
}

function recomputeItemFromLogs_(item, itemLogs) {
  var sorted = itemLogs.slice().sort(sortLogsDesc_);
  if (sorted.length > 0) {
    var latest = sorted[0];
    item.lastDoneDate = latest.doneDate;
    item.lastMeter = latest.meterReading;
    item.lastCost = latest.cost;
    if (latest.vendor) {
      item.vendor = latest.vendor;
    }
    item.nextDueDate =
      item.intervalValue > 0 && item.intervalUnit && item.lastDoneDate
        ? addIntervalToDate_(item.lastDoneDate, item.intervalValue, item.intervalUnit)
        : '';
    item.nextMeter =
      item.lastMeter !== '' && item.meterInterval > 0
        ? item.lastMeter + item.meterInterval
        : '';
  } else {
    item.lastDoneDate = '';
    item.lastMeter = '';
    item.nextDueDate = '';
    item.nextMeter = '';
    item.lastCost = 0;
  }
  return item;
}

/**
 * Mengambil seluruh daftar item perawatan beserta riwayat log-nya.
 */
function listMaintenance(filters) {
  ensureInitialized_();
  var ctx = getMaintenanceContext_();
  var items = readAllMaintenanceItems_(ctx.itemsSheet).map(sanitizeMaintenanceItem_);
  var logs = readAllMaintenanceLogs_(ctx.logsSheet).map(sanitizeMaintenanceLog_);
  logs.sort(sortLogsDesc_);
  return {
    items: items,
    logs: logs
  };
}

/**
 * Membuat item perawatan berkala baru.
 * Jika lastDoneDate diisi, otomatis membuat 1 entri riwayat awal.
 */
function createMaintenanceItem(data, userName) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var p = data || {};
    var name = String(p.name || '').trim();
    if (!name) {
      throw new Error('Nama perawatan wajib diisi.');
    }

    var assetName = String(p.assetName || '').trim();
    var category = normalizeMaintenanceCategory_(p.category);
    var intervalValue = parseMaintNonNegInt_(p.intervalValue);
    var intervalUnit = intervalValue > 0 ? normalizeIntervalUnit_(p.intervalUnit) || 'months' : '';
    var meterInterval = parseMaintNonNegInt_(p.meterInterval);
    var meterUnit = meterInterval > 0 ? String(p.meterUnit || 'km').trim() || 'km' : String(p.meterUnit || '').trim();
    var lastDoneDate = normalizeYmd_(p.lastDoneDate);
    var lastMeter = parseOptionalMeter_(p.lastMeter);
    var explicitNextDue = normalizeYmd_(p.nextDueDate);
    var nextDueDate = explicitNextDue;
    if (!nextDueDate && lastDoneDate && intervalValue > 0 && intervalUnit) {
      nextDueDate = addIntervalToDate_(lastDoneDate, intervalValue, intervalUnit);
    }
    var nextMeter =
      lastMeter !== '' && meterInterval > 0 ? lastMeter + meterInterval : '';
    var lastCost = parseMaintNonNegInt_(p.lastCost);
    var vendor = String(p.vendor || '').trim();
    var notes = String(p.notes || '').trim();

    var now = new Date().toISOString();
    var actor = String(userName || 'Keluarga');
    var id = Utilities.getUuid();

    var item = {
      id: id,
      name: name,
      assetName: assetName,
      category: category,
      intervalValue: intervalValue,
      intervalUnit: intervalUnit,
      meterInterval: meterInterval,
      meterUnit: meterUnit,
      lastDoneDate: lastDoneDate,
      lastMeter: lastMeter,
      nextDueDate: nextDueDate,
      nextMeter: nextMeter,
      lastCost: lastCost,
      vendor: vendor,
      notes: notes,
      createdAt: now,
      updatedAt: now,
      updatedBy: actor
    };

    var ctx = getMaintenanceContext_();
    ctx.itemsSheet.appendRow(itemToRowValues_(item));

    var initialLog = null;
    if (lastDoneDate) {
      var logId = Utilities.getUuid();
      initialLog = {
        id: logId,
        itemId: id,
        doneDate: lastDoneDate,
        meterReading: lastMeter,
        cost: lastCost,
        vendor: vendor,
        notes: notes ? 'Catatan awal: ' + notes : 'Pencatatan awal',
        createdAt: now,
        createdBy: actor,
        updatedAt: now
      };
      ctx.logsSheet.appendRow([
        initialLog.id,
        initialLog.itemId,
        "'" + initialLog.doneDate,
        initialLog.meterReading === '' ? '' : initialLog.meterReading,
        initialLog.cost,
        escapeSheetText_(initialLog.vendor),
        escapeSheetText_(initialLog.notes),
        initialLog.createdAt,
        initialLog.createdBy,
        initialLog.updatedAt
      ]);
    }

    return {
      item: sanitizeMaintenanceItem_(item),
      initialLog: initialLog
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Memperbarui item perawatan berkala.
 */
function updateMaintenanceItem(id, data, userName) {
  var targetId = String(id || '').trim();
  if (!targetId) {
    throw new Error('ID item perawatan wajib disertakan.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var ctx = getMaintenanceContext_();
    var items = readAllMaintenanceItems_(ctx.itemsSheet);
    var target = null;
    for (var i = 0; i < items.length; i++) {
      if (items[i].id === targetId) {
        target = items[i];
        break;
      }
    }
    if (!target) {
      throw new Error('Item perawatan tidak ditemukan.');
    }

    var p = data || {};
    var name = p.name !== undefined ? String(p.name).trim() : target.name;
    if (!name) {
      throw new Error('Nama perawatan tidak boleh kosong.');
    }

    var intervalValue =
      p.intervalValue !== undefined ? parseMaintNonNegInt_(p.intervalValue) : target.intervalValue;
    var intervalUnit =
      intervalValue > 0
        ? p.intervalUnit !== undefined
          ? normalizeIntervalUnit_(p.intervalUnit) || 'months'
          : target.intervalUnit || 'months'
        : '';
    var meterInterval =
      p.meterInterval !== undefined ? parseMaintNonNegInt_(p.meterInterval) : target.meterInterval;
    var meterUnit =
      p.meterUnit !== undefined ? String(p.meterUnit || '').trim() : target.meterUnit;
    if (meterInterval > 0 && !meterUnit) {
      meterUnit = 'km';
    }

    var lastDoneDate =
      p.lastDoneDate !== undefined ? normalizeYmd_(p.lastDoneDate) : target.lastDoneDate;
    var lastMeter =
      p.lastMeter !== undefined ? parseOptionalMeter_(p.lastMeter) : target.lastMeter;

    var nextDueDate =
      p.nextDueDate !== undefined ? normalizeYmd_(p.nextDueDate) : target.nextDueDate;
    if (!nextDueDate && lastDoneDate && intervalValue > 0 && intervalUnit) {
      nextDueDate = addIntervalToDate_(lastDoneDate, intervalValue, intervalUnit);
    }

    var nextMeter =
      lastMeter !== '' && meterInterval > 0 ? lastMeter + meterInterval : '';

    var now = new Date().toISOString();
    var updated = {
      rowIndex: target.rowIndex,
      id: target.id,
      name: name,
      assetName: p.assetName !== undefined ? String(p.assetName || '').trim() : target.assetName,
      category:
        p.category !== undefined ? normalizeMaintenanceCategory_(p.category) : target.category,
      intervalValue: intervalValue,
      intervalUnit: intervalUnit,
      meterInterval: meterInterval,
      meterUnit: meterUnit,
      lastDoneDate: lastDoneDate,
      lastMeter: lastMeter,
      nextDueDate: nextDueDate,
      nextMeter: nextMeter,
      lastCost: p.lastCost !== undefined ? parseMaintNonNegInt_(p.lastCost) : target.lastCost,
      vendor: p.vendor !== undefined ? String(p.vendor || '').trim() : target.vendor,
      notes: p.notes !== undefined ? String(p.notes || '').trim() : target.notes,
      createdAt: target.createdAt || now,
      updatedAt: now,
      updatedBy: String(userName || 'Keluarga')
    };

    ctx.itemsSheet
      .getRange(target.rowIndex, 1, 1, MAINTENANCE_ITEMS_HEADERS.length)
      .setValues([itemToRowValues_(updated)]);

    return {
      item: sanitizeMaintenanceItem_(updated)
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Menghapus item perawatan beserta seluruh riwayat log-nya.
 */
function deleteMaintenanceItem(id) {
  var targetId = String(id || '').trim();
  if (!targetId) {
    throw new Error('ID item perawatan wajib disertakan.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var ctx = getMaintenanceContext_();
    var items = readAllMaintenanceItems_(ctx.itemsSheet);
    var target = null;
    for (var i = 0; i < items.length; i++) {
      if (items[i].id === targetId) {
        target = items[i];
        break;
      }
    }
    if (!target) {
      throw new Error('Item perawatan tidak ditemukan.');
    }

    ctx.itemsSheet.deleteRow(target.rowIndex);

    var logs = readAllMaintenanceLogs_(ctx.logsSheet);
    for (var j = logs.length - 1; j >= 0; j--) {
      if (logs[j].itemId === targetId) {
        ctx.logsSheet.deleteRow(logs[j].rowIndex);
      }
    }

    return { id: targetId, deleted: true };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Mencatat bahwa suatu perawatan telah dilakukan (menambah log & memperbarui jadwal berikutnya).
 */
function logMaintenanceDone(data, userName) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var p = data || {};
    var itemId = String(p.itemId || '').trim();
    if (!itemId) {
      throw new Error('ID item perawatan wajib disertakan.');
    }

    var doneDate = normalizeYmd_(p.doneDate);
    if (!doneDate) {
      doneDate = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
    }

    var ctx = getMaintenanceContext_();
    var items = readAllMaintenanceItems_(ctx.itemsSheet);
    var target = null;
    for (var i = 0; i < items.length; i++) {
      if (items[i].id === itemId) {
        target = items[i];
        break;
      }
    }
    if (!target) {
      throw new Error('Item perawatan tidak ditemukan.');
    }

    var meterReading = parseOptionalMeter_(p.meterReading);
    var cost = parseMaintNonNegInt_(p.cost);
    var vendor = String(p.vendor || '').trim();
    var notes = String(p.notes || '').trim();
    var now = new Date().toISOString();
    var actor = String(userName || 'Keluarga');

    var logEntry = {
      id: Utilities.getUuid(),
      itemId: itemId,
      doneDate: doneDate,
      meterReading: meterReading,
      cost: cost,
      vendor: vendor,
      notes: notes,
      createdAt: now,
      createdBy: actor,
      updatedAt: now
    };

    ctx.logsSheet.appendRow([
      logEntry.id,
      logEntry.itemId,
      "'" + logEntry.doneDate,
      logEntry.meterReading === '' ? '' : logEntry.meterReading,
      logEntry.cost,
      escapeSheetText_(logEntry.vendor),
      escapeSheetText_(logEntry.notes),
      logEntry.createdAt,
      logEntry.createdBy,
      logEntry.updatedAt
    ]);

    // Perbarui ringkasan item induk jika tanggal log ini >= lastDoneDate saat ini
    if (!target.lastDoneDate || doneDate >= target.lastDoneDate) {
      target.lastDoneDate = doneDate;
      target.lastMeter = meterReading;
      target.lastCost = cost;
      if (vendor) {
        target.vendor = vendor;
      }
      target.nextDueDate =
        target.intervalValue > 0 && target.intervalUnit
          ? addIntervalToDate_(doneDate, target.intervalValue, target.intervalUnit)
          : '';
      target.nextMeter =
        meterReading !== '' && target.meterInterval > 0
          ? meterReading + target.meterInterval
          : '';
    }
    target.updatedAt = now;
    target.updatedBy = actor;

    ctx.itemsSheet
      .getRange(target.rowIndex, 1, 1, MAINTENANCE_ITEMS_HEADERS.length)
      .setValues([itemToRowValues_(target)]);

    return {
      item: sanitizeMaintenanceItem_(target),
      log: logEntry
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Menghapus satu entri riwayat perawatan dan menghitung ulang jadwal item induknya.
 */
function deleteMaintenanceLog(id) {
  var targetId = String(id || '').trim();
  if (!targetId) {
    throw new Error('ID riwayat perawatan wajib disertakan.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var ctx = getMaintenanceContext_();
    var logs = readAllMaintenanceLogs_(ctx.logsSheet);
    var targetLog = null;
    for (var i = 0; i < logs.length; i++) {
      if (logs[i].id === targetId) {
        targetLog = logs[i];
        break;
      }
    }
    if (!targetLog) {
      throw new Error('Riwayat perawatan tidak ditemukan.');
    }

    ctx.logsSheet.deleteRow(targetLog.rowIndex);

    var remainingLogs = logs.filter(function (l) {
      return l.id !== targetId && l.itemId === targetLog.itemId;
    });

    var items = readAllMaintenanceItems_(ctx.itemsSheet);
    var parentItem = null;
    for (var j = 0; j < items.length; j++) {
      if (items[j].id === targetLog.itemId) {
        parentItem = items[j];
        break;
      }
    }

    if (parentItem) {
      recomputeItemFromLogs_(parentItem, remainingLogs);
      parentItem.updatedAt = new Date().toISOString();
      ctx.itemsSheet
        .getRange(parentItem.rowIndex, 1, 1, MAINTENANCE_ITEMS_HEADERS.length)
        .setValues([itemToRowValues_(parentItem)]);
    }

    return {
      deletedId: targetId,
      item: parentItem ? sanitizeMaintenanceItem_(parentItem) : null
    };
  } finally {
    lock.releaseLock();
  }
}
