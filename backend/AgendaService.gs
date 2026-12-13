/**
 * BerKala - Layanan Agenda Keluarga & Integrasi Google Calendar
 * Disimpan di Google Sheets: Agendas + sinkronisasi ke Google Calendar (CalendarApp)
 */

var CALENDAR_CONFIG_PROP_KEY = 'CALENDAR_CONFIG';

var AGENDAS_HEADERS = [
  'id',
  'title',
  'destination',
  'agenda',
  'budget',
  'start_date',
  'duration_days',
  'status',
  'sync_to_calendar',
  'calendar_id',
  'calendar_event_id',
  'calendar_synced_at',
  'created_at',
  'updated_at',
  'created_by',
  'updated_by'
];

var AGENDA_MONTHS_SHORT_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des'
];

/**
 * Memastikan sheet Agendas tersedia beserta header-nya.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} spreadsheet
 */
function ensureAgendasSheet_(spreadsheet) {
  var sheet = spreadsheet.getSheetByName('Agendas');
  if (!sheet) {
    sheet = spreadsheet.insertSheet('Agendas');
    sheet.appendRow(AGENDAS_HEADERS);
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.appendRow(AGENDAS_HEADERS);
    sheet.setFrozenRows(1);
  }
}

function getAgendasContext_() {
  var cfg = getConfig();
  if (!cfg.sheetId) {
    throw createConfigError_('SHEET_ID belum dikonfigurasi. Jalankan setupInitial() di editor GAS.');
  }
  var ss = SpreadsheetApp.openById(cfg.sheetId);
  ensureAgendasSheet_(ss);
  return {
    ss: ss,
    sheet: ss.getSheetByName('Agendas')
  };
}

function parseAgendaDateYmd_(raw) {
  var clean = String(raw || '').replace(/^'/, '').trim();
  var match = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.exec(clean);
  if (!match) {
    throw new Error('Tanggal mulai tidak valid. Gunakan format YYYY-MM-DD.');
  }
  var y = parseInt(match[1], 10);
  var m = parseInt(match[2], 10);
  var d = parseInt(match[3], 10);
  var dt = new Date(y, m - 1, d, 0, 0, 0, 0);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    throw new Error('Tanggal mulai tidak valid.');
  }
  return dt;
}

function formatDateCellYmd_(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  return String(val || '').replace(/^'/, '').trim();
}

function addDaysToDate_(dateObj, days) {
  return new Date(
    dateObj.getFullYear(),
    dateObj.getMonth(),
    dateObj.getDate() + Number(days || 0),
    0,
    0,
    0,
    0
  );
}

function formatYmdFromDate_(dateObj) {
  return Utilities.formatDate(dateObj, Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function formatRupiahGas_(amount) {
  var val = Math.round(Number(amount) || 0);
  return 'Rp ' + val.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function formatDateIdGas_(ymd) {
  var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '').trim());
  if (!match) {
    return String(ymd || '');
  }
  var y = match[1];
  var mIdx = parseInt(match[2], 10) - 1;
  var d = parseInt(match[3], 10);
  var monthName = AGENDA_MONTHS_SHORT_ID[mIdx] || match[2];
  return d + ' ' + monthName + ' ' + y;
}

function parseDurationDays_(val) {
  if (val === '' || val === null || val === undefined) {
    return 1;
  }
  var num = Number(val);
  if (isNaN(num)) {
    throw new Error('Durasi hari harus berupa angka.');
  }
  var rounded = Math.round(num);
  if (rounded < 1 || rounded > 365) {
    throw new Error('Durasi hari harus antara 1 sampai 365 hari.');
  }
  return rounded;
}

function parseAgendaStatus_(val) {
  var clean = String(val || '').trim().toLowerCase();
  if (clean === 'done' || clean === 'cancelled') {
    return clean;
  }
  return 'planned';
}

function getAgendaStatusLabel_(status) {
  if (status === 'done') return 'Selesai';
  if (status === 'cancelled') return 'Dibatalkan';
  return 'Direncanakan';
}

function buildCalendarDescription_(item) {
  var startLabel = formatDateIdGas_(item.startDate);
  var endDt = addDaysToDate_(parseAgendaDateYmd_(item.startDate), Math.max(0, item.durationDays - 1));
  var endYmd = formatYmdFromDate_(endDt);
  var endLabel = formatDateIdGas_(endYmd);
  var dateRangeLabel =
    item.durationDays === 1 ? startLabel : startLabel + ' - ' + endLabel;

  var lines = [];
  if (item.destination) {
    lines.push('Tujuan: ' + item.destination);
  }
  lines.push('Durasi: ' + item.durationDays + ' hari (' + dateRangeLabel + ')');
  lines.push('Anggaran Budget: ' + formatRupiahGas_(item.budget));
  lines.push('Status: ' + getAgendaStatusLabel_(item.status));

  if (item.agenda) {
    lines.push('');
    lines.push('Agenda:');
    lines.push(item.agenda);
  }

  lines.push('');
  lines.push('---');
  lines.push('Dikelola via BerKala');
  return lines.join('\n');
}

function buildCalendarAddUrl_(item) {
  var startDt = parseAgendaDateYmd_(item.startDate);
  var endExclusiveDt = addDaysToDate_(startDt, item.durationDays);
  var tz = Session.getScriptTimeZone();
  var startStr = Utilities.formatDate(startDt, tz, 'yyyyMMdd');
  var endStr = Utilities.formatDate(endExclusiveDt, tz, 'yyyyMMdd');
  var title = item.status === 'cancelled' ? '[DIBATALKAN] ' + item.title : item.title;

  var params = [
    'action=TEMPLATE',
    'text=' + encodeURIComponent(title || 'Agenda Keluarga'),
    'dates=' + encodeURIComponent(startStr + '/' + endStr)
  ];
  if (item.destination) {
    params.push('location=' + encodeURIComponent(item.destination));
  }
  params.push('details=' + encodeURIComponent(buildCalendarDescription_(item)));

  return 'https://calendar.google.com/calendar/render?' + params.join('&');
}

function buildCalendarDayUrl_(ymd) {
  var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '').trim());
  if (!match) {
    return 'https://calendar.google.com/calendar/';
  }
  var y = match[1];
  var m = String(parseInt(match[2], 10));
  var d = String(parseInt(match[3], 10));
  return 'https://calendar.google.com/calendar/r/day/' + y + '/' + m + '/' + d;
}

function isCalendarPermissionError_(err) {
  var msg = String(err && err.message ? err.message : err || '').toLowerCase();
  return (
    msg.indexOf('permission') !== -1 ||
    msg.indexOf('authorized') !== -1 ||
    msg.indexOf('authorisation') !== -1 ||
    msg.indexOf('authorization') !== -1 ||
    msg.indexOf('insufficient') !== -1 ||
    msg.indexOf('calendarapp') !== -1 ||
    msg.indexOf('scope') !== -1 ||
    msg.indexOf('access denied') !== -1
  );
}

function formatCalendarError_(err) {
  if (isCalendarPermissionError_(err)) {
    return 'Izin Google Calendar belum diotorisasi di Google Apps Script. Buka Editor Apps Script, jalankan fungsi authorizeCalendar() sekali lalu klik Izinkan (Allow).';
  }
  return err && err.message ? err.message : String(err || 'Gagal mengakses Google Calendar.');
}

function createCalendarAuthError_(err) {
  var wrapped = new Error(formatCalendarError_(err));
  if (isCalendarPermissionError_(err)) {
    wrapped.code = 'CALENDAR_AUTH_REQUIRED';
  }
  return wrapped;
}

function getDefaultCalendarConfig_() {
  return {
    enabled: true,
    calendarId: 'primary',
    calendarName: 'Kalender Utama',
    autoSync: true,
    lastSyncAt: '',
    lastResult: ''
  };
}

function readCalendarConfig_() {
  var raw = PropertiesService.getScriptProperties().getProperty(CALENDAR_CONFIG_PROP_KEY);
  var defaults = getDefaultCalendarConfig_();
  if (!raw) {
    return defaults;
  }
  try {
    var parsed = JSON.parse(raw);
    return {
      enabled: parsed.enabled === undefined ? true : Boolean(parsed.enabled),
      calendarId: String(parsed.calendarId || 'primary').trim() || 'primary',
      calendarName: String(parsed.calendarName || 'Kalender Utama').trim() || 'Kalender Utama',
      autoSync: parsed.autoSync === undefined ? true : Boolean(parsed.autoSync),
      lastSyncAt: String(parsed.lastSyncAt || ''),
      lastResult: String(parsed.lastResult || '')
    };
  } catch (err) {
    return defaults;
  }
}

function writeCalendarConfig_(cfg) {
  PropertiesService.getScriptProperties().setProperty(
    CALENDAR_CONFIG_PROP_KEY,
    JSON.stringify(cfg)
  );
}

function resolveTargetCalendar_(calendarId) {
  var cleanId = String(calendarId || '').trim();
  if (!cleanId || cleanId === 'primary') {
    var defaultCal = CalendarApp.getDefaultCalendar();
    if (!defaultCal) {
      throw new Error('Kalender default Google Calendar tidak ditemukan.');
    }
    return defaultCal;
  }
  var cal = CalendarApp.getCalendarById(cleanId);
  if (!cal) {
    throw new Error('Kalender Google tidak ditemukan. Pilih ulang kalender di Pengaturan Google Calendar.');
  }
  return cal;
}

function upsertCalendarEvent_(item, calendarConfig) {
  var targetCal = resolveTargetCalendar_(calendarConfig ? calendarConfig.calendarId : 'primary');
  var resolvedCalendarId = targetCal.getId();
  var startDt = parseAgendaDateYmd_(item.startDate);
  var endExclusiveDt = addDaysToDate_(startDt, item.durationDays);
  var eventTitle = item.status === 'cancelled' ? '[DIBATALKAN] ' + item.title : item.title;
  var options = {
    location: item.destination || '',
    description: buildCalendarDescription_(item)
  };

  var existingEvent = null;
  if (item.calendarEventId) {
    if (item.calendarId && item.calendarId !== resolvedCalendarId) {
      try {
        var oldCal = CalendarApp.getCalendarById(item.calendarId);
        if (oldCal) {
          var oldEv = oldCal.getEventById(item.calendarEventId);
          if (oldEv) {
            oldEv.deleteEvent();
          }
        }
      } catch (err) {
        // Abaikan jika event lama sudah tidak ada atau tidak bisa diakses
      }
    } else {
      try {
        existingEvent = targetCal.getEventById(item.calendarEventId);
      } catch (err) {
        existingEvent = null;
      }
    }
  }

  var ev;
  if (existingEvent) {
    ev = existingEvent;
    ev.setTitle(eventTitle);
    ev.setLocation(options.location);
    ev.setDescription(options.description);
    if (item.durationDays === 1) {
      ev.setAllDayDate(startDt);
    } else {
      ev.setAllDayDates(startDt, endExclusiveDt);
    }
  } else {
    if (item.durationDays === 1) {
      ev = targetCal.createAllDayEvent(eventTitle, startDt, options);
    } else {
      ev = targetCal.createAllDayEvent(eventTitle, startDt, endExclusiveDt, options);
    }
  }

  return {
    calendarId: resolvedCalendarId,
    calendarEventId: ev.getId(),
    calendarSyncedAt: new Date().toISOString()
  };
}

function inspectCalendarConnection_(cfg) {
  var connected = false;
  var needsAuth = false;
  var activeCalendarName = cfg.calendarName || 'Kalender Utama';
  var error = '';

  if (cfg.enabled) {
    try {
      var cal = resolveTargetCalendar_(cfg.calendarId);
      connected = true;
      activeCalendarName = cal.getName() || activeCalendarName;
      if (activeCalendarName !== cfg.calendarName) {
        cfg.calendarName = activeCalendarName;
        writeCalendarConfig_(cfg);
      }
    } catch (err) {
      connected = false;
      needsAuth = isCalendarPermissionError_(err);
      error = formatCalendarError_(err);
    }
  }

  return {
    connected: connected,
    needsAuth: needsAuth,
    activeCalendarName: activeCalendarName,
    error: error
  };
}

function deleteCalendarEventSafe_(calendarId, eventId) {
  if (!eventId) {
    return { deleted: false, warning: '' };
  }
  try {
    var cal =
      calendarId && calendarId !== 'primary'
        ? CalendarApp.getCalendarById(calendarId) || CalendarApp.getDefaultCalendar()
        : CalendarApp.getDefaultCalendar();
    if (!cal) {
      return { deleted: false, warning: '' };
    }
    var ev = cal.getEventById(eventId);
    if (ev) {
      ev.deleteEvent();
      return { deleted: true, warning: '' };
    }
    return { deleted: true, warning: '' };
  } catch (err) {
    return {
      deleted: false,
      warning: formatCalendarError_(err)
    };
  }
}

function hydrateAgendaItem_(raw) {
  var startDate = raw.startDate || formatYmdFromDate_(new Date());
  var durationDays = raw.durationDays || 1;
  var startDt = parseAgendaDateYmd_(startDate);
  var endDt = addDaysToDate_(startDt, Math.max(0, durationDays - 1));
  var endDate = formatYmdFromDate_(endDt);

  var base = {
    id: raw.id,
    title: raw.title,
    destination: raw.destination,
    agenda: raw.agenda,
    budget: raw.budget,
    startDate: startDate,
    endDate: endDate,
    durationDays: durationDays,
    status: raw.status,
    syncToCalendar: Boolean(raw.syncToCalendar),
    calendarId: raw.calendarId || '',
    calendarEventId: raw.calendarEventId || '',
    calendarSyncedAt: raw.calendarSyncedAt || '',
    isSynced: Boolean(raw.calendarEventId),
    createdAt: raw.createdAt || '',
    updatedAt: raw.updatedAt || '',
    createdBy: raw.createdBy || '',
    updatedBy: raw.updatedBy || ''
  };
  base.calendarEventUrl = buildCalendarDayUrl_(startDate);
  base.calendarAddUrl = buildCalendarAddUrl_(base);
  return base;
}

function readAllAgendas_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return [];
  }
  var rows = sheet.getRange(2, 1, lastRow - 1, 16).getValues();
  var list = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (!String(r[0] || '').trim()) {
      continue;
    }
    var startDate = formatDateCellYmd_(r[5]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      startDate = formatYmdFromDate_(new Date());
    }
    var rawDur = Number(r[6]);
    var durationDays = !isNaN(rawDur) && rawDur >= 1 ? Math.round(rawDur) : 1;

    list.push({
      rowIndex: i + 2,
      id: String(r[0]),
      title: String(r[1] || ''),
      destination: String(r[2] || ''),
      agenda: String(r[3] || ''),
      budget: parseNonNegativeNumber_(r[4]),
      startDate: startDate,
      durationDays: durationDays,
      status: parseAgendaStatus_(r[7]),
      syncToCalendar: r[8] === '' ? true : parseBoolCell_(r[8]),
      calendarId: String(r[9] || ''),
      calendarEventId: String(r[10] || ''),
      calendarSyncedAt: String(r[11] || ''),
      createdAt: String(r[12] || ''),
      updatedAt: String(r[13] || ''),
      createdBy: String(r[14] || ''),
      updatedBy: String(r[15] || '')
    });
  }
  return list;
}

function findAgendaRowById_(sheet, id) {
  var all = readAllAgendas_(sheet);
  for (var i = 0; i < all.length; i++) {
    if (all[i].id === String(id)) {
      return all[i];
    }
  }
  return null;
}

function agendaToSheetRow_(item) {
  return [
    item.id,
    escapeSheetText_(item.title),
    escapeSheetText_(item.destination),
    escapeSheetText_(item.agenda),
    item.budget,
    "'" + item.startDate,
    item.durationDays,
    item.status,
    Boolean(item.syncToCalendar),
    item.calendarId || '',
    item.calendarEventId || '',
    item.calendarSyncedAt || '',
    item.createdAt,
    item.updatedAt,
    item.createdBy,
    item.updatedBy
  ];
}

/**
 * Fungsi satu kali untuk memberi izin akses Google Calendar di Editor Google Apps Script.
 */
function authorizeCalendar() {
  var cal = CalendarApp.getDefaultCalendar();
  Logger.log('Google Calendar terhubung: ' + cal.getName() + ' (' + cal.getId() + ')');
  return {
    connected: true,
    name: cal.getName(),
    id: cal.getId()
  };
}

/**
 * Mengambil seluruh daftar agenda keluarga beserta ringkasan & status koneksi Google Calendar.
 */
function listAgendas(payload) {
  ensureInitialized_();
  var ctx = getAgendasContext_();
  var rawList = readAllAgendas_(ctx.sheet);
  var todayYmd = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');

  var items = rawList.map(hydrateAgendaItem_);
  items.sort(function (a, b) {
    var aUpcoming = a.status !== 'cancelled' && a.status !== 'done' && a.endDate >= todayYmd;
    var bUpcoming = b.status !== 'cancelled' && b.status !== 'done' && b.endDate >= todayYmd;
    if (aUpcoming !== bUpcoming) {
      return aUpcoming ? -1 : 1;
    }
    if (aUpcoming) {
      if (a.startDate !== b.startDate) {
        return a.startDate < b.startDate ? -1 : 1;
      }
      return String(a.title).localeCompare(String(b.title));
    }
    if (a.startDate !== b.startDate) {
      return a.startDate > b.startDate ? -1 : 1;
    }
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  });

  var upcomingCount = 0;
  var ongoingCount = 0;
  var doneCount = 0;
  var cancelledCount = 0;
  var syncedCount = 0;
  var totalBudget = 0;
  var upcomingBudget = 0;
  var upcomingDays = 0;
  var totalDays = 0;

  items.forEach(function (item) {
    if (item.isSynced) {
      syncedCount++;
    }
    if (item.status === 'cancelled') {
      cancelledCount++;
      return;
    }

    totalBudget += item.budget;
    totalDays += item.durationDays;

    if (item.status === 'done') {
      doneCount++;
    } else if (item.endDate >= todayYmd) {
      upcomingCount++;
      upcomingBudget += item.budget;
      upcomingDays += item.durationDays;
      if (item.startDate <= todayYmd) {
        ongoingCount++;
      }
    } else {
      doneCount++;
    }
  });

  var calConfig = readCalendarConfig_();
  var calendarStatus = inspectCalendarConnection_(calConfig);

  return {
    agendas: items,
    summary: {
      totalCount: items.length,
      upcomingCount: upcomingCount,
      ongoingCount: ongoingCount,
      doneCount: doneCount,
      cancelledCount: cancelledCount,
      syncedCount: syncedCount,
      totalBudget: totalBudget,
      upcomingBudget: upcomingBudget,
      upcomingDays: upcomingDays,
      totalDays: totalDays
    },
    today: todayYmd,
    calendarConfig: calConfig,
    calendarStatus: calendarStatus
  };
}

/**
 * Menambahkan agenda keluarga baru dan menyinkronkannya ke Google Calendar bila diaktifkan.
 */
function createAgenda(data, userName) {
  ensureInitialized_();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var payload = data || {};
    var title = String(payload.title || '').trim();
    if (!title) {
      throw new Error('Judul agenda wajib diisi.');
    }

    parseAgendaDateYmd_(payload.startDate);
    var startDate = formatDateCellYmd_(payload.startDate);
    var durationDays = parseDurationDays_(payload.durationDays);
    var budget = parseNonNegativeNumber_(payload.budget);
    var destination = String(payload.destination || '').trim();
    var agenda = String(payload.agenda || '').trim();
    var status = parseAgendaStatus_(payload.status);

    var calConfig = readCalendarConfig_();
    var syncToCalendar =
      payload.syncToCalendar === undefined
        ? Boolean(calConfig.enabled && calConfig.autoSync)
        : Boolean(payload.syncToCalendar);

    var ctx = getAgendasContext_();
    var now = new Date().toISOString();
    var item = {
      id: Utilities.getUuid(),
      title: title,
      destination: destination,
      agenda: agenda,
      budget: budget,
      startDate: startDate,
      durationDays: durationDays,
      status: status,
      syncToCalendar: syncToCalendar,
      calendarId: '',
      calendarEventId: '',
      calendarSyncedAt: '',
      createdAt: now,
      updatedAt: now,
      createdBy: userName || 'Keluarga',
      updatedBy: userName || 'Keluarga'
    };

    ctx.sheet.appendRow(agendaToSheetRow_(item));
    var rowIndex = ctx.sheet.getLastRow();

    var calendarSynced = false;
    var calendarWarning = '';
    var needsCalendarAuth = false;

    if (syncToCalendar && calConfig.enabled) {
      try {
        var syncRes = upsertCalendarEvent_(item, calConfig);
        item.calendarId = syncRes.calendarId;
        item.calendarEventId = syncRes.calendarEventId;
        item.calendarSyncedAt = syncRes.calendarSyncedAt;
        ctx.sheet
          .getRange(rowIndex, 10, 1, 3)
          .setValues([[item.calendarId, item.calendarEventId, item.calendarSyncedAt]]);
        calendarSynced = true;
      } catch (err) {
        calendarWarning = formatCalendarError_(err);
        needsCalendarAuth = isCalendarPermissionError_(err);
      }
    }

    return {
      agenda: hydrateAgendaItem_(item),
      calendarSynced: calendarSynced,
      calendarWarning: calendarWarning,
      needsCalendarAuth: needsCalendarAuth
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Mengubah data agenda keluarga serta memperbarui / menghapus event Google Calendar terkait.
 */
function updateAgenda(id, data, userName) {
  if (!id) {
    throw new Error('ID agenda wajib disertakan.');
  }

  ensureInitialized_();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var ctx = getAgendasContext_();
    var existing = findAgendaRowById_(ctx.sheet, id);
    if (!existing) {
      throw new Error('Agenda tidak ditemukan.');
    }

    var payload = data || {};
    var title =
      payload.title !== undefined ? String(payload.title || '').trim() : existing.title;
    if (!title) {
      throw new Error('Judul agenda tidak boleh kosong.');
    }

    var startDate = existing.startDate;
    if (payload.startDate !== undefined) {
      parseAgendaDateYmd_(payload.startDate);
      startDate = formatDateCellYmd_(payload.startDate);
    }

    var durationDays =
      payload.durationDays !== undefined
        ? parseDurationDays_(payload.durationDays)
        : existing.durationDays;
    var budget =
      payload.budget !== undefined ? parseNonNegativeNumber_(payload.budget) : existing.budget;
    var destination =
      payload.destination !== undefined
        ? String(payload.destination || '').trim()
        : existing.destination;
    var agenda =
      payload.agenda !== undefined ? String(payload.agenda || '').trim() : existing.agenda;
    var status =
      payload.status !== undefined ? parseAgendaStatus_(payload.status) : existing.status;
    var syncToCalendar =
      payload.syncToCalendar !== undefined
        ? Boolean(payload.syncToCalendar)
        : existing.syncToCalendar;

    var calConfig = readCalendarConfig_();
    var now = new Date().toISOString();
    var updated = {
      id: existing.id,
      title: title,
      destination: destination,
      agenda: agenda,
      budget: budget,
      startDate: startDate,
      durationDays: durationDays,
      status: status,
      syncToCalendar: syncToCalendar,
      calendarId: existing.calendarId,
      calendarEventId: existing.calendarEventId,
      calendarSyncedAt: existing.calendarSyncedAt,
      createdAt: existing.createdAt || now,
      updatedAt: now,
      createdBy: existing.createdBy || userName || 'Keluarga',
      updatedBy: userName || 'Keluarga'
    };

    var calendarSynced = Boolean(updated.calendarEventId);
    var calendarWarning = '';
    var needsCalendarAuth = false;

    if (syncToCalendar && calConfig.enabled) {
      try {
        var syncRes = upsertCalendarEvent_(updated, calConfig);
        updated.calendarId = syncRes.calendarId;
        updated.calendarEventId = syncRes.calendarEventId;
        updated.calendarSyncedAt = syncRes.calendarSyncedAt;
        calendarSynced = true;
      } catch (err) {
        calendarSynced = false;
        calendarWarning = formatCalendarError_(err);
        needsCalendarAuth = isCalendarPermissionError_(err);
      }
    } else if (!syncToCalendar && existing.calendarEventId) {
      var delRes = deleteCalendarEventSafe_(existing.calendarId, existing.calendarEventId);
      if (delRes.warning) {
        calendarWarning = delRes.warning;
        needsCalendarAuth = isCalendarPermissionError_({ message: delRes.warning });
      }
      updated.calendarId = '';
      updated.calendarEventId = '';
      updated.calendarSyncedAt = '';
      calendarSynced = false;
    }

    ctx.sheet.getRange(existing.rowIndex, 1, 1, 16).setValues([agendaToSheetRow_(updated)]);

    return {
      agenda: hydrateAgendaItem_(updated),
      calendarSynced: calendarSynced,
      calendarWarning: calendarWarning,
      needsCalendarAuth: needsCalendarAuth
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Menghapus agenda keluarga beserta event di Google Calendar bila ada.
 */
function deleteAgenda(id) {
  if (!id) {
    throw new Error('ID agenda wajib disertakan.');
  }

  ensureInitialized_();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var ctx = getAgendasContext_();
    var existing = findAgendaRowById_(ctx.sheet, id);
    if (!existing) {
      throw new Error('Agenda tidak ditemukan.');
    }

    var delRes = deleteCalendarEventSafe_(existing.calendarId, existing.calendarEventId);
    ctx.sheet.deleteRow(existing.rowIndex);

    return {
      deleted: true,
      id: String(id),
      calendarDeleted: delRes.deleted,
      calendarWarning: delRes.warning
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Menyinkronkan satu agenda ke Google Calendar secara manual.
 */
function syncAgendaToCalendar(id) {
  if (!id) {
    throw new Error('ID agenda wajib disertakan.');
  }

  ensureInitialized_();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var ctx = getAgendasContext_();
    var existing = findAgendaRowById_(ctx.sheet, id);
    if (!existing) {
      throw new Error('Agenda tidak ditemukan.');
    }

    var calConfig = readCalendarConfig_();
    var syncRes;
    try {
      syncRes = upsertCalendarEvent_(existing, calConfig);
    } catch (err) {
      throw createCalendarAuthError_(err);
    }

    existing.syncToCalendar = true;
    existing.calendarId = syncRes.calendarId;
    existing.calendarEventId = syncRes.calendarEventId;
    existing.calendarSyncedAt = syncRes.calendarSyncedAt;

    ctx.sheet
      .getRange(existing.rowIndex, 9, 1, 4)
      .setValues([[true, existing.calendarId, existing.calendarEventId, existing.calendarSyncedAt]]);

    return {
      agenda: hydrateAgendaItem_(existing),
      calendarSynced: true
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Menyinkronkan seluruh agenda bertanda syncToCalendar ke Google Calendar.
 */
function syncAllAgendasToCalendar() {
  ensureInitialized_();
  var calConfig = readCalendarConfig_();

  try {
    resolveTargetCalendar_(calConfig.calendarId);
  } catch (err) {
    throw createCalendarAuthError_(err);
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var ctx = getAgendasContext_();
    var rows = readAllAgendas_(ctx.sheet);
    var syncedCount = 0;
    var failedCount = 0;
    var skippedCount = 0;
    var errors = [];

    for (var i = 0; i < rows.length; i++) {
      var item = rows[i];
      if (!item.syncToCalendar) {
        skippedCount++;
        continue;
      }
      try {
        var syncRes = upsertCalendarEvent_(item, calConfig);
        item.calendarId = syncRes.calendarId;
        item.calendarEventId = syncRes.calendarEventId;
        item.calendarSyncedAt = syncRes.calendarSyncedAt;
        ctx.sheet
          .getRange(item.rowIndex, 10, 1, 3)
          .setValues([[item.calendarId, item.calendarEventId, item.calendarSyncedAt]]);
        syncedCount++;
      } catch (err) {
        failedCount++;
        errors.push(item.title + ': ' + formatCalendarError_(err));
      }
    }

    var nowIso = new Date().toISOString();
    calConfig.lastSyncAt = nowIso;
    calConfig.lastResult =
      syncedCount +
      ' agenda tersinkron' +
      (failedCount > 0 ? ', ' + failedCount + ' gagal' : '') +
      '.';
    writeCalendarConfig_(calConfig);

    return {
      syncedCount: syncedCount,
      failedCount: failedCount,
      skippedCount: skippedCount,
      errors: errors,
      calendarConfig: calConfig
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Mengambil konfigurasi Google Calendar dan status koneksinya secara langsung.
 */
function getCalendarConfig() {
  ensureInitialized_();
  var cfg = readCalendarConfig_();
  var status = inspectCalendarConnection_(cfg);

  return {
    config: cfg,
    connected: status.connected,
    needsAuth: status.needsAuth,
    activeCalendarName: status.activeCalendarName,
    error: status.error
  };
}

/**
 * Menyimpan konfigurasi Google Calendar yang dipilih.
 */
function saveCalendarConfig(payload) {
  ensureInitialized_();
  var p = payload || {};
  var existing = readCalendarConfig_();

  var enabled = p.enabled === undefined ? existing.enabled : Boolean(p.enabled);
  var autoSync = p.autoSync === undefined ? existing.autoSync : Boolean(p.autoSync);
  var calendarId =
    p.calendarId !== undefined
      ? String(p.calendarId || '').trim() || 'primary'
      : existing.calendarId;
  var calendarName =
    p.calendarName !== undefined
      ? String(p.calendarName || '').trim() || 'Kalender Utama'
      : existing.calendarName;

  var nextCfg = {
    enabled: enabled,
    calendarId: calendarId,
    calendarName: calendarName,
    autoSync: autoSync,
    lastSyncAt: existing.lastSyncAt,
    lastResult: existing.lastResult
  };

  var connected = false;
  var needsAuth = false;
  var warning = '';

  if (enabled) {
    try {
      var cal = resolveTargetCalendar_(nextCfg.calendarId);
      connected = true;
      nextCfg.calendarName = cal.getName() || nextCfg.calendarName;
    } catch (err) {
      connected = false;
      needsAuth = isCalendarPermissionError_(err);
      warning = formatCalendarError_(err);
    }
  }

  writeCalendarConfig_(nextCfg);

  return {
    config: nextCfg,
    connected: connected,
    needsAuth: needsAuth,
    warning: warning
  };
}

/**
 * Mengambil daftar kalender yang dimiliki atau dapat diakses di Google Calendar.
 */
function listGoogleCalendars() {
  ensureInitialized_();
  var cals;
  var defaultId = '';
  try {
    cals = CalendarApp.getAllCalendars();
    try {
      var defCal = CalendarApp.getDefaultCalendar();
      defaultId = defCal ? defCal.getId() : '';
    } catch (ignoreErr) {
      defaultId = '';
    }
  } catch (err) {
    throw createCalendarAuthError_(err);
  }

  var list = cals.map(function (c) {
    var id = c.getId();
    return {
      id: id,
      name: c.getName() || id,
      isPrimary: Boolean(defaultId && id === defaultId),
      isOwned: typeof c.isOwnedByMe === 'function' ? c.isOwnedByMe() : false,
      color: typeof c.getColor === 'function' ? c.getColor() : ''
    };
  });

  list.sort(function (a, b) {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    if (a.isOwned !== b.isOwned) return a.isOwned ? -1 : 1;
    return String(a.name).localeCompare(String(b.name));
  });

  return {
    calendars: list
  };
}

/**
 * Membuat kalender Google khusus untuk Agenda Keluarga dan langsung menetapkannya sebagai kalender aktif.
 */
function createFamilyCalendar(name) {
  ensureInitialized_();
  var cleanName = String(name || '').trim() || 'BerKala - Agenda Keluarga';
  var cal;
  try {
    cal = CalendarApp.createCalendar(cleanName, {
      summary: 'Agenda keluarga dari aplikasi BerKala',
      timeZone: 'Asia/Jakarta'
    });
  } catch (err) {
    throw createCalendarAuthError_(err);
  }

  var existing = readCalendarConfig_();
  var nextCfg = {
    enabled: true,
    calendarId: cal.getId(),
    calendarName: cal.getName() || cleanName,
    autoSync: true,
    lastSyncAt: existing.lastSyncAt,
    lastResult: existing.lastResult
  };
  writeCalendarConfig_(nextCfg);

  return {
    calendar: {
      id: cal.getId(),
      name: cal.getName() || cleanName
    },
    config: nextCfg
  };
}
