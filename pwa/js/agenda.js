/**
 * BerKala - Agenda Keluarga & Integrasi Google Calendar
 */
(function (window) {
  const AGENDA_CACHE_KEY = 'berkala_agenda_cache_v1';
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
    const y = parseInt(match[1], 10);
    const m = parseInt(match[2], 10);
    const d = parseInt(match[3], 10);
    return new Date(y, m - 1, d, 0, 0, 0, 0);
  }

  function formatYmdLocal(dt) {
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }

  function addDaysYmd(ymd, days) {
    const dt = parseYmdLocal(ymd);
    if (!dt) return ymd;
    return formatYmdLocal(
      new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + Number(days || 0), 0, 0, 0, 0)
    );
  }

  function diffDaysYmd(fromYmd, toYmd) {
    const a = parseYmdLocal(fromYmd);
    const b = parseYmdLocal(toYmd);
    if (!a || !b) return 0;
    return Math.round((b.getTime() - a.getTime()) / 86400000);
  }

  function formatShortDateId(ymd, omitYear) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '').trim());
    if (!match) return String(ymd || '');
    const y = match[1];
    const m = MONTH_SHORT[parseInt(match[2], 10) - 1] || match[2];
    const d = parseInt(match[3], 10);
    return omitYear ? d + ' ' + m : d + ' ' + m + ' ' + y;
  }

  function formatDateRange(startDate, durationDays) {
    const days = Math.max(1, Math.round(Number(durationDays) || 1));
    if (!startDate) return '-';
    if (days === 1) {
      return formatShortDateId(startDate, false);
    }
    const endDate = addDaysYmd(startDate, days - 1);
    const sParts = startDate.split('-');
    const eParts = endDate.split('-');
    if (sParts[0] === eParts[0] && sParts[1] === eParts[1]) {
      return parseInt(sParts[2], 10) + ' – ' + formatShortDateId(endDate, false);
    }
    if (sParts[0] === eParts[0]) {
      return formatShortDateId(startDate, true) + ' – ' + formatShortDateId(endDate, false);
    }
    return formatShortDateId(startDate, false) + ' – ' + formatShortDateId(endDate, false);
  }

  function formatRupiah(num) {
    const val = Math.round(Number(num) || 0);
    return 'Rp ' + val.toLocaleString('id-ID');
  }

  function formatDateTimeShort(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (err) {
      return '';
    }
  }

  const state = {
    agendas: [],
    summary: {
      totalCount: 0,
      upcomingCount: 0,
      ongoingCount: 0,
      doneCount: 0,
      cancelledCount: 0,
      syncedCount: 0,
      totalBudget: 0,
      upcomingBudget: 0,
      upcomingDays: 0,
      totalDays: 0
    },
    today: getTodayYmd(),
    calendarConfig: {
      enabled: true,
      calendarId: 'primary',
      calendarName: 'Kalender Utama',
      autoSync: true,
      lastSyncAt: '',
      lastResult: ''
    },
    calendarStatus: {
      connected: false,
      needsAuth: false,
      activeCalendarName: 'Kalender Utama',
      error: ''
    },
    calendars: [],
    query: '',
    filter: 'all',
    editingAgenda: null,
    detailAgenda: null
  };

  let searchTimer = null;

  function getItemEndDate(item) {
    if (item.endDate) return item.endDate;
    return addDaysYmd(item.startDate, Math.max(0, (item.durationDays || 1) - 1));
  }

  function isUpcomingItem(item) {
    const today = state.today || getTodayYmd();
    return item.status !== 'cancelled' && item.status !== 'done' && getItemEndDate(item) >= today;
  }

  function isDoneItem(item) {
    const today = state.today || getTodayYmd();
    return item.status === 'done' || (item.status === 'planned' && getItemEndDate(item) < today);
  }

  function computeRelativeBadge(item) {
    if (item.status === 'cancelled') {
      return { text: 'Dibatalkan', cls: 'cancelled' };
    }
    if (item.status === 'done') {
      return { text: 'Selesai', cls: 'done' };
    }
    const today = state.today || getTodayYmd();
    const endDate = getItemEndDate(item);
    if (item.startDate <= today && endDate >= today) {
      return { text: 'Berlangsung', cls: 'ongoing' };
    }
    if (item.startDate > today) {
      const diff = diffDaysYmd(today, item.startDate);
      return { text: diff === 1 ? 'Besok' : 'H-' + diff, cls: 'upcoming' };
    }
    return { text: 'Terlewat', cls: 'past' };
  }

  function recomputeSummary() {
    let upcomingCount = 0;
    let ongoingCount = 0;
    let doneCount = 0;
    let cancelledCount = 0;
    let syncedCount = 0;
    let totalBudget = 0;
    let upcomingBudget = 0;
    let upcomingDays = 0;
    let totalDays = 0;
    const today = state.today || getTodayYmd();

    state.agendas.forEach((item) => {
      if (item.isSynced) syncedCount++;
      if (item.status === 'cancelled') {
        cancelledCount++;
        return;
      }
      const budget = Number(item.budget) || 0;
      const days = Math.max(1, Number(item.durationDays) || 1);
      totalBudget += budget;
      totalDays += days;

      if (isUpcomingItem(item)) {
        upcomingCount++;
        upcomingBudget += budget;
        upcomingDays += days;
        if (item.startDate <= today) {
          ongoingCount++;
        }
      } else {
        doneCount++;
      }
    });

    state.summary = {
      totalCount: state.agendas.length,
      upcomingCount: upcomingCount,
      ongoingCount: ongoingCount,
      doneCount: doneCount,
      cancelledCount: cancelledCount,
      syncedCount: syncedCount,
      totalBudget: totalBudget,
      upcomingBudget: upcomingBudget,
      upcomingDays: upcomingDays,
      totalDays: totalDays
    };
  }

  function saveCache() {
    try {
      localStorage.setItem(
        AGENDA_CACHE_KEY,
        JSON.stringify({
          agendas: state.agendas,
          summary: state.summary,
          today: state.today,
          calendarConfig: state.calendarConfig,
          calendarStatus: state.calendarStatus
        })
      );
    } catch (err) {
      // Abaikan quota penuh
    }
  }

  function loadCache() {
    try {
      const raw = localStorage.getItem(AGENDA_CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      return null;
    }
  }

  function showState(mode, message) {
    const hideHeaderContent = mode === 'loading' || mode === 'error';
    document.getElementById('agenda-loading').hidden = mode !== 'loading';
    document.getElementById('agenda-error').hidden = mode !== 'error';
    document.getElementById('agenda-empty').hidden = mode !== 'empty';
    document.getElementById('agenda-list').hidden = mode !== 'content';
    document.getElementById('agenda-summary-card').hidden = hideHeaderContent;
    document.getElementById('agenda-filter-bar').hidden = hideHeaderContent;

    if (mode === 'error' && message) {
      document.getElementById('agenda-error-msg').textContent = message;
    }
    if (mode === 'empty' && message) {
      document.getElementById('agenda-empty-msg').textContent = message;
    }
  }

  function renderCalendarStatus() {
    const cfg = state.calendarConfig || {};
    const status = state.calendarStatus || {};
    const banner = document.getElementById('agenda-calendar-banner');
    const titleEl = document.getElementById('agenda-cal-banner-title');
    const subEl = document.getElementById('agenda-cal-banner-sub');
    const syncAllBtn = document.getElementById('btn-agenda-sync-all');
    const dotEl = document.getElementById('agenda-cal-dot');
    const settingsStatusEl = document.getElementById('settings-calendar-status');

    banner.classList.remove('is-connected', 'is-warning');
    dotEl.classList.remove('is-connected', 'is-warning');
    banner.hidden = false;

    let settingsText = '';

    if (!cfg.enabled) {
      titleEl.textContent = 'Google Calendar Nonaktif';
      subEl.textContent = 'Aktifkan koneksi Google Calendar untuk sinkronisasi otomatis.';
      syncAllBtn.hidden = true;
      settingsText = 'Koneksi Google Calendar nonaktif.';
    } else if (status.needsAuth) {
      banner.classList.add('is-warning');
      dotEl.classList.add('is-warning');
      titleEl.textContent = 'Google Calendar Perlu Otorisasi';
      subEl.textContent = 'Klik Atur untuk panduan otorisasi 1 kali di Google Apps Script.';
      syncAllBtn.hidden = true;
      settingsText =
        'Belum diotorisasi: jalankan fungsi authorizeCalendar() sekali di Editor Apps Script.';
    } else if (status.connected) {
      banner.classList.add('is-connected');
      dotEl.classList.add('is-connected');
      const calName = status.activeCalendarName || cfg.calendarName || 'Kalender Utama';
      titleEl.textContent = 'Terhubung ke Google Calendar: ' + calName;
      const syncModeText = cfg.autoSync ? 'Sinkronisasi otomatis aktif' : 'Sinkronisasi manual';
      subEl.textContent = cfg.lastResult ? syncModeText + ' • ' + cfg.lastResult : syncModeText;
      syncAllBtn.hidden = false;
      settingsText = 'Terhubung ke "' + calName + '" (' + syncModeText + ').';
    } else if (status.error) {
      banner.classList.add('is-warning');
      dotEl.classList.add('is-warning');
      titleEl.textContent = 'Koneksi Google Calendar Perlu Diperiksa';
      subEl.textContent = status.error;
      syncAllBtn.hidden = false;
      settingsText = 'Perlu pemeriksaan: ' + status.error;
    } else {
      titleEl.textContent = 'Google Calendar: ' + (cfg.calendarName || 'Kalender Utama');
      subEl.textContent = cfg.autoSync ? 'Sinkronisasi otomatis aktif' : 'Sinkronisasi manual';
      syncAllBtn.hidden = false;
      settingsText = 'Target kalender: ' + (cfg.calendarName || 'Kalender Utama');
    }

    if (settingsStatusEl) {
      settingsStatusEl.textContent = settingsText;
    }
  }

  function renderSummary() {
    const s = state.summary || {};
    document.getElementById('agenda-stat-upcoming').textContent = (s.upcomingCount || 0) + ' Agenda';
    document.getElementById('agenda-stat-days').textContent = (s.totalDays || 0) + ' Hari';
    document.getElementById('agenda-stat-budget').textContent = formatRupiah(s.totalBudget || 0);
    document.getElementById('agenda-stat-upcoming-budget').textContent = formatRupiah(
      s.upcomingBudget || 0
    );
    document.getElementById('agenda-stat-synced').textContent =
      (s.syncedCount || 0) + ' / ' + (s.totalCount || 0);
  }

  function renderFilterBar() {
    const bar = document.getElementById('agenda-filter-bar');
    bar.innerHTML = '';

    const s = state.summary || {};
    const options = [
      { key: 'all', label: 'Semua (' + (s.totalCount || 0) + ')' },
      { key: 'upcoming', label: 'Mendatang (' + (s.upcomingCount || 0) + ')' },
      { key: 'done', label: 'Selesai (' + (s.doneCount || 0) + ')' },
      { key: 'cancelled', label: 'Dibatalkan (' + (s.cancelledCount || 0) + ')' }
    ];

    options.forEach((opt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = state.filter === opt.key ? 'label-chip active' : 'label-chip';
      btn.textContent = opt.label;
      btn.addEventListener('click', () => {
        state.filter = opt.key;
        renderFilterBar();
        renderAgendaList();
      });
      bar.appendChild(btn);
    });
  }

  function getFilteredAgendas() {
    const q = state.query.trim().toLowerCase();
    return state.agendas.filter((item) => {
      if (state.filter === 'upcoming' && !isUpcomingItem(item)) return false;
      if (state.filter === 'done' && !isDoneItem(item)) return false;
      if (state.filter === 'cancelled' && item.status !== 'cancelled') return false;

      if (q) {
        const hay = (
          (item.title || '') +
          ' ' +
          (item.destination || '') +
          ' ' +
          (item.agenda || '')
        ).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  function renderAgendaList() {
    const container = document.getElementById('agenda-list');
    container.innerHTML = '';

    if (state.agendas.length === 0) {
      showState(
        'empty',
        'Belum ada agenda keluarga. Rencanakan perjalanan atau kegiatan keluarga pertama Anda.'
      );
      return;
    }

    const filtered = getFilteredAgendas();
    if (filtered.length === 0) {
      showState('empty', 'Tidak ada agenda yang cocok dengan filter atau pencarian saat ini.');
      return;
    }

    showState('content');

    filtered.forEach((item) => {
      const card = document.createElement('article');
      card.className = 'agenda-card';
      if (item.status === 'cancelled') {
        card.classList.add('is-cancelled');
      } else if (item.status === 'done') {
        card.classList.add('is-done');
      }
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.setAttribute('aria-label', 'Buka detail agenda ' + (item.title || ''));
      card.addEventListener('click', () => openAgendaDetailModal(item));
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openAgendaDetailModal(item);
        }
      });

      const sParts = String(item.startDate || '').split('-');
      const dayNum = sParts.length === 3 ? String(parseInt(sParts[2], 10)) : '-';
      const monthName =
        sParts.length === 3 ? MONTH_SHORT[parseInt(sParts[1], 10) - 1] || sParts[1] : '';
      const yearStr = sParts.length === 3 ? sParts[0] : '';

      const dateBox = document.createElement('div');
      dateBox.className = 'agenda-date-badge';

      const dayEl = document.createElement('span');
      dayEl.className = 'agenda-date-day';
      dayEl.textContent = dayNum;

      const monthEl = document.createElement('span');
      monthEl.className = 'agenda-date-month';
      monthEl.textContent = monthName + (yearStr ? ' ' + yearStr : '');

      const durEl = document.createElement('span');
      durEl.className = 'agenda-date-dur';
      durEl.textContent = (item.durationDays || 1) + ' Hari';

      dateBox.append(dayEl, monthEl, durEl);

      const body = document.createElement('div');
      body.className = 'agenda-card-body';

      const topRow = document.createElement('div');
      topRow.className = 'agenda-card-top';

      const title = document.createElement('h3');
      title.className = 'agenda-card-title';
      title.textContent = item.title || '(Tanpa Judul)';

      const badgeInfo = computeRelativeBadge(item);
      const statusBadge = document.createElement('span');
      statusBadge.className = 'agenda-status-badge status-' + badgeInfo.cls;
      statusBadge.textContent = badgeInfo.text;

      topRow.append(title, statusBadge);
      body.appendChild(topRow);

      if (item.destination) {
        const destRow = document.createElement('p');
        destRow.className = 'agenda-card-dest';
        destRow.textContent = 'Tujuan: ' + item.destination;
        body.appendChild(destRow);
      }

      const chipsRow = document.createElement('div');
      chipsRow.className = 'agenda-chips-row';

      const rangeChip = document.createElement('span');
      rangeChip.className = 'agenda-duration-chip';
      rangeChip.textContent =
        formatDateRange(item.startDate, item.durationDays) +
        ' (' +
        (item.durationDays || 1) +
        ' hari)';
      chipsRow.appendChild(rangeChip);

      const budgetChip = document.createElement('span');
      budgetChip.className = 'agenda-budget-chip';
      budgetChip.textContent = 'Budget: ' + formatRupiah(item.budget);
      chipsRow.appendChild(budgetChip);

      const syncBadge = document.createElement('span');
      syncBadge.className = item.isSynced ? 'agenda-sync-badge synced' : 'agenda-sync-badge unsynced';
      syncBadge.textContent = item.isSynced ? 'Tersinkron GCal' : 'Belum di GCal';
      chipsRow.appendChild(syncBadge);

      body.appendChild(chipsRow);

      if (item.agenda) {
        const desc = document.createElement('p');
        desc.className = 'agenda-card-desc';
        desc.textContent = item.agenda;
        body.appendChild(desc);
      }

      const actions = document.createElement('div');
      actions.className = 'agenda-card-actions';

      const gcalLink = document.createElement('a');
      gcalLink.className = 'mini-action';
      gcalLink.href = item.isSynced ? item.calendarEventUrl || '#' : item.calendarAddUrl || '#';
      gcalLink.target = '_blank';
      gcalLink.rel = 'noopener noreferrer';
      gcalLink.textContent = item.isSynced ? 'Buka GCal' : '+ GCal';
      gcalLink.addEventListener('click', (e) => e.stopPropagation());
      actions.appendChild(gcalLink);

      if (!item.isSynced && item.status !== 'cancelled') {
        const syncBtn = document.createElement('button');
        syncBtn.type = 'button';
        syncBtn.className = 'mini-action';
        syncBtn.textContent = 'Sinkronkan';
        syncBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          syncSingleAgenda(item, syncBtn);
        });
        actions.appendChild(syncBtn);
      }

      if (item.status !== 'cancelled') {
        const doneBtn = document.createElement('button');
        doneBtn.type = 'button';
        doneBtn.className = 'mini-action';
        doneBtn.textContent = item.status === 'done' ? 'Aktifkan' : 'Selesai';
        doneBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          toggleAgendaDone(item, doneBtn);
        });
        actions.appendChild(doneBtn);
      }

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'mini-action';
      editBtn.textContent = 'Ubah';
      editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openAgendaModal(item);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'mini-action danger';
      delBtn.textContent = 'Hapus';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        confirmDeleteAgenda(item);
      });

      actions.append(editBtn, delBtn);
      body.appendChild(actions);

      card.append(dateBox, body);
      container.appendChild(card);
    });
  }

  function upsertAgendaLocal(saved) {
    if (!saved || !saved.id) return;
    const idx = state.agendas.findIndex((a) => a.id === saved.id);
    if (idx !== -1) {
      state.agendas[idx] = saved;
    } else {
      state.agendas.push(saved);
    }
    state.agendas.sort((a, b) => {
      const dateCmp = String(a.startDate || '').localeCompare(String(b.startDate || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(a.title || '').localeCompare(String(b.title || ''));
    });
    recomputeSummary();
    saveCache();
    renderSummary();
    renderFilterBar();
    renderAgendaList();
  }

  function applyAgendaPayload(data) {
    state.agendas = Array.isArray(data.agendas) ? data.agendas : [];
    state.today = data.today || getTodayYmd();
    if (data.calendarConfig) {
      state.calendarConfig = data.calendarConfig;
    }
    if (data.calendarStatus) {
      state.calendarStatus = data.calendarStatus;
    }
    if (data.summary) {
      state.summary = data.summary;
    } else {
      recomputeSummary();
    }
    renderCalendarStatus();
    renderSummary();
    renderFilterBar();
    renderAgendaList();
  }

  async function loadAgendas(options) {
    const opts = options || {};
    const cached = opts.skipCache ? null : loadCache();
    const hasExisting = state.agendas.length > 0;

    if (cached && Array.isArray(cached.agendas) && !hasExisting) {
      applyAgendaPayload(cached);
    } else if (!hasExisting) {
      showState('loading');
    }

    try {
      const data = await window.BerKalaApi.callApi('listAgendas', {});
      applyAgendaPayload(data);
      saveCache();
      if (window.BerKalaSync) {
        window.BerKalaSync.markSynced();
      }
    } catch (err) {
      if (!cached && !hasExisting) {
        showState('error', err.message || 'Gagal memuat daftar agenda.');
      } else if (!err || !err.isNetworkError) {
        window.BerKalaApp.showToast(err.message || 'Gagal menyegarkan agenda.', true);
      }
    }
  }

  function updateDatePreview() {
    const startVal = document.getElementById('agenda-start-date').value;
    const durVal = Number(document.getElementById('agenda-duration-days').value || 1);
    const previewEl = document.getElementById('agenda-date-preview');
    if (!startVal || !parseYmdLocal(startVal)) {
      previewEl.hidden = true;
      return;
    }
    const safeDays = Math.max(1, Math.min(365, Math.round(isNaN(durVal) ? 1 : durVal)));
    previewEl.textContent =
      'Jadwal: ' + formatDateRange(startVal, safeDays) + ' (' + safeDays + ' hari)';
    previewEl.hidden = false;
  }

  function openAgendaModal(item) {
    state.editingAgenda = item || null;
    document.getElementById('form-agenda').reset();
    document.getElementById('modal-agenda-title').textContent = item
      ? 'Ubah Agenda Keluarga'
      : 'Tambah Agenda Keluarga';

    document.getElementById('agenda-title').value = item ? item.title || '' : '';
    document.getElementById('agenda-destination').value = item ? item.destination || '' : '';
    document.getElementById('agenda-start-date').value = item
      ? item.startDate || getTodayYmd()
      : getTodayYmd();
    document.getElementById('agenda-duration-days').value = String(
      item ? item.durationDays || 1 : 1
    );
    window.BerKalaApp.setMoneyInputValue(
      'agenda-budget',
      item && Number(item.budget) > 0 ? item.budget : 0,
      false
    );
    document.getElementById('agenda-status').value = item ? item.status || 'planned' : 'planned';
    document.getElementById('agenda-details').value = item ? item.agenda || '' : '';
    document.getElementById('agenda-sync-calendar').checked = item
      ? Boolean(item.syncToCalendar)
      : Boolean(state.calendarConfig && state.calendarConfig.enabled && state.calendarConfig.autoSync);

    updateDatePreview();
    window.BerKalaApp.openModal('modal-agenda');
  }

  async function submitAgenda(e) {
    e.preventDefault();
    const title = document.getElementById('agenda-title').value.trim();
    const destination = document.getElementById('agenda-destination').value.trim();
    const startDate = document.getElementById('agenda-start-date').value.trim();
    const durationDays = Math.round(
      Number(document.getElementById('agenda-duration-days').value || 1)
    );
    const budget = window.BerKalaApp.parseMoneyInput('agenda-budget');
    const status = document.getElementById('agenda-status').value;
    const agenda = document.getElementById('agenda-details').value.trim();
    const syncToCalendar = document.getElementById('agenda-sync-calendar').checked;

    if (!title) {
      window.BerKalaApp.showToast('Judul agenda wajib diisi.', true);
      return;
    }
    if (!parseYmdLocal(startDate)) {
      window.BerKalaApp.showToast('Tanggal mulai tidak valid.', true);
      return;
    }
    if (isNaN(durationDays) || durationDays < 1 || durationDays > 365) {
      window.BerKalaApp.showToast('Durasi hari harus antara 1 sampai 365 hari.', true);
      return;
    }
    if (isNaN(budget) || budget < 0) {
      window.BerKalaApp.showToast('Anggaran budget tidak valid.', true);
      return;
    }

    const payload = {
      title: title,
      destination: destination,
      startDate: startDate,
      durationDays: durationDays,
      budget: budget,
      status: status,
      agenda: agenda,
      syncToCalendar: syncToCalendar
    };

    const btn = document.getElementById('btn-submit-agenda');
    window.BerKalaApp.setModalBusy(true);
    window.BerKalaApp.setButtonLoading(btn, true, 'Menyimpan...');

    try {
      let res;
      if (state.editingAgenda) {
        payload.id = state.editingAgenda.id;
        res = await window.BerKalaApi.callApi('updateAgenda', payload);
      } else {
        res = await window.BerKalaApi.callApi('createAgenda', payload);
      }

      if (res && res.agenda) {
        upsertAgendaLocal(res.agenda);
      }
      window.BerKalaApp.closeModal(true);

      if (res.calendarWarning) {
        if (res.needsCalendarAuth) {
          state.calendarStatus.needsAuth = true;
          state.calendarStatus.connected = false;
          state.calendarStatus.error = res.calendarWarning;
          renderCalendarStatus();
        }
        window.BerKalaApp.showToast(
          'Agenda disimpan, namun sinkronisasi Google Calendar gagal: ' + res.calendarWarning,
          true
        );
      } else if (res.calendarSynced) {
        window.BerKalaApp.showToast(
          state.editingAgenda
            ? 'Agenda diperbarui & tersinkron ke Google Calendar.'
            : 'Agenda ditambahkan & tersinkron ke Google Calendar.'
        );
      } else {
        window.BerKalaApp.showToast(
          state.editingAgenda ? 'Agenda berhasil diperbarui.' : 'Agenda berhasil ditambahkan.'
        );
      }
    } catch (err) {
      if (err && err.isNetworkError && window.BerKalaSync) {
        const now = new Date().toISOString();
        const endDate = addDaysYmd(startDate, Math.max(0, durationDays - 1));
        if (state.editingAgenda) {
          Object.assign(state.editingAgenda, {
            title: title,
            destination: destination,
            startDate: startDate,
            endDate: endDate,
            durationDays: durationDays,
            budget: budget,
            status: status,
            agenda: agenda,
            syncToCalendar: syncToCalendar,
            updatedAt: now
          });
          window.BerKalaSync.enqueue('updateAgenda', payload);
          window.BerKalaApp.showToast('Perubahan agenda disimpan offline.');
        } else {
          const tempId = 'local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
          const user = window.BerKalaAuth.getCurrentUser() || {};
          state.agendas.unshift({
            id: tempId,
            title: title,
            destination: destination,
            startDate: startDate,
            endDate: endDate,
            durationDays: durationDays,
            budget: budget,
            status: status,
            agenda: agenda,
            syncToCalendar: syncToCalendar,
            isSynced: false,
            createdAt: now,
            updatedAt: now,
            createdBy: user.name || 'Anda',
            updatedBy: user.name || 'Anda'
          });
          window.BerKalaSync.enqueue('createAgenda', payload, tempId);
          window.BerKalaApp.showToast('Agenda disimpan offline (akan sinkron saat online).');
        }
        recomputeSummary();
        saveCache();
        renderSummary();
        renderFilterBar();
        renderAgendaList();
        window.BerKalaApp.setModalBusy(false);
        window.BerKalaApp.closeModal(true);
      } else {
        window.BerKalaApp.showToast(err.message || 'Gagal menyimpan agenda.', true);
      }
    } finally {
      window.BerKalaApp.setModalBusy(false);
      window.BerKalaApp.setButtonLoading(btn, false);
    }
  }

  function openAgendaDetailModal(item) {
    state.detailAgenda = item;
    document.getElementById('agenda-detail-title').textContent = item.title || '(Tanpa Judul)';

    const badgesEl = document.getElementById('agenda-detail-badges');
    badgesEl.innerHTML = '';

    const badgeInfo = computeRelativeBadge(item);
    const statusBadge = document.createElement('span');
    statusBadge.className = 'agenda-status-badge status-' + badgeInfo.cls;
    statusBadge.textContent = badgeInfo.text;
    badgesEl.appendChild(statusBadge);

    const syncBadge = document.createElement('span');
    syncBadge.className = item.isSynced ? 'agenda-sync-badge synced' : 'agenda-sync-badge unsynced';
    syncBadge.textContent = item.isSynced
      ? 'Tersinkron Google Calendar'
      : 'Belum tersinkron Google Calendar';
    badgesEl.appendChild(syncBadge);

    document.getElementById('agenda-detail-dates').textContent =
      formatDateRange(item.startDate, item.durationDays) +
      ' (' +
      (item.durationDays || 1) +
      ' hari)';
    document.getElementById('agenda-detail-destination').textContent = item.destination || '-';
    document.getElementById('agenda-detail-budget').textContent = formatRupiah(item.budget);
    document.getElementById('agenda-detail-cal-status').textContent = item.isSynced
      ? 'Tersinkron (' + (formatDateTimeShort(item.calendarSyncedAt) || 'Aktif') + ')'
      : item.syncToCalendar
        ? 'Menunggu sinkronisasi'
        : 'Sinkronisasi dinonaktifkan';

    document.getElementById('agenda-detail-content').textContent =
      item.agenda || '(Belum ada rincian agenda)';

    const metaParts = [];
    if (item.createdBy) metaParts.push('Dibuat oleh ' + item.createdBy);
    if (item.updatedBy && item.updatedAt) {
      metaParts.push('Diperbarui ' + item.updatedBy + ' • ' + formatDateTimeShort(item.updatedAt));
    }
    document.getElementById('agenda-detail-meta').textContent = metaParts.join(' • ');

    const gcalBtn = document.getElementById('btn-agenda-detail-gcal');
    gcalBtn.href = item.isSynced ? item.calendarEventUrl || '#' : item.calendarAddUrl || '#';
    gcalBtn.textContent = item.isSynced
      ? 'Buka Google Calendar'
      : '+ Tambah ke Google Calendar';

    const syncBtn = document.getElementById('btn-agenda-detail-sync');
    syncBtn.textContent = item.isSynced ? 'Sinkronkan Ulang' : 'Sinkronkan ke GCal';
    syncBtn.hidden = item.status === 'cancelled';

    const toggleDoneBtn = document.getElementById('btn-agenda-detail-toggle-done');
    toggleDoneBtn.hidden = item.status === 'cancelled';
    toggleDoneBtn.textContent = item.status === 'done' ? 'Buka Kembali' : 'Tandai Selesai';

    window.BerKalaApp.openModal('modal-agenda-detail');
  }

  function isDetailModalOpenFor(itemId) {
    const detailModal = document.getElementById('modal-agenda-detail');
    return Boolean(
      detailModal && !detailModal.hidden && state.detailAgenda && state.detailAgenda.id === itemId
    );
  }

  async function syncSingleAgenda(item, btn) {
    if (!item || !item.id) return;
    if (btn) window.BerKalaApp.setButtonLoading(btn, true, 'Menyinkronkan...');
    try {
      const res = await window.BerKalaApi.callApi('syncAgendaToCalendar', { id: item.id });
      window.BerKalaApp.showToast('Agenda tersinkron ke Google Calendar.');
      if (res && res.agenda) {
        upsertAgendaLocal(res.agenda);
      }
      if (btn && btn.isConnected) {
        window.BerKalaApp.setButtonLoading(btn, false);
      }
      if (isDetailModalOpenFor(item.id) && res.agenda) {
        openAgendaDetailModal(res.agenda);
      }
    } catch (err) {
      if (err.code === 'CALENDAR_AUTH_REQUIRED') {
        state.calendarStatus.needsAuth = true;
        state.calendarStatus.connected = false;
        state.calendarStatus.error = err.message;
        renderCalendarStatus();
      }
      window.BerKalaApp.showToast(err.message || 'Gagal menyinkronkan agenda.', true);
    } finally {
      if (btn && btn.isConnected && btn.getAttribute('aria-busy') === 'true') {
        window.BerKalaApp.setButtonLoading(btn, false);
      }
    }
  }

  async function toggleAgendaDone(item, btn) {
    if (!item || !item.id) return;
    const nextStatus = item.status === 'done' ? 'planned' : 'done';
    if (btn) window.BerKalaApp.setButtonLoading(btn, true, 'Menyimpan...');
    try {
      const res = await window.BerKalaApi.callApi('updateAgenda', {
        id: item.id,
        status: nextStatus
      });
      window.BerKalaApp.showToast(
        nextStatus === 'done' ? 'Agenda ditandai selesai.' : 'Agenda dibuka kembali.'
      );
      if (res && res.agenda) {
        upsertAgendaLocal(res.agenda);
      }
      if (btn && btn.isConnected) {
        window.BerKalaApp.setButtonLoading(btn, false);
      }
      if (isDetailModalOpenFor(item.id) && res.agenda) {
        openAgendaDetailModal(res.agenda);
      }
    } catch (err) {
      if (err && err.isNetworkError && window.BerKalaSync) {
        item.status = nextStatus;
        item.updatedAt = new Date().toISOString();
        recomputeSummary();
        saveCache();
        renderSummary();
        renderFilterBar();
        renderAgendaList();
        window.BerKalaSync.enqueue('updateAgenda', { id: item.id, status: nextStatus });
        if (btn && btn.isConnected) {
          window.BerKalaApp.setButtonLoading(btn, false);
        }
        if (isDetailModalOpenFor(item.id)) {
          openAgendaDetailModal(item);
        }
        window.BerKalaApp.showToast('Status agenda disimpan offline.');
      } else {
        window.BerKalaApp.showToast(err.message || 'Gagal mengubah status agenda.', true);
      }
    } finally {
      if (btn && btn.isConnected && btn.getAttribute('aria-busy') === 'true') {
        window.BerKalaApp.setButtonLoading(btn, false);
      }
    }
  }

  function confirmDeleteAgenda(item) {
    if (!item || !item.id) return;
    const extra = item.isSynced ? ' beserta event terkait di Google Calendar' : '';
    window.BerKalaApp.openConfirm(
      'Hapus agenda "' + item.title + '"' + extra + '?',
      async () => {
        try {
          const res = await window.BerKalaApi.callApi('deleteAgenda', { id: item.id });
          if (state.detailAgenda && state.detailAgenda.id === item.id) {
            state.detailAgenda = null;
          }
          if (res.calendarWarning) {
            window.BerKalaApp.showToast(
              'Agenda dihapus, namun gagal menghapus event GCal: ' + res.calendarWarning,
              true
            );
          } else {
            window.BerKalaApp.showToast('Agenda "' + item.title + '" dihapus.');
          }
          state.agendas = state.agendas.filter((a) => a.id !== item.id);
          recomputeSummary();
          saveCache();
          renderSummary();
          renderFilterBar();
          renderAgendaList();
        } catch (err) {
          if (err && err.isNetworkError && window.BerKalaSync) {
            state.agendas = state.agendas.filter((a) => a.id !== item.id);
            if (state.detailAgenda && state.detailAgenda.id === item.id) {
              state.detailAgenda = null;
            }
            recomputeSummary();
            saveCache();
            renderSummary();
            renderFilterBar();
            renderAgendaList();
            window.BerKalaSync.enqueue('deleteAgenda', { id: item.id });
            window.BerKalaApp.showToast('Penghapusan agenda disimpan ke antrean offline.');
          } else {
            throw err;
          }
        }
      }
    );
  }

  function populateCalendarSelect(calendars, selectedId) {
    const select = document.getElementById('calendar-select');
    select.innerHTML = '';

    const primaryOpt = document.createElement('option');
    primaryOpt.value = 'primary';
    primaryOpt.textContent = 'Kalender Utama (Default)';
    select.appendChild(primaryOpt);

    const list = Array.isArray(calendars) ? calendars : [];
    let matched = selectedId === 'primary';

    list.forEach((cal) => {
      const opt = document.createElement('option');
      opt.value = cal.id;
      const suffixes = [];
      if (cal.isPrimary) suffixes.push('Utama');
      if (!cal.isOwned) suffixes.push('Berbagi');
      opt.textContent = cal.name + (suffixes.length > 0 ? ' (' + suffixes.join(', ') + ')' : '');
      select.appendChild(opt);
      if (cal.id === selectedId) {
        matched = true;
      }
    });

    if (selectedId && !matched) {
      const customOpt = document.createElement('option');
      customOpt.value = selectedId;
      customOpt.textContent = (state.calendarConfig.calendarName || 'Kalender') + ' (Tersimpan)';
      select.appendChild(customOpt);
    }

    select.value = selectedId || 'primary';
  }

  function renderCalendarModalStatusBox(res) {
    const box = document.getElementById('calendar-settings-status-box');
    const guide = document.getElementById('calendar-auth-guide');
    box.classList.remove('is-connected', 'is-warning');

    if (res.needsAuth) {
      guide.hidden = false;
      box.classList.add('is-warning');
      box.textContent =
        res.error ||
        res.warning ||
        'Izin Google Calendar belum diotorisasi di Google Apps Script.';
      return;
    }

    guide.hidden = true;
    const cfg = res.config || state.calendarConfig || {};
    if (!cfg.enabled) {
      box.textContent = 'Koneksi Google Calendar sedang dinonaktifkan.';
    } else if (res.connected) {
      box.classList.add('is-connected');
      box.textContent =
        'Terhubung ke kalender: ' +
        (res.activeCalendarName || cfg.calendarName || 'Kalender Utama') +
        (cfg.lastResult ? ' • ' + cfg.lastResult : '');
    } else if (res.error || res.warning) {
      box.classList.add('is-warning');
      box.textContent = res.error || res.warning;
    } else {
      box.textContent = 'Siap menyinkronkan ke Google Calendar.';
    }
  }

  async function openCalendarSettings() {
    window.BerKalaApp.openModal('modal-calendar-settings');
    const loadingEl = document.getElementById('calendar-settings-loading');
    const formEl = document.getElementById('form-calendar-settings');
    const guideEl = document.getElementById('calendar-auth-guide');

    loadingEl.hidden = false;
    formEl.hidden = true;
    guideEl.hidden = true;

    try {
      const res = await window.BerKalaApi.callApi('getCalendarConfig', {});
      const cfg = res.config || {};
      state.calendarConfig = cfg;
      state.calendarStatus = {
        connected: Boolean(res.connected),
        needsAuth: Boolean(res.needsAuth),
        activeCalendarName: res.activeCalendarName || cfg.calendarName || 'Kalender Utama',
        error: res.error || ''
      };
      renderCalendarStatus();
      saveCache();

      document.getElementById('calendar-enabled').checked = cfg.enabled !== false;
      document.getElementById('calendar-auto-sync').checked = cfg.autoSync !== false;
      document.getElementById('calendar-id-input').value = cfg.calendarId || 'primary';
      populateCalendarSelect(state.calendars, cfg.calendarId || 'primary');
      renderCalendarModalStatusBox(res);
    } catch (err) {
      document.getElementById('calendar-settings-status-box').textContent =
        'Gagal memuat konfigurasi: ' + (err.message || '');
    } finally {
      loadingEl.hidden = true;
      formEl.hidden = false;
    }
  }

  async function loadGoogleCalendarsList() {
    const btn = document.getElementById('btn-load-google-calendars');
    window.BerKalaApp.setButtonLoading(btn, true, 'Memuat...');
    try {
      const res = await window.BerKalaApi.callApi('listGoogleCalendars', {});
      state.calendars = Array.isArray(res.calendars) ? res.calendars : [];
      const currentId =
        document.getElementById('calendar-id-input').value.trim() ||
        state.calendarConfig.calendarId ||
        'primary';
      populateCalendarSelect(state.calendars, currentId);
      document.getElementById('calendar-auth-guide').hidden = true;
      window.BerKalaApp.showToast('Berhasil memuat ' + state.calendars.length + ' kalender Google.');
    } catch (err) {
      if (err.code === 'CALENDAR_AUTH_REQUIRED') {
        document.getElementById('calendar-auth-guide').hidden = false;
      }
      window.BerKalaApp.showToast(err.message || 'Gagal memuat daftar kalender Google.', true);
    } finally {
      window.BerKalaApp.setButtonLoading(btn, false);
    }
  }

  async function createDedicatedFamilyCalendar() {
    const btn = document.getElementById('btn-create-family-calendar');
    window.BerKalaApp.setButtonLoading(btn, true, 'Membuat...');
    try {
      const res = await window.BerKalaApi.callApi('createFamilyCalendar', {
        name: 'BerKala - Agenda Keluarga'
      });
      if (res.config) {
        state.calendarConfig = res.config;
      }
      if (res.calendar) {
        state.calendars = [
          {
            id: res.calendar.id,
            name: res.calendar.name,
            isPrimary: false,
            isOwned: true
          }
        ].concat(state.calendars.filter((c) => c.id !== res.calendar.id));
        document.getElementById('calendar-enabled').checked = true;
        document.getElementById('calendar-auto-sync').checked = true;
        document.getElementById('calendar-id-input').value = res.calendar.id;
        populateCalendarSelect(state.calendars, res.calendar.id);
      }
      state.calendarStatus = {
        connected: true,
        needsAuth: false,
        activeCalendarName: (res.calendar && res.calendar.name) || 'BerKala - Agenda Keluarga',
        error: ''
      };
      renderCalendarModalStatusBox({
        config: state.calendarConfig,
        connected: true,
        needsAuth: false,
        activeCalendarName: state.calendarStatus.activeCalendarName
      });
      renderCalendarStatus();
      saveCache();
      window.BerKalaApp.showToast('Kalender "' + state.calendarStatus.activeCalendarName + '" dibuat & dihubungkan.');
    } catch (err) {
      if (err.code === 'CALENDAR_AUTH_REQUIRED') {
        document.getElementById('calendar-auth-guide').hidden = false;
      }
      window.BerKalaApp.showToast(err.message || 'Gagal membuat kalender keluarga.', true);
    } finally {
      window.BerKalaApp.setButtonLoading(btn, false);
    }
  }

  async function submitCalendarSettings(e) {
    e.preventDefault();
    const enabled = document.getElementById('calendar-enabled').checked;
    const autoSync = document.getElementById('calendar-auto-sync').checked;
    const calendarId = document.getElementById('calendar-id-input').value.trim() || 'primary';
    const selectEl = document.getElementById('calendar-select');
    const selectedOpt = selectEl.options[selectEl.selectedIndex];
    const matchedCal = state.calendars.find((c) => c.id === calendarId);
    const calendarName = matchedCal
      ? matchedCal.name
      : selectedOpt && selectedOpt.value === calendarId
        ? selectedOpt.textContent
        : calendarId === 'primary'
          ? 'Kalender Utama'
          : calendarId;

    const btn = document.getElementById('btn-save-calendar-settings');
    window.BerKalaApp.setModalBusy(true);
    window.BerKalaApp.setButtonLoading(btn, true, 'Menyimpan...');

    try {
      const res = await window.BerKalaApi.callApi('saveCalendarConfig', {
        enabled: enabled,
        autoSync: autoSync,
        calendarId: calendarId,
        calendarName: calendarName
      });

      state.calendarConfig = res.config || state.calendarConfig;
      state.calendarStatus = {
        connected: Boolean(res.connected),
        needsAuth: Boolean(res.needsAuth),
        activeCalendarName: state.calendarConfig.calendarName || 'Kalender Utama',
        error: res.warning || ''
      };
      renderCalendarModalStatusBox(res);
      renderCalendarStatus();
      saveCache();

      if (res.warning) {
        window.BerKalaApp.showToast('Pengaturan disimpan dengan catatan: ' + res.warning, true);
      } else {
        window.BerKalaApp.showToast('Koneksi Google Calendar disimpan.');
      }
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal menyimpan pengaturan Google Calendar.', true);
    } finally {
      window.BerKalaApp.setModalBusy(false);
      window.BerKalaApp.setButtonLoading(btn, false);
    }
  }

  async function syncAllAgendas(triggerBtn) {
    if (triggerBtn) {
      window.BerKalaApp.setButtonLoading(triggerBtn, true, 'Menyinkronkan...');
    }
    try {
      const res = await window.BerKalaApi.callApi('syncAllAgendasToCalendar', {});
      if (res.calendarConfig) {
        state.calendarConfig = res.calendarConfig;
      }
      state.calendarStatus.connected = true;
      state.calendarStatus.needsAuth = false;
      state.calendarStatus.error = '';

      if (res.failedCount > 0) {
        window.BerKalaApp.showToast(
          res.syncedCount + ' agenda tersinkron, ' + res.failedCount + ' gagal.',
          true
        );
      } else {
        window.BerKalaApp.showToast(
          res.syncedCount + ' agenda berhasil disinkronkan ke Google Calendar.'
        );
      }
      await loadAgendas({ skipCache: true });
      renderCalendarModalStatusBox({
        config: state.calendarConfig,
        connected: state.calendarStatus.connected,
        needsAuth: state.calendarStatus.needsAuth,
        activeCalendarName: state.calendarStatus.activeCalendarName,
        error: state.calendarStatus.error
      });
    } catch (err) {
      if (err.code === 'CALENDAR_AUTH_REQUIRED') {
        state.calendarStatus.needsAuth = true;
        state.calendarStatus.connected = false;
        state.calendarStatus.error = err.message;
        renderCalendarStatus();
        const guideEl = document.getElementById('calendar-auth-guide');
        if (guideEl) guideEl.hidden = false;
      }
      window.BerKalaApp.showToast(err.message || 'Gagal menyinkronkan agenda.', true);
    } finally {
      if (triggerBtn && triggerBtn.isConnected) {
        window.BerKalaApp.setButtonLoading(triggerBtn, false);
      }
    }
  }

  async function refreshSettingsSummary() {
    const statusEl = document.getElementById('settings-calendar-status');
    if (statusEl) {
      statusEl.textContent = 'Memeriksa koneksi Google Calendar...';
    }
    try {
      const res = await window.BerKalaApi.callApi('getCalendarConfig', {});
      state.calendarConfig = res.config || state.calendarConfig;
      state.calendarStatus = {
        connected: Boolean(res.connected),
        needsAuth: Boolean(res.needsAuth),
        activeCalendarName: res.activeCalendarName || state.calendarConfig.calendarName || 'Kalender Utama',
        error: res.error || ''
      };
      renderCalendarStatus();
      saveCache();
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = 'Gagal memeriksa koneksi Google Calendar: ' + (err.message || '');
      }
    }
  }

  function bindEvents() {
    document.getElementById('btn-agenda-retry').addEventListener('click', () => loadAgendas());
    document.getElementById('btn-new-agenda').addEventListener('click', () => openAgendaModal(null));
    document.getElementById('btn-empty-agenda').addEventListener('click', () => openAgendaModal(null));
    document
      .getElementById('btn-agenda-calendar-settings')
      .addEventListener('click', openCalendarSettings);
    document
      .getElementById('btn-agenda-open-cal-settings')
      .addEventListener('click', openCalendarSettings);
    document.getElementById('btn-agenda-sync-all').addEventListener('click', () => {
      syncAllAgendas(document.getElementById('btn-agenda-sync-all'));
    });

    document.getElementById('agenda-start-date').addEventListener('input', updateDatePreview);
    document.getElementById('agenda-duration-days').addEventListener('input', updateDatePreview);
    document.getElementById('form-agenda').addEventListener('submit', submitAgenda);

    document.getElementById('btn-agenda-detail-sync').addEventListener('click', () => {
      if (!state.detailAgenda) return;
      syncSingleAgenda(state.detailAgenda, document.getElementById('btn-agenda-detail-sync'));
    });
    document.getElementById('btn-agenda-detail-toggle-done').addEventListener('click', () => {
      if (!state.detailAgenda) return;
      toggleAgendaDone(
        state.detailAgenda,
        document.getElementById('btn-agenda-detail-toggle-done')
      );
    });
    document.getElementById('btn-agenda-detail-edit').addEventListener('click', () => {
      if (!state.detailAgenda) return;
      const target = state.detailAgenda;
      window.BerKalaApp.closeModal(true);
      openAgendaModal(target);
    });
    document.getElementById('btn-agenda-detail-delete').addEventListener('click', () => {
      if (!state.detailAgenda) return;
      const target = state.detailAgenda;
      window.BerKalaApp.closeModal(true);
      confirmDeleteAgenda(target);
    });

    document.getElementById('btn-load-google-calendars').addEventListener('click', loadGoogleCalendarsList);
    document
      .getElementById('btn-create-family-calendar')
      .addEventListener('click', createDedicatedFamilyCalendar);
    document.getElementById('calendar-select').addEventListener('change', (e) => {
      if (e.target.value) {
        document.getElementById('calendar-id-input').value = e.target.value;
      }
    });
    document
      .getElementById('form-calendar-settings')
      .addEventListener('submit', submitCalendarSettings);
    document.getElementById('btn-modal-sync-all-agendas').addEventListener('click', () => {
      syncAllAgendas(document.getElementById('btn-modal-sync-all-agendas'));
    });

    document
      .getElementById('btn-settings-open-calendar')
      .addEventListener('click', openCalendarSettings);
    document.getElementById('btn-settings-sync-calendar').addEventListener('click', () => {
      syncAllAgendas(document.getElementById('btn-settings-sync-calendar'));
    });

    const searchInput = document.getElementById('agenda-search-input');
    const searchClear = document.getElementById('agenda-search-clear');
    searchInput.addEventListener('input', () => {
      const val = searchInput.value.trim();
      searchClear.hidden = val.length === 0;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.query = val;
        renderAgendaList();
      }, 250);
    });
    searchClear.addEventListener('click', () => {
      searchInput.value = '';
      searchClear.hidden = true;
      state.query = '';
      renderAgendaList();
    });
  }

  window.BerKalaAgenda = {
    bindEvents: bindEvents,
    loadInitial: loadAgendas,
    openCalendarSettings: openCalendarSettings,
    syncAllAgendas: syncAllAgendas,
    refreshSettingsSummary: refreshSettingsSummary
  };
})(window);
