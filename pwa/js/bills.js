/**
 * BerKala - Pengelola Tagihan Bulanan (Data Master & Checklist Bulanan)
 */
(function (window) {
  const BILLS_CACHE_PREFIX = 'berkala_bills_cache_v1_';
  const MONTH_NAMES = [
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

  function getCurrentPeriod() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    return y + '-' + m;
  }

  function shiftPeriod(period, delta) {
    const parts = String(period || getCurrentPeriod()).split('-');
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10) - 1;
    const d = new Date(year, month + delta, 1);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }

  function formatPeriodLabel(period) {
    const parts = String(period || getCurrentPeriod()).split('-');
    const year = parseInt(parts[0], 10);
    const monthIdx = parseInt(parts[1], 10) - 1;
    return (MONTH_NAMES[monthIdx] || parts[1]) + ' ' + year;
  }

  function formatRupiah(num) {
    const val = Math.round(Number(num) || 0);
    return 'Rp ' + val.toLocaleString('id-ID');
  }

  function formatShortDate(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'short'
      });
    } catch (err) {
      return '';
    }
  }

  const state = {
    period: getCurrentPeriod(),
    defaultIncome: 0,
    items: [],
    masters: [],
    summary: {
      totalCount: 0,
      paidCount: 0,
      unpaidCount: 0,
      paidTotal: 0,
      unpaidTotal: 0,
      grandTotal: 0,
      estimatedTotal: 0,
      income: 0,
      expense: 0,
      remaining: 0,
      cashTotal: 0,
      onlineTotal: 0
    },
    filter: 'all',
    editingMaster: null,
    editingPaymentItem: null,
    returnToManageAfterMasterEdit: false,
    modalTargetPeriod: ''
  };

  function recomputeSummary() {
    let paidCount = 0;
    let paidTotal = 0;
    let unpaidTotal = 0;
    let estimatedTotal = 0;
    let cashTotal = 0;
    let onlineTotal = 0;

    state.items.forEach((item) => {
      const est = Number(item.estimatedAmount) || 0;
      const act = item.paid ? Number(item.actualAmount) || 0 : est;
      estimatedTotal += est;
      if (item.paid) {
        paidCount++;
        paidTotal += act;
      } else {
        unpaidTotal += est;
      }
      if (item.paymentMethod === 'cash') {
        cashTotal += act;
      } else if (item.paymentMethod === 'online') {
        onlineTotal += act;
      }
    });

    const totalCount = state.items.length;
    const income = Number(state.defaultIncome) || 0;
    const expense = paidTotal + unpaidTotal;
    state.summary = {
      totalCount: totalCount,
      paidCount: paidCount,
      unpaidCount: totalCount - paidCount,
      paidTotal: paidTotal,
      unpaidTotal: unpaidTotal,
      grandTotal: expense,
      estimatedTotal: estimatedTotal,
      income: income,
      expense: expense,
      remaining: income - expense,
      cashTotal: cashTotal,
      onlineTotal: onlineTotal
    };
  }

  function sortByDueDayAndName(a, b) {
    const da = a.dueDay === '' || a.dueDay === null || a.dueDay === undefined ? 999 : Number(a.dueDay);
    const db = b.dueDay === '' || b.dueDay === null || b.dueDay === undefined ? 999 : Number(b.dueDay);
    if (da !== db) {
      return da - db;
    }
    return String(a.name || '').localeCompare(String(b.name || ''));
  }

  function applyMasterToLocalState(saved) {
    if (!saved || !saved.id) return;

    if (!saved.targetPeriod) {
      const masterIdx = state.masters.findIndex((m) => m.id === saved.id);
      if (masterIdx !== -1) {
        state.masters[masterIdx] = saved;
      } else {
        state.masters.push(saved);
      }
      state.masters.sort((a, b) => {
        if (a.isActive !== b.isActive) {
          return a.isActive ? -1 : 1;
        }
        return sortByDueDayAndName(a, b);
      });
    }

    const matchesCurrentPeriod = !saved.targetPeriod || saved.targetPeriod === state.period;
    const itemIdx = state.items.findIndex((it) => it.id === saved.id);
    if (!matchesCurrentPeriod) {
      if (itemIdx !== -1) {
        state.items.splice(itemIdx, 1);
      }
    } else if (itemIdx !== -1) {
      const existingItem = state.items[itemIdx];
      if (!saved.isActive && !existingItem.paid) {
        state.items.splice(itemIdx, 1);
      } else {
        existingItem.name = saved.name;
        existingItem.category = saved.category;
        existingItem.estimatedAmount = Number(saved.estimatedAmount) || 0;
        existingItem.dueDay = saved.dueDay;
        existingItem.notes = saved.notes || '';
        existingItem.isActive = Boolean(saved.isActive);
        existingItem.sortOrder = Number(saved.sortOrder) || 0;
        existingItem.paymentMethod = saved.paymentMethod || '';
        existingItem.targetPeriod = saved.targetPeriod || '';
        if (!existingItem.paid) {
          existingItem.actualAmount = Number(saved.estimatedAmount) || 0;
        }
      }
    } else if (saved.isActive) {
      state.items.push({
        id: saved.id,
        name: saved.name,
        category: saved.category,
        estimatedAmount: Number(saved.estimatedAmount) || 0,
        dueDay: saved.dueDay,
        notes: saved.notes || '',
        isActive: true,
        sortOrder: Number(saved.sortOrder) || 0,
        paid: false,
        actualAmount: Number(saved.estimatedAmount) || 0,
        paidAt: '',
        paidBy: '',
        paymentNote: '',
        paymentId: '',
        paymentMethod: saved.paymentMethod || '',
        targetPeriod: saved.targetPeriod || ''
      });
    }

    state.items.sort(sortByDueDayAndName);
    recomputeSummary();
    saveCache();
    renderSummary();
    renderBillsList();
  }

  function removeMasterFromLocalState(id) {
    state.masters = state.masters.filter((m) => m.id !== id);
    state.items = state.items.filter((it) => it.id !== id);
    recomputeSummary();
    saveCache();
    renderSummary();
    renderBillsList();
  }

  function saveCache() {
    try {
      localStorage.setItem(
        BILLS_CACHE_PREFIX + state.period,
        JSON.stringify({
          period: state.period,
          defaultIncome: state.defaultIncome,
          items: state.items,
          summary: state.summary,
          masters: state.masters
        })
      );
    } catch (err) {
      // Abaikan quota penuh
    }
  }

  function showState(mode, message) {
    const hideSummary = mode === 'loading' || mode === 'error';
    document.getElementById('bills-loading').hidden = mode !== 'loading';
    document.getElementById('bills-error').hidden = mode !== 'error';
    document.getElementById('bills-empty').hidden = mode !== 'empty';
    document.getElementById('bills-list').hidden = mode !== 'content';
    document.getElementById('bills-summary-card').hidden = hideSummary;
    const filterBar = document.getElementById('bills-method-filter-bar');
    if (filterBar) {
      filterBar.hidden = mode !== 'content';
    }

    if (mode === 'error' && message) {
      document.getElementById('bills-error-msg').textContent = message;
    }
    if (mode === 'empty' && message) {
      document.getElementById('bills-empty-msg').textContent = message;
    }
  }

  function renderPeriodHeader() {
    document.getElementById('bills-period-label').textContent = formatPeriodLabel(state.period);
    document.getElementById('btn-bills-today').hidden = state.period === getCurrentPeriod();
  }

  function renderSummary() {
    const s = state.summary;
    const pct = s.totalCount > 0 ? Math.round((s.paidCount / s.totalCount) * 100) : 0;

    document.getElementById('bills-progress-text').textContent =
      s.paidCount + ' / ' + s.totalCount + ' Lunas';
    document.getElementById('bills-progress-pct').textContent = pct + '%';
    document.getElementById('bills-progress-fill').style.width = pct + '%';

    document.getElementById('bills-income-total').textContent = formatRupiah(s.income);
    document.getElementById('bills-grand-total').textContent = formatRupiah(s.expense);

    const remEl = document.getElementById('bills-remaining-total');
    remEl.classList.remove('metric-paid', 'metric-negative');
    if (s.remaining < 0) {
      remEl.textContent = '-' + formatRupiah(Math.abs(s.remaining));
      remEl.classList.add('metric-negative');
    } else {
      remEl.textContent = formatRupiah(s.remaining);
      remEl.classList.add('metric-paid');
    }

    document.getElementById('bills-paid-total').textContent = formatRupiah(s.paidTotal);
    document.getElementById('bills-unpaid-total').textContent = formatRupiah(s.unpaidTotal);
    document.getElementById('bills-cash-total').textContent = formatRupiah(s.cashTotal || 0);
    document.getElementById('bills-online-total').textContent = formatRupiah(s.onlineTotal || 0);
  }

  function isOverdue(item) {
    if (item.paid || !item.dueDay) return false;
    const currentPeriod = getCurrentPeriod();
    if (state.period < currentPeriod) return true;
    if (state.period > currentPeriod) return false;
    const todayDay = new Date().getDate();
    return todayDay > Number(item.dueDay);
  }

  function getFilteredItems() {
    if (state.filter === 'online') {
      return state.items.filter((it) => it.paymentMethod === 'online');
    }
    if (state.filter === 'cash') {
      return state.items.filter((it) => it.paymentMethod === 'cash');
    }
    return state.items;
  }

  function renderMethodFilterBar() {
    const chipsWrap = document.getElementById('bills-method-filter-chips');
    if (chipsWrap) {
      chipsWrap.querySelectorAll('[data-method-filter]').forEach((btn) => {
        btn.classList.toggle('selected', btn.getAttribute('data-method-filter') === state.filter);
      });
    }

    const totalEl = document.getElementById('bills-filter-total');
    if (totalEl) {
      const filtered = getFilteredItems();
      const total = filtered.reduce(
        (sum, it) => sum + (Number(it.paid ? it.actualAmount : it.estimatedAmount) || 0),
        0
      );
      const label =
        state.filter === 'online'
          ? 'Total Online'
          : state.filter === 'cash'
            ? 'Total Cash'
            : 'Total';
      totalEl.textContent = '';
      const prefix = document.createTextNode(label + ' (' + filtered.length + '): ');
      const strong = document.createElement('strong');
      strong.textContent = formatRupiah(total);
      totalEl.append(prefix, strong);
    }
  }

  function renderBillsList() {
    const list = document.getElementById('bills-list');
    list.innerHTML = '';

    if (state.items.length === 0) {
      document.getElementById('btn-empty-bill-master').hidden = false;
      showState(
        'empty',
        'Belum ada master tagihan rutin. Tambahkan tagihan pertama Anda sekarang.'
      );
      return;
    }

    renderMethodFilterBar();
    const filtered = getFilteredItems();
    if (filtered.length === 0) {
      const emptyBox = document.createElement('div');
      emptyBox.className = 'bills-filter-empty';
      emptyBox.textContent =
        'Belum ada tagihan ' + (state.filter === 'online' ? 'Online' : 'Cash') + ' di bulan ini.';
      list.appendChild(emptyBox);
      showState('content');
      return;
    }

    const CATEGORY_ORDER = ['Mama', 'Ayah'];
    const groupMap = new Map();
    filtered.forEach((item) => {
      const cat = String(item.category || '').trim() || 'Mama';
      if (!groupMap.has(cat)) {
        groupMap.set(cat, []);
      }
      groupMap.get(cat).push(item);
    });

    const sortedCategories = Array.from(groupMap.keys()).sort((a, b) => {
      const ia = CATEGORY_ORDER.indexOf(a);
      const ib = CATEGORY_ORDER.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });

    sortedCategories.forEach((catName) => {
      const groupItems = groupMap.get(catName);
      let groupPaid = 0;
      let groupTotal = 0;
      groupItems.forEach((it) => {
        if (it.paid) groupPaid++;
        groupTotal += Number(it.paid ? it.actualAmount : it.estimatedAmount) || 0;
      });

      const groupEl = document.createElement('section');
      groupEl.className = 'bills-group';

      const groupHeader = document.createElement('div');
      groupHeader.className = 'bills-group-header';

      const groupLeft = document.createElement('div');
      groupLeft.className = 'bills-group-left';

      const groupTitle = document.createElement('h3');
      groupTitle.className = 'bills-group-title';
      groupTitle.textContent = catName;

      const groupCount = document.createElement('span');
      groupCount.className = 'bills-group-count';
      groupCount.textContent = groupPaid + '/' + groupItems.length + ' Lunas';

      groupLeft.append(groupTitle, groupCount);

      const groupTotalEl = document.createElement('span');
      groupTotalEl.className = 'bills-group-total';
      groupTotalEl.textContent = formatRupiah(groupTotal);

      groupHeader.append(groupLeft, groupTotalEl);

      const groupItemsWrap = document.createElement('div');
      groupItemsWrap.className = 'bills-group-items';

      groupItems.forEach((item) => {
        const row = document.createElement('article');
        row.className = item.paid ? 'bill-item is-paid' : 'bill-item';

        // Tombol centang
        const checkBtn = document.createElement('button');
        checkBtn.type = 'button';
        checkBtn.className = item.paid ? 'bill-check-btn checked' : 'bill-check-btn';
        checkBtn.setAttribute('aria-pressed', item.paid ? 'true' : 'false');
        checkBtn.setAttribute(
          'aria-label',
          (item.paid ? 'Batalkan status lunas ' : 'Tandai lunas ') + item.name
        );
        checkBtn.innerHTML = item.paid
          ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>'
          : '';
        checkBtn.addEventListener('click', () => quickTogglePaid(item));

        // Bagian tengah: nama, meta
        const info = document.createElement('div');
        info.className = 'bill-info';

        const titleRow = document.createElement('div');
        titleRow.className = 'bill-title-row';

        const nameEl = document.createElement('span');
        nameEl.className = 'bill-name';
        nameEl.textContent = item.name;
        titleRow.appendChild(nameEl);

        if (item.paymentMethod === 'cash' || item.paymentMethod === 'online') {
          const methodEl = document.createElement('span');
          methodEl.className = 'bill-method-tag is-' + item.paymentMethod;
          methodEl.textContent = item.paymentMethod === 'cash' ? 'Cash' : 'Online';
          titleRow.appendChild(methodEl);
        }

        if (item.targetPeriod) {
          const oneTimeEl = document.createElement('span');
          oneTimeEl.className = 'bill-onetime-badge';
          oneTimeEl.textContent = 'Bulan ini';
          titleRow.appendChild(oneTimeEl);
        }

        if (!item.isActive) {
          const inactEl = document.createElement('span');
          inactEl.className = 'bill-cat-pill inactive';
          inactEl.textContent = 'Nonaktif';
          titleRow.appendChild(inactEl);
        }

        info.appendChild(titleRow);

        const metaRow = document.createElement('div');
        metaRow.className = 'bill-meta-row';

        if (item.dueDay) {
          const dueEl = document.createElement('span');
          const overdue = isOverdue(item);
          dueEl.className = overdue ? 'bill-due-badge overdue' : 'bill-due-badge';
          dueEl.textContent = overdue ? 'Lewat tgl ' + item.dueDay : 'Tgl ' + item.dueDay;
          metaRow.appendChild(dueEl);
        }

        if (item.notes) {
          const noteBtn = document.createElement('button');
          noteBtn.type = 'button';
          noteBtn.className = 'bill-copy-chip';
          noteBtn.title = 'Ketuk untuk menyalin: ' + item.notes;
          noteBtn.textContent = item.notes;
          noteBtn.addEventListener('click', async () => {
            try {
              await navigator.clipboard.writeText(item.notes);
              window.BerKalaApp.showToast('Disalin: ' + item.notes);
            } catch (err) {
              window.BerKalaApp.showToast('Gagal menyalin catatan.', true);
            }
          });
          metaRow.appendChild(noteBtn);
        }

        if (item.paymentNote) {
          const pNote = document.createElement('span');
          pNote.className = 'bill-payment-note';
          pNote.textContent = 'Catatan: ' + item.paymentNote;
          metaRow.appendChild(pNote);
        }

        if (metaRow.childNodes.length > 0) {
          info.appendChild(metaRow);
        }

        // Bagian kanan: nominal + tombol ubah detail pembayaran
        const right = document.createElement('div');
        right.className = 'bill-right';

        const amountWrap = document.createElement('div');
        amountWrap.className = 'bill-amount-wrap';

        const displayAmount = item.paid ? item.actualAmount : item.estimatedAmount;
        const amountEl = document.createElement('span');
        amountEl.className = 'bill-amount';
        amountEl.textContent = formatRupiah(displayAmount);
        amountWrap.appendChild(amountEl);

        if (
          item.paid &&
          item.estimatedAmount > 0 &&
          Number(item.actualAmount) !== Number(item.estimatedAmount)
        ) {
          const estSub = document.createElement('span');
          estSub.className = 'bill-amount-sub';
          estSub.textContent = 'Est. ' + formatRupiah(item.estimatedAmount);
          amountWrap.appendChild(estSub);
        }

        const editPayBtn = document.createElement('button');
        editPayBtn.type = 'button';
        editPayBtn.className = 'note-icon-btn';
        editPayBtn.title = 'Ubah nominal atau catatan pembayaran';
        editPayBtn.setAttribute('aria-label', 'Detail pembayaran ' + item.name);
        editPayBtn.innerHTML =
          '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>';
        editPayBtn.addEventListener('click', () => openPaymentModal(item));

        right.append(amountWrap, editPayBtn);
        row.append(checkBtn, info, right);
        groupItemsWrap.appendChild(row);
      });

      groupEl.append(groupHeader, groupItemsWrap);
      list.appendChild(groupEl);
    });

    showState('content');
  }

  async function loadBills() {
    renderPeriodHeader();
    let hasCache = false;

    try {
      const cached = JSON.parse(
        localStorage.getItem(BILLS_CACHE_PREFIX + state.period) || 'null'
      );
      if (cached && Array.isArray(cached.items)) {
        state.defaultIncome = Number(cached.defaultIncome) || 0;
        state.items = cached.items;
        state.masters = cached.masters || [];
        recomputeSummary();
        renderSummary();
        renderBillsList();
        if (!document.getElementById('bills-manage-panel').hidden) {
          renderManageMastersList();
        }
        hasCache = true;
      }
    } catch (err) {
      // Abaikan cache korup
    }

    if (!hasCache) {
      showState('loading');
    }

    try {
      const data = await window.BerKalaApi.callApi('getMonthlyBills', {
        period: state.period
      });
      state.defaultIncome = Number(data.defaultIncome) || 0;
      state.items = data.items || [];
      state.masters = data.masters || [];
      recomputeSummary();
      saveCache();
      if (window.BerKalaSync) {
        window.BerKalaSync.markSynced();
      }
      renderSummary();
      renderBillsList();
      if (!document.getElementById('bills-manage-panel').hidden) {
        renderManageMastersList();
      }
    } catch (err) {
      if (!hasCache) {
        showState('error', err.message || 'Gagal memuat tagihan bulanan.');
      } else if (!err || !err.isNetworkError) {
        window.BerKalaApp.showToast(err.message || 'Gagal menyegarkan data tagihan.', true);
      }
    }
  }

  async function quickTogglePaid(item) {
    const prevState = {
      paid: item.paid,
      actualAmount: item.actualAmount,
      paidAt: item.paidAt,
      paidBy: item.paidBy
    };

    const nextPaid = !item.paid;
    const nextAmount = nextPaid
      ? Number(item.actualAmount || item.estimatedAmount || 0)
      : Number(item.estimatedAmount || 0);

    item.paid = nextPaid;
    item.actualAmount = nextAmount;
    if (!nextPaid) {
      item.paidAt = '';
      item.paidBy = '';
    }
    recomputeSummary();
    renderSummary();
    renderBillsList();

    try {
      const res = await window.BerKalaApi.callApi('toggleBillPayment', {
        billId: item.id,
        period: state.period,
        paid: nextPaid,
        actualAmount: nextAmount
      });
      item.paid = Boolean(res.paid);
      item.actualAmount = Number(res.actualAmount) || 0;
      item.paidAt = res.paidAt || '';
      item.paidBy = res.paidBy || '';
      item.paymentNote = res.note || '';
      recomputeSummary();
      saveCache();
      renderSummary();
      renderBillsList();
      if (!document.getElementById('bills-manage-panel').hidden) {
        renderManageMastersList();
      }
    } catch (err) {
      if (err && err.isNetworkError && window.BerKalaSync) {
        window.BerKalaSync.enqueue('toggleBillPayment', {
          billId: item.id,
          period: state.period,
          paid: nextPaid,
          actualAmount: nextAmount
        });
        saveCache();
        window.BerKalaApp.showToast('Checklist tagihan disimpan offline.');
        return;
      }
      item.paid = prevState.paid;
      item.actualAmount = prevState.actualAmount;
      item.paidAt = prevState.paidAt;
      item.paidBy = prevState.paidBy;
      recomputeSummary();
      renderSummary();
      renderBillsList();
      window.BerKalaApp.showToast(err.message || 'Gagal memperbarui status tagihan.', true);
    }
  }

  /* ---- Modal: Detail Pembayaran ---- */
  function openPaymentModal(item) {
    state.editingPaymentItem = item;
    document.getElementById('modal-bill-payment-title').textContent = item.name;
    document.getElementById('bill-pay-subtitle').textContent =
      'Periode ' +
      formatPeriodLabel(state.period) +
      (item.estimatedAmount > 0 ? ' • Estimasi: ' + formatRupiah(item.estimatedAmount) : '');

    document.getElementById('bill-pay-paid').checked = Boolean(item.paid);
    window.BerKalaApp.setMoneyInputValue(
      'bill-pay-amount',
      item.paid ? item.actualAmount : item.estimatedAmount || 0,
      true
    );
    document.getElementById('bill-pay-note').value = item.paymentNote || '';

    const deleteOneTimeBtn = document.getElementById('btn-delete-onetime-bill');
    if (deleteOneTimeBtn) {
      deleteOneTimeBtn.hidden = !item.targetPeriod;
    }

    window.BerKalaApp.openModal('modal-bill-payment');
    document.getElementById('bill-pay-amount').focus();
  }

  async function submitBillPayment(e) {
    e.preventDefault();
    if (!state.editingPaymentItem) return;

    const paid = document.getElementById('bill-pay-paid').checked;
    const actualAmount = window.BerKalaApp.parseMoneyInput('bill-pay-amount');
    const note = document.getElementById('bill-pay-note').value.trim();

    if (isNaN(actualAmount) || actualAmount < 0) {
      window.BerKalaApp.showToast('Nominal pembayaran tidak valid.', true);
      return;
    }

    const btn = document.getElementById('btn-submit-bill-payment');
    window.BerKalaApp.setModalBusy(true);
    window.BerKalaApp.setButtonLoading(btn, true, 'Menyimpan...');

    try {
      const item = state.editingPaymentItem;
      const res = await window.BerKalaApi.callApi('toggleBillPayment', {
        billId: item.id,
        period: state.period,
        paid: paid,
        actualAmount: actualAmount,
        note: note
      });
      item.paid = Boolean(res.paid);
      item.actualAmount = item.paid ? Number(res.actualAmount) || 0 : Number(item.estimatedAmount) || 0;
      item.paidAt = res.paidAt || '';
      item.paidBy = res.paidBy || '';
      item.paymentNote = res.note || '';
      item.paymentId = res.id || item.paymentId || '';
      if (!item.isActive && !item.paid) {
        state.items = state.items.filter((it) => it.id !== item.id);
      }
      recomputeSummary();
      saveCache();
      renderSummary();
      renderBillsList();
      window.BerKalaApp.closeModal(true);
      window.BerKalaApp.showToast('Pembayaran tagihan disimpan.');
    } catch (err) {
      if (err && err.isNetworkError && window.BerKalaSync) {
        const target = state.editingPaymentItem;
        target.paid = paid;
        target.actualAmount = actualAmount;
        target.paymentNote = note;
        target.paidAt = paid ? new Date().toISOString() : '';
        recomputeSummary();
        saveCache();
        renderSummary();
        renderBillsList();
        window.BerKalaSync.enqueue('toggleBillPayment', {
          billId: target.id,
          period: state.period,
          paid: paid,
          actualAmount: actualAmount,
          note: note
        });
        window.BerKalaApp.closeModal(true);
        window.BerKalaApp.showToast('Pembayaran disimpan offline (akan sinkron saat online).');
      } else {
        window.BerKalaApp.showToast(err.message || 'Gagal menyimpan pembayaran.', true);
      }
    } finally {
      window.BerKalaApp.setModalBusy(false);
      window.BerKalaApp.setButtonLoading(btn, false);
    }
  }

  /* ---- Modal: Tambah / Edit Master Tagihan ---- */
  function setBillTagChip(tag) {
    const clean = String(tag || '').trim().toLowerCase() === 'ayah' ? 'Ayah' : 'Mama';
    const hiddenInput = document.getElementById('bill-master-category');
    if (hiddenInput) hiddenInput.value = clean;
    const wrap = document.getElementById('bill-category-chips');
    if (!wrap) return;
    wrap.querySelectorAll('[data-bill-tag]').forEach((btn) => {
      btn.classList.toggle('selected', btn.getAttribute('data-bill-tag') === clean);
    });
  }

  function setPaymentMethodChip(method) {
    const clean = method === 'cash' || method === 'online' ? method : '';
    const hiddenInput = document.getElementById('bill-master-method');
    if (hiddenInput) hiddenInput.value = clean;
    const wrap = document.getElementById('bill-method-chips');
    if (!wrap) return;
    wrap.querySelectorAll('[data-pay-method]').forEach((btn) => {
      btn.classList.toggle('selected', btn.getAttribute('data-pay-method') === clean);
    });
  }

  function openBillMasterModal(master, fromManagePanel, targetPeriod) {
    state.editingMaster = master || null;
    state.returnToManageAfterMasterEdit = Boolean(fromManagePanel);
    const resolvedTargetPeriod = targetPeriod || (master ? master.targetPeriod || '' : '');
    state.modalTargetPeriod = resolvedTargetPeriod;

    const isOneTime = Boolean(resolvedTargetPeriod);
    document.getElementById('modal-bill-master-title').textContent = master
      ? isOneTime
        ? 'Ubah Tagihan Bulan Ini'
        : 'Ubah Master Tagihan'
      : isOneTime
        ? 'Tambah Tagihan Bulan Ini (' + formatPeriodLabel(resolvedTargetPeriod) + ')'
        : 'Tambah Master Tagihan';
    document.getElementById('bill-master-name').value = master ? master.name : '';
    setBillTagChip(master ? master.category : 'Mama');
    setPaymentMethodChip(master ? master.paymentMethod || '' : '');
    window.BerKalaApp.setMoneyInputValue(
      'bill-master-amount',
      master && master.estimatedAmount > 0 ? master.estimatedAmount : 0,
      false
    );
    document.getElementById('bill-master-due-day').value =
      master && master.dueDay ? master.dueDay : '';
    document.getElementById('bill-master-notes').value = master ? master.notes || '' : '';

    const activeWrap = document.getElementById('bill-master-active-wrap');
    activeWrap.hidden = !master || isOneTime;
    document.getElementById('bill-master-active').checked = master
      ? Boolean(master.isActive)
      : true;

    window.BerKalaApp.openModal('modal-bill-master');
    document.getElementById('bill-master-name').focus();
  }

  async function submitBillMaster(e) {
    e.preventDefault();
    const name = document.getElementById('bill-master-name').value.trim();
    const category = document.getElementById('bill-master-category').value.trim() || 'Mama';
    const estimatedAmount = window.BerKalaApp.parseMoneyInput('bill-master-amount');
    const dueDayRaw = document.getElementById('bill-master-due-day').value.trim();
    const notes = document.getElementById('bill-master-notes').value.trim();
    const paymentMethod = (document.getElementById('bill-master-method').value || '').trim();
    const isActive = document.getElementById('bill-master-active').checked;
    const targetPeriod = state.modalTargetPeriod || '';

    if (!name) {
      window.BerKalaApp.showToast('Nama tagihan wajib diisi.', true);
      return;
    }

    if (isNaN(estimatedAmount) || estimatedAmount < 0) {
      window.BerKalaApp.showToast('Estimasi nominal tidak valid.', true);
      return;
    }

    let dueDay = '';
    if (dueDayRaw !== '') {
      const parsedDay = Math.round(Number(dueDayRaw));
      if (isNaN(parsedDay) || parsedDay < 1 || parsedDay > 31) {
        window.BerKalaApp.showToast('Tanggal jatuh tempo harus antara 1 sampai 31.', true);
        return;
      }
      dueDay = parsedDay;
    }

    const btn = document.getElementById('btn-submit-bill-master');
    window.BerKalaApp.setModalBusy(true);
    window.BerKalaApp.setButtonLoading(btn, true, 'Menyimpan...');

    try {
      const payload = {
        name: name,
        category: category,
        estimatedAmount: estimatedAmount,
        dueDay: dueDay,
        notes: notes,
        paymentMethod: paymentMethod,
        targetPeriod: targetPeriod
      };

      let saved;
      if (state.editingMaster) {
        payload.id = state.editingMaster.id;
        payload.isActive = isActive;
        saved = await window.BerKalaApi.callApi('updateBillMaster', payload);
        window.BerKalaApp.showToast(
          targetPeriod ? 'Tagihan bulan ini diperbarui.' : 'Master tagihan diperbarui.'
        );
      } else {
        saved = await window.BerKalaApi.callApi('createBillMaster', payload);
        window.BerKalaApp.showToast(
          targetPeriod ? 'Tagihan bulan ini ditambahkan.' : 'Master tagihan baru ditambahkan.'
        );
      }

      const reopenManage = state.returnToManageAfterMasterEdit;
      state.returnToManageAfterMasterEdit = false;
      state.modalTargetPeriod = '';
      if (saved && saved.id) {
        applyMasterToLocalState(saved);
      }
      if (reopenManage || !document.getElementById('bills-manage-panel').hidden) {
        renderManageMastersList();
      }
      window.BerKalaApp.closeModal(true);
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal menyimpan tagihan.', true);
    } finally {
      window.BerKalaApp.setModalBusy(false);
      window.BerKalaApp.setButtonLoading(btn, false);
    }
  }

  /* ---- Modal: Kelola Data Master ---- */
  function renderManageMastersList() {
    const list = document.getElementById('bills-manage-list');
    list.innerHTML = '';

    if (state.masters.length === 0) {
      const p = document.createElement('p');
      p.className = 'muted-note';
      p.textContent = 'Belum ada master tagihan tersimpan.';
      list.appendChild(p);
      return;
    }

    state.masters.forEach((m) => {
      const row = document.createElement('div');
      row.className = m.isActive ? 'bill-manage-row' : 'bill-manage-row is-inactive';

      const left = document.createElement('div');
      left.className = 'bill-manage-info';

      const head = document.createElement('div');
      head.className = 'bill-title-row';

      const title = document.createElement('strong');
      title.textContent = m.name;
      head.appendChild(title);

      if (m.paymentMethod === 'cash' || m.paymentMethod === 'online') {
        const methodEl = document.createElement('span');
        methodEl.className = 'bill-method-tag is-' + m.paymentMethod;
        methodEl.textContent = m.paymentMethod === 'cash' ? 'Cash' : 'Online';
        head.appendChild(methodEl);
      }

      const statusBadge = document.createElement('span');
      statusBadge.className = m.isActive ? 'status-badge active' : 'status-badge inactive';
      statusBadge.textContent = m.isActive ? 'Aktif' : 'Nonaktif';
      head.appendChild(statusBadge);

      const meta = document.createElement('span');
      meta.className = 'muted-note';
      const metaParts = [m.category || 'Utilitas', formatRupiah(m.estimatedAmount)];
      if (m.dueDay) metaParts.push('Jatuh tempo tgl ' + m.dueDay);
      if (m.notes) metaParts.push(m.notes);
      meta.textContent = metaParts.join(' • ');

      left.append(head, meta);

      const actions = document.createElement('div');
      actions.className = 'bill-manage-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'mini-action';
      editBtn.textContent = 'Ubah';
      editBtn.addEventListener('click', () => openBillMasterModal(m, true));

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'mini-action';
      toggleBtn.textContent = m.isActive ? 'Nonaktifkan' : 'Aktifkan';
      toggleBtn.addEventListener('click', async () => {
        window.BerKalaApp.setButtonLoading(toggleBtn, true, 'Menyimpan...');
        try {
          const saved = await window.BerKalaApi.callApi('updateBillMaster', {
            id: m.id,
            isActive: !m.isActive
          });
          window.BerKalaApp.showToast(
            m.isActive ? '"' + m.name + '" dinonaktifkan.' : '"' + m.name + '" diaktifkan.'
          );
          if (saved && saved.id) {
            applyMasterToLocalState(saved);
          }
          renderManageMastersList();
        } catch (err) {
          window.BerKalaApp.showToast(err.message || 'Gagal mengubah status tagihan.', true);
          if (toggleBtn.isConnected) {
            window.BerKalaApp.setButtonLoading(toggleBtn, false);
          }
        }
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'mini-action danger';
      delBtn.textContent = 'Hapus';
      delBtn.addEventListener('click', () => {
        window.BerKalaApp.openConfirm(
          'Hapus master tagihan "' +
            m.name +
            '" beserta seluruh riwayat pembayarannya secara permanen?',
          async () => {
            await window.BerKalaApi.callApi('deleteBillMaster', { id: m.id });
            window.BerKalaApp.showToast('Master tagihan "' + m.name + '" dihapus.');
            removeMasterFromLocalState(m.id);
            renderManageMastersList();
          }
        );
      });

      actions.append(editBtn, toggleBtn, delBtn);
      row.append(left, actions);
      list.appendChild(row);
    });
  }

  function showManageMastersPanel(show) {
    toggleBillsFabMenu(false);
    const monthlyPanel = document.getElementById('bills-monthly-panel');
    const managePanel = document.getElementById('bills-manage-panel');
    if (monthlyPanel && managePanel) {
      monthlyPanel.hidden = Boolean(show);
      managePanel.hidden = !show;
    }
    if (show) {
      renderManageMastersList();
    }
  }

  function toggleBillsFabMenu(forceOpen) {
    const menu = document.getElementById('bills-fab-menu');
    const backdrop = document.getElementById('bills-fab-backdrop');
    const fabBtn = document.getElementById('btn-bills-fab');
    if (!menu || !fabBtn) return;

    const isOpen = forceOpen !== undefined ? Boolean(forceOpen) : menu.hidden;
    menu.hidden = !isOpen;
    if (backdrop) backdrop.hidden = !isOpen;
    fabBtn.classList.toggle('is-open', isOpen);
    fabBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  }

  function openMonthlyIncomeModal() {
    document.getElementById('bill-income-subtitle').textContent =
      'Periode ' + formatPeriodLabel(state.period);
    window.BerKalaApp.setMoneyInputValue('bill-income-amount', state.defaultIncome || 0, true);
    window.BerKalaApp.openModal('modal-bill-income');
    document.getElementById('bill-income-amount').focus();
  }

  async function submitMonthlyIncome(e) {
    e.preventDefault();
    const amount = window.BerKalaApp.parseMoneyInput('bill-income-amount');
    if (isNaN(amount) || amount < 0) {
      window.BerKalaApp.showToast('Nominal uang masuk tidak valid.', true);
      return;
    }

    const btn = document.getElementById('btn-submit-bill-income');
    window.BerKalaApp.setModalBusy(true);
    window.BerKalaApp.setButtonLoading(btn, true, 'Menyimpan...');

    try {
      const res = await window.BerKalaApi.callApi('saveMonthlyIncome', {
        period: state.period,
        amount: amount
      });
      state.defaultIncome = Number(res.income) || 0;
      recomputeSummary();
      saveCache();
      renderSummary();
      window.BerKalaApp.closeModal(true);
      window.BerKalaApp.showToast('Uang masuk bulan ' + formatPeriodLabel(state.period) + ' disimpan.');
    } catch (err) {
      window.BerKalaApp.showToast(err.message || 'Gagal menyimpan uang masuk.', true);
    } finally {
      window.BerKalaApp.setModalBusy(false);
      window.BerKalaApp.setButtonLoading(btn, false);
    }
  }

  function bindEvents() {
    document.getElementById('btn-bills-prev-month').addEventListener('click', () => {
      state.period = shiftPeriod(state.period, -1);
      loadBills();
    });
    document.getElementById('btn-bills-next-month').addEventListener('click', () => {
      state.period = shiftPeriod(state.period, 1);
      loadBills();
    });
    document.getElementById('btn-bills-today').addEventListener('click', () => {
      state.period = getCurrentPeriod();
      loadBills();
    });
    document.getElementById('btn-bills-retry').addEventListener('click', loadBills);

    document
      .getElementById('btn-empty-bill-master')
      .addEventListener('click', () => openBillMasterModal(null, false, ''));
    document
      .getElementById('btn-bills-manage-back')
      .addEventListener('click', () => showManageMastersPanel(false));
    document
      .getElementById('btn-manage-add-bill')
      .addEventListener('click', () => openBillMasterModal(null, true, ''));

    const fabBtn = document.getElementById('btn-bills-fab');
    if (fabBtn) {
      fabBtn.addEventListener('click', () => toggleBillsFabMenu());
    }
    const fabBackdrop = document.getElementById('bills-fab-backdrop');
    if (fabBackdrop) {
      fabBackdrop.addEventListener('click', () => toggleBillsFabMenu(false));
    }
    const fabManageMaster = document.getElementById('btn-fab-manage-master');
    if (fabManageMaster) {
      fabManageMaster.addEventListener('click', () => {
        toggleBillsFabMenu(false);
        showManageMastersPanel(true);
      });
    }
    const fabAddMonthly = document.getElementById('btn-fab-add-monthly');
    if (fabAddMonthly) {
      fabAddMonthly.addEventListener('click', () => {
        toggleBillsFabMenu(false);
        openBillMasterModal(null, false, state.period);
      });
    }
    const fabMonthlyIncome = document.getElementById('btn-fab-monthly-income');
    if (fabMonthlyIncome) {
      fabMonthlyIncome.addEventListener('click', () => {
        toggleBillsFabMenu(false);
        openMonthlyIncomeModal();
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        toggleBillsFabMenu(false);
      }
    });

    const tagChips = document.getElementById('bill-category-chips');
    if (tagChips) {
      tagChips.querySelectorAll('[data-bill-tag]').forEach((btn) => {
        btn.addEventListener('click', () => {
          setBillTagChip(btn.getAttribute('data-bill-tag'));
        });
      });
    }

    const methodChips = document.getElementById('bill-method-chips');
    if (methodChips) {
      methodChips.querySelectorAll('[data-pay-method]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = btn.getAttribute('data-pay-method');
          const current = document.getElementById('bill-master-method').value;
          setPaymentMethodChip(current === val ? '' : val);
        });
      });
    }

    const deleteOneTimeBtn = document.getElementById('btn-delete-onetime-bill');
    if (deleteOneTimeBtn) {
      deleteOneTimeBtn.addEventListener('click', () => {
        const target = state.editingPaymentItem;
        if (!target || !target.targetPeriod) return;
        window.BerKalaApp.closeModal(true);
        window.BerKalaApp.openConfirm(
          'Hapus tagihan bulan ini "' + target.name + '" secara permanen?',
          async () => {
            await window.BerKalaApi.callApi('deleteBillMaster', { id: target.id });
            removeMasterFromLocalState(target.id);
            window.BerKalaApp.showToast('Tagihan "' + target.name + '" dihapus.');
          }
        );
      });
    }

    const filterChips = document.getElementById('bills-method-filter-chips');
    if (filterChips) {
      filterChips.querySelectorAll('[data-method-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.filter = btn.getAttribute('data-method-filter') || 'all';
          renderBillsList();
        });
      });
    }

    document.getElementById('form-bill-master').addEventListener('submit', submitBillMaster);
    document.getElementById('form-bill-payment').addEventListener('submit', submitBillPayment);
    document.getElementById('form-bill-income').addEventListener('submit', submitMonthlyIncome);
  }

  function setDefaultIncome(amount) {
    state.defaultIncome = Math.max(0, Math.round(Number(amount) || 0));
    recomputeSummary();
    saveCache();
    renderSummary();
  }

  window.BerKalaBills = {
    bindEvents: bindEvents,
    loadInitial: loadBills,
    setDefaultIncome: setDefaultIncome
  };
})(window);
