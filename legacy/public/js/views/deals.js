import { api, qs } from '../api.js';
import {
  h, mount, field, readForm, table, badge, plural, fmtL, fmtNum, fmtMonth, fmtDate, thisMonth, toast, confirmBox, debounce,
} from '../ui.js';
import { state, pageHead } from '../state.js';
import { orderForm } from './orders.js';

const filters = { q: '', status: 'open', segment: '', product_segment: '', owner: '', conv_from: '', conv_to: '' };

// ---------- list ----------
export async function renderList() {
  const results = h('div');
  const L = state.lists;
  const bar = h('div', { class: 'filters' },
    h('div', { class: 'field search' }, h('label', { for: 'deal-q' }, 'Search'),
      h('input', { id: 'deal-q', name: 'q', type: 'search', value: filters.q, placeholder: 'Project, client, product, city…' })),
    field({ name: 'status', label: 'Sales status', type: 'select', noBlank: true,
      options: [['open', 'Open (in funnel)'], ['', 'All'], ['closed', 'Won + lost'], ...L.salesStatuses] }, filters.status),
    field({ name: 'segment', label: 'Business segment', type: 'select', options: Object.keys(state.meta.businessSegments), placeholder: 'All' }, filters.segment),
    field({ name: 'product_segment', label: 'Product segment', type: 'select', options: L.productSegments, placeholder: 'All' }, filters.product_segment),
    state.isManager ? field({ name: 'owner', label: 'Salesperson', type: 'select', placeholder: 'Everyone', options: state.meta.users.map((u) => [u.id, u.name]) }, filters.owner) : null,
    field({ name: 'conv_from', label: 'Expected from', type: 'month' }, filters.conv_from),
    field({ name: 'conv_to', label: 'Expected to', type: 'month' }, filters.conv_to));

  const load = async () => {
    const rows = await api.get('/deals' + qs(filters));
    mount(results, dealTable(rows));
  };
  const onChange = (e) => { if (e.target.name in filters) { filters[e.target.name] = e.target.value; load(); } };
  bar.addEventListener('change', onChange);
  bar.addEventListener('input', debounce((e) => { if (e.target.name === 'q') onChange(e); }, 300));

  await load();
  return h('div', {},
    pageHead('Sales funnel',
      h('a', { class: 'btn', href: '/api/export/deals.csv' }, 'Export CSV'),
      h('a', { class: 'btn primary', href: '#/deals/new' }, '+ New deal')),
    bar, results);
}

function dealTable(rows) {
  const now = thisMonth();
  const total = rows.reduce((s, r) => s + (r.material_value_l || 0), 0);
  const cols = [
    { label: 'Project', render: (r) => h('div', {}, r.must_win ? h('span', { title: 'Must win', 'aria-label': 'Must win' }, '★ ') : null,
      h('strong', {}, r.project_name), h('div', { class: 'muted' }, [r.client_name, r.city].filter(Boolean).join(' · '))) },
    state.isManager ? { label: 'Salesperson', render: (r) => r.owner_name } : null,
    { label: 'Segment', render: (r) => h('div', {}, r.business_segment, h('div', { class: 'muted' }, r.sub_segment)) },
    { label: 'Product', render: (r) => h('div', {}, r.product_segment, h('div', { class: 'muted' }, r.product_name)) },
    { label: 'Value (L)', key: 'material_value_l', num: true, render: (r) => fmtNum(r.material_value_l) },
    { label: 'Expected', render: (r) => {
      const late = r.expected_conv && r.expected_conv < now && ['IN-PROCESS', 'QUOTED', 'NEGOTIATION'].includes(r.sales_status);
      return h('span', { style: late ? { color: 'var(--bad)', fontWeight: 600 } : null, title: late ? 'Past the expected month' : null }, fmtMonth(r.expected_conv));
    } },
    { label: 'Prob.', num: true, render: (r) => (r.probability == null ? '' : `${Math.round(r.probability * 100)}%`) },
    { label: 'Spec', render: (r) => r.spec_status },
    { label: 'Status', render: (r) => badge(r.sales_status) },
  ].filter(Boolean);
  return h('div', {},
    h('p', { class: 'muted' }, `${plural(rows.length, 'deal')} · ${fmtL(total)}`),
    table(cols, rows, {
      onRow: (r) => { location.hash = `#/deals/${r.id}`; },
      empty: filters.q || filters.segment || filters.product_segment || filters.owner || filters.conv_from || filters.conv_to
        ? 'No deals match these filters.' : 'No deals yet. Click “+ New deal” to add one.',
    }));
}

// ---------- form ----------
async function dealForm(deal, onSaved) {
  const [accounts, channel] = await Promise.all([api.get('/accounts'), api.get('/channel')]);
  const L = state.lists;
  const segs = state.meta.businessSegments;
  const isNew = !deal.id;
  const err = h('div');
  const uid = Math.random().toString(36).slice(2, 7);
  const productList = h('datalist', { id: `products-${uid}` });
  const partnerList = h('datalist', { id: `partners-${uid}` }, channel.map((c) => h('option', { value: c.name })));

  const fillProducts = (segment) => {
    const fam = state.meta.familySegment;
    mount(productList, state.meta.products
      .filter((p) => p.active && (!segment || fam[p.family] === segment))
      .map((p) => h('option', { value: p.name }, `${p.family} · ${p.category}`)));
  };
  fillProducts(deal.product_segment);

  const sub = (seg, value) => field({ name: 'sub_segment', label: 'Business sub-segment', type: 'select', options: segs[seg] || [] }, value);
  let subField = sub(deal.business_segment, deal.sub_segment);

  const outcome = h('fieldset', { hidden: !['WON', 'LOST'].includes(deal.sales_status) },
    h('legend', {}, 'Win / loss details'),
    h('div', { class: 'form-grid' },
      field({ name: 'outcome_month', label: 'Win / loss month', type: 'month', hint: 'Defaults to this month' }, deal.outcome_month),
      field({ name: 'quotation_value_l', label: 'Quotation value (lacs)', type: 'number' }, deal.quotation_value_l),
      field({ name: 'our_position', label: 'Our position', type: 'select', options: L.positions }, deal.our_position),
      field({ name: 'won_lost_against', label: 'Won / lost against', hint: 'Competitor name(s), comma separated' }, deal.won_lost_against),
      field({ name: 'competitor_position', label: 'Competitor position', type: 'select', options: L.positions }, deal.competitor_position),
      field({ name: 'reason1', label: 'Main reason', type: 'select', options: L.winLossReasons, hint: 'Required when lost' }, deal.reason1),
      field({ name: 'reason2', label: 'Second reason', type: 'select', options: L.winLossReasons }, deal.reason2),
      field({ name: 'reason3', label: 'Third reason', type: 'select', options: L.winLossReasons }, deal.reason3),
      field({ name: 'outcome_remarks', label: 'Win / loss remarks', type: 'textarea', wide: true }, deal.outcome_remarks)));

  const form = h('form', { novalidate: false },
    productList, partnerList,
    h('fieldset', {}, h('legend', {}, 'Project'),
      h('div', { class: 'form-grid' },
        field({ name: 'project_name', label: 'Project name', required: true, wide: false }, deal.project_name),
        field({ name: 'account_id', label: 'Account', type: 'select', placeholder: '— not linked —', options: accounts.map((a) => [a.id, a.name]),
          hint: accounts.length ? null : 'Add accounts on the Accounts page' }, deal.account_id),
        field({ name: 'client_name', label: 'Client / account name' }, deal.client_name),
        field({ name: 'city', label: 'City' }, deal.city),
        field({ name: 'state', label: 'State' }, deal.state),
        field({ name: 'project_type', label: 'Project type', type: 'select', options: L.projectTypes }, deal.project_type),
        field({ name: 'project_cost_cr', label: 'Project cost (crs)', type: 'number' }, deal.project_cost_cr),
        field({ name: 'project_category', label: 'Project category', type: 'select', options: L.projectCategories }, deal.project_category),
        field({ name: 'business_segment', label: 'Business segment', type: 'select', options: Object.keys(segs) }, deal.business_segment),
        subField,
        field({ name: 'project_status', label: 'Project status', type: 'select', options: L.projectStatuses }, deal.project_status),
        field({ name: 'consultant', label: 'Consultant / architect' }, deal.consultant),
        field({ name: 'pmc', label: 'PMC' }, deal.pmc),
        field({ name: 'epc_contractor', label: 'EPC / civil contractor' }, deal.epc_contractor))),
    h('fieldset', {}, h('legend', {}, 'Opportunity'),
      h('div', { class: 'form-grid' },
        field({ name: 'sales_status', label: 'Sales status', type: 'select', noBlank: true, options: L.salesStatuses }, deal.sales_status || 'IN-PROCESS'),
        field({ name: 'spec_status', label: 'Specification status', type: 'select', options: L.specStatuses, hint: 'CLASS1 / CLASS2 / APPROVED count as specified' }, deal.spec_status),
        field({ name: 'competitors', label: 'Make list / major competitors' }, deal.competitors),
        field({ name: 'product_segment', label: 'Product segment', type: 'select', options: L.productSegments }, deal.product_segment),
        field({ name: 'product_name', label: 'Product name', list: productList.id, hint: 'Pick from the catalogue or type' }, deal.product_name),
        field({ name: 'area_of_application', label: 'Area of application', type: 'select', options: L.areasOfApplication }, deal.area_of_application),
        field({ name: 'qty', label: 'Qty (area)', type: 'number' }, deal.qty),
        field({ name: 'unit', label: 'Unit', type: 'select', options: L.units }, deal.unit),
        field({ name: 'material_value_l', label: 'Total material value (lacs)', type: 'number' }, deal.material_value_l),
        field({ name: 'expected_conv', label: 'Expected conversion month', type: 'month' }, deal.expected_conv),
        field({ name: 'probability', label: 'Winning probability', type: 'select',
          options: L.probabilities.map((p) => [p, `${Math.round(p * 100)}%`]) }, deal.probability),
        field({ name: 'applicator', label: 'PA / applicator', list: partnerList.id }, deal.applicator),
        field({ name: 'distributor', label: 'PBA / distributor', list: partnerList.id }, deal.distributor),
        field({ name: 'contact_person', label: 'Key contact person' }, deal.contact_person),
        field({ name: 'contact_number', label: 'Contact number', type: 'tel' }, deal.contact_number),
        state.isManager ? field({ name: 'owner_id', label: 'Salesperson', type: 'select', noBlank: true,
          options: deal.owner_id && !state.meta.users.some((u) => u.id === deal.owner_id)
            ? [[deal.owner_id, deal.owner_name], ...state.ownerOptions()] : state.ownerOptions(deal.owner_id) }, deal.owner_id || state.user.id) : null,
        field({ name: 'remarks', label: 'Remarks / activity so far', type: 'textarea', wide: true }, deal.remarks))),
    h('fieldset', {}, h('legend', {}, 'Must win'),
      h('div', { class: 'form-grid' },
        field({ name: 'must_win', label: `Put on the cluster's must-win list (max ${state.meta.mustWinLimit})`, type: 'checkbox', wide: true }, deal.must_win),
        field({ name: 'support_required', label: 'Support required', placeholder: 'e.g. Pricing, technical demo', wide: true }, deal.support_required))),
    outcome,
    err,
    h('div', { class: 'form-actions' },
      isNew ? h('a', { class: 'btn', href: '#/deals' }, 'Cancel') : null,
      h('button', { class: 'primary', type: 'submit' }, isNew ? 'Create deal' : 'Save changes')));

  form.addEventListener('change', (e) => {
    const { name, value } = e.target;
    if (name === 'business_segment') { const next = sub(value, ''); subField.replaceWith(next); subField = next; }
    if (name === 'product_segment') fillProducts(value);
    if (name === 'sales_status') outcome.hidden = !['WON', 'LOST'].includes(value);
    if (name === 'account_id' && value) {
      const client = form.querySelector('[name=client_name]');
      const acc = accounts.find((a) => String(a.id) === value);
      if (acc && !client.value) {
        client.value = acc.name;
        const city = form.querySelector('[name=city]');
        if (!city.value) city.value = acc.city || '';
      }
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    mount(err);
    try {
      const data = readForm(form);
      const saved = isNew ? await api.post('/deals', data) : await api.put(`/deals/${deal.id}`, data);
      toast(isNew ? 'Deal created' : 'Saved');
      onSaved(saved);
    } catch (ex) {
      mount(err, h('div', { class: 'error-box' }, ex.message));
      err.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } finally {
      btn.disabled = false;
    }
  });
  return form;
}

export async function renderNew() {
  const form = await dealForm({ sales_status: 'IN-PROCESS' }, (saved) => { location.hash = `#/deals/${saved.id}`; });
  return h('div', {}, pageHead('New deal'), form);
}

// ---------- detail ----------
export async function renderDetail(id) {
  const deal = await api.get(`/deals/${id}`);
  const tabsBody = h('div');
  let current = 'details';

  const showTab = async (name) => {
    current = name;
    for (const b of tabs.querySelectorAll('button')) b.classList.toggle('active', b.dataset.tab === name);
    if (name === 'details') mount(tabsBody, await dealForm(deal, () => state.rerender()));
    if (name === 'activity') mount(tabsBody, activityView(deal));
    if (name === 'orders') mount(tabsBody, ordersView(deal));
  };
  const tabs = h('div', { class: 'tabs', role: 'tablist' },
    [['details', 'Details'], ['activity', `Activity (${deal.activity.length})`], ['orders', `Order book (${deal.orders.length})`]]
      .map(([k, label]) => h('button', { type: 'button', 'data-tab': k, onclick: () => showTab(k) }, label)));

  const del = h('button', { class: 'danger', onclick: async () => {
    if (!(await confirmBox(`Delete “${deal.project_name}”? Its activity and orders are deleted too.`))) return;
    await api.del(`/deals/${deal.id}`);
    toast('Deal deleted');
    location.hash = '#/deals';
  } }, 'Delete');

  const header = h('div', {},
    pageHead(deal.project_name, h('a', { class: 'btn', href: '#/deals' }, '← All deals'), del),
    h('p', { class: 'muted', style: { marginTop: '-10px' } },
      badge(deal.sales_status), ' ',
      deal.must_win ? badge('★ Must win', 'warn') : null, ' ',
      [deal.client_name, deal.owner_name && `Owner: ${deal.owner_name}`, `Updated ${fmtDate(deal.updated_at)}`].filter(Boolean).join(' · ')));

  const root = h('div', {}, header, tabs, tabsBody);
  await showTab(current);
  return root;
}

function activityView(deal) {
  const note = h('textarea', { name: 'note', placeholder: 'Log a call, visit, sample, quotation…', rows: 3, 'aria-label': 'New note' });
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    try {
      await api.post(`/deals/${deal.id}/activity`, { note: note.value });
      toast('Note added');
      state.rerender();
    } catch (ex) { toast(ex.message, 'error'); }
  } }, note, h('div', { class: 'form-actions' }, h('button', { class: 'primary', type: 'submit' }, 'Add note')));
  return h('div', { class: 'grid two' },
    h('div', { class: 'card' }, h('h2', {}, 'Add a note'), form),
    h('div', { class: 'card' }, h('h2', {}, 'History'),
      deal.activity.length ? h('ul', { class: 'activity' }, deal.activity.map((a) => h('li', {},
        h('div', { class: 'note' }, a.note), h('div', { class: 'meta' }, `${a.user_name || 'Someone'} · ${fmtDate(a.at)}`))))
        : h('p', { class: 'muted' }, 'No activity yet.')));
}

function ordersView(deal) {
  if (deal.sales_status !== 'WON') {
    return h('div', { class: 'card' }, h('p', { class: 'muted', style: { margin: 0 } },
      'Order lines can be added once the deal is marked WON. Change the sales status on the Details tab.'));
  }
  const add = h('button', { class: 'primary', onclick: () => orderForm({ deal_id: deal.id, product_name: deal.product_name }, [deal], () => state.rerender()) }, '+ Add order line');
  return h('div', {},
    h('div', { class: 'page-head' }, h('p', { class: 'muted', style: { margin: 0 } }, 'Track billing against this won order. Values are calculated from quantity × price.'), add),
    table([
      { label: 'Product', key: 'product_name' },
      { label: 'Order qty', num: true, render: (o) => `${fmtNum(o.material_qty)} ${o.material_unit}` },
      { label: 'Price / unit (₹)', num: true, render: (o) => fmtNum(o.price_per_unit) },
      { label: 'Total (L)', num: true, render: (o) => fmtNum(o.total_value_l) },
      { label: 'Billed (L)', num: true, render: (o) => fmtNum(o.billed_value_l) },
      { label: 'Balance (L)', num: true, render: (o) => fmtNum(o.bal_value_l) },
      { label: 'CY proj (L)', num: true, render: (o) => fmtNum(o.cy_proj_value_l) },
      { label: 'Spill over (L)', num: true, render: (o) => fmtNum(o.spill_value_l) },
    ], deal.orders, { onRow: (o) => orderForm(o, [deal], () => state.rerender()), empty: 'No order lines yet.' }));
}
