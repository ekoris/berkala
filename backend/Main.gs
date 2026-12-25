/**
 * BerKala - Entry Point Web App (doGet & doPost)
 */

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

/**
 * Endpoint GET untuk cek kesehatan & status konfigurasi API BerKala.
 */
function doGet() {
  var cfg = getConfig();
  var configured = Boolean(cfg.rootFolderId && cfg.sheetId && cfg.hasPasscode);

  return jsonResponse_({
    ok: true,
    app: 'BerKala',
    version: '1.11.0',
    configured: configured
  });
}

/**
 * Endpoint POST utama. Menerima JSON { action, token, payload }
 * dengan Content-Type text/plain;charset=utf-8 dari PWA.
 */
function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      throw new Error('Request body kosong.');
    }

    var body = JSON.parse(e.postData.contents);
    var action = String(body.action || '').trim();
    var payload = body.payload || {};

    if (action === 'login') {
      return jsonResponse_({
        ok: true,
        data: loginWithPasscode(payload.name || '', payload.passcode)
      });
    }

    var token = body.token || '';
    var user = verifySession(token);
    var data;

    switch (action) {
      case 'getProfile':
        data = { user: user };
        break;
      case 'logout':
        data = logoutSession(token);
        break;
      case 'changePasscode':
        data = changePasscode(payload.currentPasscode, payload.newPasscode, token, user);
        break;

      // Manajemen Keluarga
      case 'listMembers':
        data = listMembers();
        break;
      case 'createMember':
        data = createMember(payload, user);
        break;
      case 'updateMember':
        data = updateMember(payload.id, payload, user);
        break;
      case 'deleteMember':
        data = deleteMember(payload.id, user);
        break;

      // Drive - Folder & Berkas
      case 'listFolder':
        data = listFolderContents(payload.folderId || '');
        break;
      case 'listAllFolders':
        data = listAllFolders();
        break;
      case 'searchDrive':
        data = searchDrive(payload.query || '', payload.tag || '');
        break;
      case 'createFolder':
        data = createFolder(payload.parentId || '', payload.name, payload.tags || []);
        break;
      case 'updateFolderTags':
        data = updateFolderTags(payload.folderId, payload.tags || []);
        break;
      case 'renameFolder':
        data = renameFolder(payload.folderId, payload.newName);
        break;
      case 'moveFolder':
        data = moveFolder(payload.folderId, payload.targetParentId || '');
        break;
      case 'deleteFolder':
        data = deleteFolder(payload.folderId);
        break;
      case 'uploadFile':
        data = uploadFile(
          payload.folderId || '',
          payload.name,
          payload.mimeType,
          payload.base64Data,
          payload.tags || []
        );
        break;
      case 'updateFileTags':
        data = updateFileTags(payload.fileId, payload.tags || []);
        break;
      case 'renameFile':
        data = renameFile(payload.fileId, payload.newName);
        break;
      case 'overwriteFileContent':
        data = overwriteFileContent(payload.fileId, payload.base64Data, payload.mimeType || '');
        break;
      case 'moveFile':
        data = moveFile(payload.fileId, payload.targetFolderId || '');
        break;
      case 'deleteFile':
        data = deleteFile(payload.fileId);
        break;
      case 'downloadFile':
        data = downloadFile(payload.fileId);
        break;
      case 'downloadFileZip':
        data = downloadFileZip(payload.fileId);
        break;
      case 'getFileThumbnails':
        data = getFileThumbnails(payload.fileIds || []);
        break;
      case 'extractFileOcr':
        data = extractFileOcr(payload.fileId, Boolean(payload.forceRefresh));
        break;

      // Notes & Labels
      case 'listNotes':
        data = listNotes(payload);
        break;
      case 'createNote':
        data = createNote(payload, user.name);
        break;
      case 'updateNote':
        data = updateNote(payload.id, payload, user.name);
        break;
      case 'deleteNote':
        data = deleteNote(payload.id);
        break;
      case 'createLabel':
        data = createLabel(payload.name, payload.color);
        break;
      case 'deleteLabel':
        data = deleteLabel(payload.id);
        break;

      // Brankas Akun Keluarga & Pribadi
      case 'listAccounts':
        data = listAccounts(payload, user);
        break;
      case 'createAccount':
        data = createAccount(payload, user);
        break;
      case 'updateAccount':
        data = updateAccount(payload.id, payload, user);
        break;
      case 'deleteAccount':
        data = deleteAccount(payload.id, user);
        break;

      // Tagihan Bulanan
      case 'getMonthlyBills':
        data = getMonthlyBills(payload.period || '');
        break;
      case 'createBillMaster':
        data = createBillMaster(payload, user.name);
        break;
      case 'updateBillMaster':
        data = updateBillMaster(payload.id, payload, user.name);
        break;
      case 'deleteBillMaster':
        data = deleteBillMaster(payload.id);
        break;
      case 'toggleBillPayment':
        data = toggleBillPayment(payload, user.name);
        break;
      case 'getFinanceConfig':
        data = getFinanceConfig();
        break;
      case 'saveFinanceConfig':
        data = saveFinanceConfig(payload);
        break;
      case 'saveMonthlyIncome':
        data = saveMonthlyIncome(payload);
        break;

      // Pengingat Tagihan WhatsApp
      case 'getReminderConfig':
        data = getReminderConfig();
        break;
      case 'saveReminderConfig':
        data = saveReminderConfig(payload);
        break;
      case 'listWaGroups':
        data = listWaGroups(payload.waBaseUrl || '');
        break;
      case 'testBillReminder':
        data = testBillReminder(payload);
        break;

      // Agenda Keluarga & Google Calendar
      case 'listAgendas':
        data = listAgendas(payload);
        break;
      case 'createAgenda':
        data = createAgenda(payload, user.name);
        break;
      case 'updateAgenda':
        data = updateAgenda(payload.id, payload, user.name);
        break;
      case 'deleteAgenda':
        data = deleteAgenda(payload.id);
        break;
      case 'syncAgendaToCalendar':
        data = syncAgendaToCalendar(payload.id);
        break;
      case 'syncAllAgendasToCalendar':
        data = syncAllAgendasToCalendar();
        break;
      case 'getCalendarConfig':
        data = getCalendarConfig();
        break;
      case 'saveCalendarConfig':
        data = saveCalendarConfig(payload);
        break;
      case 'listGoogleCalendars':
        data = listGoogleCalendars();
        break;
      case 'createFamilyCalendar':
        data = createFamilyCalendar(payload.name || '');
        break;

      // Perawatan Berkala
      case 'listMaintenance':
        data = listMaintenance(payload);
        break;
      case 'createMaintenanceItem':
        data = createMaintenanceItem(payload, user.name);
        break;
      case 'updateMaintenanceItem':
        data = updateMaintenanceItem(payload.id, payload, user.name);
        break;
      case 'deleteMaintenanceItem':
        data = deleteMaintenanceItem(payload.id);
        break;
      case 'logMaintenanceDone':
        data = logMaintenanceDone(payload, user.name);
        break;
      case 'deleteMaintenanceLog':
        data = deleteMaintenanceLog(payload.id);
        break;

      default:
        throw new Error('Action tidak dikenali: ' + action);
    }

    return jsonResponse_({ ok: true, data: data });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: err && err.message ? err.message : 'Terjadi kesalahan pada server.',
      code: err && err.code ? err.code : 'SERVER_ERROR'
    });
  }
}
