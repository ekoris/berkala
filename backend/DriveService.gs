/**
 * BerKala - Layanan CRUD Google Drive (Folder & Berkas)
 */

var MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB
var DRIVE_CACHE_VER_KEY = 'DRIVE_CACHE_VER';

function getDriveCacheVer_() {
  return PropertiesService.getScriptProperties().getProperty(DRIVE_CACHE_VER_KEY) || '1';
}

function bumpDriveCacheVer_() {
  var props = PropertiesService.getScriptProperties();
  var next = String(Number(props.getProperty(DRIVE_CACHE_VER_KEY) || '1') + 1);
  props.setProperty(DRIVE_CACHE_VER_KEY, next);
  return next;
}

function getCachedTags_(ctx) {
  var ver = getDriveCacheVer_();
  var cache = CacheService.getScriptCache();
  var key = 'berkala_tags_v' + ver;
  var raw = cache.get(key);
  if (raw) {
    try {
      return JSON.parse(raw);
    } catch (err) {
      // Abaikan cache korup
    }
  }
  var tagSeen = {};
  var tags = [];
  collectAllTagsInTree_(ctx.rootFolder, ctx.sheetId, tagSeen, tags);
  tags.sort(function (a, b) {
    return a.localeCompare(b);
  });
  var json = JSON.stringify(tags);
  if (json.length <= 95000) {
    cache.put(key, json, 300);
  }
  return tags;
}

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
    parentId: parentId || '',
    tags: readFileTags_(folder)
  };
}

function normalizeTags_(rawTags) {
  var list = Array.isArray(rawTags)
    ? rawTags
    : String(rawTags || '').split(',');
  for (var i = 0; i < list.length; i++) {
    var clean = String(list[i] || '').trim().replace(/^#+/, '').trim();
    if (clean) {
      return [clean];
    }
  }
  return [];
}

function readFileTags_(file) {
  var desc = file.getDescription() || '';
  if (!desc) return [];
  try {
    var parsed = JSON.parse(desc);
    if (parsed && Array.isArray(parsed.tags)) {
      return normalizeTags_(parsed.tags);
    }
  } catch (err) {
    // Abaikan deskripsi lama non-JSON
  }
  return [];
}

function writeFileTags_(file, tags) {
  var normalized = normalizeTags_(tags);
  file.setDescription(JSON.stringify({ tags: normalized }));
  return normalized;
}

function collectAllTagsInTree_(folder, sheetId, seenMap, outList) {
  var fileIter = folder.getFiles();
  while (fileIter.hasNext()) {
    var f = fileIter.next();
    if (f.isTrashed() || f.getId() === sheetId) continue;
    readFileTags_(f).forEach(function (t) {
      var key = t.toLowerCase();
      if (!seenMap[key]) {
        seenMap[key] = true;
        outList.push(t);
      }
    });
  }
  var subIter = folder.getFolders();
  while (subIter.hasNext()) {
    var sub = subIter.next();
    if (!sub.isTrashed()) {
      readFileTags_(sub).forEach(function (t) {
        var key = t.toLowerCase();
        if (!seenMap[key]) {
          seenMap[key] = true;
          outList.push(t);
        }
      });
      collectAllTagsInTree_(sub, sheetId, seenMap, outList);
    }
  }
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
    webViewLink: file.getUrl(),
    tags: readFileTags_(file)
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
 * Menampilkan isi folder tertentu (sub-folder, berkas, breadcrumb) dengan CacheService.
 * @param {string} folderId
 */
function listFolderContents(folderId) {
  var ctx = getDriveContext_();
  var cacheKey = 'berkala_folder_v' + getDriveCacheVer_() + '_' + (folderId || 'root');
  var cache = CacheService.getScriptCache();
  var cachedRaw = cache.get(cacheKey);
  if (cachedRaw) {
    try {
      return JSON.parse(cachedRaw);
    } catch (err) {
      // Abaikan cache korup
    }
  }

  var targetFolder = folderId ? DriveApp.getFolderById(folderId) : ctx.rootFolder;
  assertFolderInsideRoot_(targetFolder, ctx.rootId);

  var currentId = targetFolder.getId();
  var isRoot = currentId === ctx.rootId;
  var tagSeen = {};
  var availableTags = [];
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
      (item.tags || []).forEach(function (t) {
        var key = t.toLowerCase();
        if (!tagSeen[key]) {
          tagSeen[key] = true;
          availableTags.push(t);
        }
      });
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
      var serialized = serializeFile_(f, currentId);
      files.push(serialized);
      serialized.tags.forEach(function (t) {
        var key = t.toLowerCase();
        if (!tagSeen[key]) {
          tagSeen[key] = true;
          availableTags.push(t);
        }
      });
    }
  }
  files.sort(function (a, b) {
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  if (isRoot) {
    availableTags = getCachedTags_(ctx);
  } else {
    availableTags.sort(function (a, b) {
      return a.localeCompare(b);
    });
  }

  var result = {
    currentFolder: {
      id: currentId,
      name: currentId === ctx.rootId ? 'BerKala' : targetFolder.getName(),
      isRoot: isRoot
    },
    breadcrumbs: buildBreadcrumbs_(targetFolder, ctx.rootId),
    folders: folders,
    files: files,
    availableTags: availableTags
  };

  var serializedResult = JSON.stringify(result);
  if (serializedResult.length <= 95000) {
    cache.put(cacheKey, serializedResult, 180);
  }

  return result;
}

/**
 * Mengambil daftar seluruh folder untuk picker "Pindah ke Folder" (lazy-loaded).
 */
function listAllFolders() {
  var ctx = getDriveContext_();
  var cacheKey = 'berkala_allfolders_v' + getDriveCacheVer_();
  var cache = CacheService.getScriptCache();
  var cachedRaw = cache.get(cacheKey);
  if (cachedRaw) {
    try {
      return JSON.parse(cachedRaw);
    } catch (err) {
      // Abaikan cache korup
    }
  }

  var result = { allFolders: collectAllFolders_(ctx.rootFolder) };
  var json = JSON.stringify(result);
  if (json.length <= 95000) {
    cache.put(cacheKey, json, 300);
  }
  return result;
}

/**
 * Mencari folder dan berkas secara rekursif di dalam ROOT_FOLDER_ID.
 * Mendukung pencarian teks (nama/tag) dan/atau filter tag tertentu.
 * @param {string} query
 * @param {string=} tagFilter
 */
function searchDrive(query, tagFilter) {
  var ctx = getDriveContext_();
  var q = String(query || '').trim().toLowerCase();
  var tag = String(tagFilter || '').trim().replace(/^#+/, '').toLowerCase();
  if (!q && !tag) {
    return { folders: [], files: [], availableTags: [], allFolders: collectAllFolders_(ctx.rootFolder) };
  }

  var matchedFolders = [];
  var matchedFiles = [];
  var tagSeen = {};
  var availableTags = [];

  function walk(folder, pathPrefix) {
    var folderId = folder.getId();

    var fileIter = folder.getFiles();
    while (fileIter.hasNext()) {
      var file = fileIter.next();
      if (file.isTrashed() || file.getId() === ctx.sheetId) {
        continue;
      }
      var serializedFile = serializeFile_(file, folderId);
      serializedFile.tags.forEach(function (t) {
        var key = t.toLowerCase();
        if (!tagSeen[key]) {
          tagSeen[key] = true;
          availableTags.push(t);
        }
      });

      var matchesTag = !tag || serializedFile.tags.some(function (t) {
        return t.toLowerCase() === tag;
      });
      var matchesQuery =
        !q ||
        file.getName().toLowerCase().indexOf(q) !== -1 ||
        serializedFile.tags.some(function (t) {
          return t.toLowerCase().indexOf(q) !== -1;
        });

      if (matchesTag && matchesQuery) {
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
      var serializedFolder = serializeFolder_(sub, folderId);
      serializedFolder.tags.forEach(function (t) {
        var key = t.toLowerCase();
        if (!tagSeen[key]) {
          tagSeen[key] = true;
          availableTags.push(t);
        }
      });

      var folderMatchesTag = !tag || serializedFolder.tags.some(function (t) {
        return t.toLowerCase() === tag;
      });
      var folderMatchesQuery =
        !q ||
        sub.getName().toLowerCase().indexOf(q) !== -1 ||
        serializedFolder.tags.some(function (t) {
          return t.toLowerCase().indexOf(q) !== -1;
        });

      if (folderMatchesTag && folderMatchesQuery) {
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
  availableTags.sort(function (a, b) {
    return a.localeCompare(b);
  });

  return {
    folders: matchedFolders,
    files: matchedFiles,
    availableTags: availableTags,
    allFolders: collectAllFolders_(ctx.rootFolder)
  };
}

function createFolder(parentId, name, tags) {
  var ctx = getDriveContext_();
  var cleanName = String(name || '').trim();
  if (!cleanName) {
    throw new Error('Nama folder wajib diisi.');
  }

  var parentFolder = parentId ? DriveApp.getFolderById(parentId) : ctx.rootFolder;
  assertFolderInsideRoot_(parentFolder, ctx.rootId);

  var created = parentFolder.createFolder(cleanName);
  var normalizedTags = normalizeTags_(tags);
  if (normalizedTags.length > 0) {
    writeFileTags_(created, normalizedTags);
  }
  bumpDriveCacheVer_();
  return serializeFolder_(created, parentFolder.getId());
}

function updateFolderTags(folderId, tags) {
  var ctx = getDriveContext_();
  if (!folderId || folderId === ctx.rootId) {
    throw new Error('Tag folder utama BerKala tidak dapat diubah.');
  }
  var folder = DriveApp.getFolderById(folderId);
  assertFolderInsideRoot_(folder, ctx.rootId);
  writeFileTags_(folder, tags);
  bumpDriveCacheVer_();
  return serializeFolder_(folder, '');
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
  bumpDriveCacheVer_();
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
  bumpDriveCacheVer_();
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
  bumpDriveCacheVer_();
  return { id: folderId, trashed: true };
}

function uploadFile(folderId, name, mimeType, base64Data, tags) {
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
  var normalizedTags = normalizeTags_(tags);
  if (normalizedTags.length > 0) {
    writeFileTags_(createdFile, normalizedTags);
  }
  bumpDriveCacheVer_();
  return serializeFile_(createdFile, parentFolder.getId());
}

function updateFileTags(fileId, tags) {
  var ctx = getDriveContext_();
  var file = DriveApp.getFileById(fileId);
  assertFileInsideRoot_(file, ctx.rootId, ctx.sheetId);
  writeFileTags_(file, tags);
  bumpDriveCacheVer_();
  return serializeFile_(file, '');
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
  bumpDriveCacheVer_();
  return serializeFile_(file, '');
}

/**
 * Menimpa isi biner berkas di Google Drive (mis. hasil rotasi gambar)
 * tanpa mengubah ID, folder, nama, maupun tag berkas.
 * @param {string} fileId
 * @param {string} base64Data
 * @param {string=} mimeType
 */
function overwriteFileContent(fileId, base64Data, mimeType) {
  var ctx = getDriveContext_();
  var file = DriveApp.getFileById(fileId);
  assertFileInsideRoot_(file, ctx.rootId, ctx.sheetId);

  if (!base64Data) {
    throw new Error('Data berkas kosong.');
  }

  var bytes = Utilities.base64Decode(base64Data);
  if (bytes.length > MAX_FILE_SIZE_BYTES) {
    throw new Error('Ukuran berkas melebihi batas maksimal 15 MB.');
  }

  var targetMime = String(mimeType || file.getMimeType() || 'application/octet-stream').trim();
  var token = ScriptApp.getOAuthToken();
  var res = UrlFetchApp.fetch(
    'https://www.googleapis.com/upload/drive/v3/files/' +
      encodeURIComponent(file.getId()) +
      '?uploadType=media&fields=id,name,mimeType,size,modifiedTime',
    {
      method: 'patch',
      contentType: targetMime,
      headers: {
        Authorization: 'Bearer ' + token
      },
      payload: bytes,
      muteHttpExceptions: true
    }
  );

  var code = res.getResponseCode();
  if (code < 200 || code >= 300) {
    throw new Error('Gagal menyimpan perubahan gambar (HTTP ' + code + ').');
  }

  var cache = CacheService.getScriptCache();
  cache.remove('berkala_thumb_v1_' + file.getId());
  bumpDriveCacheVer_();

  var updated = DriveApp.getFileById(file.getId());
  return serializeFile_(updated, '');
}

function moveFile(fileId, targetFolderId) {
  var ctx = getDriveContext_();
  var file = DriveApp.getFileById(fileId);
  assertFileInsideRoot_(file, ctx.rootId, ctx.sheetId);

  var targetFolder = targetFolderId ? DriveApp.getFolderById(targetFolderId) : ctx.rootFolder;
  assertFolderInsideRoot_(targetFolder, ctx.rootId);

  file.moveTo(targetFolder);
  bumpDriveCacheVer_();
  return serializeFile_(file, targetFolder.getId());
}

function deleteFile(fileId) {
  var ctx = getDriveContext_();
  var file = DriveApp.getFileById(fileId);
  assertFileInsideRoot_(file, ctx.rootId, ctx.sheetId);
  file.setTrashed(true);
  bumpDriveCacheVer_();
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

function downloadFileZip(fileId) {
  var ctx = getDriveContext_();
  var file = DriveApp.getFileById(fileId);
  assertFileInsideRoot_(file, ctx.rootId, ctx.sheetId);

  if (file.getSize() > MAX_FILE_SIZE_BYTES) {
    throw new Error('Ukuran berkas melebihi batas maksimal 15 MB.');
  }

  var originalName = file.getName() || 'berkas';
  var baseName = originalName.replace(/\.[^.]+$/, '') || originalName;
  var zipName = baseName + '.zip';
  var zippedBlob = Utilities.zip([file.getBlob()], zipName);
  var zipBytes = zippedBlob.getBytes();

  return {
    id: file.getId(),
    name: zipName,
    originalName: originalName,
    originalSize: file.getSize(),
    mimeType: 'application/zip',
    size: zipBytes.length,
    base64: Utilities.base64Encode(zipBytes)
  };
}

/**
 * Mengambil thumbnail data URL untuk sekumpulan berkas (maksimal 8 per panggilan) dengan CacheService.
 * @param {Array<string>} fileIds
 * @return {{thumbnails: Object<string, string>}}
 */
function getFileThumbnails(fileIds) {
  var ctx = getDriveContext_();
  var ids = Array.isArray(fileIds) ? fileIds.slice(0, 8) : [];
  var cache = CacheService.getScriptCache();
  var result = {};

  ids.forEach(function (rawId) {
    var id = String(rawId || '').trim();
    if (!id) return;

    var cacheKey = 'berkala_thumb_v1_' + id;
    var cached = cache.get(cacheKey);
    if (cached !== null) {
      result[id] = cached === 'NONE' ? '' : cached;
      return;
    }

    try {
      var file = DriveApp.getFileById(id);
      assertFileInsideRoot_(file, ctx.rootId, ctx.sheetId);

      var thumbBlob = file.getThumbnail();
      if (!thumbBlob && (file.getMimeType() || '').indexOf('image/') === 0 && file.getSize() <= 1500000) {
        thumbBlob = file.getBlob();
      }

      if (thumbBlob) {
        var mime = thumbBlob.getContentType() || 'image/png';
        var dataUrl = 'data:' + mime + ';base64,' + Utilities.base64Encode(thumbBlob.getBytes());
        result[id] = dataUrl;
        if (dataUrl.length <= 95000) {
          cache.put(cacheKey, dataUrl, 21600);
        }
      } else {
        result[id] = '';
        cache.put(cacheKey, 'NONE', 600);
      }
    } catch (err) {
      result[id] = '';
    }
  });

  return { thumbnails: result };
}

function isOcrSupportedMime_(mimeType, name) {
  var mime = String(mimeType || '').toLowerCase();
  if (mime.indexOf('image/') === 0 || mime === 'application/pdf') {
    return true;
  }
  var cleanName = String(name || '').toLowerCase();
  return /\.(pdf|png|jpe?g|webp|gif|bmp|tiff?)$/.test(cleanName);
}

function buildOcrJson_(fileId, fileName, mimeType, rawText) {
  var text = String(rawText || '');
  var lines = text
    .split('\n')
    .map(function (line) {
      return line.trim();
    })
    .filter(Boolean);

  var fields = {};
  lines.forEach(function (line) {
    var colonIdx = line.indexOf(':');
    if (colonIdx > 0 && colonIdx <= 40) {
      var key = line.slice(0, colonIdx).trim();
      var val = line.slice(colonIdx + 1).trim();
      if (key && val && !/^https?$/i.test(key)) {
        if (!Object.prototype.hasOwnProperty.call(fields, key)) {
          fields[key] = val;
        } else if (Array.isArray(fields[key])) {
          fields[key].push(val);
        } else {
          fields[key] = [fields[key], val];
        }
      }
    }
  });

  return {
    file: {
      id: fileId,
      name: fileName,
      mimeType: mimeType
    },
    fields: fields,
    lines: lines,
    rawText: text
  };
}

/**
 * Mengekstrak teks dari berkas gambar atau PDF menggunakan OCR Google Drive API v3.
 * Salinan Google Doc sementara langsung dihapus permanen setelah teks diekspor.
 * @param {string} fileId
 * @param {boolean=} forceRefresh
 */
function extractFileOcr(fileId, forceRefresh) {
  var ctx = getDriveContext_();
  var file = DriveApp.getFileById(fileId);
  assertFileInsideRoot_(file, ctx.rootId, ctx.sheetId);

  var mimeType = file.getMimeType() || '';
  var fileName = file.getName() || '';
  if (!isOcrSupportedMime_(mimeType, fileName)) {
    throw new Error('OCR hanya mendukung berkas gambar (JPG, PNG, WEBP, dll.) dan PDF.');
  }

  if (file.getSize() > MAX_FILE_SIZE_BYTES) {
    throw new Error('Ukuran berkas melebihi batas maksimal 15 MB untuk OCR.');
  }

  var cache = CacheService.getScriptCache();
  var cacheKey = 'berkala_ocr_v1_' + file.getId() + '_' + file.getLastUpdated().getTime();
  if (!forceRefresh) {
    var cachedText = cache.get(cacheKey);
    if (cachedText !== null) {
      var cachedJson = buildOcrJson_(file.getId(), fileName, mimeType, cachedText);
      return {
        id: file.getId(),
        name: fileName,
        mimeType: mimeType,
        text: cachedText,
        json: cachedJson,
        charCount: cachedText.length,
        cached: true
      };
    }
  }

  var token = ScriptApp.getOAuthToken();
  var tempDocId = '';

  try {
    var copyRes = UrlFetchApp.fetch(
      'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(file.getId()) + '/copy?fields=id',
      {
        method: 'post',
        contentType: 'application/json',
        headers: {
          Authorization: 'Bearer ' + token
        },
        payload: JSON.stringify({
          name: '[OCR_TEMP] ' + fileName,
          mimeType: 'application/vnd.google-apps.document'
        }),
        muteHttpExceptions: true
      }
    );

    var copyCode = copyRes.getResponseCode();
    var copyBody = copyRes.getContentText() || '';
    if (copyCode < 200 || copyCode >= 300) {
      var copyErr = '';
      try {
        var parsedCopyErr = JSON.parse(copyBody);
        copyErr = (parsedCopyErr.error && parsedCopyErr.error.message) || '';
      } catch (e) {
        copyErr = '';
      }
      throw new Error(
        'Gagal menjalankan OCR Google Drive (HTTP ' +
          copyCode +
          (copyErr ? ': ' + copyErr : '') +
          ').'
      );
    }

    var copied = JSON.parse(copyBody);
    tempDocId = String((copied && copied.id) || '').trim();
    if (!tempDocId) {
      throw new Error('Dokumen sementara OCR tidak berhasil dibuat.');
    }

    var exportRes = UrlFetchApp.fetch(
      'https://www.googleapis.com/drive/v3/files/' +
        encodeURIComponent(tempDocId) +
        '/export?mimeType=text%2Fplain',
      {
        method: 'get',
        headers: {
          Authorization: 'Bearer ' + token
        },
        muteHttpExceptions: true
      }
    );

    var exportCode = exportRes.getResponseCode();
    if (exportCode < 200 || exportCode >= 300) {
      throw new Error('Gagal mengekspor hasil teks OCR (HTTP ' + exportCode + ').');
    }

    var rawText = exportRes.getContentText('UTF-8') || '';
    var cleanedText = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();

    if (cleanedText.length <= 90000) {
      cache.put(cacheKey, cleanedText, 21600);
    }

    var ocrJson = buildOcrJson_(file.getId(), fileName, mimeType, cleanedText);
    return {
      id: file.getId(),
      name: fileName,
      mimeType: mimeType,
      text: cleanedText,
      json: ocrJson,
      charCount: cleanedText.length,
      cached: false
    };
  } finally {
    if (tempDocId) {
      try {
        UrlFetchApp.fetch(
          'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(tempDocId),
          {
            method: 'delete',
            headers: {
              Authorization: 'Bearer ' + token
            },
            muteHttpExceptions: true
          }
        );
      } catch (delErr) {
        // Abaikan error pembersihan dokumen sementara
      }
    }
  }
}
