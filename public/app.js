const state = {
  token: localStorage.getItem('hisab_token') || null,
  orgId: Number(localStorage.getItem('hisab_org_id') || 1),
  user: null,
  orgs: [],
  role: 'owner',
  view: 'dashboard',
  lang: localStorage.getItem('hisab_lang') || 'en',
  theme: localStorage.getItem('hisab_theme') || 'light',
  calMode: 'BS', // 'BS' or 'AD'
  devanagari: false,
  invoiceShortMode: true,
  posCart: [],
};

const I18N = {
  en: {
    tagline: 'Cloud Accounting & IRD',
    nav_dashboard: 'Dashboard',
    nav_sales: 'Sales & Invoicing',
    nav_purchase: 'Purchases & TDS',
    nav_pos: 'Point of Sale',
    nav_inventory: 'Inventory',
    nav_accounting: 'Accounting',
    nav_banking: 'Banking',
    nav_reports: 'Tax & Reports',
    nav_ebilling: 'IRD E-Billing',
    nav_hisabai: 'HisabAI Reader',
    nav_crm: 'CRM & Tasks',
    btn_new_invoice: '+ New Invoice',
    btn_new_bill: '+ Record Bill',
    btn_receive_pay: '+ Receive Payment',
    btn_switch_role: 'Switch Role',
    btn_logout: 'Log Out',
    btn_plans: 'Plans',
    kpi_cash: 'Cash & Bank',
    kpi_cash_hint: 'Money available right now',
    kpi_rec: 'Accounts Receivable',
    kpi_rec_hint: 'Money customers owe you',
    kpi_pay: 'Accounts Payable',
    kpi_pay_hint: 'Money you owe suppliers',
    kpi_sales: 'Total Sales',
    kpi_sales_hint: 'Approved revenue this period',
    kpi_vat: 'VAT Payable',
    kpi_vat_hint: 'Net 13% VAT due to IRD',
    insights_title: 'Smart Financial Insights (P&L & Cash Flow)',
    checklist_title: 'Month-End Filing Readiness',
    recent_title: 'Recent Transactions',
  },
  ne: {
    tagline: 'क्लाउड लेखा र IRD प्रणाली',
    nav_dashboard: 'ड्यासबोर्ड',
    nav_sales: 'बिक्री र बिलिङ',
    nav_purchase: 'खरिद र TDS',
    nav_pos: 'बिक्री केन्द्र (POS)',
    nav_inventory: 'मौज्दात (Inventory)',
    nav_accounting: 'लेखा (Accounting)',
    nav_banking: 'बैंकिङ मिलान',
    nav_reports: 'कर र प्रतिवेदन',
    nav_ebilling: 'IRD ई-बिलिङ',
    nav_hisabai: 'HisabAI स्क्यानर',
    nav_crm: 'ग्राहक र कार्यहरू',
    btn_new_invoice: '+ नयाँ बिल',
    btn_new_bill: '+ खरिद बिल',
    btn_receive_pay: '+ भुक्तानी प्राप्त',
    btn_switch_role: 'भूमिका बदल्नुहोस्',
    btn_logout: 'लग आउट',
    btn_plans: 'योजनाहरू',
    kpi_cash: 'नगद र बैंक',
    kpi_cash_hint: 'हाल उपलब्ध कुल रकम',
    kpi_rec: 'लिनुपर्ने रकम',
    kpi_rec_hint: 'ग्राहकबाट आउन बाँकी रकम',
    kpi_pay: 'तिर्नुपर्ने रकम',
    kpi_pay_hint: 'आपूर्तिकर्तालाई तिर्न बाँकी',
    kpi_sales: 'कुल बिक्री',
    kpi_sales_hint: 'स्वीकृत कुल बिक्री आम्दानी',
    kpi_vat: 'तिर्नुपर्ने VAT',
    kpi_vat_hint: 'IRD मा बुझाउनुपर्ने १३% VAT',
    insights_title: 'स्मार्ट वित्तीय विश्लेषण (नाफा/नोक्सान र नगद प्रवाह)',
    checklist_title: 'मसान्त कर तयारी सूची',
    recent_title: 'हालका कारोबारहरू',
  },
};

function t(key) {
  return (I18N[state.lang] && I18N[state.lang][key]) || I18N.en[key] || key;
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.theme);
  const lightBtn = document.getElementById('btn-theme-light');
  const darkBtn = document.getElementById('btn-theme-dark');
  if (lightBtn) lightBtn.classList.toggle('active', state.theme === 'light');
  if (darkBtn) darkBtn.classList.toggle('active', state.theme === 'dark');
}

function applyLanguageToShell() {
  const navKeys = {
    dashboard: 'nav_dashboard',
    sales: 'nav_sales',
    purchase: 'nav_purchase',
    pos: 'nav_pos',
    inventory: 'nav_inventory',
    accounting: 'nav_accounting',
    banking: 'nav_banking',
    reports: 'nav_reports',
    ebilling: 'nav_ebilling',
    hisabai: 'nav_hisabai',
    crm: 'nav_crm',
  };
  document.querySelectorAll('.nav-item').forEach((btn) => {
    const span = btn.querySelector('span:not(.nav-badge)');
    const k = navKeys[btn.dataset.view];
    if (span && k) span.textContent = t(k);
  });
  const taglineEl = document.querySelector('.brand-tagline');
  if (taglineEl) taglineEl.textContent = t('tagline');
  document.getElementById('btn-quick-invoice').textContent = t('btn_new_invoice');
  const switchBtn = document.getElementById('btn-switch-user');
  if (switchBtn) switchBtn.textContent = t('btn_switch_role');
  const signOutBtn = document.querySelector('#btn-signout span');
  if (signOutBtn) signOutBtn.textContent = t('btn_logout');
  const sideOutBtn = document.getElementById('btn-sidebar-logout');
  if (sideOutBtn) sideOutBtn.textContent = t('btn_logout');
  const plansBtn = document.getElementById('btn-plans');
  if (plansBtn) plansBtn.textContent = t('btn_plans');
  document.getElementById('btn-lang-en').classList.toggle('active', state.lang === 'en');
  document.getElementById('btn-lang-ne').classList.toggle('active', state.lang === 'ne');
}

const DEV_DIGITS = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];
function fmtNum(str) {
  const s = String(str);
  return state.devanagari ? s.replace(/\d/g, (d) => DEV_DIGITS[Number(d)]) : s;
}

function fmtMoney(paisaOrStr) {
  let numStr;
  if (typeof paisaOrStr === 'number') {
    numStr = (paisaOrStr / 100).toFixed(2);
  } else {
    numStr = Number(paisaOrStr || 0).toFixed(2);
  }
  const neg = numStr.startsWith('-');
  const [intPart, decPart] = (neg ? numStr.slice(1) : numStr).split('.');
  let formatted = intPart;
  if (intPart.length > 3) {
    formatted = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + intPart.slice(-3);
  }
  return fmtNum(`${neg ? '-' : ''}Rs ${formatted}.${decPart}`);
}

function fmtDate(ad, bs) {
  return fmtNum(state.calMode === 'BS' && bs ? `${bs} BS` : `${ad} AD`);
}

function toast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  document.getElementById('toast-container').appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

async function api(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    'X-Org-Id': String(state.orgId),
    ...(options.headers || {}),
  };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  if (options.method === 'POST' && !headers['Idempotency-Key']) {
    headers['Idempotency-Key'] = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) {
      signOut();
      throw new Error('Session expired. Please sign in again.');
    }
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function showAuthScreen() {
  document.getElementById('app').classList.add('hidden');
  document.getElementById('auth-screen').classList.remove('hidden');
}

function showAppShell() {
  document.getElementById('auth-screen').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');
}

const INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes
let inactivityTimer = null;

function resetInactivityTimer() {
  if (inactivityTimer) clearTimeout(inactivityTimer);
  if (!state.token) return;
  inactivityTimer = setTimeout(() => {
    signOut('You were automatically logged out due to 30 minutes of inactivity.');
  }, INACTIVITY_TIMEOUT_MS);
}

['mousemove', 'keydown', 'click', 'scroll', 'touchstart'].forEach((evt) => {
  window.addEventListener(evt, resetInactivityTimer, { passive: true });
});

function signOut(reason = '') {
  if (inactivityTimer) clearTimeout(inactivityTimer);
  const oldToken = state.token;
  state.token = null;
  state.user = null;
  state.orgs = [];
  localStorage.removeItem('hisab_token');
  localStorage.removeItem('hisab_org_id');
  if (oldToken) {
    fetch('/v1/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${oldToken}` },
    }).catch(() => {});
  }
  showAuthScreen();
  const errEl = document.getElementById('login-error');
  if (reason && errEl) {
    errEl.textContent = reason;
    errEl.classList.remove('hidden');
  }
}

async function loadSessionUser() {
  if (!state.token) {
    showAuthScreen();
    return false;
  }
  try {
    const me = await api('/v1/me');
    state.user = me.user;
    state.orgs = me.organizations;
    if (state.orgs.length === 0) {
      signOut();
      const errEl = document.getElementById('login-error');
      errEl.textContent = 'No company system is assigned to your account. Contact Super Admin.';
      errEl.classList.remove('hidden');
      return false;
    }
    const activeOrg = state.orgs.find((o) => o.id === state.orgId) || state.orgs[0];
    state.orgId = activeOrg.id;
    localStorage.setItem('hisab_org_id', String(state.orgId));
    state.role = activeOrg.role || 'owner';

    const orgBadge = document.getElementById('org-name-badge');
    if (orgBadge) orgBadge.textContent = activeOrg.name;
    const monoEl = document.getElementById('company-monogram');
    if (monoEl && activeOrg.name) monoEl.textContent = activeOrg.name.trim().charAt(0).toUpperCase();
    const orgIdPill = document.getElementById('org-id-pill');
    if (orgIdPill) orgIdPill.textContent = `ID #${activeOrg.id}`;
    const orgPanPill = document.getElementById('org-pan-pill');
    if (orgPanPill) orgPanPill.textContent = `PAN ${activeOrg.pan}`;
    document.getElementById('role-pill').textContent = state.role.toUpperCase();
    document.getElementById('user-name-label').textContent = state.user.name;
    const avatarEl = document.getElementById('user-avatar');
    if (avatarEl && state.user.name) {
      avatarEl.textContent = state.user.name.trim().charAt(0).toUpperCase();
    }
    showAppShell();
    resetInactivityTimer();
    return true;
  } catch {
    showAuthScreen();
    return false;
  }
}

function openModal(title, html) {
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = html;
  document.getElementById('modal-backdrop').classList.remove('hidden');
}

function closeModal() {
  document.getElementById('modal-backdrop').classList.add('hidden');
}

function statusBadge(status) {
  if (status === 'approved') return '<span class="badge badge-ok">Approved</span>';
  if (status === 'void') return '<span class="badge badge-err">Void</span>';
  return '<span class="badge badge-draft">Draft</span>';
}

function cbmsBadge(cbmsState) {
  if (!cbmsState) return '<span class="badge badge-draft">Not Required</span>';
  if (cbmsState === 'SYNCED') return '<span class="badge badge-ok">Synced</span>';
  if (cbmsState === 'FIX_LOGIN') return '<span class="badge badge-err">Fix Login</span>';
  if (cbmsState === 'NEEDS_REVIEW') return '<span class="badge badge-warn">Needs Review</span>';
  return `<span class="badge badge-info">${cbmsState}</span>`;
}

async function refreshGlobalBanner() {
  try {
    const dash = await api('/v1/dashboard');
    const unsynced = dash.unsyncedJobs || [];
    const banner = document.getElementById('global-cbms-banner');
    const navBadge = document.getElementById('nav-cbms-badge');
    if (unsynced.length > 0) {
      banner.classList.remove('hidden');
      document.getElementById('global-cbms-msg').textContent =
        `${unsynced.length} bill(s) need IRD CBMS attention (${unsynced.map((u) => u.number).join(', ')}).`;
      navBadge.textContent = String(unsynced.length);
      navBadge.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
      navBadge.classList.add('hidden');
    }
  } catch {
    // ignore
  }
}

async function renderView() {
  const container = document.getElementById('view-container');
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === state.view);
  });
  await refreshGlobalBanner();

  if (state.view === 'dashboard') return renderDashboard(container);
  if (state.view === 'sales') return renderSales(container);
  if (state.view === 'purchase') return renderPurchase(container);
  if (state.view === 'pos') return renderPOS(container);
  if (state.view === 'accounting') return renderAccounting(container);
  if (state.view === 'banking') return renderBanking(container);
  if (state.view === 'inventory') return renderInventory(container);
  if (state.view === 'reports') return renderReports(container);
  if (state.view === 'ebilling') return renderEbilling(container);
  if (state.view === 'hisabai') return renderHisabAI(container);
  if (state.view === 'crm') return renderCRM(container);
}

/* ==================== 1. DASHBOARD ==================== */
async function renderDashboard(el) {
  const d = await api('/v1/dashboard');
  const salesNum = Number(d.kpis.sales || 0);
  const profitNum = Number(d.kpis.profit || 0);
  const marginPct = salesNum > 0 ? Math.max(0, Math.min(100, Math.round((profitNum / salesNum) * 100))) : 0;

  el.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">${d.organization.name}</h1>
        <div class="page-subtitle">
          ${fmtDate(d.todayAd, d.todayBs.formatted)} (${d.todayBs.monthName}) &middot;
          ${d.organization.business_type} &middot; ${d.organization.plan} Plan &middot; PAN ${fmtNum(d.organization.pan)}
        </div>
      </div>
      <div class="header-actions">
        <button class="btn btn-primary" onclick="openNewDocModal('invoice')">${t('btn_new_invoice')}</button>
        <button class="btn btn-outline" onclick="openNewDocModal('bill')">${t('btn_new_bill')}</button>
        <button class="btn btn-outline" onclick="openPaymentModal('customer')">${t('btn_receive_pay')}</button>
      </div>
    </div>

    <div class="grid-kpis">
      <div class="kpi-card">
        <div class="kpi-label">${t('kpi_cash')}</div>
        <div class="kpi-value">${fmtMoney(d.kpis.cashBank)}</div>
        <div class="kpi-hint">${t('kpi_cash_hint')}</div>
      </div>
      <div class="kpi-card accent-azure">
        <div class="kpi-label">${t('kpi_rec')}</div>
        <div class="kpi-value">${fmtMoney(d.kpis.receivable)}</div>
        <div class="kpi-hint">${t('kpi_rec_hint')}</div>
      </div>
      <div class="kpi-card accent-navy">
        <div class="kpi-label">${t('kpi_pay')}</div>
        <div class="kpi-value">${fmtMoney(d.kpis.payable)}</div>
        <div class="kpi-hint">${t('kpi_pay_hint')}</div>
      </div>
      <div class="kpi-card accent-green">
        <div class="kpi-label">${t('kpi_sales')}</div>
        <div class="kpi-value">${fmtMoney(d.kpis.sales)}</div>
        <div class="kpi-hint">${t('kpi_sales_hint')}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${t('kpi_vat')} (${fmtNum(d.todayBs.bsMonth)})</div>
        <div class="kpi-value">${fmtMoney(d.kpis.vatPayable)}</div>
        <div class="kpi-hint">${t('kpi_vat_hint')}</div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h3 class="card-title">${t('insights_title')}</h3>
        <span class="pill pill-royal">Net Margin: ${fmtNum(marginPct)}%</span>
      </div>
      <div class="grid-kpis" style="margin-bottom:8px;">
        <div>
          <div class="kpi-label">Revenue (Income)</div>
          <div style="font-size:17px;font-weight:700;color:var(--navy);">${fmtMoney(d.kpis.sales)}</div>
        </div>
        <div>
          <div class="kpi-label">Net Profit</div>
          <div style="font-size:17px;font-weight:700;color:var(--success);">${fmtMoney(d.kpis.profit)}</div>
        </div>
        <div>
          <div class="kpi-label">Cash &amp; Bank Liquidity</div>
          <div style="font-size:17px;font-weight:700;color:var(--royal);">${fmtMoney(d.kpis.cashBank)}</div>
        </div>
      </div>
      <div class="insight-bar-wrap"><div class="insight-bar-fill" style="width:${marginPct}%;"></div></div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">${t('checklist_title')}</h3>
          <span class="pill pill-royal">Due ${fmtNum(d.monthEndAlerts.filingDueDay)}th of next BS month</span>
        </div>
        <table>
          <tr>
            <td>Unsynced / Failed IRD CBMS Bills</td>
            <td class="num"><strong>${fmtNum(d.monthEndAlerts.unsyncedBills)}</strong></td>
            <td class="num"><button class="btn btn-sm btn-outline" onclick="switchView('ebilling')">Fix Now</button></td>
          </tr>
          <tr>
            <td>Unmatched Bank Statement Lines</td>
            <td class="num"><strong>${fmtNum(d.monthEndAlerts.unmatchedBankLines)}</strong></td>
            <td class="num"><button class="btn btn-sm btn-outline" onclick="switchView('banking')">Reconcile</button></td>
          </tr>
          <tr>
            <td>Contacts Missing 9-digit PAN</td>
            <td class="num"><strong>${fmtNum(d.monthEndAlerts.missingPans)}</strong></td>
            <td class="num"><button class="btn btn-sm btn-outline" onclick="switchView('sales')">Review</button></td>
          </tr>
        </table>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">${t('recent_title')}</h3>
          <button class="btn btn-sm btn-outline" onclick="switchView('sales')">View All</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Number</th><th>Type</th><th>Date</th><th class="num">Total</th><th>Status</th><th>CBMS</th></tr></thead>
            <tbody>
              ${d.recentDocs.map((doc) => `
                <tr>
                  <td><strong>${doc.number || 'DRAFT-' + doc.id}</strong></td>
                  <td>${doc.type}</td>
                  <td>${fmtDate(doc.doc_date, doc.bs_date)}</td>
                  <td class="num">${fmtMoney(doc.total_paisa)}</td>
                  <td>${statusBadge(doc.status)}</td>
                  <td>${cbmsBadge(doc.cbms_state)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

/* ==================== 2. SALES & INVOICES ==================== */
async function renderSales(el) {
  const [{ documents }, { contacts }] = await Promise.all([
    api('/v1/documents'),
    api('/v1/contacts'),
  ]);
  const salesDocs = documents.filter((d) => ['invoice', 'credit_note', 'receipt', 'pos_sale'].includes(d.type));
  el.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Sales &amp; Invoicing</h1>
        <div class="page-subtitle">Issue VAT invoices, manage credit notes, and record customer payments</div>
      </div>
      <div class="header-actions">
        <button class="btn btn-primary" onclick="openNewDocModal('invoice')">+ New Invoice</button>
        <button class="btn btn-outline" onclick="openPaymentModal('customer')">+ Receive Payment</button>
        <button class="btn btn-outline" onclick="openNewContactModal('customer')">+ Add Customer</button>
      </div>
    </div>

    <div class="card">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Number</th><th>Type</th><th>Customer</th><th>Date</th>
              <th class="num">Taxable</th><th class="num">VAT (13%)</th><th class="num">Total</th>
              <th class="num">Paid</th><th>Status</th><th>CBMS</th><th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${salesDocs.map((d) => `
              <tr>
                <td><strong>${d.number || 'DRAFT #' + d.id}</strong></td>
                <td>${d.type}</td>
                <td>${d.contact_name || 'Walk-in'}</td>
                <td>${fmtDate(d.doc_date, d.bs_date)}</td>
                <td class="num">${fmtMoney(d.taxable_paisa)}</td>
                <td class="num">${fmtMoney(d.vat_paisa)}</td>
                <td class="num"><strong>${fmtMoney(d.total_paisa)}</strong></td>
                <td class="num">${fmtMoney(d.paid_paisa)}</td>
                <td>${statusBadge(d.status)}</td>
                <td>${cbmsBadge(d.cbms_state)}</td>
                <td style="white-space:nowrap;">
                  <button class="btn btn-sm btn-outline" onclick="viewDocDetail(${d.id})">View</button>
                  ${d.status === 'draft' ? `<button class="btn btn-sm btn-success" onclick="approveDoc(${d.id})">Approve</button>` : ''}
                  ${d.status === 'approved' && d.type === 'invoice' ? `<button class="btn btn-sm btn-outline" onclick="issueCreditNote(${d.id})">Credit Note</button>` : ''}
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><h3 class="card-title">Customers &amp; Contacts (${contacts.length})</h3></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>Kind</th><th>PAN</th><th>VAT Registered</th><th>Phone</th><th>Address</th></tr></thead>
          <tbody>
            ${contacts.map((c) => `
              <tr>
                <td><strong>${c.name}</strong></td>
                <td>${c.kind}</td>
                <td>${c.pan ? fmtNum(c.pan) : '<span class="badge badge-warn">Missing</span>'}</td>
                <td>${c.vat_registered ? 'Yes (1.5% TDS)' : 'No (15% TDS)'}</td>
                <td>${c.phone || '-'}</td>
                <td>${c.address || '-'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

/* ==================== 3. PURCHASE & TDS ==================== */
async function renderPurchase(el) {
  const { documents } = await api('/v1/documents');
  const purDocs = documents.filter((d) => ['bill', 'expense', 'debit_note', 'payment'].includes(d.type));
  el.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Purchases &amp; TDS</h1>
        <div class="page-subtitle">Record supplier bills, expenses, and automatic TDS withholding</div>
      </div>
      <div class="header-actions">
        <button class="btn btn-primary" onclick="openNewDocModal('bill')">+ New Supplier Bill</button>
        <button class="btn btn-outline" onclick="openPaymentModal('supplier')">+ Pay Supplier (TDS)</button>
        <button class="btn btn-outline" onclick="openNewContactModal('supplier')">+ Add Supplier</button>
      </div>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>Number</th><th>Type</th><th>Supplier</th><th>Date</th><th class="num">Total</th><th class="num">TDS Withheld</th><th>Status</th><th>Actions</th></tr>
          </thead>
          <tbody>
            ${purDocs.map((d) => `
              <tr>
                <td><strong>${d.number || 'DRAFT #' + d.id}</strong></td>
                <td>${d.type}</td>
                <td>${d.contact_name || '-'}</td>
                <td>${fmtDate(d.doc_date, d.bs_date)}</td>
                <td class="num">${fmtMoney(d.total_paisa)}</td>
                <td class="num">${fmtMoney(d.tds_paisa)}</td>
                <td>${statusBadge(d.status)}</td>
                <td>
                  <button class="btn btn-sm btn-outline" onclick="viewDocDetail(${d.id})">View</button>
                  ${d.status === 'draft' ? `<button class="btn btn-sm btn-success" onclick="approveDoc(${d.id})">Approve</button>` : ''}
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

/* ==================== 4. POINT OF SALE (POS) ==================== */
async function renderPOS(el) {
  const { products } = await api('/v1/products');
  const cartTotal = state.posCart.reduce((s, item) => s + item.qty * (item.sale_rate_paisa / 100) * (item.taxable ? 1.13 : 1), 0);

  el.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Point of Sale</h1>
        <div class="page-subtitle">Fast retail &amp; restaurant checkout with automatic ledger, stock, and IRD CBMS posting</div>
      </div>
      <span class="pill pill-royal">Live Inventory &amp; CBMS Connected</span>
    </div>
    <div class="pos-layout">
      <div class="card">
        <div class="card-header"><h3 class="card-title">Tap Item to Add</h3></div>
        <div class="pos-products">
          ${products.map((p) => `
            <button class="pos-tile" onclick="addToPosCart(${p.id})">
              <div class="pos-tile-name">${p.name}</div>
              <div class="pos-tile-price">${fmtMoney(p.sale_rate_paisa)}</div>
              <div class="pos-tile-stock">${p.kind === 'goods' ? `Stock: ${fmtNum(p.on_hand)} ${p.unit}` : 'Service'} · ${p.taxable ? '13% VAT' : 'Exempt'}</div>
            </button>
          `).join('')}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Current Bill</h3>
          <button class="btn btn-sm btn-outline" onclick="state.posCart=[];renderPOS(document.getElementById('view-container'))">Clear</button>
        </div>
        ${state.posCart.length === 0 ? '<p style="color:var(--text-muted);">No items added yet.</p>' : `
          <table>
            <thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Rate</th><th></th></tr></thead>
            <tbody>
              ${state.posCart.map((c, idx) => `
                <tr>
                  <td>${c.name}</td>
                  <td class="num">${fmtNum(c.qty)}</td>
                  <td class="num">${fmtMoney(c.sale_rate_paisa)}</td>
                  <td class="num"><button class="btn btn-sm btn-outline" onclick="state.posCart.splice(${idx},1);renderPOS(document.getElementById('view-container'))">×</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
          <div style="margin-top:14px;padding-top:12px;border-top:2px solid var(--border);display:flex;justify-content:space-between;align-items:center;">
            <strong>Estimated Total (incl. VAT):</strong>
            <strong style="font-size:18px;color:var(--royal);">${fmtMoney(Math.round(cartTotal * 100))}</strong>
          </div>
          <button class="btn btn-primary" style="width:100%;margin-top:12px;" onclick="checkoutPOS()">Complete &amp; Approve POS Sale</button>
        `}
      </div>
    </div>
  `;
  window._posProducts = products;
}

window.addToPosCart = (prodId) => {
  const p = (window._posProducts || []).find((x) => x.id === prodId);
  if (!p) return;
  const existing = state.posCart.find((c) => c.id === prodId);
  if (existing) existing.qty += 1;
  else state.posCart.push({ ...p, qty: 1 });
  renderPOS(document.getElementById('view-container'));
};

window.checkoutPOS = async () => {
  try {
    const res = await api('/v1/documents', {
      method: 'POST',
      body: JSON.stringify({
        type: 'pos_sale',
        docDate: '2026-12-28',
        approveNow: true,
        lines: state.posCart.map((c) => ({
          productId: c.id,
          description: c.name,
          qty: c.qty,
          rate: (c.sale_rate_paisa / 100).toFixed(2),
          taxable: Boolean(c.taxable),
        })),
      }),
    });
    state.posCart = [];
    toast(`POS Sale ${res.document.number} approved & queued for CBMS!`, 'success');
    renderView();
  } catch (e) {
    toast(e.message, 'error');
  }
};

/* ==================== 5. ACCOUNTING & LEDGER ==================== */
async function renderAccounting(el) {
  const [{ accounts }, tb, { logs }] = await Promise.all([
    api('/v1/accounts'),
    api('/v1/reports/trial-balance'),
    api('/v1/audit-logs'),
  ]);
  el.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Accounting, Trial Balance &amp; Audit Log</h1>
      <button class="btn btn-primary" onclick="openJournalModal()">+ New Journal Voucher</button>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Trial Balance</h3>
          <span class="badge ${tb.balanced ? 'badge-ok' : 'badge-err'}">${tb.balanced ? 'BALANCED (Dr = Cr)' : 'OUT OF BALANCE'}</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Code</th><th>Account</th><th>Type</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
            <tbody>
              ${tb.accounts.map((a) => `
                <tr>
                  <td>${a.code}</td>
                  <td>${a.name}</td>
                  <td>${a.type}</td>
                  <td class="num">${a.debit !== '0.00' ? fmtMoney(a.debit) : '-'}</td>
                  <td class="num">${a.credit !== '0.00' ? fmtMoney(a.credit) : '-'}</td>
                </tr>
              `).join('')}
              <tr style="background:#f1f5f9;font-weight:700;">
                <td colspan="3">TOTAL</td>
                <td class="num">${fmtMoney(tb.totalDebit)}</td>
                <td class="num">${fmtMoney(tb.totalCredit)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Immutable Audit Log</h3><span class="pill pill-outline">Append-Only</span></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Time</th><th>User</th><th>Action</th><th>Details</th></tr></thead>
            <tbody>
              ${logs.map((l) => `
                <tr>
                  <td style="white-space:nowrap;font-size:11.5px;">${l.created_at}</td>
                  <td>${l.user_name || 'System'}</td>
                  <td><span class="pill pill-royal">${l.action}</span></td>
                  <td>${l.details}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
  window._accountsList = accounts;
}

/* ==================== 6. BANKING & RECONCILIATION ==================== */
async function renderBanking(el) {
  const data = await api('/v1/banking');
  el.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Banking &amp; Smart Reconciliation</h1>
      <div style="display:flex;gap:8px;">
        <button class="btn btn-primary" onclick="autoReconcileBank()">Auto-Match Clear Entries</button>
        <button class="btn btn-outline" onclick="openImportBankModal()">+ Import Statement (Auto Date)</button>
      </div>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Bank</th><th>Reference</th><th>Description</th><th class="num">Amount</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            ${data.bankLines.map((b) => {
              const sug = data.suggestions.review.find((r) => r.bankId === b.id);
              const sugMatch = data.suggestions.matched.find((m) => m.bankId === b.id);
              return `
                <tr>
                  <td>${fmtNum(b.tx_date)}</td>
                  <td>${b.bank_name}</td>
                  <td><strong>${b.reference}</strong></td>
                  <td>${b.description}</td>
                  <td class="num">${fmtMoney(b.amount_paisa)}</td>
                  <td>${b.status === 'matched' ? '<span class="badge badge-ok">MATCHED</span>' : '<span class="badge badge-warn">UNMATCHED</span>'}</td>
                  <td>
                    ${b.status === 'matched' ? `Doc #${b.matched_doc_id}` :
                      sugMatch ? `<span style="color:var(--success);font-weight:600;">Ready (Score ${sugMatch.score})</span>` :
                      `<select onchange="manualMatchBank(${b.id}, this.value)">
                        <option value="">Select book entry...</option>
                        ${data.bookDocs.map((d) => `<option value="${d.id}">${d.number} (${fmtMoney(d.total_paisa)})</option>`).join('')}
                      </select>`}
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

window.autoReconcileBank = async () => {
  const res = await api('/v1/banking/reconcile', { method: 'POST', body: JSON.stringify({ autoApply: true }) });
  toast(`Auto-matched ${res.matchedCount} line(s); ${res.reviewCount} left for human review.`, 'success');
  renderView();
};

window.manualMatchBank = async (bankLineId, docId) => {
  if (!docId) return;
  await api('/v1/banking/reconcile', { method: 'POST', body: JSON.stringify({ bankLineId, docId: Number(docId) }) });
  toast('Bank line reconciled!', 'success');
  renderView();
};

/* ==================== 7. INVENTORY (FIFO / WEIGHTED AVG) ==================== */
async function renderInventory(el) {
  const { products, layers, movements } = await api('/v1/products');
  el.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Inventory &amp; Stock Valuation (FIFO / Weighted Average)</h1>
      <button class="btn btn-primary" onclick="openNewProductModal()">+ Add Product / Service</button>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>SKU</th><th>Name</th><th>Kind</th><th>Valuation</th><th class="num">On Hand</th><th class="num">Sale Rate</th><th class="num">Stock Value</th></tr></thead>
          <tbody>
            ${products.map((p) => `
              <tr>
                <td><strong>${p.sku}</strong></td>
                <td>${p.name}</td>
                <td>${p.kind}</td>
                <td><span class="pill pill-royal">${p.valuation_method}</span></td>
                <td class="num">${fmtNum(p.on_hand)} ${p.unit}</td>
                <td class="num">${fmtMoney(p.sale_rate_paisa)}</td>
                <td class="num"><strong>${fmtMoney(p.stock_value_paisa)}</strong></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header"><h3 class="card-title">Active FIFO Cost Layers</h3></div>
        <table>
          <thead><tr><th>Product ID</th><th>Warehouse</th><th class="num">Remaining Qty</th><th class="num">Unit Cost</th></tr></thead>
          <tbody>
            ${layers.map((l) => `<tr><td>#${l.product_id}</td><td>${l.warehouse}</td><td class="num">${fmtNum(l.qty)}</td><td class="num">${fmtMoney(l.unit_cost_paisa)}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div class="card">
        <div class="card-header"><h3 class="card-title">Recent Stock Movements</h3></div>
        <table>
          <thead><tr><th>Document</th><th>Product</th><th class="num">Qty Delta</th><th class="num">COGS / Cost</th></tr></thead>
          <tbody>
            ${movements.map((m) => `<tr><td>${m.doc_number}</td><td>${m.product_name}</td><td class="num">${fmtNum(m.qty_delta)}</td><td class="num">${fmtMoney(m.cost_paisa)}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

/* ==================== 8. TAX & REPORTS ==================== */
async function renderReports(el) {
  const [vat, ageing, annex, audit] = await Promise.all([
    api('/v1/reports/vat-summary?month=2083-09'),
    api('/v1/reports/ageing'),
    api('/v1/reports/annex13'),
    api('/v1/audit-logs'),
  ]);
  el.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Tax &amp; Financial Reports (VAT, TDS, Annex 13, Ageing)</h1>
    </div>

    <div class="card">
      <div class="card-header">
        <h3 class="card-title">Monthly VAT Summary — BS Month ${fmtNum(vat.bsMonth)}</h3>
        ${vat.unsyncedCount > 0 ? `<span class="badge badge-warn">⚠ ${vat.unsyncedCount} bill(s) unsynced with IRD</span>` : '<span class="badge badge-ok">All bills synced</span>'}
      </div>
      <div class="grid-kpis">
        <div class="kpi-card"><div class="kpi-label">Output VAT (Sales)</div><div class="kpi-value">${fmtMoney(vat.outputVat)}</div></div>
        <div class="kpi-card accent-azure"><div class="kpi-label">Input VAT (Purchases)</div><div class="kpi-value">${fmtMoney(vat.inputVat)}</div></div>
        <div class="kpi-card accent-green"><div class="kpi-label">Net VAT Payable</div><div class="kpi-value">${fmtMoney(vat.payable)}</div></div>
        <div class="kpi-card accent-navy"><div class="kpi-label">Credit Carried Forward</div><div class="kpi-value">${fmtMoney(vat.carryForward)}</div></div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header"><h3 class="card-title">Receivable Ageing</h3></div>
        <table>
          <thead><tr><th>Bucket</th><th class="num">Amount</th></tr></thead>
          <tbody>
            ${Object.entries(ageing.buckets).map(([k, v]) => `<tr><td>${k}</td><td class="num">${fmtMoney(v)}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div class="card">
        <div class="card-header"><h3 class="card-title">Annex 13 (Party-wise Summary)</h3></div>
        <table>
          <thead><tr><th>Party</th><th>PAN</th><th>Type</th><th class="num">Net Amount</th><th class="num">VAT</th></tr></thead>
          <tbody>
            ${annex.annex13.map((r) => `<tr><td>${r.name}</td><td>${fmtNum(r.pan || '-')}</td><td>${r.type}</td><td class="num">${fmtMoney(r.amount_paisa)}</td><td class="num">${fmtMoney(r.vat_paisa)}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><h3 class="card-title">Dated Tax Settings (Never Hardcoded)</h3></div>
      <table>
        <thead><tr><th>Effective From</th><th>Key</th><th>Value</th><th>Description</th></tr></thead>
        <tbody>
          ${audit.settings.map((s) => `<tr><td>${s.effective_from}</td><td><code>${s.key}</code></td><td><strong>${s.value}</strong></td><td>${s.description}</td></tr>`).join('')}
        </tbody>
      </table>
    </div>
  `;
}

/* ==================== 9. E-BILLING (CBMS) ==================== */
async function renderEbilling(el) {
  const { jobs } = await api('/v1/cbms/jobs');
  el.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">IRD Central Billing Monitoring System (CBMS)</h1>
        <div class="page-subtitle">Monitor real-time tax submissions, resolve sync errors, and test IRD reply codes</div>
      </div>
      <span class="pill pill-royal">Automatic Queue &amp; Retry Active</span>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Bill #</th><th>Type</th><th>Customer</th><th>BS Date</th><th class="num">Total</th><th>State</th><th>Attempts</th><th>Message</th><th>Actions</th></tr></thead>
          <tbody>
            ${jobs.map((j) => `
              <tr>
                <td><strong>${j.number}</strong></td>
                <td>${j.type}</td>
                <td>${j.contact_name || '-'} (${j.contact_pan || 'No PAN'})</td>
                <td>${fmtNum(j.bs_date)}</td>
                <td class="num">${fmtMoney(j.total_paisa)}</td>
                <td>${cbmsBadge(j.state)}</td>
                <td class="num">${fmtNum(j.attempts)}</td>
                <td style="max-width:280px;font-size:12px;">${j.last_message}</td>
                <td style="white-space:nowrap;">
                  <button class="btn btn-sm btn-primary" onclick="syncCbmsJob(${j.id}, 200)">Re-sync (200 OK)</button>
                  <select onchange="if(this.value) syncCbmsJob(${j.id}, Number(this.value))" style="padding:4px;font-size:11.5px;">
                    <option value="">Simulate...</option>
                    <option value="100">100 (Bad Login)</option>
                    <option value="101">101 (Already/Missing)</option>
                    <option value="102">102 (PAN Mismatch)</option>
                    <option value="103">103 (Timeout Retry)</option>
                  </select>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

window.syncCbmsJob = async (jobId, code) => {
  const res = await api(`/v1/cbms/jobs/${jobId}/sync`, { method: 'POST', body: JSON.stringify({ simulateCode: code }) });
  toast(`CBMS reply ${code} -> State: ${res.job.state}`, res.job.state === 'SYNCED' ? 'success' : 'error');
  renderView();
};

/* ==================== 10. HisabAI BILL SCANNER ==================== */
async function renderHisabAI(el) {
  el.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">HisabAI — Smart Bill Reader (English &amp; Nepali)</h1>
      <span class="pill pill-royal">Always saves as Draft for human approval</span>
    </div>
    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Paste Bill Text or Load Sample</h3>
          <button class="btn btn-sm btn-outline" onclick="loadSampleBill()">Load Sample Bill</button>
        </div>
        <textarea id="ai-bill-text" rows="10" style="width:100%;" placeholder="Paste printed or OCR bill text..."></textarea>
        <button class="btn btn-primary" style="margin-top:10px;" onclick="runHisabAIScan()">Scan with HisabAI</button>
      </div>
      <div class="card" id="ai-scan-result">
        <div class="card-header"><h3 class="card-title">Extracted Draft Preview</h3></div>
        <p style="color:var(--text-muted);">Scan a bill on the left to extract supplier, PAN, date, and line items.</p>
      </div>
    </div>
  `;
}

window.loadSampleBill = () => {
  document.getElementById('ai-bill-text').value =
`Sagarmatha IT Services
PAN: 604567890
Bill No: SIT-882
Date: 2026-12-28
Cloud Server Hosting 2 x 4500
Support Retainer 1 x 3000`;
};

window.runHisabAIScan = async () => {
  const rawText = document.getElementById('ai-bill-text').value;
  const { scan } = await api('/v1/scans', { method: 'POST', body: JSON.stringify({ rawText, fileName: 'uploaded_bill.jpg' }) });
  const box = document.getElementById('ai-scan-result');
  box.innerHTML = `
    <div class="card-header"><h3 class="card-title">Extracted Draft Preview</h3><span class="badge badge-info">DRAFT ONLY</span></div>
    ${scan.duplicateWarning ? `<div class="badge badge-err" style="margin-bottom:8px;">⚠ ${scan.duplicateWarning}</div>` : ''}
    ${scan.flaggedFields.map((f) => `<div class="badge badge-warn" style="margin-bottom:6px;display:block;">⚠ ${f.field}: ${f.reason}</div>`).join('')}
    <p><strong>Supplier:</strong> ${scan.supplierName} (PAN: ${scan.pan || 'Not detected'})<br/>
       <strong>Date:</strong> ${fmtDate(scan.docDate, scan.bsDate)}</p>
    <table>
      <thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Confidence</th></tr></thead>
      <tbody>
        ${scan.lines.map((l) => `<tr><td>${l.description}</td><td class="num">${l.qty}</td><td class="num">${l.rate}</td><td class="num">${Math.round(l.confidence * 100)}%</td></tr>`).join('')}
      </tbody>
    </table>
    <button class="btn btn-success" style="margin-top:12px;" onclick='saveScannedDraft(${JSON.stringify(scan)})'>Save as Draft Bill</button>
  `;
};

window.saveScannedDraft = async (scan) => {
  await api('/v1/documents', {
    method: 'POST',
    body: JSON.stringify({
      type: 'bill',
      docDate: scan.docDate,
      contactId: scan.supplierId,
      notes: `HisabAI scan (${scan.billNo})`,
      lines: scan.lines,
    }),
  });
  toast('Saved scanned bill as Draft! Review and approve in Purchase.', 'success');
  switchView('purchase');
};

/* ==================== 11. CRM & WORKFLOW ==================== */
async function renderCRM(el) {
  const { deals, tasks } = await api('/v1/crm');
  el.innerHTML = `
    <div class="page-header"><h1 class="page-title">CRM Deals &amp; Accounting Workflow</h1></div>
    <div class="grid-2">
      <div class="card">
        <div class="card-header"><h3 class="card-title">Sales Pipeline</h3></div>
        <table>
          <thead><tr><th>Deal</th><th>Customer</th><th>Stage</th><th class="num">Value</th></tr></thead>
          <tbody>
            ${deals.map((d) => `<tr><td><strong>${d.title}</strong></td><td>${d.contact_name || '-'}</td><td><span class="pill pill-royal">${d.stage}</span></td><td class="num">${fmtMoney(d.value_paisa)}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div class="card">
        <div class="card-header"><h3 class="card-title">Month-End Workflow Tasks</h3></div>
        <table>
          <thead><tr><th>Task</th><th>Assignee</th><th>Status</th><th>Due</th></tr></thead>
          <tbody>
            ${tasks.map((t) => `<tr><td>${t.title}</td><td>${t.assignee}</td><td><span class="badge badge-info">${t.status}</span></td><td>${t.due_date}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

/* ==================== MODALS & ACTIONS ==================== */
window.switchView = (view) => {
  state.view = view;
  renderView();
};

window.approveDoc = async (id) => {
  try {
    const res = await api(`/v1/documents/${id}/approve`, { method: 'POST', body: '{}' });
    toast(`Approved ${res.document.number}! Ledger posted.`, 'success');
    renderView();
  } catch (e) {
    toast(e.message, 'error');
  }
};

window.issueCreditNote = async (id) => {
  try {
    const res = await api(`/v1/invoices/${id}/credit-notes`, { method: 'POST', body: JSON.stringify({ reason: 'Customer return' }) });
    toast(`Issued Credit Note ${res.creditNote.number}`, 'success');
    renderView();
  } catch (e) {
    toast(e.message, 'error');
  }
};

window.viewDocDetail = async (id) => {
  const { document: d, lines, ledger, ledgerPreview } = await api(`/v1/documents/${id}`);
  const entries = ledger.length > 0 ? ledger : (ledgerPreview || []);
  openModal(`${d.number || 'DRAFT #' + d.id} (${d.type.toUpperCase()})`, `
    <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--border);padding-bottom:12px;margin-bottom:14px;">
      <div>
        <div style="font-weight:700;font-size:15px;color:var(--navy);">Digital Tax Document</div>
        <div style="font-size:12.5px;color:var(--text-muted);">Party: <strong>${d.contact_name || 'Walk-in'}</strong> &middot; Date: <strong>${fmtDate(d.doc_date, d.bs_date)}</strong> &middot; ${statusBadge(d.status)}</div>
      </div>
      <button class="btn btn-sm btn-outline" onclick="window.print()">Print / Save PDF</button>
    </div>
    <table>
      <thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Net</th></tr></thead>
      <tbody>
        ${lines.map((l) => `<tr><td>${l.description}</td><td class="num">${l.qty}</td><td class="num">${fmtMoney(l.rate_paisa)}</td><td class="num">${fmtMoney(l.line_net_paisa)}</td></tr>`).join('')}
      </tbody>
    </table>
    <div style="text-align:right;margin-top:10px;font-size:13px;">
      Taxable: <strong>${fmtMoney(d.taxable_paisa)}</strong> &middot; VAT (13%): <strong>${fmtMoney(d.vat_paisa)}</strong> &middot; Total: <strong style="color:var(--royal);font-size:15px;">${fmtMoney(d.total_paisa)}</strong>
    </div>
    <h4 style="margin-top:16px;color:var(--navy);">${ledger.length > 0 ? 'Posted Double-Entry Ledger' : 'Plain-Language Ledger Preview (Before Approval)'}</h4>
    <table>
      <thead><tr><th>Account</th><th class="num">Debit</th><th class="num">Credit</th><th>Note</th></tr></thead>
      <tbody>
        ${entries.map((e) => `<tr><td>${e.account_name || e.accountName}</td><td class="num">${fmtMoney(e.debit_paisa ?? e.debit)}</td><td class="num">${fmtMoney(e.credit_paisa ?? e.credit)}</td><td>${e.narration}</td></tr>`).join('')}
      </tbody>
    </table>
    ${d.status === 'approved' ? `<button class="btn btn-danger btn-sm" style="margin-top:12px;" onclick="voidDoc(${d.id})">Void Document (Posts Reversal)</button>` : ''}
  `);
};

window.voidDoc = async (id) => {
  await api(`/v1/documents/${id}/void`, { method: 'POST', body: JSON.stringify({ reason: 'Voided via UI' }) });
  closeModal();
  toast('Document voided and reversing ledger entries posted.', 'success');
  renderView();
};

window.openNewDocModal = async (type = 'invoice') => {
  const [{ contacts }, { products }] = await Promise.all([api('/v1/contacts'), api('/v1/products')]);
  const prodOpts = products.map((p) => `<option value="${p.id}" data-rate="${(p.sale_rate_paisa / 100).toFixed(2)}" data-tax="${p.taxable}">${p.name} (${fmtMoney(p.sale_rate_paisa)})</option>`).join('');
  openModal(`New ${type === 'bill' ? 'Supplier Bill' : 'Sales Invoice'}`, `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
      <span class="pill pill-royal">Short Form Mode (UX #2)</span>
      <button class="btn btn-sm btn-outline" onclick="document.getElementById('extra-fields').classList.toggle('hidden')">Toggle "More" Fields</button>
    </div>
    <div class="form-grid">
      <div class="form-field">
        <label>${type === 'bill' ? 'Supplier' : 'Customer'}</label>
        <select id="nd-contact">${contacts.map((c) => `<option value="${c.id}">${c.name} (${c.pan || 'No PAN'})</option>`).join('')}</select>
      </div>
      <div class="form-field"><label>Date (AD)</label><input id="nd-date" type="date" value="2026-12-28" /></div>
      <div class="form-field"><label>Product / Item</label><select id="nd-prod" onchange="const o=this.selectedOptions[0];document.getElementById('nd-rate').value=o.dataset.rate;">${prodOpts}</select></div>
      <div class="form-field"><label>Qty</label><input id="nd-qty" type="number" value="1" min="1" /></div>
      <div class="form-field"><label>Rate (NPR)</label><input id="nd-rate" type="number" step="0.01" value="${products[0] ? (products[0].sale_rate_paisa / 100).toFixed(2) : '1000.00'}" /></div>
    </div>
    <div id="extra-fields" class="form-grid hidden">
      <div class="form-field"><label>Bill Discount (NPR)</label><input id="nd-disc" type="number" step="0.01" value="0" /></div>
      <div class="form-field"><label>Notes / Reference</label><input id="nd-notes" type="text" placeholder="Optional..." /></div>
    </div>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px;">
      <button class="btn btn-outline" onclick="submitNewDoc('${type}', false)">Save as Draft</button>
      <button class="btn btn-primary" onclick="submitNewDoc('${type}', true)">Approve &amp; Post</button>
    </div>
  `);
};

window.submitNewDoc = async (type, approveNow) => {
  try {
    const prodSel = document.getElementById('nd-prod');
    const opt = prodSel.selectedOptions[0];
    const res = await api('/v1/documents', {
      method: 'POST',
      body: JSON.stringify({
        type,
        contactId: Number(document.getElementById('nd-contact').value),
        docDate: document.getElementById('nd-date').value,
        billDiscount: document.getElementById('nd-disc')?.value || '0',
        notes: document.getElementById('nd-notes')?.value || '',
        approveNow,
        lines: [{
          productId: Number(prodSel.value),
          description: opt.textContent,
          qty: Number(document.getElementById('nd-qty').value),
          rate: document.getElementById('nd-rate').value,
          taxable: opt.dataset.tax === '1',
        }],
      }),
    });
    closeModal();
    toast(`${approveNow ? 'Approved' : 'Saved Draft'} ${res.document.number || '#' + res.document.id}`, 'success');
    renderView();
  } catch (e) {
    toast(e.message, 'error');
  }
};

window.openPaymentModal = async (direction) => {
  const { contacts } = await api('/v1/contacts');
  openModal(direction === 'supplier' ? 'Pay Supplier (with TDS)' : 'Receive Customer Payment', `
    <div class="form-grid">
      <div class="form-field"><label>Party</label><select id="pay-contact">${contacts.map((c) => `<option value="${c.id}">${c.name}</option>`).join('')}</select></div>
      <div class="form-field"><label>Amount (NPR)</label><input id="pay-amt" type="number" step="0.01" value="5000" /></div>
      <div class="form-field"><label>Mode</label><select id="pay-mode"><option>Bank</option><option>Cash</option></select></div>
      ${direction === 'supplier' ? `
        <div class="form-field"><label>TDS Category</label>
          <select id="pay-tds">
            <option value="">No TDS</option>
            <option value="service_vat">Service Fee - VAT Registered (1.5%)</option>
            <option value="service_pan">Service Fee - PAN Only (15%)</option>
            <option value="contract">Contract (> Rs 50,000 in 10d: 1.5%)</option>
            <option value="rent_entity">Rent to Entity (10%)</option>
          </select>
        </div>
      ` : ''}
    </div>
    <button class="btn btn-primary" onclick="submitPayment('${direction}')">Post Payment</button>
  `);
};

window.submitPayment = async (direction) => {
  try {
    const res = await api('/v1/payments', {
      method: 'POST',
      body: JSON.stringify({
        direction,
        contactId: Number(document.getElementById('pay-contact').value),
        amount: document.getElementById('pay-amt').value,
        paymentMode: document.getElementById('pay-mode').value,
        tdsKind: document.getElementById('pay-tds')?.value || '',
      }),
    });
    closeModal();
    toast(`Payment ${res.payment.number} posted! TDS: Rs ${res.tdsWithheld}`, 'success');
    renderView();
  } catch (e) {
    toast(e.message, 'error');
  }
};

window.openNewContactModal = (kind) => {
  openModal('Add Contact', `
    <div class="form-grid">
      <div class="form-field"><label>Name</label><input id="nc-name" type="text" /></div>
      <div class="form-field"><label>9-Digit PAN</label><input id="nc-pan" type="text" maxlength="9" /></div>
      <div class="form-field"><label>VAT Registered</label><select id="nc-vat"><option value="1">Yes</option><option value="0">No</option></select></div>
      <div class="form-field"><label>Phone</label><input id="nc-phone" type="text" /></div>
    </div>
    <button class="btn btn-primary" onclick="submitNewContact('${kind}')">Save Contact</button>
  `);
};

window.submitNewContact = async (kind) => {
  try {
    await api('/v1/contacts', {
      method: 'POST',
      body: JSON.stringify({
        kind,
        name: document.getElementById('nc-name').value,
        pan: document.getElementById('nc-pan').value,
        vat_registered: document.getElementById('nc-vat').value === '1',
        phone: document.getElementById('nc-phone').value,
      }),
    });
    closeModal();
    toast('Contact saved!', 'success');
    renderView();
  } catch (e) {
    toast(e.message, 'error');
  }
};

window.openNewProductModal = () => {
  openModal('Add Product / Service', `
    <div class="form-grid">
      <div class="form-field"><label>SKU</label><input id="np-sku" type="text" value="SKU-${Math.floor(Math.random()*900+100)}" /></div>
      <div class="form-field"><label>Name</label><input id="np-name" type="text" /></div>
      <div class="form-field"><label>Valuation</label><select id="np-val"><option value="FIFO">FIFO</option><option value="AVG">Weighted Average</option></select></div>
      <div class="form-field"><label>Sale Rate</label><input id="np-sale" type="number" value="1000" /></div>
      <div class="form-field"><label>Cost Rate</label><input id="np-cost" type="number" value="700" /></div>
      <div class="form-field"><label>Opening Qty</label><input id="np-qty" type="number" value="10" /></div>
    </div>
    <button class="btn btn-primary" onclick="submitNewProduct()">Save Product</button>
  `);
};

window.submitNewProduct = async () => {
  try {
    await api('/v1/products', {
      method: 'POST',
      body: JSON.stringify({
        sku: document.getElementById('np-sku').value,
        name: document.getElementById('np-name').value,
        valuation_method: document.getElementById('np-val').value,
        sale_rate: document.getElementById('np-sale').value,
        purchase_rate: document.getElementById('np-cost').value,
        on_hand: Number(document.getElementById('np-qty').value),
      }),
    });
    closeModal();
    toast('Product added!', 'success');
    renderView();
  } catch (e) {
    toast(e.message, 'error');
  }
};

window.openJournalModal = () => {
  const opts = (window._accountsList || []).map((a) => `<option value="${a.id}">${a.code} - ${a.name}</option>`).join('');
  openModal('New Journal Voucher (Must Balance)', `
    <div class="form-grid">
      <div class="form-field"><label>Debit Account</label><select id="jv-dr-acc">${opts}</select></div>
      <div class="form-field"><label>Debit Amount</label><input id="jv-dr-amt" type="number" value="1000" /></div>
      <div class="form-field"><label>Credit Account</label><select id="jv-cr-acc">${opts}</select></div>
      <div class="form-field"><label>Credit Amount</label><input id="jv-cr-amt" type="number" value="1000" /></div>
    </div>
    <button class="btn btn-primary" onclick="submitJournal()">Approve &amp; Post Journal</button>
  `);
};

window.submitJournal = async () => {
  try {
    const res = await api('/v1/documents', {
      method: 'POST',
      body: JSON.stringify({
        type: 'journal',
        docDate: '2026-12-28',
        approveNow: true,
        lines: [
          { accountId: Number(document.getElementById('jv-dr-acc').value), debit: document.getElementById('jv-dr-amt').value, credit: '0' },
          { accountId: Number(document.getElementById('jv-cr-acc').value), debit: '0', credit: document.getElementById('jv-cr-amt').value },
        ],
      }),
    });
    closeModal();
    toast(`Journal ${res.document.number} posted!`, 'success');
    renderView();
  } catch (e) {
    toast(e.message, 'error');
  }
};

window.openImportBankModal = () => {
  openModal('Import Bank Statement (Auto-detects Date Format)', `
    <p style="font-size:12.5px;color:var(--text-muted);">Supports DD/MM/YYYY or YYYY-MM-DD automatically (UX #4).</p>
    <div class="form-grid">
      <div class="form-field"><label>Date</label><input id="ib-date" type="text" value="28/12/2026" /></div>
      <div class="form-field"><label>Amount</label><input id="ib-amt" type="number" value="16385" /></div>
      <div class="form-field"><label>Reference</label><input id="ib-ref" type="text" value="IPS INV-0003" /></div>
    </div>
    <button class="btn btn-primary" onclick="submitImportBank()">Import Line</button>
  `);
};

window.submitImportBank = async () => {
  await api('/v1/banking/import', {
    method: 'POST',
    body: JSON.stringify({
      rows: [{
        date: document.getElementById('ib-date').value,
        amount: document.getElementById('ib-amt').value,
        reference: document.getElementById('ib-ref').value,
        description: 'Imported statement line',
      }],
    }),
  });
  closeModal();
  toast('Bank line imported with auto-detected date!', 'success');
  renderView();
};

/* ==================== INIT & EVENTS ==================== */
document.addEventListener('DOMContentLoaded', async () => {
  const sidebarEl = document.getElementById('sidebar');
  const backdropEl = document.getElementById('sidebar-backdrop');
  function closeMobileSidebar() {
    if (sidebarEl) sidebarEl.classList.remove('open');
    if (backdropEl) backdropEl.classList.add('hidden');
  }
  const mobileMenuBtn = document.getElementById('btn-mobile-menu');
  if (mobileMenuBtn) {
    mobileMenuBtn.addEventListener('click', () => {
      sidebarEl.classList.toggle('open');
      backdropEl.classList.toggle('hidden', !sidebarEl.classList.contains('open'));
    });
  }
  if (backdropEl) backdropEl.addEventListener('click', closeMobileSidebar);

  document.getElementById('nav-menu').addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-item');
    if (btn) {
      closeMobileSidebar();
      switchView(btn.dataset.view);
    }
  });

  document.getElementById('btn-lang-en').addEventListener('click', () => {
    state.lang = 'en';
    localStorage.setItem('hisab_lang', 'en');
    applyLanguageToShell();
    renderView();
  });
  document.getElementById('btn-lang-ne').addEventListener('click', () => {
    state.lang = 'ne';
    localStorage.setItem('hisab_lang', 'ne');
    applyLanguageToShell();
    renderView();
  });

  document.getElementById('btn-cal-bs').addEventListener('click', () => {
    state.calMode = 'BS';
    document.getElementById('btn-cal-bs').classList.add('active');
    document.getElementById('btn-cal-ad').classList.remove('active');
    renderView();
  });
  document.getElementById('btn-cal-ad').addEventListener('click', () => {
    state.calMode = 'AD';
    document.getElementById('btn-cal-ad').classList.add('active');
    document.getElementById('btn-cal-bs').classList.remove('active');
    renderView();
  });
  document.getElementById('btn-devanagari').addEventListener('click', () => {
    state.devanagari = !state.devanagari;
    renderView();
  });
  document.getElementById('btn-quick-invoice').addEventListener('click', () => openNewDocModal('invoice'));
  document.getElementById('btn-banner-fix').addEventListener('click', () => switchView('ebilling'));
  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('modal-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });
  document.getElementById('btn-signout').addEventListener('click', () => {
    signOut();
  });
  document.getElementById('btn-sidebar-logout').addEventListener('click', () => {
    signOut();
  });

  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('login-error');
    errEl.classList.add('hidden');
    try {
      const res = await fetch('/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: document.getElementById('login-email').value.trim(),
          password: document.getElementById('login-password').value,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sign in failed');
      state.token = data.token;
      state.orgId = data.activeOrgId;
      localStorage.setItem('hisab_token', state.token);
      localStorage.setItem('hisab_org_id', String(state.orgId));
      document.getElementById('btn-theme-light').addEventListener('click', () => {
    state.theme = 'light';
    localStorage.setItem('hisab_theme', 'light');
    applyTheme();
  });
  document.getElementById('btn-theme-dark').addEventListener('click', () => {
    state.theme = 'dark';
    localStorage.setItem('hisab_theme', 'dark');
    applyTheme();
  });

  applyTheme();
  const ok = await loadSessionUser();
      if (ok) {
        applyLanguageToShell();
        renderView();
      }
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });

  document.getElementById('btn-theme-light').addEventListener('click', () => {
    state.theme = 'light';
    localStorage.setItem('hisab_theme', 'light');
    applyTheme();
  });
  document.getElementById('btn-theme-dark').addEventListener('click', () => {
    state.theme = 'dark';
    localStorage.setItem('hisab_theme', 'dark');
    applyTheme();
  });

  applyTheme();
  const ok = await loadSessionUser();
  if (ok) {
    applyLanguageToShell();
    renderView();
  }
});
