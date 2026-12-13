import { api } from '../api.js';
import { h, plural, mount, field, readForm, table, fmtL, fmtNum, fmtMonth, toast, modal, confirmBox, kpi } from '../ui.js';
import { state, pageHead } from '../state.js';

let showAll = false;

export async function render() {
  const [orders, wonDeals] = await Promise.all([api.get('/orders'), api.get('/deals?status=WON')]);
  const rows = showAll ? orders : orders.filter((o) => o.bal_qty > 0);
  const sum = (k) => rows.reduce((s, o) => s + (o[k] || 0), 0);

  const toggle = h('label', { style: { display: 'flex', gap: '6px', alignItems: 'center', margin: 0, fontWeight: 500 } },
    h('input', { type: 'checkbox', checked: showAll, onchange: (e) => { showAll = e.target.checked; state.rerender(); } }),
    'Include fully billed orders');

  const add = h('button', {
    class: 'primary',
    disabled: !wonDeals.length,
    title: wonDeals.length ? null : 'Mark a deal WON first',
    onclick: () => orderForm({}, wonDeals, () => state.rerender()),
  }, '+ Add order');

  const cols = [
    { label: 'Conv month', key: 'conv_month', render: (o) => fmtMonth(o.conv_month) },
    { label: 'Project', render: (o) => h('div', {}, h('a', { href: `#/deals/${o.deal_id}`, onclick: (e) => e.stopPropagation() }, o.project_name),
      h('div', { class: 'muted' }, o.client_name)) },
    state.isManager ? { label: 'Salesperson', key: 'owner_name' } : null,
    { label: 'Segment', render: (o) => h('div', {}, o.business_segment, h('div', { class: 'muted' }, o.product_segment)) },
    { label: 'Product', key: 'product_name' },
    { label: 'Qty', num: true, render: (o) => `${fmtNum(o.material_qty)} ${o.material_unit}` },
    { label: 'Total (L)', key: 'total_value_l', num: true, render: (o) => fmtNum(o.total_value_l) },
    { label: 'Billed (L)', key: 'billed_value_l', num: true, render: (o) => fmtNum(o.billed_value_l) },
    { label: 'Balance (L)', key: 'bal_value_l', num: true, render: (o) => fmtNum(o.bal_value_l) },
    { label: 'CY proj (L)', key: 'cy_proj_value_l', num: true, render: (o) => fmtNum(o.cy_proj_value_l) },
    { label: 'Next 3 mths (L)', key: 'next3_value_l', num: true, render: (o) => fmtNum(o.next3_value_l) },
    { label: 'Spill over (L)', key: 'spill_value_l', num: true, render: (o) => fmtNum(o.spill_value_l) },
  ].filter(Boolean);
  const footer = Object.fromEntries(cols.filter((c) => c.num && c.key).map((c) => [c.key, fmtNum(sum(c.key))]));

  return h('div', {},
    pageHead('Order book (OIH)', h('a', { class: 'btn', href: '/api/export/orders.csv' }, 'Export CSV'), add),
    h('div', { class: 'grid kpis' },
      kpi('Balance order book', fmtL(sum('bal_value_l')), plural(rows.filter((o) => o.bal_qty > 0).length, 'open line')),
      kpi('Billed so far', fmtL(sum('billed_value_l'))),
      kpi('Current-year projection', fmtL(sum('cy_proj_value_l'))),
      kpi('Next 3 months', fmtL(sum('next3_value_l'))),
      kpi('Spill over', fmtL(sum('spill_value_l')), 'Balance beyond this year')),
    h('div', { class: 'filters' }, toggle),
    table(cols, rows, {
      onRow: (o) => orderForm(o, wonDeals, () => state.rerender()),
      empty: wonDeals.length ? 'No open orders. Click “+ Add order” to record a won order.' : 'No won deals yet. When a deal is marked WON you can record its order here.',
      footer: rows.length ? { ...footer, conv_month: 'Total' } : null,
    }));
}

// Opens a modal to create or edit an order line. `wonDeals` limits which deals can be picked.
export function orderForm(order, wonDeals, onSaved) {
  const L = state.lists;
  const isNew = !order.id;
  const err = h('div');
  const preview = h('div', { class: 'muted', style: { marginTop: '8px' } });
  const form = h('form', {},
    h('div', { class: 'form-grid' },
      isNew
        ? field({ name: 'deal_id', label: 'Won deal', type: 'select', required: true, wide: true,
          options: wonDeals.map((d) => [d.id, `${d.project_name}${d.client_name ? ' — ' + d.client_name : ''}`]) }, order.deal_id)
        : null,
      field({ name: 'product_name', label: 'Product', list: 'order-products' }, order.product_name),
      field({ name: 'material_qty', label: 'Material qty', type: 'number', required: true }, order.material_qty),
      field({ name: 'material_unit', label: 'Unit', type: 'select', options: L.units }, order.material_unit),
      field({ name: 'price_per_unit', label: 'Price per unit (₹)', type: 'number', required: true }, order.price_per_unit),
      field({ name: 'billed_qty', label: 'Billed qty to date', type: 'number' }, order.billed_qty),
      field({ name: 'cy_proj_qty', label: 'Current-year projected qty', type: 'number', hint: 'Still to bill this year' }, order.cy_proj_qty),
      field({ name: 'next3_proj_qty', label: 'Next 3 months projected qty', type: 'number' }, order.next3_proj_qty),
      field({ name: 'remarks', label: 'Remarks', type: 'textarea', wide: true }, order.remarks)),
    h('datalist', { id: 'order-products' }, state.meta.products.filter((p) => p.active).map((p) => h('option', { value: p.name }))),
    preview, err,
    h('div', { class: 'form-actions' },
      !isNew ? h('button', { type: 'button', class: 'danger', onclick: async () => {
        if (!(await confirmBox('Delete this order line?'))) return;
        await api.del(`/orders/${order.id}`);
        close(); toast('Order deleted'); onSaved();
      } }, 'Delete') : null,
      h('button', { type: 'submit', class: 'primary' }, isNew ? 'Add order' : 'Save')));

  const updatePreview = () => {
    const d = readForm(form);
    const p = Number(d.price_per_unit) || 0;
    const qty = Number(d.material_qty) || 0;
    const billed = Math.min(Number(d.billed_qty) || 0, qty);
    const bal = qty - billed;
    const cy = Math.min(Number(d.cy_proj_qty) || 0, bal);
    const v = (q) => fmtL((q * p) / 1e5);
    mount(preview, `Total ${v(qty)} · billed ${v(billed)} · balance ${v(bal)} · spill over ${v(bal - cy)}`);
  };
  form.addEventListener('input', updatePreview);
  updatePreview();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const data = readForm(form);
      if (isNew) await api.post('/orders', data);
      else await api.put(`/orders/${order.id}`, data);
      close();
      toast(isNew ? 'Order added' : 'Saved');
      onSaved();
    } catch (ex) {
      mount(err, h('div', { class: 'error-box' }, ex.message));
    }
  });
  const close = modal(isNew ? 'Add order' : `Order — ${order.project_name || order.product_name || ''}`, form);
}
