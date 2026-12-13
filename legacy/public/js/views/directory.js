// Accounts (clients, EPCs, consultants) and channel partners (PBA / PA / distributors).
import { api } from '../api.js';
import { h, mount, field, readForm, table, badge, fmtNum, fmtL, fmtMonth, toast, modal, confirmBox, debounce } from '../ui.js';
import { state, pageHead } from '../state.js';

const canEdit = (row) => state.isManager || row.owner_id === state.user.id;

function ownerField(row) {
  return state.isManager
    ? field({ name: 'owner_id', label: 'Owner', type: 'select', noBlank: true,
      options: row.owner_id && !state.meta.users.some((u) => u.id === row.owner_id)
        ? [[row.owner_id, row.owner_name], ...state.ownerOptions()] : state.ownerOptions(row.owner_id) }, row.owner_id || state.user.id)
    : null;
}

function editDialog({ title, endpoint, row, fields, onSaved }) {
  const isNew = !row.id;
  const readOnly = !isNew && !canEdit(row);
  const err = h('div');
  const form = h('form', {},
    h('div', { class: 'form-grid' }, fields.map((f) => field(f, row[f.name])), ownerField(row)),
    err,
    readOnly ? h('p', { class: 'muted' }, `Only ${row.owner_name} or a manager can edit this record.`) : h('div', { class: 'form-actions' },
      !isNew ? h('button', { type: 'button', class: 'danger', onclick: async () => {
        if (!(await confirmBox(`Delete “${row.name}”?`))) return;
        try { await api.del(`${endpoint}/${row.id}`); close(); toast('Deleted'); onSaved(); } catch (ex) { toast(ex.message, 'error'); }
      } }, 'Delete') : null,
      h('button', { type: 'submit', class: 'primary' }, isNew ? 'Create' : 'Save')));
  if (readOnly) for (const el of form.querySelectorAll('input, select, textarea')) el.disabled = true;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const data = readForm(form);
      const saved = isNew ? await api.post(endpoint, data) : await api.put(`${endpoint}/${row.id}`, data);
      close();
      toast(isNew ? 'Created' : 'Saved');
      onSaved(saved);
    } catch (ex) { mount(err, h('div', { class: 'error-box' }, ex.message)); }
  });
  const close = modal(title, form);
}

function searchable(rows, cols, { onRow, empty }) {
  const out = h('div');
  const input = h('input', { type: 'search', placeholder: 'Search…', 'aria-label': 'Search' });
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    const shown = q ? rows.filter((r) => Object.values(r).some((v) => String(v ?? '').toLowerCase().includes(q))) : rows;
    mount(out, table(cols, shown, { onRow, empty: q ? 'No matches.' : empty }));
  };
  input.addEventListener('input', debounce(draw, 150));
  draw();
  return h('div', {}, h('div', { class: 'filters' }, h('div', { class: 'field search' }, input)), out);
}

// ---------- accounts ----------
function accountFields() {
  const L = state.lists;
  return [
    { name: 'name', label: 'Client / account name', required: true },
    { name: 'account_type', label: 'Account type', type: 'select', options: L.accountTypes },
    { name: 'coverage', label: 'Account coverage', type: 'select', options: L.accountCoverage },
    { name: 'focused_sector', label: 'Focused sector', type: 'select', options: L.focusedSectors },
    { name: 'annual_turnover_cr', label: 'Annual turnover (crs)', type: 'number' },
    { name: 'city', label: 'City' },
    { name: 'state', label: 'State' },
    { name: 'ho_location', label: 'Head office location' },
    { name: 'ro_location', label: 'Regional office location' },
    { name: 'contracts_name', label: 'Contracts / tendering manager' },
    { name: 'contracts_phone', label: 'Contact no', type: 'tel' },
    { name: 'contracts_email', label: 'Email', type: 'email' },
    { name: 'purchase_name', label: 'Purchase manager' },
    { name: 'purchase_phone', label: 'Contact no', type: 'tel' },
    { name: 'purchase_email', label: 'Email', type: 'email' },
    { name: 'design_name', label: 'Design / quality manager' },
    { name: 'design_phone', label: 'Contact no', type: 'tel' },
    { name: 'design_email', label: 'Email', type: 'email' },
    { name: 'remarks', label: 'Remarks', type: 'textarea', wide: true },
  ];
}

const editAccount = (row, onSaved = () => state.rerender()) =>
  editDialog({ title: row.id ? row.name : 'New account', endpoint: '/accounts', row, fields: accountFields(), onSaved });

export async function renderAccounts() {
  const rows = await api.get('/accounts');
  return h('div', {},
    pageHead('Key accounts', h('a', { class: 'btn', href: '/api/export/accounts.csv' }, 'Export CSV'),
      h('button', { class: 'primary', onclick: () => editAccount({}) }, '+ New account')),
    searchable(rows, [
      { label: 'Account', render: (r) => h('strong', {}, r.name) },
      { label: 'Type', key: 'account_type' },
      { label: 'Coverage', key: 'coverage' },
      { label: 'Sector', key: 'focused_sector' },
      { label: 'City', key: 'city' },
      { label: 'Turnover (Cr)', num: true, render: (r) => fmtNum(r.annual_turnover_cr) },
      { label: 'Key contact', render: (r) => {
        const name = r.contracts_name || r.purchase_name || r.design_name;
        const phone = r.contracts_phone || r.purchase_phone || r.design_phone;
        return h('div', {}, name, h('div', { class: 'muted' }, phone));
      } },
      { label: 'Owner', key: 'owner_name' },
    ], { onRow: (r) => { location.hash = `#/accounts/${r.id}`; }, empty: 'No accounts yet. Add developers, EPCs and consultants you work with.' }));
}

export async function renderAccountDetail(id) {
  const a = await api.get(`/accounts/${id}`);
  const contact = (title, n, p, e) => (n || p || e ? h('div', {}, h('h3', {}, title), h('div', {}, n), h('div', { class: 'muted' }, [p, e].filter(Boolean).join(' · '))) : null);
  const open = a.deals.filter((d) => ['IN-PROCESS', 'QUOTED', 'NEGOTIATION'].includes(d.sales_status));
  return h('div', {},
    pageHead(a.name, h('a', { class: 'btn', href: '#/accounts' }, '← All accounts'),
      h('button', { onclick: () => editAccount(a) }, canEdit(a) ? 'Edit' : 'View details'),
      h('a', { class: 'btn primary', href: '#/deals/new' }, '+ New deal')),
    h('div', { class: 'grid two' },
      h('div', { class: 'card' }, h('h2', {}, 'Profile'),
        h('div', { class: 'form-grid' },
          ...[['Type', a.account_type], ['Coverage', a.coverage], ['Focused sector', a.focused_sector], ['Turnover', a.annual_turnover_cr != null ? `₹${fmtNum(a.annual_turnover_cr)} Cr` : ''],
            ['City', [a.city, a.state].filter(Boolean).join(', ')], ['Head office', a.ho_location], ['Regional office', a.ro_location], ['Owner', a.owner_name]]
            .map(([k, v]) => h('div', {}, h('label', {}, k), h('div', {}, v || '–')))),
        a.remarks ? h('p', { style: { whiteSpace: 'pre-wrap' } }, a.remarks) : null),
      h('div', { class: 'card' }, h('h2', {}, 'Contacts'),
        h('div', { class: 'grid', style: { gap: '12px' } },
          contact('Contracts / tendering', a.contracts_name, a.contracts_phone, a.contracts_email),
          contact('Purchase', a.purchase_name, a.purchase_phone, a.purchase_email),
          contact('Design / quality', a.design_name, a.design_phone, a.design_email)) )),
    h('h2', {}, 'Deals with this account ', h('span', { class: 'muted', style: { fontWeight: 400 } },
      `· ${open.length} open · ${fmtL(open.reduce((s, d) => s + (d.material_value_l || 0), 0))}`)),
    table([
      { label: 'Project', key: 'project_name' },
      { label: 'Salesperson', key: 'owner_name' },
      { label: 'Value (L)', num: true, render: (d) => fmtNum(d.material_value_l) },
      { label: 'Expected', render: (d) => fmtMonth(d.expected_conv) },
      { label: 'Status', render: (d) => badge(d.sales_status) },
    ], a.deals, { onRow: (d) => { location.hash = `#/deals/${d.id}`; }, empty: 'No deals linked yet. Choose this account on a deal’s form to link it.' }));
}

// ---------- channel partners ----------
function channelFields() {
  const L = state.lists;
  return [
    { name: 'name', label: 'Partner name', required: true },
    { name: 'partner_type', label: 'Type', type: 'select', options: L.channelTypes, hint: 'PBA = business associate / distributor, PA = applicator' },
    { name: 'major_segment', label: 'Major segment', type: 'select', options: L.productSegments },
    { name: 'city', label: 'City' },
    { name: 'state', label: 'State' },
    { name: 'ho_location', label: 'Head office location' },
    { name: 'annual_turnover_l', label: 'Annual business turnover (lacs)', type: 'number' },
    { name: 'annual_potential_l', label: 'Annual CC potential (lacs)', type: 'number' },
    { name: 'ly_sales_l', label: 'Our LY sales (lacs)', type: 'number' },
    { name: 'cy_plan_l', label: 'Our CY plan (lacs)', type: 'number' },
    { name: 'ytd_sales_l', label: 'Our YTD sales (lacs)', type: 'number' },
    { name: 'contact1_name', label: 'Key contact' },
    { name: 'contact1_phone', label: 'Contact number', type: 'tel' },
    { name: 'contact2_name', label: 'Key contact 2' },
    { name: 'contact2_phone', label: 'Contact number 2', type: 'tel' },
    { name: 'remarks', label: 'Remarks', type: 'textarea', wide: true },
  ];
}

export async function renderChannel() {
  const rows = await api.get('/channel');
  const edit = (row) => editDialog({ title: row.id ? row.name : 'New channel partner', endpoint: '/channel', row, fields: channelFields(), onSaved: () => state.rerender() });
  const plan = rows.reduce((s, r) => s + (r.cy_plan_l || 0), 0);
  const ytd = rows.reduce((s, r) => s + (r.ytd_sales_l || 0), 0);
  return h('div', {},
    pageHead('Channel partners', h('a', { class: 'btn', href: '/api/export/channel.csv' }, 'Export CSV'),
      h('button', { class: 'primary', onclick: () => edit({}) }, '+ New partner')),
    rows.length ? h('p', { class: 'muted' }, `${rows.length} partners · CY plan ${fmtL(plan)} · YTD sales ${fmtL(ytd)}${plan ? ` (${Math.round((ytd / plan) * 100)}% of plan)` : ''}`) : null,
    searchable(rows, [
      { label: 'Partner', render: (r) => h('div', {}, h('strong', {}, r.name), h('div', { class: 'muted' }, [r.city, r.ho_location].filter(Boolean).join(' · '))) },
      { label: 'Type', key: 'partner_type' },
      { label: 'Segment', key: 'major_segment' },
      { label: 'Potential (L)', num: true, render: (r) => fmtNum(r.annual_potential_l) },
      { label: 'LY sales (L)', num: true, render: (r) => fmtNum(r.ly_sales_l) },
      { label: 'CY plan (L)', num: true, render: (r) => fmtNum(r.cy_plan_l) },
      { label: 'YTD sales (L)', num: true, render: (r) => fmtNum(r.ytd_sales_l) },
      { label: 'vs plan', render: (r) => {
        if (!r.cy_plan_l) return '';
        const pct = (r.ytd_sales_l || 0) / r.cy_plan_l;
        return h('div', { title: `${Math.round(pct * 100)}%` }, h('div', { class: 'progress' }, h('span', { style: { width: `${Math.min(pct, 1) * 100}%` } })),
          h('div', { class: 'muted', style: { fontSize: '12px' } }, `${Math.round(pct * 100)}%`));
      } },
      { label: 'Key contact', render: (r) => h('div', {}, r.contact1_name, h('div', { class: 'muted' }, r.contact1_phone)) },
      { label: 'Owner', key: 'owner_name' },
    ], { onRow: edit, empty: 'No channel partners yet. Add your PBAs, applicators and distributors.' }));
}
