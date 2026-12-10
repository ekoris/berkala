/**
 * BerKala - Layanan CRUD Catatan & Label di Google Sheets
 */

function getSpreadsheetContext_() {
  var config = getConfig();
  if (!config.sheetId) {
    throw createConfigError_('SHEET_ID belum dikonfigurasi. Jalankan setupInitial() di editor GAS.');
  }
  var ss = SpreadsheetApp.openById(config.sheetId);
  ensureSheetsSchema_(ss);
  return {
    ss: ss,
    notesSheet: ss.getSheetByName('Notes'),
    labelsSheet: ss.getSheetByName('Labels')
  };
}

function parseLabelsJson_(raw) {
  if (!raw) {
    return [];
  }
  try {
    var parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

function readAllLabels_(labelsSheet) {
  var lastRow = labelsSheet.getLastRow();
  if (lastRow < 2) {
    return [];
  }
  var rows = labelsSheet.getRange(2, 1, lastRow - 1, 4).getValues();
  return rows
    .filter(function (r) {
      return String(r[0] || '').trim() !== '';
    })
    .map(function (r) {
      return {
        id: String(r[0]),
        name: String(r[1]),
        color: String(r[2] || '#1E4D3B'),
        createdAt: String(r[3] || '')
      };
    });
}

function readAllNotes_(notesSheet) {
  var lastRow = notesSheet.getLastRow();
  if (lastRow < 2) {
    return [];
  }
  var rows = notesSheet.getRange(2, 1, lastRow - 1, 9).getValues();
  return rows
    .filter(function (r) {
      return String(r[0] || '').trim() !== '';
    })
    .map(function (r) {
      return {
        id: String(r[0]),
        title: String(r[1] || ''),
        content: String(r[2] || ''),
        labels: parseLabelsJson_(r[3]),
        pinned: r[4] === true || r[4] === 'true' || r[4] === 'TRUE',
        createdAt: String(r[5] || ''),
        updatedAt: String(r[6] || ''),
        createdBy: String(r[7] || ''),
        updatedBy: String(r[8] || '')
      };
    });
}

/**
 * Mengambil daftar catatan dan label dengan filter pencarian & label opsional.
 * @param {{query?: string, label?: string}} filters
 */
function listNotes(filters) {
  var ctx = getSpreadsheetContext_();
  var allLabels = readAllLabels_(ctx.labelsSheet);
  var notes = readAllNotes_(ctx.notesSheet);

  var opts = filters || {};
  var q = String(opts.query || '').trim().toLowerCase();
  var labelFilter = String(opts.label || '').trim().toLowerCase();

  var filtered = notes.filter(function (note) {
    if (labelFilter) {
      var hasLabel = note.labels.some(function (lbl) {
        return String(lbl).toLowerCase() === labelFilter;
      });
      if (!hasLabel) {
        return false;
      }
    }
    if (q) {
      var haystack = (
        note.title +
        ' ' +
        note.content +
        ' ' +
        note.labels.join(' ')
      ).toLowerCase();
      if (haystack.indexOf(q) === -1) {
        return false;
      }
    }
    return true;
  });

  filtered.sort(function (a, b) {
    if (a.pinned !== b.pinned) {
      return a.pinned ? -1 : 1;
    }
    return String(b.updatedAt).localeCompare(String(a.updatedAt));
  });

  return {
    notes: filtered,
    labels: allLabels
  };
}

/**
 * Memastikan label yang dipakai di catatan ikut terdaftar di sheet Labels.
 */
function ensureLabelsExist_(labelsSheet, labelNames) {
  if (!labelNames || labelNames.length === 0) {
    return;
  }
  var existing = readAllLabels_(labelsSheet);
  var existingMap = {};
  existing.forEach(function (l) {
    existingMap[l.name.toLowerCase()] = true;
  });

  var now = new Date().toISOString();
  labelNames.forEach(function (name) {
    var clean = String(name || '').trim();
    if (clean && !existingMap[clean.toLowerCase()]) {
      labelsSheet.appendRow([Utilities.getUuid(), clean, '#1E4D3B', now]);
      existingMap[clean.toLowerCase()] = true;
    }
  });
}

function escapeSheetText_(value) {
  var str = String(value || '');
  if (/^[=+\-@']/.test(str)) {
    return "'" + str;
  }
  return str;
}

function createNote(data, userEmail) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk menyimpan catatan lain. Silakan coba lagi.');
  }

  try {
    var payload = data || {};
    var title = String(payload.title || '').trim();
    var content = String(payload.content || '').trim();
    if (!title && !content) {
      throw new Error('Judul atau isi catatan wajib diisi.');
    }

    var labels = Array.isArray(payload.labels)
      ? payload.labels
          .map(function (l) {
            return String(l || '').trim();
          })
          .filter(Boolean)
      : [];

    var ctx = getSpreadsheetContext_();
    ensureLabelsExist_(ctx.labelsSheet, labels);

    var now = new Date().toISOString();
    var id = Utilities.getUuid();
    var pinned = Boolean(payload.pinned);

    ctx.notesSheet.appendRow([
      id,
      escapeSheetText_(title),
      escapeSheetText_(content),
      JSON.stringify(labels),
      pinned,
      now,
      now,
      userEmail,
      userEmail
    ]);

    return {
      id: id,
      title: title,
      content: content,
      labels: labels,
      pinned: pinned,
      createdAt: now,
      updatedAt: now,
      createdBy: userEmail,
      updatedBy: userEmail
    };
  } finally {
    lock.releaseLock();
  }
}

function updateNote(id, data, userEmail) {
  if (!id) {
    throw new Error('ID catatan wajib disertakan.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var ctx = getSpreadsheetContext_();
    var lastRow = ctx.notesSheet.getLastRow();
    if (lastRow < 2) {
      throw new Error('Catatan tidak ditemukan.');
    }

    var ids = ctx.notesSheet.getRange(2, 1, lastRow - 1, 1).getValues();
    var rowIndex = -1;
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === String(id)) {
        rowIndex = i + 2;
        break;
      }
    }

    if (rowIndex === -1) {
      throw new Error('Catatan tidak ditemukan.');
    }

    var existingRow = ctx.notesSheet.getRange(rowIndex, 1, 1, 9).getValues()[0];
    var payload = data || {};

    var title = payload.title !== undefined ? String(payload.title).trim() : String(existingRow[1]);
    var content = payload.content !== undefined ? String(payload.content).trim() : String(existingRow[2]);
    if (!title && !content) {
      throw new Error('Judul atau isi catatan tidak boleh kosong.');
    }

    var labels =
      payload.labels !== undefined && Array.isArray(payload.labels)
        ? payload.labels
            .map(function (l) {
              return String(l || '').trim();
            })
            .filter(Boolean)
        : parseLabelsJson_(existingRow[3]);

    var pinned =
      payload.pinned !== undefined
        ? Boolean(payload.pinned)
        : existingRow[4] === true || existingRow[4] === 'true';

    ensureLabelsExist_(ctx.labelsSheet, labels);

    var now = new Date().toISOString();
    ctx.notesSheet
      .getRange(rowIndex, 2, 1, 8)
      .setValues([[escapeSheetText_(title), escapeSheetText_(content), JSON.stringify(labels), pinned, existingRow[5], now, existingRow[7], userEmail]]);

    return {
      id: String(id),
      title: title,
      content: content,
      labels: labels,
      pinned: pinned,
      createdAt: String(existingRow[5]),
      updatedAt: now,
      createdBy: String(existingRow[7]),
      updatedBy: userEmail
    };
  } finally {
    lock.releaseLock();
  }
}

function deleteNote(id) {
  if (!id) {
    throw new Error('ID catatan wajib disertakan.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var ctx = getSpreadsheetContext_();
    var lastRow = ctx.notesSheet.getLastRow();
    if (lastRow < 2) {
      throw new Error('Catatan tidak ditemukan.');
    }

    var ids = ctx.notesSheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === String(id)) {
        ctx.notesSheet.deleteRow(i + 2);
        return { id: String(id), deleted: true };
      }
    }
    throw new Error('Catatan tidak ditemukan.');
  } finally {
    lock.releaseLock();
  }
}

function createLabel(name, color) {
  var cleanName = String(name || '').trim();
  if (!cleanName) {
    throw new Error('Nama label wajib diisi.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var ctx = getSpreadsheetContext_();
    var existing = readAllLabels_(ctx.labelsSheet);
    var duplicate = existing.some(function (lbl) {
      return lbl.name.toLowerCase() === cleanName.toLowerCase();
    });
    if (duplicate) {
      throw new Error('Label "' + cleanName + '" sudah ada.');
    }

    var id = Utilities.getUuid();
    var cleanColor = String(color || '#1E4D3B').trim();
    var now = new Date().toISOString();
    ctx.labelsSheet.appendRow([id, cleanName, cleanColor, now]);

    return {
      id: id,
      name: cleanName,
      color: cleanColor,
      createdAt: now
    };
  } finally {
    lock.releaseLock();
  }
}

function deleteLabel(id) {
  if (!id) {
    throw new Error('ID label wajib disertakan.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Server sedang sibuk. Silakan coba lagi.');
  }

  try {
    var ctx = getSpreadsheetContext_();
    var lastRow = ctx.labelsSheet.getLastRow();
    if (lastRow < 2) {
      throw new Error('Label tidak ditemukan.');
    }

    var rows = ctx.labelsSheet.getRange(2, 1, lastRow - 1, 2).getValues();
    var targetName = '';
    var targetRow = -1;

    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][0]) === String(id)) {
        targetRow = i + 2;
        targetName = String(rows[i][1]);
        break;
      }
    }

    if (targetRow === -1) {
      throw new Error('Label tidak ditemukan.');
    }

    ctx.labelsSheet.deleteRow(targetRow);

    // Hapus label yang dihapus dari catatan-catatan yang memakainya
    var notesLastRow = ctx.notesSheet.getLastRow();
    if (notesLastRow >= 2 && targetName) {
      var labelRange = ctx.notesSheet.getRange(2, 4, notesLastRow - 1, 1);
      var labelValues = labelRange.getValues();
      var changed = false;

      for (var j = 0; j < labelValues.length; j++) {
        var list = parseLabelsJson_(labelValues[j][0]);
        var filtered = list.filter(function (item) {
          return String(item).toLowerCase() !== targetName.toLowerCase();
        });
        if (filtered.length !== list.length) {
          labelValues[j][0] = JSON.stringify(filtered);
          changed = true;
        }
      }

      if (changed) {
        labelRange.setValues(labelValues);
      }
    }

    return { id: String(id), deleted: true };
  } finally {
    lock.releaseLock();
  }
}
