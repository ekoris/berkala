/**
 * BerKala - Pengingat Tagihan Bulanan Otomatis via WhatsApp (Whatsmeo Gateway)
 * Menggunakan Google Apps Script Time-driven Trigger.
 */

var BILL_REMINDER_CONFIG_KEY = 'BILL_REMINDER_CONFIG';
var DEFAULT_WA_BASE_URL = 'https://service-wa.lingkara.my.id';
var REMINDER_HANDLER_NAME = 'runDailyBillReminder';
var BROADCAST_DELAY_MIN_MS = 20000;
var BROADCAST_DELAY_MAX_MS = 25000;

function getDefaultReminderConfig_() {
  return {
    enabled: false,
    waBaseUrl: DEFAULT_WA_BASE_URL,
    targetType: 'phone',
    target: '',
    sendHour: 5,
    daysBefore: [0],
    includeOverdue: true,
    includeMonthlyStart: true,
    includeMaintenance: true,
    lastSentDate: '',
    lastResult: ''
  };
}

function readReminderConfig_() {
  var props = PropertiesService.getScriptProperties();
  var raw = props.getProperty(BILL_REMINDER_CONFIG_KEY);
  var defaults = getDefaultReminderConfig_();
  if (!raw) {
    return defaults;
  }
  try {
    var parsed = JSON.parse(raw);
    return {
      enabled: Boolean(parsed.enabled),
      waBaseUrl: String(parsed.waBaseUrl || DEFAULT_WA_BASE_URL).trim().replace(/\/+$/, ''),
      targetType: parsed.targetType === 'group' ? 'group' : 'phone',
      target: String(parsed.target || '').trim(),
      sendHour:
        parsed.sendHour !== undefined && !isNaN(Number(parsed.sendHour))
          ? Math.max(0, Math.min(23, Math.round(Number(parsed.sendHour))))
          : 5,
      daysBefore:
        Array.isArray(parsed.daysBefore) && parsed.daysBefore.length > 0
          ? parsed.daysBefore.map(Number)
          : [0],
      includeOverdue:
        parsed.includeOverdue === undefined ? true : Boolean(parsed.includeOverdue),
      includeMonthlyStart:
        parsed.includeMonthlyStart === undefined ? true : Boolean(parsed.includeMonthlyStart),
      includeMaintenance:
        parsed.includeMaintenance === undefined ? true : Boolean(parsed.includeMaintenance),
      lastSentDate: String(parsed.lastSentDate || ''),
      lastResult: String(parsed.lastResult || '')
    };
  } catch (err) {
    return defaults;
  }
}

function writeReminderConfig_(cfg) {
  PropertiesService.getScriptProperties().setProperty(
    BILL_REMINDER_CONFIG_KEY,
    JSON.stringify(cfg)
  );
}

function formatRupiahServer_(num) {
  var val = Math.round(Number(num) || 0);
  return 'Rp ' + val.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function formatRupiahDot_(num) {
  var val = Math.round(Number(num) || 0);
  var prefix = val < 0 ? '-Rp. ' : 'Rp. ';
  return prefix + Math.abs(val).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function isReminderTriggerActive_() {
  try {
    var triggers = ScriptApp.getProjectTriggers();
    return triggers.some(function (t) {
      return t.getHandlerFunction() === REMINDER_HANDLER_NAME;
    });
  } catch (err) {
    return false;
  }
}

function syncReminderTrigger_(cfg) {
  var triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(function (t) {
    if (t.getHandlerFunction() === REMINDER_HANDLER_NAME) {
      ScriptApp.deleteTrigger(t);
    }
  });

  if (cfg.enabled) {
    ScriptApp.newTrigger(REMINDER_HANDLER_NAME)
      .timeBased()
      .everyDays(1)
      .atHour(cfg.sendHour)
      .inTimezone('Asia/Jakarta')
      .create();
  }
}

function getRandomDelayMs_(minMs, maxMs) {
  var min = Number(minMs) || 0;
  var max = Number(maxMs) || min;
  if (max <= min) {
    return min;
  }
  return Math.floor(min + Math.random() * (max - min + 1));
}

function sendWaMessage_(waBaseUrl, targetType, target, message) {
  var baseUrl = String(waBaseUrl || DEFAULT_WA_BASE_URL).trim().replace(/\/+$/, '');
  var cleanTarget = String(target || '').trim();
  if (!cleanTarget) {
    throw new Error('Nomor WhatsApp atau Group ID tujuan wajib diisi.');
  }

  var isGroup = targetType === 'group' || cleanTarget.indexOf('@g.us') !== -1;
  if (isGroup) {
    var groupUrl = baseUrl + '/api/send/group';
    var groupRes = UrlFetchApp.fetch(groupUrl, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({
        group_id: cleanTarget,
        message: message
      }),
      muteHttpExceptions: true
    });
    parseWaResponse_(groupRes);
    return;
  }

  var phones = cleanTarget
    .split(',')
    .map(function (p) {
      return p.trim();
    })
    .filter(Boolean);

  if (phones.length === 0) {
    throw new Error('Nomor WhatsApp tujuan tidak valid.');
  }

  var textUrl = baseUrl + '/api/send/text';
  phones.forEach(function (phone, idx) {
    if (idx > 0) {
      Utilities.sleep(getRandomDelayMs_(BROADCAST_DELAY_MIN_MS, BROADCAST_DELAY_MAX_MS));
    }
    var res = UrlFetchApp.fetch(textUrl, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({
        phone: phone,
        message: message
      }),
      muteHttpExceptions: true
    });
    parseWaResponse_(res);
  });
}

function sendWaMessagesWithDelay_(waBaseUrl, targetType, target, messages, delayMinMs, delayMaxMs) {
  var list = (Array.isArray(messages) ? messages : [messages]).filter(function (msg) {
    return String(msg || '').trim() !== '';
  });
  var minDelay = delayMinMs !== undefined ? delayMinMs : BROADCAST_DELAY_MIN_MS;
  var maxDelay = delayMaxMs !== undefined ? delayMaxMs : BROADCAST_DELAY_MAX_MS;

  list.forEach(function (msg, idx) {
    if (idx > 0) {
      Utilities.sleep(getRandomDelayMs_(minDelay, maxDelay));
    }
    sendWaMessage_(waBaseUrl, targetType, target, msg);
  });

  return list.length;
}

function parseWaResponse_(res) {
  var code = res.getResponseCode();
  var text = res.getContentText() || '';
  var parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    parsed = null;
  }

  if (code < 200 || code >= 300 || (parsed && parsed.success === false)) {
    var errMsg =
      (parsed && (parsed.error || parsed.message)) ||
      'HTTP ' + code + (text ? ': ' + text.slice(0, 120) : '');
    throw new Error('Gagal mengirim WhatsApp: ' + errMsg);
  }
}

function formatIndonesianMonthYear_(period) {
  var months = [
    'Januari',
    'Februari',
    'Maret',
    'April',
    'Mei',
    'Juni',
    'Juli',
    'Agustus',
    'September',
    'Oktober',
    'November',
    'Desember'
  ];
  var parts = String(period || '').split('-');
  var idx = parseInt(parts[1], 10) - 1;
  return (months[idx] || parts[1] || '') + ' ' + (parts[0] || '');
}

function formatIndonesianMonthName_(period) {
  var months = [
    'Januari',
    'Februari',
    'Maret',
    'April',
    'Mei',
    'Juni',
    'Juli',
    'Agustus',
    'September',
    'Oktober',
    'November',
    'Desember'
  ];
  var parts = String(period || '').split('-');
  var idx = parseInt(parts[1], 10) - 1;
  return months[idx] || parts[1] || '';
}

function appendGroupedByPaymentMethodLines_(lines, entries, useActualAmount) {
  var cashEntries = [];
  var onlineEntries = [];
  var otherEntries = [];

  entries.forEach(function (entry) {
    var item = entry.item ? entry.item : entry;
    if (item.paymentMethod === 'cash') {
      cashEntries.push(entry);
    } else if (item.paymentMethod === 'online') {
      onlineEntries.push(entry);
    } else {
      otherEntries.push(entry);
    }
  });

  var groups = [
    { label: 'Cash (Ambil Tunai)', list: cashEntries },
    { label: 'Online (Transfer)', list: onlineEntries },
    { label: 'Lainnya (Belum Ditag)', list: otherEntries }
  ];

  groups.forEach(function (grp) {
    if (grp.list.length === 0) {
      return;
    }
    var subTotal = 0;
    grp.list.forEach(function (entry) {
      var item = entry.item ? entry.item : entry;
      var amt = useActualAmount && item.paid ? item.actualAmount : item.estimatedAmount;
      subTotal += Number(amt) || 0;
    });

    lines.push('*' + grp.label + '* — Total: *' + formatRupiahServer_(subTotal) + '*');
    grp.list.forEach(function (entry, idx) {
      var item = entry.item ? entry.item : entry;
      var suffix = entry.tag ? ' _(' + entry.tag + ')_' : '';
      var amt = useActualAmount && item.paid ? item.actualAmount : item.estimatedAmount;
      lines.push(
        idx +
          1 +
          '. *' +
          item.name +
          '* - *' +
          formatRupiahServer_(amt) +
          '*' +
          suffix
      );
    });
    lines.push('');
  });
}

function buildMonthlyBroadcastMessages_(period, isTest) {
  var data = getMonthlyBills(period);
  var items = data.items || [];
  var mamaItems = [];
  var ayahItems = [];
  var otherItems = [];

  var mamaTotal = 0;
  var ayahTotal = 0;
  var otherTotal = 0;
  var mamaCash = 0;
  var mamaOnline = 0;
  var ayahCash = 0;
  var ayahOnline = 0;

  items.forEach(function (item) {
    var amt = Number(item.paid ? item.actualAmount : item.estimatedAmount) || 0;
    var cat = String(item.category || '').trim().toLowerCase();
    var method = String(item.paymentMethod || '').trim().toLowerCase();

    if (cat === 'mama') {
      mamaItems.push({ item: item, amt: amt, method: method });
      mamaTotal += amt;
      if (method === 'cash') mamaCash += amt;
      else if (method === 'online') mamaOnline += amt;
    } else if (cat === 'ayah') {
      ayahItems.push({ item: item, amt: amt, method: method });
      ayahTotal += amt;
      if (method === 'cash') ayahCash += amt;
      else if (method === 'online') ayahOnline += amt;
    } else {
      otherItems.push({ item: item, amt: amt, method: method });
      otherTotal += amt;
    }
  });

  var prefix = isTest ? '[TES] ' : '';
  var monthName = formatIndonesianMonthName_(period);
  var income = Number(data.summary.income) || 0;
  var expense = Number(data.summary.grandTotal) || 0;
  var sisa = income - expense;
  var ambilCash = mamaCash + ayahCash;
  var transferMama = sisa + mamaOnline;

  // 1. Pesan Ringkasan (Summary)
  var summaryLines = [];
  summaryLines.push(prefix + 'Ringkasan Kebutuhan Bulan ' + monthName);
  summaryLines.push('=================================');
  summaryLines.push('Uang Masuk        : ' + formatRupiahDot_(income));
  summaryLines.push('Uang Keluar       : ' + formatRupiahDot_(expense));
  summaryLines.push('Sisa              : ' + formatRupiahDot_(sisa));
  summaryLines.push('Ambil cash        : ' + formatRupiahDot_(ambilCash));
  summaryLines.push('Transfer Mama     : ' + formatRupiahDot_(transferMama));
  summaryLines.push('=================================');
  summaryLines.push('Total Mama        : ' + formatRupiahDot_(mamaTotal));
  summaryLines.push('Total Ayah        : ' + formatRupiahDot_(ayahTotal));
  if (otherItems.length > 0) {
    summaryLines.push('Total Lainnya     : ' + formatRupiahDot_(otherTotal));
  }

  // 2. Pesan Tagihan untuk Mama
  var mamaLines = [];
  mamaLines.push(prefix + 'Tagihan untuk Mama - Bulan ' + monthName);
  mamaLines.push('=================================');
  if (mamaItems.length === 0) {
    mamaLines.push('- Tidak ada tagihan untuk Mama.');
  } else {
    mamaItems.forEach(function (entry) {
      var suffix = entry.method ? ' (' + entry.method + ')' : '';
      mamaLines.push('- ' + entry.item.name + ' - ' + formatRupiahDot_(entry.amt) + suffix);
    });
  }
  mamaLines.push('---------------------------------');
  mamaLines.push('Total Mama        : ' + formatRupiahDot_(mamaTotal));
  mamaLines.push('Cash              : ' + formatRupiahDot_(mamaCash));
  mamaLines.push('Online            : ' + formatRupiahDot_(mamaOnline));

  // 3. Pesan Tagihan untuk Ayah
  var ayahLines = [];
  ayahLines.push(prefix + 'Tagihan untuk Ayah - Bulan ' + monthName);
  ayahLines.push('=================================');
  if (ayahItems.length === 0) {
    ayahLines.push('- Tidak ada tagihan untuk Ayah.');
  } else {
    ayahItems.forEach(function (entry) {
      var suffix = entry.method ? ' (' + entry.method + ')' : '';
      ayahLines.push('- ' + entry.item.name + ' - ' + formatRupiahDot_(entry.amt) + suffix);
    });
  }
  ayahLines.push('---------------------------------');
  ayahLines.push('Total Ayah        : ' + formatRupiahDot_(ayahTotal));
  ayahLines.push('Cash              : ' + formatRupiahDot_(ayahCash));
  ayahLines.push('Online            : ' + formatRupiahDot_(ayahOnline));

  if (otherItems.length > 0) {
    ayahLines.push('');
    ayahLines.push('Lainnya - total ' + formatRupiahDot_(otherTotal));
    otherItems.forEach(function (entry) {
      var suffix = entry.method ? ' (' + entry.method + ')' : '';
      ayahLines.push('- ' + entry.item.name + ' - ' + formatRupiahDot_(entry.amt) + suffix);
    });
  }

  return [
    summaryLines.join('\n'),
    mamaLines.join('\n'),
    ayahLines.join('\n')
  ];
}

function buildMonthlyBroadcastMessage_(period, isTest) {
  return buildMonthlyBroadcastMessages_(period, isTest).join('\n\n---\n\n');
}

function buildBillReminderMessages_(cfg, isTest) {
  var now = new Date();
  var tz = 'Asia/Jakarta';
  var period = Utilities.formatDate(now, tz, 'yyyy-MM');
  var todayDay = parseInt(Utilities.formatDate(now, tz, 'd'), 10);
  var yearNum = parseInt(Utilities.formatDate(now, tz, 'yyyy'), 10);
  var monthNum = parseInt(Utilities.formatDate(now, tz, 'M'), 10);
  var lastDayOfMonth = new Date(yearNum, monthNum, 0).getDate();

  var data = getMonthlyBills(period);
  var allItems = data.items || [];
  var isMonthlyStart = todayDay === 1 && cfg.includeMonthlyStart && allItems.length > 0;

  if (isMonthlyStart && !isTest) {
    return buildMonthlyBroadcastMessages_(period, false);
  }

  var unpaidItems = allItems.filter(function (item) {
    return !item.paid;
  });

  var alertEntries = [];
  var unpaidCashTotal = 0;
  var unpaidOnlineTotal = 0;

  unpaidItems.forEach(function (item) {
    var est = Number(item.estimatedAmount) || 0;
    if (item.paymentMethod === 'cash') unpaidCashTotal += est;
    else if (item.paymentMethod === 'online') unpaidOnlineTotal += est;

    if (item.dueDay) {
      var effectiveDueDay = Math.min(Number(item.dueDay), lastDayOfMonth);
      var diff = effectiveDueDay - todayDay;
      if (diff < 0 && cfg.includeOverdue) {
        alertEntries.push({ item: item, tag: 'Lewat tgl ' + item.dueDay });
      } else if (cfg.daysBefore.indexOf(diff) !== -1) {
        var dueTag = diff === 0 ? 'Hari ini' : 'H-' + diff + ', tgl ' + item.dueDay;
        alertEntries.push({ item: item, tag: dueTag });
      }
    }
  });

  if (alertEntries.length === 0 && !isTest) {
    return [];
  }

  var lines = [];
  if (isTest) {
    lines.push('*[TES] Pengingat Tagihan BerKala*');
  } else {
    lines.push('*Pengingat Tagihan BerKala*');
  }
  lines.push('Periode: ' + period + ' (Tgl ' + todayDay + ')');
  lines.push('');

  if (alertEntries.length > 0) {
    appendGroupedByPaymentMethodLines_(lines, alertEntries, false);
  } else if (isTest && unpaidItems.length > 0) {
    appendGroupedByPaymentMethodLines_(lines, unpaidItems, false);
  }

  if (unpaidItems.length === 0 && isTest) {
    lines.push(
      'Semua tagihan bulan ' +
        period +
        ' sudah berstatus *Lunas* (' +
        data.summary.paidCount +
        '/' +
        data.summary.totalCount +
        ').'
    );
    lines.push('');
  } else {
    if (unpaidCashTotal > 0 || unpaidOnlineTotal > 0) {
      lines.push(
        'Sisa Cash (Ambil): *' +
          formatRupiahServer_(unpaidCashTotal) +
          '* | Sisa Online (Transfer): *' +
          formatRupiahServer_(unpaidOnlineTotal) +
          '*'
      );
    }
    lines.push(
      'Status bulan ini: ' +
        data.summary.paidCount +
        '/' +
        data.summary.totalCount +
        ' lunas | Sisa total: *' +
        formatRupiahServer_(data.summary.unpaidTotal) +
        '*'
    );
  }

  lines.push('Cek & centang di: https://ekoris.github.io/berkala/#/tagihan');
  return [lines.join('\n')];
}

function buildBillReminderMessage_(cfg, isTest) {
  return buildBillReminderMessages_(cfg, isTest).join('\n\n---\n\n');
}

function diffDaysYmdServer_(fromYmd, toYmd) {
  var aMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(fromYmd || '').trim());
  var bMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(toYmd || '').trim());
  if (!aMatch || !bMatch) {
    return 0;
  }
  var aMs = Date.UTC(
    parseInt(aMatch[1], 10),
    parseInt(aMatch[2], 10) - 1,
    parseInt(aMatch[3], 10)
  );
  var bMs = Date.UTC(
    parseInt(bMatch[1], 10),
    parseInt(bMatch[2], 10) - 1,
    parseInt(bMatch[3], 10)
  );
  return Math.round((bMs - aMs) / 86400000);
}

function buildMaintenanceReminderMessage_(cfg, isTest) {
  var data = listMaintenance({});
  var items = data && Array.isArray(data.items) ? data.items : [];
  var todayStr = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd');
  var alerts = [];

  items.forEach(function (item) {
    if (!item.nextDueDate) {
      return;
    }
    var diff = diffDaysYmdServer_(todayStr, item.nextDueDate);
    if (diff < 0 && cfg.includeOverdue) {
      alerts.push({
        item: item,
        diff: diff,
        tag: 'Terlewat ' + Math.abs(diff) + ' hari'
      });
    } else if (diff === 0) {
      alerts.push({
        item: item,
        diff: diff,
        tag: 'Hari ini'
      });
    } else if (diff === 1 || diff === 3 || diff === 7) {
      alerts.push({
        item: item,
        diff: diff,
        tag: 'H-' + diff + ', ' + item.nextDueDate
      });
    }
  });

  if (alerts.length === 0 && !isTest) {
    return '';
  }

  alerts.sort(function (a, b) {
    if (a.diff !== b.diff) {
      return a.diff - b.diff;
    }
    return String(a.item.name).localeCompare(String(b.item.name));
  });

  var lines = [];
  lines.push(isTest ? '*[TES] Pengingat Perawatan Berkala*' : '*Pengingat Perawatan Berkala*');
  lines.push('Tanggal: ' + todayStr);
  lines.push('');

  if (alerts.length === 0) {
    lines.push(
      'Tidak ada perawatan yang mendekati atau melewati jadwal saat ini (Total ' +
        items.length +
        ' item tercatat).'
    );
  } else {
    alerts.forEach(function (entry, idx) {
      var item = entry.item;
      var assetSuffix = item.assetName ? ' (' + item.assetName + ')' : '';
      var meterSuffix =
        item.nextMeter !== '' && item.nextMeter !== null && item.nextMeter !== undefined
          ? ' | Target ' + item.nextMeter + ' ' + (item.meterUnit || 'km')
          : '';
      lines.push(
        idx +
          1 +
          '. *' +
          item.name +
          '*' +
          assetSuffix +
          ' — _' +
          entry.tag +
          '_' +
          meterSuffix
      );
    });
  }

  lines.push('');
  lines.push('Cek & catat di: https://ekoris.github.io/berkala/#/perawatan');
  return lines.join('\n');
}

/**
 * Jalankan fungsi ini 1x secara manual di Editor Google Apps Script
 * untuk menyetujui izin UrlFetchApp dan ScriptApp Triggers.
 */
function authorizeReminderScopes() {
  var cfg = readReminderConfig_();
  var res = UrlFetchApp.fetch(cfg.waBaseUrl + '/status', { muteHttpExceptions: true });
  var triggers = ScriptApp.getProjectTriggers();
  Logger.log('WA Gateway HTTP ' + res.getResponseCode() + ': ' + res.getContentText());
  Logger.log('Jumlah trigger aktif: ' + triggers.length);
  return {
    waStatusCode: res.getResponseCode(),
    triggerCount: triggers.length
  };
}

function getReminderConfig() {
  var cfg = readReminderConfig_();
  return {
    config: cfg,
    triggerActive: isReminderTriggerActive_()
  };
}

function saveReminderConfig(payload) {
  var p = payload || {};
  var enabled = Boolean(p.enabled);
  var targetType = p.targetType === 'group' ? 'group' : 'phone';
  var target = String(p.target || '').trim();
  var waBaseUrl = String(p.waBaseUrl || DEFAULT_WA_BASE_URL).trim().replace(/\/+$/, '');
  var sendHour =
    p.sendHour !== undefined && !isNaN(Number(p.sendHour))
      ? Math.max(0, Math.min(23, Math.round(Number(p.sendHour))))
      : 5;

  if (!waBaseUrl) {
    waBaseUrl = DEFAULT_WA_BASE_URL;
  }
  if (enabled && !target) {
    throw new Error('Nomor WhatsApp atau Group ID tujuan wajib diisi sebelum mengaktifkan pengingat.');
  }

  var existing = readReminderConfig_();
  var daysBefore = existing.daysBefore;
  if (p.daysBefore !== undefined) {
    var rawDays = Array.isArray(p.daysBefore)
      ? p.daysBefore
      : String(p.daysBefore).split(',');
    var parsedDays = rawDays
      .map(function (d) {
        return Math.round(Number(String(d).trim()));
      })
      .filter(function (d) {
        return !isNaN(d) && d >= 0 && d <= 31;
      });
    if (parsedDays.length > 0) {
      daysBefore = parsedDays;
    }
  }

  var nextCfg = {
    enabled: enabled,
    waBaseUrl: waBaseUrl,
    targetType: targetType,
    target: target,
    sendHour: sendHour,
    daysBefore: daysBefore,
    includeOverdue:
      p.includeOverdue === undefined ? existing.includeOverdue : Boolean(p.includeOverdue),
    includeMonthlyStart:
      p.includeMonthlyStart === undefined
        ? existing.includeMonthlyStart
        : Boolean(p.includeMonthlyStart),
    includeMaintenance:
      p.includeMaintenance === undefined
        ? existing.includeMaintenance
        : Boolean(p.includeMaintenance),
    lastSentDate: existing.lastSentDate,
    lastResult: existing.lastResult
  };

  writeReminderConfig_(nextCfg);
  syncReminderTrigger_(nextCfg);

  return {
    config: nextCfg,
    triggerActive: isReminderTriggerActive_()
  };
}

function listWaGroups(customBaseUrl) {
  var cfg = readReminderConfig_();
  var baseUrl = String(customBaseUrl || cfg.waBaseUrl || DEFAULT_WA_BASE_URL)
    .trim()
    .replace(/\/+$/, '');

  var res = UrlFetchApp.fetch(baseUrl + '/api/groups', { muteHttpExceptions: true });
  var code = res.getResponseCode();
  if (code < 200 || code >= 300) {
    throw new Error('Gagal mengambil daftar grup WA (HTTP ' + code + ').');
  }
  var parsed = JSON.parse(res.getContentText() || '{}');
  var groups = Array.isArray(parsed.groups) ? parsed.groups : [];
  return {
    groups: groups.map(function (g) {
      return {
        jid: String(g.jid || ''),
        name: String(g.name || g.jid || ''),
        participantsCount: Number(g.participants_count || 0)
      };
    })
  };
}

function testBillReminder(payload) {
  var p = payload || {};
  var cfg = readReminderConfig_();
  var effectiveCfg = {
    enabled: true,
    waBaseUrl: String(p.waBaseUrl || cfg.waBaseUrl || DEFAULT_WA_BASE_URL)
      .trim()
      .replace(/\/+$/, ''),
    targetType: p.targetType === 'group' ? 'group' : p.targetType === 'phone' ? 'phone' : cfg.targetType,
    target: p.target !== undefined ? String(p.target).trim() : cfg.target,
    sendHour: cfg.sendHour,
    daysBefore: cfg.daysBefore,
    includeOverdue:
      p.includeOverdue === undefined ? cfg.includeOverdue : Boolean(p.includeOverdue),
    includeMonthlyStart:
      p.includeMonthlyStart === undefined ? cfg.includeMonthlyStart : Boolean(p.includeMonthlyStart),
    includeMaintenance:
      p.includeMaintenance === undefined ? cfg.includeMaintenance : Boolean(p.includeMaintenance)
  };

  var currentPeriod = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM');
  var isMonthlyMode = p.mode === 'monthly_start';
  var isMaintenanceMode = p.mode === 'maintenance';
  var messages;
  if (isMaintenanceMode) {
    messages = [buildMaintenanceReminderMessage_(effectiveCfg, true)];
  } else if (isMonthlyMode) {
    messages = buildMonthlyBroadcastMessages_(currentPeriod, true);
  } else {
    messages = buildBillReminderMessages_(effectiveCfg, true);
    if (effectiveCfg.includeMaintenance) {
      var maintTestMsg = buildMaintenanceReminderMessage_(effectiveCfg, true);
      if (maintTestMsg) {
        messages.push(maintTestMsg);
      }
    }
  }
  var sentCount = sendWaMessagesWithDelay_(
    effectiveCfg.waBaseUrl,
    effectiveCfg.targetType,
    effectiveCfg.target,
    messages,
    BROADCAST_DELAY_MIN_MS,
    BROADCAST_DELAY_MAX_MS
  );

  cfg.lastResult =
    (isMonthlyMode
      ? 'Tes broadcast awal bulan (' + sentCount + ' pesan) terkirim pada '
      : 'Tes pengingat terkirim pada ') +
    new Date().toISOString();
  writeReminderConfig_(cfg);

  return {
    sent: true,
    messageCount: sentCount,
    preview: messages.join('\n\n---\n\n')
  };
}

/**
 * Handler Google Apps Script Time-driven Trigger harian.
 */
function runDailyBillReminder() {
  var cfg = readReminderConfig_();
  if (!cfg.enabled || !cfg.target) {
    return;
  }

  var todayStr = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd');
  if (cfg.lastSentDate === todayStr) {
    return;
  }

  try {
    var messages = buildBillReminderMessages_(cfg, false);
    if (cfg.includeMaintenance) {
      var maintMsg = buildMaintenanceReminderMessage_(cfg, false);
      if (maintMsg) {
        messages.push(maintMsg);
      }
    }
    if (!messages || messages.length === 0) {
      cfg.lastSentDate = todayStr;
      cfg.lastResult = todayStr + ': Tidak ada tagihan atau perawatan yang perlu diingatkan.';
      writeReminderConfig_(cfg);
      return;
    }

    var sentCount = sendWaMessagesWithDelay_(
      cfg.waBaseUrl,
      cfg.targetType,
      cfg.target,
      messages,
      BROADCAST_DELAY_MIN_MS,
      BROADCAST_DELAY_MAX_MS
    );
    cfg.lastSentDate = todayStr;
    cfg.lastResult = todayStr + ': Pengingat WhatsApp terkirim (' + sentCount + ' pesan).';
    writeReminderConfig_(cfg);
  } catch (err) {
    cfg.lastResult = todayStr + ' (Gagal): ' + (err && err.message ? err.message : String(err));
    writeReminderConfig_(cfg);
  }
}
