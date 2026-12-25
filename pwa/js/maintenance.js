/**
 * BerKala - Perawatan Berkala (Maintenance & Service Log)
 * Mendukung pelacakan servis kendaraan, perawatan rumah/AC, elektronik, kesehatan, dll.
 */
(function (window) {
  const CACHE_KEY = 'berkala_maintenance_cache_v1';
  const CATEGORIES = ['Semua', 'Kendaraan', 'Rumah & AC', 'Elektronik', 'Kesehatan', 'Lainnya'];
  const STATUS_FILTERS = [
    { key: 'all', label: 'Semua' },
    { key: 'attention', label: 'Perlu Perhatian' },
    { key: 'ok', label: 'Terjadwal Aman' },
    { key: 'unscheduled', label: 'Tanpa Jadwal' }
  ];
  const MONTH_SHORT = [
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
  const UNIT_LABELS = {
    days: 'hari',
    weeks: 'minggu',
    months: 'bulan',
    years: 'tahun'
  };

  const state = {
    items: [],
    logs: [],
    query: '',
    activeCategory: 'Semua',
    activeStatus: 'all',
    editingItem: null,
    loggingItem: null,
    detailItemId: ''
  };

  let searchTimer = null;

  /* ---- Date & Formatting Helpers ---- */
  function getTodayYmd() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }

  function parseYmdLocal(ymd) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '').trim());
    if (!match) return null;
    return new Date(
      parseInt(match[1], 10),
      parseInt(match[2], 10) - 1,
      parseInt(match[3], 10),
      0,
      0,
      0,
      0
    );
  }

  function formatYmdLocal(dt) {
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }

  function diffDaysYmd(fromYmd, toYmd) {
    const a = parseYmdLocal(fromYmd);
    const b = parseYmdLocal(toYmd);
    if (!a || !b) return 0;
    return Math.round((b.getTime() - a.getTime()) / 86400000);
  }

  function addIntervalYmd(ymd, value, unit) {
    const dt = parseYmdLocal(ymd);
    const val = Math.round(Number(value) || 0);
    if (!dt || val <= 0 || !unit) return '';
    const y = dt.getFullYear();
    const m = dt.getMonth();
    const d = dt.getDate();

    if (unit === 'days') {
      return formatYmdLocal(new Date(y, m, d + val, 0, 0, 0, 0));
    }
    if (unit === 'weeks') {
      return formatYmdLocal(new Date(y, m, d + val * 7, 0, 0, 0, 0));
    }
    if (unit === 'months') {
      const totalMonths = m + val;
      const targetYear = y + Math.floor(totalMonths / 12);
      const targetMonthIdx = ((totalMonths % 12) + 12) % 12;
      const daysInTarget = new Date(targetYear, targetMonthIdx + 1, 0).getDate();
      return formatYmdLocal(new Date(targetYear, targetMonthIdx, Math.min(d, daysInTarget), 0, 0, 0, 0));
    }
    if (unit === 'years') {
      const targetYearY = y + val;
      const daysInTargetY = new Date(targetYearY, m + 1, 0).getDate();
      return formatYmdLocal(new Date(targetYearY, m, Math.min(d, daysInTargetY), 0, 0, 0, 0));
    }
    return '';
  }

  function formatShortDateId(ymd) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '').trim());
    if (!match) return '-';
    const y = match[1];
    const m = MONTH_SHORT[parseInt(match[2], 10) - 1] || match[2];
    const d = parseInt(match[3], 10);
    return d + ' ' + m + ' ' + y;
  }

  function formatRupiah(num) {
    const val = Math.round(Number(num) || 0);
    return 'Rp ' + val.toLocaleString('id-ID');
  }

  function formatNumberId(num) {
    const val = Math.round(Number(num) || 0);
    return val.toLocaleString('id-ID');
  }

  function formatRemainingDays(diffDays) {
    if (diffDays >= 60) {
      const months = Math.floor(diffDays / 30);
      return months + ' bulan lagi';
    }
    return diffDays + ' hari lagi';
  }

  function formatCycleText(item) {
    const parts = [];
    if (item.intervalValue > 0 && item.intervalUnit) {
      parts.push('Setiap ' + item.intervalValue + ' ' + (UNIT_LABELS[item.intervalUnit] || item.intervalUnit));
    }
    if (item.meterInterval > 0) {
      const unit = item.meterUnit || 'km';
      parts.push('Setiap ' + formatNumberId(item.meterInterval) + ' ' + unit);
    }
    return parts.length > 0 ? parts.join(' / ') : 'Manual (tanpa siklus tetap)';
  }

  function computeItemStatus(item) {
    if (!item || !item.nextDueDate) {
      return { code: 'unscheduled', label: 'Belum dijadwalkan', diffDays: 99999, rank: 3 };
    }
    const today = getTodayYmd();
    const diff = diffDaysYmd(today, item.nextDueDate);
    if (diff < 0) {
      return {
        code: 'overdue',
        label: 'Terlewat ' + Math.abs(diff) + ' hari',
        diffDays: diff,
        rank: 0
      };
    }
    if (diff === 0) {
      return { code: 'due_soon', label: 'Jadwal hari ini', diffDays: 0, rank: 1 };
    }
    if (diff <= 14) {
      return {
        code: 'due_soon',
        label: diff + ' hari lagi',
        diffDays: diff,
        rank: 1
      };
    }
    return {
      code: 'ok',
      label: formatRemainingDays(diff),
      diffDays: diff,
      rank: 2
    };
  }

  /* ---- Cache Helpers ---- */
  function readCache() {
    try {
      const raw = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (raw && Array.isArray(raw.items)) {
        return {
          items: raw.items,
          logs: Array.isArray(raw.logs) ? raw.logs : []
        };
      }
    } catch (err) {
      // Abaikan cache rusak
    }
    return null;
  }

  function writeCache() {
    try {
      localStorage.setItem(
        CACHE_KEY,
        JSON.stringify({
          items: state.items,
          logs: state.logs
        })
      );
    } catch (err) {
      // Abaikan quota penuh
    }
  }

  /* ---- UI State Helpers ---- */
  function showState(mode, message) {
    document.getElementById('maintenance-loading').hidden = mode !== 'loading';
    document.getElementById('maintenance-error').hidden = mode !== 'error';
    document.getElementById('maintenance-empty').hidden = mode !== 'empty';
    document.getElementById('maintenance-list').hidden = mode !== 'content';

    if (mode === 'error' && message) {
      document.getElementById('maintenance-error-msg').textContent = message;
    }
    if (mode === 'empty' && message) {
      document.getElementById('maintenance-empty-msg').textContent = message;
    }
  }

  function getLogsForItem(itemId) {
    return (state.logs || [])
      .filter((l) => l.itemId === itemId)
      .sort((a, b) => {
        if (a.doneDate !== b.doneDate) return a.doneDate > b.doneDate ? -1 : 1;
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });
  }

  /* ---- Render Summary & Filters ---- */
  function renderSummary() {
    const card = document.getElementById('maintenance-summary-card');
    if (!state.items || state.items.length === 0) {
      card.hidden = true;
      return;
    }
    card.hidden = false;

    let attentionCount = 0;
    let okCount = 0;
    state.items.forEach((item) => {
      const st = computeItemStatus(item);
      if (st.code === 'overdue' || st.code === 'due_soon') {
        attentionCount++;
      } else if (st.code === 'ok') {
        okCount++;
      }
    });

    const totalCost = (state.logs || []).reduce((sum, l) => sum + (Number(l.cost) || 0), 0);

    document.getElementById('maintenance-stat-attention').textContent = attentionCount + ' Item';
    document.getElementById('maintenance-stat-ok').textContent = okCount + ' Item';
    document.getElementById('maintenance-stat-cost').textContent = formatRupiah(totalCost);
    document.getElementById('maintenance-stat-items').textContent = String(state.items.length);
    document.getElementById('maintenance-stat-logs').textContent =
      (state.logs ? state.logs.length : 0) + ' kali';
  }

  function renderFilterBars() {
    const catBar = document.getElementById('maintenance-category-bar');
    catBar.innerHTML = '';
    CATEGORIES.forEach((cat) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = state.activeCategory === cat ? 'label-chip active' : 'label-chip';
      btn.textContent = cat;
      btn.addEventListener('click', () => {
        state.activeCategory = cat;
        renderFilterBars();
        renderList();
      });
      catBar.appendChild(btn);
    });

    const statusBar = document.getElementById('maintenance-status-bar');
    statusBar.innerHTML = '';
    STATUS_FILTERS.forEach((sf) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = state.activeStatus === sf.key ? 'label-chip active' : 'label-chip';
      btn.textContent = sf.label;
      btn.addEventListener('click', () => {
        state.activeStatus = sf.key;
        renderFilterBars();
        renderList();
      });
      statusBar.appendChild(btn);
    });
  }

  function getFilteredSortedItems() {
    const q = state.query.trim().toLowerCase();
    const list = (state.items || []).filter((item) => {
      if (state.activeCategory !== 'Semua' && item.category !== state.activeCategory) {
        return false;
      }
      const st = computeItemStatus(item);
      if (state.activeStatus === 'attention' && st.code !== 'overdue' && st.code !== 'due_soon') {
        return false;
      }
      if (state.activeStatus === 'ok' && st.code !== 'ok') {
        return false;
      }
      if (state.activeStatus === 'unscheduled' && st.code !== 'unscheduled') {
        return false;
      }
      if (q) {
        const hay = [item.name, item.assetName, item.category, item.vendor, item.notes]
          .join(' ')
          .toLowerCase();
        if (hay.indexOf(q) === -1) {
          return false;
        }
      }
      return true;
    });

    list.sort((a, b) => {
      const sa = computeItemStatus(a);
      const sb = computeItemStatus(b);
      if (sa.rank !== sb.rank) return sa.rank - sb.rank;
      if (sa.diffDays !== sb.diffDays) return sa.diffDays - sb.diffDays;
      return String(a.name).localeCompare(String(b.name));
    });

    return list;
  }

  function createMetaBlock(label, value, extraText) {
    const box = document.createElement('div');
    box.className = 'maintenance-meta-item';

    const lbl = document.createElement('span');
    lbl.className = 'maintenance-meta-label';
    lbl.textContent = label;
    box.appendChild(lbl);

    const val = document.createElement('strong');
    val.className = 'maintenance-meta-value';
    val.textContent = value;
    box.appendChild(val);

    if (extraText) {
      const sub = document.createElement('span');
      sub.className = 'maintenance-meta-sub';
      sub.textContent = extraText;
      box.appendChild(sub);
    }

    return box;
  }

  function renderList() {
    renderSummary();
    const container = document.getElementById('maintenance-list');
    container.innerHTML = '';

    const items = getFilteredSortedItems();
    if (items.length === 0) {
      const isFiltered =
        state.query.trim() !== '' ||
        state.activeCategory !== 'Semua' ||
        state.activeStatus !== 'all';
      showState(
        'empty',
        isFiltered
          ? 'Tidak ada item perawatan yang cocok dengan filter atau pencarian.'
          : 'Belum ada catatan perawatan berkala. Mulai catat ganti oli, servis kendaraan, atau cuci AC keluarga Anda.'
      );
      return;
    }

    showState('content');

    items.forEach((item) => {
      const status = computeItemStatus(item);
      const card = document.createElement('article');
      card.className = 'maintenance-card';
      if (status.code === 'overdue') card.classList.add('is-overdue');
      if (status.code === 'due_soon') card.classList.add('is-due-soon');

      // Header row
      const head = document.createElement('div');
      head.className = 'maintenance-card-head';

      const badges = document.createElement('div');
      badges.className = 'maintenance-badges';

      const statusBadge = document.createElement('span');
      statusBadge.className = 'maintenance-status-badge is-' + status.code.replace('_', '-');
      statusBadge.textContent = status.label;
      badges.appendChild(statusBadge);

      const catBadge = document.createElement('span');
      catBadge.className = 'maintenance-cat-badge';
      catBadge.textContent = item.category || 'Lainnya';
      badges.appendChild(catBadge);

      if (item.assetName) {
        const assetBadge = document.createElement('span');
        assetBadge.className = 'maintenance-asset-badge';
        assetBadge.textContent = item.assetName;
        badges.appendChild(assetBadge);
      }

      head.appendChild(badges);
      card.appendChild(head);

      // Title
      const titleEl = document.createElement('h3');
      titleEl.className = 'maintenance-title';
      titleEl.textContent = item.name;
      card.appendChild(titleEl);

      // Meta grid
      const grid = document.createElement('div');
      grid.className = 'maintenance-meta-grid';

      const lastDateText = item.lastDoneDate ? formatShortDateId(item.lastDoneDate) : 'Belum pernah';
      const lastMeterText =
        item.lastMeter !== '' && item.lastMeter !== null && item.lastMeter !== undefined
          ? formatNumberId(item.lastMeter) + ' ' + (item.meterUnit || 'km')
          : '';
      grid.appendChild(createMetaBlock('Terakhir', lastDateText, lastMeterText));

      const nextDateText = item.nextDueDate ? formatShortDateId(item.nextDueDate) : '-';
      const nextMeterText =
        item.nextMeter !== '' && item.nextMeter !== null && item.nextMeter !== undefined
          ? 'Target ' + formatNumberId(item.nextMeter) + ' ' + (item.meterUnit || 'km')
          : '';
      grid.appendChild(createMetaBlock('Berikutnya', nextDateText, nextMeterText));

      const costText = item.lastCost > 0 ? formatRupiah(item.lastCost) : '-';
      grid.appendChild(createMetaBlock('Biaya Terakhir', costText, item.vendor || ''));

      card.appendChild(grid);

      // Footer actions
      const actions = document.createElement('div');
      actions.className = 'maintenance-card-actions';

      const logBtn = document.createElement('button');
      logBtn.type = 'button';
      logBtn.className = 'btn btn-primary btn-sm';
      logBtn.textContent = 'Catat Selesai';
      logBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openLogModal(item);
      });
      actions.appendChild(logBtn);

      const detailBtn = document.createElement('button');
      detailBtn.type = 'button';
      detailBtn.className = 'btn btn-secondary btn-sm';
      const logCount = getLogsForItem(item.id).length;
      detailBtn.textContent = logCount > 0 ? 'Riwayat (' + logCount + ')' : 'Detail';
      detailBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openDetailModal(item.id);
      });
      actions.appendChild(detailBtn);

      card.appendChild(actions);

      card.addEventListener('click', () => openDetailModal(item.id));
      container.appendChild(card);
    });
  }

  /* ---- Data Loading ---- */
  async function loadInitial(options) {
    const opts = options || {};
    const cached = !opts.skipCache ? readCache() : null;

    if (cached) {
      state.items = cached.items;
      state.logs = cached.logs;
      renderFilterBars();
      renderList();
    } else {
      showState('loading');
    }

    try {
      const res = await window.BerKalaApi.callApi('listMaintenance', {});
      state.items = Array.isArray(res && res.items) ? res.items : [];
      state.logs = Array.isArray(res && res.logs) ? res.logs : [];
      writeCache();
      renderFilterBars();
      renderList();
    } catch (err) {
      if (cached) {
        if (!err || !err.isNetworkError) {
          window.BerKalaApp.showToast(err.message || 'Gagal menyegarkan data perawatan.', true);
        }
      } else {
        showState('error', (err && err.message) || 'Gagal memuat daftar perawatan.');
      }
    }
  }

  /* ---- Modals: Create / Edit Item ---- */
  function openItemModal(item) {
    state.editingItem = item || null;
    document.getElementById('modal-maintenance-item-title').textContent = item
      ? 'Ubah Item Perawatan'
      : 'Tambah Perawatan Berkala';

    document.getElementById('maint-name').value = item ? item.name : '';
    document.getElementById('maint-asset').value = item ? item.assetName || '' : '';
    document.getElementById('maint-category').value = item ? item.category || 'Kendaraan' : 'Kendaraan';
    document.getElementById('maint-interval-value').value =
      item && item.intervalValue > 0 ? String(item.intervalValue) : '';
    document.getElementById('maint-interval-unit').value =
      item && item.intervalUnit ? item.intervalUnit : 'months';
    document.getElementById('maint-meter-interval').value =
      item && item.meterInterval > 0 ? String(item.meterInterval) : '';
    document.getElementById('maint-meter-unit').value =
      item && item.meterUnit ? item.meterUnit : 'km';
    document.getElementById('maint-last-done-date').value = item ? item.lastDoneDate || '' : '';
    document.getElementById('maint-last-meter').value =
      item && item.lastMeter !== '' && item.lastMeter !== undefined ? String(item.lastMeter) : '';
    document.getElementById('maint-next-due-date').value = item ? item.nextDueDate || '' : '';
    window.BerKalaApp.setMoneyInputValue('maint-last-cost', item ? item.lastCost : 0, false);
    document.getElementById('maint-vendor').value = item ? item.vendor || '' : '';
    document.getElementById('maint-notes').value = item ? item.notes || '' : '';

    window.BerKalaApp.openModal('modal-maintenance-item');
  }

  async function handleItemFormSubmit(e) {
    e.preventDefault();
    const name = document.getElementById('maint-name').value.trim();
    if (!name) {
      window.BerKalaApp.showToast('Nama perawatan wajib diisi.', true);
      return;
    }

    const intervalValRaw = document.getElementById('maint-interval-value').value.trim();
    const intervalValue = intervalValRaw ? Math.max(0, Math.round(Number(intervalValRaw))) : 0;
    const intervalUnit = intervalValue > 0 ? document.getElementById('maint-interval-unit').value : '';

    const meterIntRaw = document.getElementById('maint-meter-interval').value.trim();
    const meterInterval = meterIntRaw ? Math.max(0, Math.round(Number(meterIntRaw))) : 0;
    const meterUnit = document.getElementById('maint-meter-unit').value.trim() || 'km';

    const lastDoneDate = document.getElementById('maint-last-done-date').value.trim();
    const lastMeterRaw = document.getElementById('maint-last-meter').value.trim();
    const lastMeter = lastMeterRaw !== '' ? Math.max(0, Math.round(Number(lastMeterRaw))) : '';
    const nextDueDate = document.getElementById('maint-next-due-date').value.trim();
    const lastCost = window.BerKalaApp.parseMoneyInput('maint-last-cost');

    const payload = {
      name: name,
      assetName: document.getElementById('maint-asset').value.trim(),
      category: document.getElementById('maint-category').value,
      intervalValue: intervalValue,
      intervalUnit: intervalUnit,
      meterInterval: meterInterval,
      meterUnit: meterUnit,
      lastDoneDate: lastDoneDate,
      lastMeter: lastMeter,
      nextDueDate: nextDueDate,
      lastCost: lastCost,
      vendor: document.getElementById('maint-vendor').value.trim(),
      notes: document.getElementById('maint-notes').value.trim()
    };

    const btn = document.getElementById('btn-submit-maintenance-item');
    window.BerKalaApp.setModalBusy(true);
    window.BerKalaApp.setButtonLoading(btn, true, 'Menyimpan...');

    try {
      if (state.editingItem) {
        const res = await window.BerKalaApi.callApi(
          'updateMaintenanceItem',
          Object.assign({ id: state.editingItem.id }, payload)
        );
        if (res && res.item) {
          state.items = state.items.map((it) => (it.id === res.item.id ? res.item : it));
        }
        window.BerKalaApp.showToast('Item perawatan berhasil diperbarui.');
      } else {
        const res = await window.BerKalaApi.callApi('createMaintenanceItem', payload);
        if (res && res.item) {
          state.items.push(res.item);
        }
        if (res && res.initialLog) {
          state.logs.unshift(res.initialLog);
        }
        window.BerKalaApp.showToast('Item perawatan berhasil ditambahkan.');
      }
      writeCache();
      renderFilterBars();
      renderList();
      window.BerKalaApp.closeModal(true);
    } catch (err) {
      if (err && err.isNetworkError && window.BerKalaSync) {
        const computedNext =
          payload.nextDueDate ||
          (payload.lastDoneDate && payload.intervalValue > 0
            ? addIntervalYmd(payload.lastDoneDate, payload.intervalValue, payload.intervalUnit)
            : '');
        const computedNextMeter =
          payload.lastMeter !== '' && payload.meterInterval > 0
            ? payload.lastMeter + payload.meterInterval
            : '';

        if (state.editingItem) {
          const updatedLocal = Object.assign({}, state.editingItem, payload, {
            nextDueDate: computedNext,
            nextMeter: computedNextMeter,
            updatedAt: new Date().toISOString()
          });
          window.BerKalaSync.enqueue(
            'updateMaintenanceItem',
            Object.assign({ id: state.editingItem.id }, payload)
          );
          state.items = state.items.map((it) =>
            it.id === state.editingItem.id ? updatedLocal : it
          );
        } else {
          const tempId = 'temp-maint-' + Date.now();
          const newLocal = Object.assign(
            {
              id: tempId,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            },
            payload,
            {
              nextDueDate: computedNext,
              nextMeter: computedNextMeter
            }
          );
          window.BerKalaSync.enqueue('createMaintenanceItem', payload, tempId);
          state.items.push(newLocal);
        }
        writeCache();
        renderFilterBars();
        renderList();
        window.BerKalaApp.closeModal(true);
        window.BerKalaApp.showToast('Disimpan secara offline. Akan disinkronkan saat online.');
      } else {
        window.BerKalaApp.showToast((err && err.message) || 'Gagal menyimpan item perawatan.', true);
      }
    } finally {
      window.BerKalaApp.setModalBusy(false);
      window.BerKalaApp.setButtonLoading(btn, false);
    }
  }

  /* ---- Modal: Catat Selesai Perawatan ---- */
  function updateLogNextPreview() {
    const previewEl = document.getElementById('maint-log-next-preview');
    const item = state.loggingItem;
    if (!item) {
      previewEl.hidden = true;
      return;
    }

    const doneDate = document.getElementById('maint-log-date').value.trim();
    const meterRaw = document.getElementById('maint-log-meter').value.trim();
    const parts = [];

    if (doneDate && item.intervalValue > 0 && item.intervalUnit) {
      const nextDate = addIntervalYmd(doneDate, item.intervalValue, item.intervalUnit);
      if (nextDate) {
        parts.push('Jadwal berikutnya: ' + formatShortDateId(nextDate));
      }
    }
    if (meterRaw !== '' && item.meterInterval > 0) {
      const nextM = Math.round(Number(meterRaw)) + item.meterInterval;
      parts.push('Target meter berikutnya: ' + formatNumberId(nextM) + ' ' + (item.meterUnit || 'km'));
    }

    if (parts.length > 0) {
      previewEl.textContent = parts.join(' • ');
      previewEl.hidden = false;
    } else {
      previewEl.hidden = true;
    }
  }

  function openLogModal(item) {
    state.loggingItem = item;
    const summaryParts = [item.name];
    if (item.assetName) summaryParts.push(item.assetName);
    if (item.lastMeter !== '' && item.lastMeter !== undefined) {
      summaryParts.push('Meter terakhir: ' + formatNumberId(item.lastMeter) + ' ' + (item.meterUnit || 'km'));
    }
    document.getElementById('maint-log-item-summary').textContent = summaryParts.join(' • ');
    document.getElementById('maint-log-date').value = getTodayYmd();
    document.getElementById('maint-log-meter').value = '';
    window.BerKalaApp.setMoneyInputValue('maint-log-cost', item.lastCost || 0, false);
    document.getElementById('maint-log-vendor').value = item.vendor || '';
    document.getElementById('maint-log-notes').value = '';

    updateLogNextPreview();
    window.BerKalaApp.openModal('modal-maintenance-log');
  }

  async function handleLogFormSubmit(e) {
    e.preventDefault();
    const item = state.loggingItem;
    if (!item) return;

    const doneDate = document.getElementById('maint-log-date').value.trim();
    if (!doneDate) {
      window.BerKalaApp.showToast('Tanggal pengerjaan wajib diisi.', true);
      return;
    }

    const meterRaw = document.getElementById('maint-log-meter').value.trim();
    const meterReading = meterRaw !== '' ? Math.max(0, Math.round(Number(meterRaw))) : '';
    const cost = window.BerKalaApp.parseMoneyInput('maint-log-cost');
    const vendor = document.getElementById('maint-log-vendor').value.trim();
    const notes = document.getElementById('maint-log-notes').value.trim();

    const payload = {
      itemId: item.id,
      doneDate: doneDate,
      meterReading: meterReading,
      cost: cost,
      vendor: vendor,
      notes: notes
    };

    const btn = document.getElementById('btn-submit-maintenance-log');
    window.BerKalaApp.setModalBusy(true);
    window.BerKalaApp.setButtonLoading(btn, true, 'Menyimpan...');

    try {
      const res = await window.BerKalaApi.callApi('logMaintenanceDone', payload);
      if (res && res.item) {
        state.items = state.items.map((it) => (it.id === res.item.id ? res.item : it));
      }
      if (res && res.log) {
        state.logs.unshift(res.log);
      }
      writeCache();
      renderFilterBars();
      renderList();
      window.BerKalaApp.closeModal(true);
      window.BerKalaApp.showToast('Riwayat perawatan berhasil dicatat.');
    } catch (err) {
      if (err && err.isNetworkError && window.BerKalaSync) {
        const tempLogId = 'temp-log-' + Date.now();
        window.BerKalaSync.enqueue('logMaintenanceDone', payload, tempLogId);

        const nextDueDate =
          item.intervalValue > 0 && item.intervalUnit
            ? addIntervalYmd(doneDate, item.intervalValue, item.intervalUnit)
            : '';
        const nextMeter =
          meterReading !== '' && item.meterInterval > 0 ? meterReading + item.meterInterval : '';

        const updatedItem = Object.assign({}, item, {
          lastDoneDate: doneDate,
          lastMeter: meterReading,
          lastCost: cost,
          vendor: vendor || item.vendor,
          nextDueDate: nextDueDate,
          nextMeter: nextMeter,
          updatedAt: new Date().toISOString()
        });
        state.items = state.items.map((it) => (it.id === item.id ? updatedItem : it));
        state.logs.unshift({
          id: tempLogId,
          itemId: item.id,
          doneDate: doneDate,
          meterReading: meterReading,
          cost: cost,
          vendor: vendor,
          notes: notes,
          createdAt: new Date().toISOString(),
          createdBy: 'Offline'
        });

        writeCache();
        renderFilterBars();
        renderList();
        window.BerKalaApp.closeModal(true);
        window.BerKalaApp.showToast('Dicatat secara offline. Akan disinkronkan saat online.');
      } else {
        window.BerKalaApp.showToast((err && err.message) || 'Gagal menyimpan riwayat.', true);
      }
    } finally {
      window.BerKalaApp.setModalBusy(false);
      window.BerKalaApp.setButtonLoading(btn, false);
    }
  }

  /* ---- Modal: Detail & Riwayat ---- */
  function openDetailModal(itemId) {
    const item = state.items.find((it) => it.id === itemId);
    if (!item) return;
    state.detailItemId = item.id;

    const status = computeItemStatus(item);
    document.getElementById('maint-detail-title').textContent = item.name;

    const badgesEl = document.getElementById('maint-detail-badges');
    badgesEl.innerHTML = '';

    const sBadge = document.createElement('span');
    sBadge.className = 'maintenance-status-badge is-' + status.code.replace('_', '-');
    sBadge.textContent = status.label;
    badgesEl.appendChild(sBadge);

    const cBadge = document.createElement('span');
    cBadge.className = 'maintenance-cat-badge';
    cBadge.textContent = item.category || 'Lainnya';
    badgesEl.appendChild(cBadge);

    if (item.assetName) {
      const aBadge = document.createElement('span');
      aBadge.className = 'maintenance-asset-badge';
      aBadge.textContent = item.assetName;
      badgesEl.appendChild(aBadge);
    }

    const lastStr = item.lastDoneDate ? formatShortDateId(item.lastDoneDate) : 'Belum pernah';
    const lastMeterStr =
      item.lastMeter !== '' && item.lastMeter !== undefined
        ? ' (' + formatNumberId(item.lastMeter) + ' ' + (item.meterUnit || 'km') + ')'
        : '';
    document.getElementById('maint-detail-last').textContent = lastStr + lastMeterStr;

    const nextStr = item.nextDueDate ? formatShortDateId(item.nextDueDate) : '-';
    const nextMeterStr =
      item.nextMeter !== '' && item.nextMeter !== undefined
        ? ' / ' + formatNumberId(item.nextMeter) + ' ' + (item.meterUnit || 'km')
        : '';
    document.getElementById('maint-detail-next').textContent = nextStr + nextMeterStr;

    document.getElementById('maint-detail-cycle').textContent = formatCycleText(item);

    const itemLogs = getLogsForItem(item.id);
    const totalCost = itemLogs.reduce((sum, l) => sum + (Number(l.cost) || 0), 0);
    document.getElementById('maint-detail-total-cost').textContent = formatRupiah(totalCost);

    const notesWrap = document.getElementById('maint-detail-notes-wrap');
    const notesEl = document.getElementById('maint-detail-notes');
    if (item.notes) {
      notesEl.textContent = item.notes;
      notesWrap.hidden = false;
    } else {
      notesWrap.hidden = true;
    }

    const emptyHist = document.getElementById('maint-detail-history-empty');
    const listHist = document.getElementById('maint-detail-history-list');
    listHist.innerHTML = '';

    if (itemLogs.length === 0) {
      emptyHist.hidden = false;
      listHist.hidden = true;
    } else {
      emptyHist.hidden = true;
      listHist.hidden = false;

      itemLogs.forEach((log) => {
        const row = document.createElement('div');
        row.className = 'maintenance-history-item';

        const main = document.createElement('div');
        main.className = 'maintenance-history-main';

        const top = document.createElement('div');
        top.className = 'maintenance-history-top';

        const dateStrong = document.createElement('strong');
        dateStrong.textContent = formatShortDateId(log.doneDate);
        top.appendChild(dateStrong);

        if (log.meterReading !== '' && log.meterReading !== undefined) {
          const meterSpan = document.createElement('span');
          meterSpan.className = 'maintenance-history-chip';
          meterSpan.textContent = formatNumberId(log.meterReading) + ' ' + (item.meterUnit || 'km');
          top.appendChild(meterSpan);
        }

        if (log.cost > 0) {
          const costSpan = document.createElement('span');
          costSpan.className = 'maintenance-history-cost';
          costSpan.textContent = formatRupiah(log.cost);
          top.appendChild(costSpan);
        }

        main.appendChild(top);

        if (log.vendor || log.notes) {
          const sub = document.createElement('p');
          sub.className = 'maintenance-history-sub';
          const subParts = [];
          if (log.vendor) subParts.push(log.vendor);
          if (log.notes) subParts.push(log.notes);
          sub.textContent = subParts.join(' — ');
          main.appendChild(sub);
        }

        row.appendChild(main);

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-ghost btn-sm';
        delBtn.textContent = 'Hapus';
        delBtn.addEventListener('click', () => {
          window.BerKalaApp.openConfirm(
            'Hapus riwayat perawatan tanggal ' + formatShortDateId(log.doneDate) + '?',
            async () => {
              await deleteLogById(log.id);
              openDetailModal(item.id);
            }
          );
        });
        row.appendChild(delBtn);

        listHist.appendChild(row);
      });
    }

    window.BerKalaApp.openModal('modal-maintenance-detail');
  }

  async function deleteLogById(logId) {
    try {
      const res = await window.BerKalaApi.callApi('deleteMaintenanceLog', { id: logId });
      state.logs = state.logs.filter((l) => l.id !== logId);
      if (res && res.item) {
        state.items = state.items.map((it) => (it.id === res.item.id ? res.item : it));
      }
      writeCache();
      renderFilterBars();
      renderList();
      window.BerKalaApp.showToast('Riwayat perawatan dihapus.');
    } catch (err) {
      if (err && err.isNetworkError && window.BerKalaSync) {
        window.BerKalaSync.enqueue('deleteMaintenanceLog', { id: logId });
        state.logs = state.logs.filter((l) => l.id !== logId);
        writeCache();
        renderFilterBars();
        renderList();
        window.BerKalaApp.showToast('Dihapus secara offline. Akan disinkronkan saat online.');
      } else {
        throw err;
      }
    }
  }

  async function deleteItemById(itemId) {
    try {
      await window.BerKalaApi.callApi('deleteMaintenanceItem', { id: itemId });
      state.items = state.items.filter((it) => it.id !== itemId);
      state.logs = state.logs.filter((l) => l.itemId !== itemId);
      writeCache();
      renderFilterBars();
      renderList();
      window.BerKalaApp.showToast('Item perawatan dihapus.');
    } catch (err) {
      if (err && err.isNetworkError && window.BerKalaSync) {
        window.BerKalaSync.enqueue('deleteMaintenanceItem', { id: itemId });
        state.items = state.items.filter((it) => it.id !== itemId);
        state.logs = state.logs.filter((l) => l.itemId !== itemId);
        writeCache();
        renderFilterBars();
        renderList();
        window.BerKalaApp.showToast('Dihapus secara offline. Akan disinkronkan saat online.');
      } else {
        throw err;
      }
    }
  }

  /* ---- Event Binding ---- */
  function bindEvents() {
    document.getElementById('btn-new-maintenance').addEventListener('click', () => openItemModal(null));
    document.getElementById('btn-empty-maintenance').addEventListener('click', () => openItemModal(null));
    document.getElementById('btn-maintenance-retry').addEventListener('click', () => loadInitial({ skipCache: true }));

    const searchInput = document.getElementById('maintenance-search-input');
    const searchClear = document.getElementById('maintenance-search-clear');

    searchInput.addEventListener('input', () => {
      state.query = searchInput.value;
      searchClear.hidden = !searchInput.value;
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        renderList();
      }, 150);
    });

    searchClear.addEventListener('click', () => {
      searchInput.value = '';
      state.query = '';
      searchClear.hidden = true;
      renderList();
    });

    document.getElementById('form-maintenance-item').addEventListener('submit', handleItemFormSubmit);
    document.getElementById('form-maintenance-log').addEventListener('submit', handleLogFormSubmit);

    document.getElementById('maint-log-date').addEventListener('input', updateLogNextPreview);
    document.getElementById('maint-log-meter').addEventListener('input', updateLogNextPreview);

    document.getElementById('btn-maint-detail-log').addEventListener('click', () => {
      const item = state.items.find((it) => it.id === state.detailItemId);
      if (item) {
        openLogModal(item);
      }
    });

    document.getElementById('btn-maint-detail-edit').addEventListener('click', () => {
      const item = state.items.find((it) => it.id === state.detailItemId);
      if (item) {
        openItemModal(item);
      }
    });

    document.getElementById('btn-maint-detail-delete').addEventListener('click', () => {
      const item = state.items.find((it) => it.id === state.detailItemId);
      if (!item) return;
      window.BerKalaApp.openConfirm(
        'Hapus "' + item.name + '" beserta seluruh riwayat perawatannya?',
        async () => {
          await deleteItemById(item.id);
        }
      );
    });
  }

  window.BerKalaMaintenance = {
    bindEvents: bindEvents,
    loadInitial: loadInitial
  };
})(window);
