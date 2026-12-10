/**
 * BerKala - Layanan CRUD Google Drive (Folder & Berkas)
 */

var MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB

/**
 * Memastikan konfigurasi root folder dan sheet ID tersedia.
 * @return {{rootFolder: GoogleAppsScript.Drive.Folder, rootId: string, sheetId: string}}
 */
function getDriveContext_() {
  var config = getConfig();
  if (!config.rootFolderId) {
    throw createConfigError_('ROOT_FOLDER_ID belum dikonfigurasi. Jalankan setupInitial() di editor GAS.');
  }
  var rootFolder = DriveApp.getFolderById(config.rootFolderId);
  return {
    rootFolder: rootFolder,
    rootId: rootFolder.getId(),
    sheetId: config.sheetId || ''
  };
}

/**
 * Memastikan folder target berada di dalam ROOT_FOLDER_ID (mencegah IDOR).
 * @param {GoogleAppsScript.Drive.Folder} folder
 * @param {string} rootId
 * @return {boolean}
 */
function assertFolderInsideRoot_(folder, rootId) {
  if (!folder) {
    throw new Error('Folder tidak ditemukan.');
  }
  if (folder.isTrashed()) {
    throw new Error('Folder sudah berada di tempat sampah.');
  }
  if (folder.getId() === rootId) {
    return true;
  }

  var current = folder;
  for (var depth = 0; depth < 15; depth++) {
    var parents = current.getParents();
    if (!parents.hasNext()) {
      break;
    }
    var parent = parents.next();
    if (parent.getId() === rootId) {
      return true;
    }
    current = parent;
  }

  throw createForbiddenError_('Akses ditolak: folder berada di luar folder utama BerKala.');
}

/**
 * Memastikan file target berada di dalam ROOT_FOLDER_ID dan bukan database Notes.
 * @param {GoogleAppsScript.Drive.File} file
 * @param {string} rootId
 * @param {string} sheetId
 */
function assertFileInsideRoot_(file, rootId, sheetId) {
  if (!file) {
    throw new Error('Berkas tidak ditemukan.');
  }
  if (file.isTrashed()) {
    throw new Error('Berkas sudah berada di tempat sampah.');
  }
  if (sheetId && file.getId() === sheetId) {
    throw createForbiddenError_('Berkas database catatan tidak dapat diubah atau dihapus lewat pengelola berkas.');
  }

  var parents = file.getParents();
  while (parents.hasNext()) {
    var parent = parents.next();
    try {
      if (assertFolderInsideRoot_(parent, rootId)) {
        return true;
      }
    } catch (err) {
      // Cek parent lain jika ada
    }
  }

  throw createForbiddenError_('Akses ditolak: berkas berada di luar folder utama BerKala.');
}

/**
 * Membangun breadcrumb dari root sampai folder saat ini.
 * @param {GoogleAppsScript.Drive.Folder} folder
 * @param {string} rootId
 * @return {Array<{id: string, name: string}>}
 */
function buildBreadcrumbs_(folder, rootId) {
  var trail = [];
  var current = folder;

  for (var depth = 0; depth < 15; depth++) {
    trail.unshift({
      id: current.getId(),
      name: current.getId() === rootId ? 'BerKala' : current.getName()
    });
    if (current.getId() === rootId) {
      break;
    }
    var parents = current.getParents();
    if (!parents.hasNext()) {
      break;
    }
    current = parents.next();
  }

  return trail;
}

/**
 * Mengumpulkan daftar datar seluruh folder di bawah root untuk picker "Pindah ke Folder".
 * @param {GoogleAppsScript.Drive.Folder} rootFolder
 * @return {Array<{id: string, name: string, path: string}>}
 */
function collectAllFolders_(rootFolder) {
  var result = [{ id: rootFolder.getId(), name: 'BerKala (Utama)', path: 'BerKala' }];

  function walk(parentFolder, prefix) {
    var subFolders = parentFolder.getFolders();
    var children = [];
    while (subFolders.hasNext()) {
      var f = subFolders.next();
      if (!f.isTrashed()) {
        children.push(f);
      }
    }
    children.sort(function (a, b) {
      return a.getName().localeCompare(b.getName());
    });
    children.forEach(function (child) {
      var path = prefix + ' / ' + child.getName();
      result.push({
        id: child.getId(),
        name: child.getName(),
        path: path
      });
      walk(child, path);
    });
  }

  walk(rootFolder, 'BerKala');
  return result;
}

function serializeFolder_(folder, parentId) {
  return {
    id: folder.getId(),
    name: folder.getName(),
    updatedAt: folder.getLastUpdated().toISOString(),
    parentId: parentId || ''
  };
}

function serializeFile_(file, parentId) {
  return {
    id: file.getId(),
    name: file.getName(),
    mimeType: file.getMimeType(),
    size: file.getSize(),
    updatedAt: file.getLastUpdated().toISOString(),
    createdAt: file.getDateCreated().toISOString(),
    parentId: parentId || '',
    webViewLink: file.getUrl()
  };
}

function countDirectChildren_(folder, sheetId) {
  var folderCount = 0;
  var fIter = folder.getFolders();
  while (fIter.hasNext()) {
    if (!fIter.next().isTrashed()) {
      folderCount++;
    }
  }
  var fileCount = 0;
  var fileIter = folder.getFiles();
  while (fileIter.hasNext()) {
    var f = fileIter.next();
    if (!f.isTrashed() && f.getId() !== sheetId) {
      fileCount++;
    }
  }
  return { folderCount: folderCount, fileCount: fileCount };
}

/**
 * Menampilkan isi folder tertentu (sub-folder, berkas, breadcrumb, dan daftar folder).
 * @param {string} folderId
 */
function listFolderContents(folderId) {
  var ctx = getDriveContext_();
  var targetFolder = folderId ? DriveApp.getFolderById(folderId) : ctx.rootFolder;
  assertFolderInsideRoot_(targetFolder, ctx.rootId);

  var currentId = targetFolder.getId();
  var isRoot = currentId === ctx.rootId;
  var folders = [];
  var folderIter = targetFolder.getFolders();
  while (folderIter.hasNext()) {
    var sub = folderIter.next();
    if (!sub.isTrashed()) {
      var item = serializeFolder_(sub, currentId);
      if (isRoot) {
        var counts = countDirectChildren_(sub, ctx.sheetId);
        item.folderCount = counts.folderCount;
        item.fileCount = counts.fileCount;
      }
      folders.push(item);
    }
  }
  folders.sort(function (a, b) {
    return a.name.localeCompare(b.name);
  });

  var files = [];
  var fileIter = targetFolder.getFiles();
  while (fileIter.hasNext()) {
    var f = fileIter.next();
    if (!f.isTrashed() && f.getId() !== ctx.sheetId) {
      files.push(serializeFile_(f, currentId));
    }
  }
  files.sort(function (a, b) {
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  return {
    currentFolder: {
      id: currentId,
      name: currentId === ctx.rootId ? 'BerKala' : targetFolder.getName(),
      isRoot: currentId === ctx.rootId
    },
    breadcrumbs: buildBreadcrumbs_(targetFolder, ctx.rootId),
    folders: folders,
    files: files,
    allFolders: collectAllFolders_(ctx.rootFolder)
  };
}

/**
 * Mencari folder dan berkas secara rekursif di dalam ROOT_FOLDER_ID.
 * @param {string} query
 */
function searchDrive(query) {
  var ctx = getDriveContext_();
  var q = String(query || '').trim().toLowerCase();
  if (!q) {
    return { folders: [], files: [], allFolders: collectAllFolders_(ctx.rootFolder) };
  }

  var matchedFolders = [];
  var matchedFiles = [];

  function walk(folder, pathPrefix) {
    var folderId = folder.getId();

    var fileIter = folder.getFiles();
    while (fileIter.hasNext()) {
      var file = fileIter.next();
      if (file.isTrashed() || file.getId() === ctx.sheetId) {
        continue;
      }
      if (file.getName().toLowerCase().indexOf(q) !== -1) {
        var serializedFile = serializeFile_(file, folderId);
        serializedFile.folderPath = pathPrefix;
        matchedFiles.push(serializedFile);
      }
    }

    var subIter = folder.getFolders();
    while (subIter.hasNext()) {
      var sub = subIter.next();
      if (sub.isTrashed()) {
        continue;
      }
      var subPath = pathPrefix + ' / ' + sub.getName();
      if (sub.getName().toLowerCase().indexOf(q) !== -1) {
        var serializedFolder = serializeFolder_(sub, folderId);
        serializedFolder.folderPath = pathPrefix;
        matchedFolders.push(serializedFolder);
      }
      walk(sub, subPath);
    }
  }

  walk(ctx.rootFolder, 'BerKala');

  matchedFolders.sort(function (a, b) {
    return a.name.localeCompare(b.name);
  });
  matchedFiles.sort(function (a, b) {
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  return {
    folders: matchedFolders,
    files: matchedFiles,
    allFolders: collectAllFolders_(ctx.rootFolder)
  };
}

function createFolder(parentId, name) {
  var ctx = getDriveContext_();
  var cleanName = String(name || '').trim();
  if (!cleanName) {
    throw new Error('Nama folder wajib diisi.');
  }

  var parentFolder = parentId ? DriveApp.getFolderById(parentId) : ctx.rootFolder;
  assertFolderInsideRoot_(parentFolder, ctx.rootId);

  var created = parentFolder.createFolder(cleanName);
  return serializeFolder_(created, parentFolder.getId());
}

function renameFolder(folderId, newName) {
  var ctx = getDriveContext_();
  var cleanName = String(newName || '').trim();
  if (!cleanName) {
    throw new Error('Nama folder baru wajib diisi.');
  }
  if (!folderId || folderId === ctx.rootId) {
    throw new Error('Folder utama BerKala tidak dapat diubah namanya.');
  }

  var folder = DriveApp.getFolderById(folderId);
  assertFolderInsideRoot_(folder, ctx.rootId);
  folder.setName(cleanName);
  return serializeFolder_(folder, '');
}

function moveFolder(folderId, targetParentId) {
  var ctx = getDriveContext_();
  if (!folderId || folderId === ctx.rootId) {
    throw new Error('Folder utama BerKala tidak dapat dipindahkan.');
  }

  var folder = DriveApp.getFolderById(folderId);
  assertFolderInsideRoot_(folder, ctx.rootId);

  var targetParent = targetParentId ? DriveApp.getFolderById(targetParentId) : ctx.rootFolder;
  assertFolderInsideRoot_(targetParent, ctx.rootId);

  if (targetParent.getId() === folder.getId()) {
    throw new Error('Tidak dapat memindahkan folder ke dalam dirinya sendiri.');
  }

  // Pastikan targetParent bukan turunan dari folder yang dipindahkan
  var cursor = targetParent;
  for (var depth = 0; depth < 15; depth++) {
    if (cursor.getId() === folder.getId()) {
      throw new Error('Tidak dapat memindahkan folder ke dalam sub-foldernya sendiri.');
    }
    if (cursor.getId() === ctx.rootId) {
      break;
    }
    var parents = cursor.getParents();
    if (!parents.hasNext()) {
      break;
    }
    cursor = parents.next();
  }

  folder.moveTo(targetParent);
  return serializeFolder_(folder, targetParent.getId());
}

function deleteFolder(folderId) {
  var ctx = getDriveContext_();
  if (!folderId || folderId === ctx.rootId) {
    throw new Error('Folder utama BerKala tidak dapat dihapus.');
  }

  var folder = DriveApp.getFolderById(folderId);
  assertFolderInsideRoot_(folder, ctx.rootId);
  folder.setTrashed(true);
  return { id: folderId, trashed: true };
}

function uploadFile(folderId, name, mimeType, base64Data) {
  var ctx = getDriveContext_();
  var cleanName = String(name || '').trim();
  if (!cleanName) {
    throw new Error('Nama berkas wajib diisi.');
  }
  if (!base64Data) {
    throw new Error('Isi berkas kosong.');
  }

  var parentFolder = folderId ? DriveApp.getFolderById(folderId) : ctx.rootFolder;
  assertFolderInsideRoot_(parentFolder, ctx.rootId);

  var bytes = Utilities.base64Decode(base64Data);
  if (bytes.length > MAX_FILE_SIZE_BYTES) {
    throw new Error('Ukuran berkas melebihi batas maksimal 15 MB.');
  }

  var blob = Utilities.newBlob(bytes, mimeType || 'application/octet-stream', cleanName);
  var createdFile = parentFolder.createFile(blob);
  return serializeFile_(createdFile, parentFolder.getId());
}

function renameFile(fileId, newName) {
  var ctx = getDriveContext_();
  var cleanName = String(newName || '').trim();
  if (!cleanName) {
    throw new Error('Nama berkas baru wajib diisi.');
  }

  var file = DriveApp.getFileById(fileId);
  assertFileInsideRoot_(file, ctx.rootId, ctx.sheetId);
  file.setName(cleanName);
  return serializeFile_(file, '');
}

function moveFile(fileId, targetFolderId) {
  var ctx = getDriveContext_();
  var file = DriveApp.getFileById(fileId);
  assertFileInsideRoot_(file, ctx.rootId, ctx.sheetId);

  var targetFolder = targetFolderId ? DriveApp.getFolderById(targetFolderId) : ctx.rootFolder;
  assertFolderInsideRoot_(targetFolder, ctx.rootId);

  file.moveTo(targetFolder);
  return serializeFile_(file, targetFolder.getId());
}

function deleteFile(fileId) {
  var ctx = getDriveContext_();
  var file = DriveApp.getFileById(fileId);
  assertFileInsideRoot_(file, ctx.rootId, ctx.sheetId);
  file.setTrashed(true);
  return { id: fileId, trashed: true };
}

function downloadFile(fileId) {
  var ctx = getDriveContext_();
  var file = DriveApp.getFileById(fileId);
  assertFileInsideRoot_(file, ctx.rootId, ctx.sheetId);

  if (file.getSize() > MAX_FILE_SIZE_BYTES) {
    throw new Error('Ukuran berkas melebihi batas pratinjau/unduh langsung (15 MB). Buka langsung via Google Drive.');
  }

  var blob = file.getBlob();
  return {
    id: file.getId(),
    name: file.getName(),
    mimeType: file.getMimeType(),
    size: file.getSize(),
    webViewLink: file.getUrl(),
    base64: Utilities.base64Encode(blob.getBytes())
  };
}
