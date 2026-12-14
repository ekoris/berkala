/**
 * BerKala - Layanan Tagihan Bulanan (Data Master & Checklist Bulanan)
 * Disimpan di Google Sheets: BillsMaster & BillPayments
 */

var BILLS_MASTER_HEADERS = [
  'id',
  'name',
  'category',
  'estimated_amount',
  'due_day',
  'notes',
  'is_active',
  'sort_order',
  'created_at',
  'updated_at',
  'created_by',
  'updated_by',
  'payment_method'
];

var DEFAULT_INCOME_PROP_KEY = 'DEFAULT_MONTHLY_INCOME';

function getDefaultMonthlyIncome_() {
  var raw = PropertiesService.getScriptProperties().getProperty(DEFAULT_INCOME_PROP_KEY);
  return parseNonNegativeNumber_(raw);
}

function getFinanceConfig() {
  ensureInitialized_();
  return {
    defaultIncome: getDefaultMonthlyIncome_()
  };
}

function saveFinanceConfig(payload) {
  ensureInitialized_();
  var p = payload || {};
  var defaultIncome = parseNonNegativeNumber_(p.defaultIncome);
  PropertiesService.getScriptProperties().setProperty(
    DEFAULT_INCOME_PROP_KEY,
    String(defaultIncome)
  );
  return {
    defaultIncome: defaultIncome
  };
}

var BILL_PAYMENTS_HEADERS = [
  'id',
  'bill_id',
  'period',
  'paid',
  'actual_amount',
  'paid_at',
  'paid_by',
  'note',
  'updated_at'
];

/**
 * Memastikan sheet BillsMaster dan BillPayments tersedia beserta header-nya.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} spreadsheet
 */
function ensureBillsSheets_(spreadsheet) {
  var masterSheet = spreadsheet.getSheetByName('BillsMaster');
  if (!masterSheet) {
    masterSheet = spreadsheet.insertSheet('BillsMaster');
    masterSheet.appendRow(BILLS_MASTER_HEADERS);
    masterSheet.setFrozenRows(1);
  } else if (masterSheet.getLastRow() === 0) {
    masterSheet.appendRow(BILLS_MASTER_HEADERS);
    masterSheet.setFrozenRows(1);
  } else if (masterSheet.getLastColumn() < 13) {
    masterSheet.getRange(1, 13).setValue('payment_method');
  }

  var paymentsSheet = spreadsheet.getSheetByName('BillPayments');
  if (!paymentsSheet) {
    paymentsSheet = spreadsheet.insertSheet('BillPayments');
    paymentsSheet.appendRow(BILL_PAYMENTS_HEADERS);
    paymentsSheet.setFrozenRows(1);
  } else if (paymentsSheet.getLastRow() === 0) {
    paymentsSheet.appendRow(BILL_PAYMENTS_HEADERS);
    paymentsSheet.setFrozenRows(1);
  }
}

function getBillsContext_() {
  var cfg = getConfig();
  if (!cfg.sheetId) {
    throw createConfigError_('SHEET_ID belum dikonfigurasi. Jalankan setupInitial() di editor GAS.');
  }
  var ss = SpreadsheetApp.openById(cfg.sheetId);
  ensureBillsSheets_(ss);
  return {
    ss: ss,
    masterSheet: ss.getSheetByName('BillsMaster'),
    paymentsSheet: ss.getSheetByName('BillPayments')
  };
}

function normalizePeriod_(raw) {
  var clean = String(raw || '').replace(/^'/, '').trim();
  if (!clean) {
    return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM');
  }
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(clean)) {
    throw new Error('Format periode tidak valid. Gunakan format YYYY-MM (contoh: 2026-12).');
  }
  return clean;
}

function formatPeriodCell_(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, Session.getScriptTimeZone(), 'yyyy-MM');
  }
  return String(val || '').replace(/^'/, '').trim();
}

function parseNonNegativeNumber_(val) {
  if (val === '' || val === null || val === undefined) {
    return 0;
  }
  var num = Number(val);
  if (isNaN(num) || num < 0) {
    return 0;
  }
  return Math.round(num);
}

function parseDueDay_(val) {
  if (val === '' || val === null || val === undefined) {
    return '';
  }
  var num = Number(val);
  if (isNaN(num) || num < 1 || num > 31) {
    throw new Error('Tanggal jatuh tempo harus antara 1 sampai 31.');
  }
  return Math.round(num);
}

function parseBoolCell_(val) {
  return val === true || val === 'true' || val === 'TRUE';
}

function normalizePaymentMethod_(val) {
  var clean = String(val || '').trim().toLowerCase();
  if (clean === 'cash' || clean === 'online') {
    return clean;
  }
  return '';
}

function readAllBillMasters_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return [];
  }
  var rows = sheet.getRange(2, 1, lastRow - 1, 13).getValues();
  var list = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (!String(r[0] || '').trim()) {
      continue;
    }
    var dueDayRaw = r[4];
    var dueDay =
      dueDayRaw !== '' && dueDayRaw !== null && dueDayRaw !== undefined && !isNaN(Number(dueDayRaw))
        ? Math.round(Number(dueDayRaw))
        : '';
    list.push({
      rowIndex: i + 2,
      id: String(r[0]),
      name: String(r[1] || ''),
      category: String(r[2] || 'Utilitas'),
      estimatedAmount: parseNonNegativeNumber_(r[3]),
      dueDay: dueDay,
      notes: String(r[5] || ''),
      isActive: r[6] === '' ? true : parseBoolCell_(r[6]),
      sortOrder: parseNonNegativeNumber_(r[7]),
      createdAt: String(r[8] || ''),
      updatedAt: String(r[9] || ''),
      createdBy: String(r[10] || ''),
      updatedBy: String(r[11] || ''),
      paymentMethod: normalizePaymentMethod_(r[12])
    });
  }
  return list;
}

function readAllBillPayments_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return [];
  }
  var rows = sheet.getRange(2, 1, lastRow - 1, 9).getValues();
  var list = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (!String(r[0] || '').trim()) {
      continue;
    }
    list.push({
      rowIndex: i + 2,
      id: String(r[0]),
      billId: String(r[1] || ''),
      period: formatPeriodCell_(r[2]),
      paid: parseBoolCell_(r[3]),
      actualAmount: parseNonNegativeNumber_(r[4]),
      paidAt: String(r[5] || ''),
      paidBy: String(r[6] || ''),
      note: String(r[7] || ''),
      updatedAt: String(r[8] || '')
    });
  }
  return list;
}

function sanitizeBillMaster_(m) {
  return {
    id: m.id,
    name: m.name,
    category: m.category,
    estimatedAmount: m.estimatedAmount,
    dueDay: m.dueDay,
    notes: m.notes,
    isActive: m.isActive,
    sortOrder: m.sortOrder,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
    createdBy: m.createdBy,
    updatedBy: m.updatedBy,
    paymentMethod: m.paymentMethod || ''
  };
}

function sortByDueDayAndName_(a, b) {
  var da = a.dueDay === '' ? 999 : Number(a.dueDay);
  var db = b.dueDay === '' ? 999 : Number(b.dueDay);
  if (da !== db) {
    return da - db;
  }
  return String(a.name).localeCompare(String(b.name));
}

/**
 * Mengambil daftar tagihan bulanan untuk periode tertentu (YYYY-MM),
 * ringkasan total Rupiah, serta daftar data master tagihan.
 * @param {string} periodRaw
 */
function getMonthlyBills(periodRaw) {
  ensureInitialized_();
  var period = normalizePeriod_(periodRaw);
  var ctx = getBillsContext_();

  var rawMasters = readAllBillMasters_(ctx.masterSheet);
  var rawPayments = readAllBillPayments_(ctx.paymentsSheet);

  var paymentByBillId = {};
  rawPayments.forEach(function (p) {
    if (p.period === period) {
      paymentByBillId[p.billId] = p;
    }
  });

  var items = [];
  rawMasters.forEach(function (m) {
    var payment = paymentByBillId[m.id] || null;
    var isPaid = Boolean(payment && payment.paid);

    if (!m.isActive && !isPaid) {
      return;
    }

    var actualAmount = payment && isPaid ? payment.actualAmount : m.estimatedAmount;
    items.push({
      id: m.id,
      name: m.name,
      category: m.category,
      estimatedAmount: m.estimatedAmount,
      dueDay: m.dueDay,
      notes: m.notes,
      isActive: m.isActive,
      sortOrder: m.sortOrder,
      paid: isPaid,
      actualAmount: actualAmount,
      paidAt: payment ? payment.paidAt : '',
      paidBy: payment ? payment.paidBy : '',
      paymentNote: payment ? payment.note : '',
      paymentId: payment ? payment.id : '',
      paymentMethod: m.paymentMethod || ''
    });
  });

  items.sort(sortByDueDayAndName_);

  var paidCount = 0;
  var paidTotal = 0;
  var unpaidTotal = 0;
  var estimatedTotal = 0;

  items.forEach(function (item) {
    estimatedTotal += item.estimatedAmount;
    if (item.paid) {
      paidCount++;
      paidTotal += item.actualAmount;
    } else {
      unpaidTotal += item.estimatedAmount;
    }
  });

  var totalCount = items.length;
  var defaultIncome = getDefaultMonthlyIncome_();
  var expense = paidTotal + unpaidTotal;
  var summary = {
    totalCount: totalCount,
    paidCount: paidCount,
    unpaidCount: totalCount - paidCount,
    paidTotal: paidTotal,
    unpaidTotal: unpaidTotal,
    grandTotal: expense,
    estimatedTotal: estimatedTotal,
    income: defaultIncome,
    expense: expense,
    remaining: defaultIncome - expense
  };

  var masters = rawMasters.map(sanitizeBillMaster_);
  masters.sort(function (a, b) {
    if (a.isActive !== b.isActive) {
      return a.isActive ? -1 : 1;
    }
    return sortByDueDayAndName_(a, b);
  });

  return {
    period: period,
    defaultIncome: defaultIncome,
    items: items,
    summary: summary,
    masters: masters
  };
}

/**
 * Menambahkan master tagihan rutin baru.
 */
function createBillMaster(data, userName) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var payload = data || {};
    var name = String(payload.name || '').trim();
    if (!name) {
      throw new Error('Nama tagihan wajib diisi.');
    }

    var category = String(payload.category || '').trim() || 'Utilitas';
    var estimatedAmount = parseNonNegativeNumber_(payload.estimatedAmount);
    var dueDay = parseDueDay_(payload.dueDay);
    var notes = String(payload.notes || '').trim();
    var isActive = payload.isActive === undefined ? true : Boolean(payload.isActive);
    var sortOrder = parseNonNegativeNumber_(payload.sortOrder);
    var paymentMethod = normalizePaymentMethod_(payload.paymentMethod);

    var ctx = getBillsContext_();
    var id = Utilities.getUuid();
    var now = new Date().toISOString();

    ctx.masterSheet.appendRow([
      id,
      escapeSheetText_(name),
      escapeSheetText_(category),
      estimatedAmount,
      dueDay,
      escapeSheetText_(notes),
      isActive,
      sortOrder,
      now,
      now,
      userName,
      userName,
      paymentMethod
    ]);

    return {
      id: id,
      name: name,
      category: category,
      estimatedAmount: estimatedAmount,
      dueDay: dueDay,
      notes: notes,
      isActive: isActive,
      sortOrder: sortOrder,
      paymentMethod: paymentMethod,
      createdAt: now,
      updatedAt: now,
      createdBy: userName,
      updatedBy: userName
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Memperbarui data master tagihan rutin.
 */
function updateBillMaster(id, data, userName) {
  if (!id) {
    throw new Error('ID tagihan wajib disertakan.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var ctx = getBillsContext_();
    var masters = readAllBillMasters_(ctx.masterSheet);
    var target = null;
    for (var i = 0; i < masters.length; i++) {
      if (masters[i].id === String(id)) {
        target = masters[i];
        break;
      }
    }
    if (!target) {
      throw new Error('Master tagihan tidak ditemukan.');
    }

    var payload = data || {};
    var name = payload.name !== undefined ? String(payload.name).trim() : target.name;
    if (!name) {
      throw new Error('Nama tagihan tidak boleh kosong.');
    }

    var category =
      payload.category !== undefined
        ? String(payload.category).trim() || 'Utilitas'
        : target.category;
    var estimatedAmount =
      payload.estimatedAmount !== undefined
        ? parseNonNegativeNumber_(payload.estimatedAmount)
        : target.estimatedAmount;
    var dueDay =
      payload.dueDay !== undefined ? parseDueDay_(payload.dueDay) : target.dueDay;
    var notes = payload.notes !== undefined ? String(payload.notes).trim() : target.notes;
    var isActive =
      payload.isActive !== undefined ? Boolean(payload.isActive) : target.isActive;
    var sortOrder =
      payload.sortOrder !== undefined
        ? parseNonNegativeNumber_(payload.sortOrder)
        : target.sortOrder;
    var paymentMethod =
      payload.paymentMethod !== undefined
        ? normalizePaymentMethod_(payload.paymentMethod)
        : target.paymentMethod || '';

    var now = new Date().toISOString();
    ctx.masterSheet
      .getRange(target.rowIndex, 2, 1, 12)
      .setValues([
        [
          escapeSheetText_(name),
          escapeSheetText_(category),
          estimatedAmount,
          dueDay,
          escapeSheetText_(notes),
          isActive,
          sortOrder,
          target.createdAt,
          now,
          target.createdBy,
          userName,
          paymentMethod
        ]
      ]);

    return {
      id: target.id,
      name: name,
      category: category,
      estimatedAmount: estimatedAmount,
      dueDay: dueDay,
      notes: notes,
      isActive: isActive,
      sortOrder: sortOrder,
      paymentMethod: paymentMethod,
      createdAt: target.createdAt,
      updatedAt: now,
      createdBy: target.createdBy,
      updatedBy: userName
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Menghapus master tagihan beserta seluruh riwayat pembayarannya.
 */
function deleteBillMaster(id) {
  if (!id) {
    throw new Error('ID tagihan wajib disertakan.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var ctx = getBillsContext_();
    var masters = readAllBillMasters_(ctx.masterSheet);
    var target = null;
    for (var i = 0; i < masters.length; i++) {
      if (masters[i].id === String(id)) {
        target = masters[i];
        break;
      }
    }
    if (!target) {
      throw new Error('Master tagihan tidak ditemukan.');
    }

    ctx.masterSheet.deleteRow(target.rowIndex);

    // Hapus riwayat pembayaran dari bawah ke atas agar indeks baris tidak bergeser
    var payments = readAllBillPayments_(ctx.paymentsSheet);
    for (var j = payments.length - 1; j >= 0; j--) {
      if (payments[j].billId === target.id) {
        ctx.paymentsSheet.deleteRow(payments[j].rowIndex);
      }
    }

    return { id: target.id, deleted: true };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Mencatat atau memperbarui status pembayaran tagihan untuk periode tertentu.
 */
function toggleBillPayment(data, userName) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var payload = data || {};
    var billId = String(payload.billId || '').trim();
    if (!billId) {
      throw new Error('ID tagihan wajib disertakan.');
    }
    var period = normalizePeriod_(payload.period);

    var ctx = getBillsContext_();
    var masters = readAllBillMasters_(ctx.masterSheet);
    var master = null;
    for (var i = 0; i < masters.length; i++) {
      if (masters[i].id === billId) {
        master = masters[i];
        break;
      }
    }
    if (!master) {
      throw new Error('Master tagihan tidak ditemukan.');
    }

    var payments = readAllBillPayments_(ctx.paymentsSheet);
    var existing = null;
    for (var j = 0; j < payments.length; j++) {
      if (payments[j].billId === billId && payments[j].period === period) {
        existing = payments[j];
        break;
      }
    }

    var paid = Boolean(payload.paid);
    var actualAmount;
    if (
      payload.actualAmount !== undefined &&
      payload.actualAmount !== '' &&
      payload.actualAmount !== null
    ) {
      actualAmount = parseNonNegativeNumber_(payload.actualAmount);
    } else if (existing && existing.paid === paid && existing.actualAmount >= 0) {
      actualAmount = existing.actualAmount;
    } else {
      actualAmount = master.estimatedAmount;
    }

    var note =
      payload.note !== undefined
        ? String(payload.note).trim()
        : existing
          ? existing.note
          : '';

    var now = new Date().toISOString();
    var paidAt = paid
      ? existing && existing.paid && existing.paidAt
        ? existing.paidAt
        : now
      : '';
    var paidBy = paid
      ? existing && existing.paid && existing.paidBy
        ? existing.paidBy
        : userName
      : '';

    var periodCell = "'" + period;

    if (existing) {
      ctx.paymentsSheet
        .getRange(existing.rowIndex, 2, 1, 8)
        .setValues([
          [
            billId,
            periodCell,
            paid,
            actualAmount,
            paidAt,
            paidBy,
            escapeSheetText_(note),
            now
          ]
        ]);
      return {
        id: existing.id,
        billId: billId,
        period: period,
        paid: paid,
        actualAmount: actualAmount,
        paidAt: paidAt,
        paidBy: paidBy,
        note: note,
        updatedAt: now
      };
    }

    var paymentId = Utilities.getUuid();
    ctx.paymentsSheet.appendRow([
      paymentId,
      billId,
      periodCell,
      paid,
      actualAmount,
      paidAt,
      paidBy,
      escapeSheetText_(note),
      now
    ]);

    return {
      id: paymentId,
      billId: billId,
      period: period,
      paid: paid,
      actualAmount: actualAmount,
      paidAt: paidAt,
      paidBy: paidBy,
      note: note,
      updatedAt: now
    };
  } finally {
    lock.releaseLock();
  }
}
