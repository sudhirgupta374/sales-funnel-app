import { api } from '../api.js';
import { h, field, readForm, table, fmtNum, fmtMonth, toast, modal, mount } from '../ui.js';
import { state, pageHead } from '../state.js';

export async function render() {
  const [mustWin, open] = await Promise.all([api.get('/deals?must_win=1'), api.get('/deals?status=open')]);
  const limit = state.meta.mustWinLimit;
  const byCluster = new Map();
  for (const d of mustWin) {
    const k = d.owner_cluster || 'No cluster';
    if (!byCluster.has(k)) byCluster.set(k, []);
    byCluster.get(k).push(d);
  }
  const candidates = open.filter((d) => !d.must_win);

  const remove = async (d) => {
    try {
      await api.put(`/deals/${d.id}`, { must_win: false });
      toast('Removed from must-win list');
      state.rerender();
    } catch (ex) { toast(ex.message, 'error'); }
  };

  const addBtn = h('button', { class: 'primary', disabled: !candidates.length, onclick: () => addDialog(candidates) }, '+ Add project');

  const sections = byCluster.size ? [...byCluster].sort().map(([cluster, rows]) => h('div', { class: 'section' },
    h('h2', {}, `${cluster} `, h('span', { class: 'muted', style: { fontWeight: 400 } }, `· ${rows.length} of ${limit}`)),
    table([
      { label: 'Salesperson', key: 'owner_name' },
      { label: 'Project', render: (r) => h('div', {}, h('a', { href: `#/deals/${r.id}` }, r.project_name), h('div', { class: 'muted' }, r.client_name)) },
      { label: 'Segment', key: 'business_segment' },
      { label: 'Sub-segment', key: 'sub_segment' },
      { label: 'Spec status', key: 'spec_status' },
      { label: 'Product segment', key: 'product_segment' },
      { label: 'Material (L)', key: 'material_value_l', num: true, render: (r) => fmtNum(r.material_value_l) },
      { label: 'Conv month', render: (r) => fmtMonth(r.expected_conv) },
      { label: 'Support required', key: 'support_required' },
      { label: '', render: (r) => h('button', { class: 'link', onclick: () => remove(r) }, 'Remove') },
    ], rows, { footer: { owner_name: 'Total', material_value_l: fmtNum(rows.reduce((s, r) => s + (r.material_value_l || 0), 0)) } })))
    : [h('div', { class: 'card' }, h('p', { class: 'muted', style: { margin: 0 } },
      `No must-win projects yet. Pick up to ${limit} open deals per cluster that the team must convert this year.`))];

  return h('div', {},
    pageHead('Must-win projects', addBtn),
    h('p', { class: 'muted', style: { marginTop: '-8px' } }, `Up to ${limit} projects per cluster for current-year conversion. Won or lost deals leave the list automatically.`),
    sections);
}

function addDialog(candidates) {
  const err = h('div');
  const form = h('form', {},
    h('div', { class: 'form-grid' },
      field({ name: 'id', label: 'Open deal', type: 'select', required: true, wide: true,
        options: candidates.map((d) => [d.id, `${d.project_name}${state.isManager ? ' — ' + d.owner_name : ''} (₹${fmtNum(d.material_value_l)} L)`]) }),
      field({ name: 'support_required', label: 'Support required', placeholder: 'e.g. Pricing, technical presentation', wide: true })),
    err,
    h('div', { class: 'form-actions' }, h('button', { class: 'primary', type: 'submit' }, 'Add to list')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { id, support_required } = readForm(form);
    try {
      await api.put(`/deals/${id}`, { must_win: true, support_required });
      close();
      toast('Added to must-win list');
      state.rerender();
    } catch (ex) { mount(err, h('div', { class: 'error-box' }, ex.message)); }
  });
  const close = modal('Add a must-win project', form, { size: 'small' });
}
