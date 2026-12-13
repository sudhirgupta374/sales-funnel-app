import { api, qs } from '../api.js';
import { h, plural, mount, field, fmtL, fmtNum, fmtMonth, kpi, table, badge } from '../ui.js';
import { state, pageHead, baseChartOptions, chartTheme } from '../state.js';

const filters = { cluster: '', owner: '' };

const LABELS = {
  TOTAL: 'Total funnel', SPECIFIED: 'Specified funnel', 'BAL ORDER BOOK': 'Bal order book', 'YTD LOSS': 'YTD loss',
};

export async function render() {
  const root = h('div');
  const body = h('div');
  const filterBar = state.isManager ? h('div', { class: 'filters' },
    field({ name: 'cluster', label: 'Cluster', type: 'select', options: state.clusters, placeholder: 'All clusters' }, filters.cluster),
    field({ name: 'owner', label: 'Salesperson', type: 'select', placeholder: 'Everyone',
      options: state.meta.users.filter((u) => u.role === 'sales').map((u) => [u.id, u.name]) }, filters.owner)) : null;
  filterBar?.addEventListener('change', (e) => { filters[e.target.name] = e.target.value; load(); });

  async function load() {
    state.destroyCharts();
    const d = await api.get('/dashboard' + qs(filters));
    mount(body, view(d));
    state.flushMount();
  }

  mount(root,
    pageHead('Dashboard', h('a', { class: 'btn primary', href: '#/deals/new' }, '+ New deal')),
    filterBar, body);
  const d = await api.get('/dashboard' + qs(filters));
  mount(body, view(d));
  return root;
}

function view(d) {
  const f = d.funnel.total;
  const o = d.oih.total;
  const l = d.loss.total;
  const noData = f.TOTAL.nos === 0 && o['BAL ORDER BOOK'].nos === 0 && l['YTD LOSS'].nos === 0 && !d.stages.length;

  return h('div', {},
    h('div', { class: 'grid kpis' },
      kpi('Open funnel', fmtL(f.TOTAL.value), plural(f.TOTAL.nos, 'deal')),
      kpi('Converting this month', fmtL(f['THIS MTH CONV'].value), `${plural(f['THIS MTH CONV'].nos, 'deal')} · ${fmtMonth(d.asOf)}`),
      kpi('Next 3 months', fmtL(f['3 MTHS CONV'].value), plural(f['3 MTHS CONV'].nos, 'deal')),
      kpi('Order book balance', fmtL(o['BAL ORDER BOOK'].value), plural(o['BAL ORDER BOOK'].nos, 'order')),
      kpi('Lost this year', fmtL(l['YTD LOSS'].value), `${plural(l['YTD LOSS'].nos, 'deal')} since ${fmtMonth(d.fyStart)}`, l['YTD LOSS'].nos ? 'bad' : ''),
      kpi('Overdue', `${d.overdue.nos}`, d.overdue.nos ? `${fmtL(d.overdue.value)} past expected month` : 'No open deal is past its month', d.overdue.nos ? 'bad' : '')),
    noData ? h('div', { class: 'card section' }, h('h2', {}, 'Welcome!'),
      h('p', { class: 'muted' }, 'There are no deals yet. Add your first opportunity to start filling the funnel, then mark deals won or lost as they close.'),
      h('a', { class: 'btn primary', href: '#/deals/new' }, '+ Add the first deal')) : null,
    h('div', { class: 'grid two' },
      chartCard('Expected conversions — next 12 months', (canvas) => {
        const t = chartTheme();
        state.chart(canvas, {
          type: 'bar',
          data: {
            labels: d.pipelineByMonth.map((m) => fmtMonth(m.month).replace(' 20', " '")),
            datasets: [
              { label: 'Funnel value', data: d.pipelineByMonth.map((m) => m.value), backgroundColor: t.series[1], borderRadius: 4 },
              { label: 'Weighted by probability', data: d.pipelineByMonth.map((m) => m.weighted), backgroundColor: t.series[0], borderRadius: 4 },
            ],
          },
          options: baseChartOptions({ legend: true }),
        });
      }),
      chartCard('All deals by sales status', (canvas) => {
        const t = chartTheme();
        const order = state.lists.salesStatuses;
        const stages = [...d.stages].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
        state.chart(canvas, {
          type: 'bar',
          data: {
            labels: stages.map((s) => `${s.status} (${s.nos})`),
            datasets: [{ data: stages.map((s) => s.value),
              backgroundColor: stages.map((s) => (s.status === 'WON' ? t.series[3] : s.status === 'LOST' ? t.series[2] : t.series[0])), borderRadius: 4 }],
          },
          options: baseChartOptions({ horizontal: true }),
        });
      })),
    dashTable('Sales funnel', 'Open deals (in-process, quoted, negotiation)', d.funnel),
    dashTable('Order book — OIH', 'Balance still to be billed on won orders', d.oih),
    dashTable('Loss analysis', `Deals lost since ${fmtMonth(d.fyStart)}, by main reason`, d.loss),
    h('div', { class: 'grid two' },
      h('div', { class: 'section' }, h('h2', {}, 'Project category summary (open funnel)'),
        table([
          { label: 'Category', key: 'category' },
          { label: 'Nos', key: 'nos', num: true },
          { label: 'Material value', num: true, render: (r) => fmtL(r.value) },
        ], d.categories.sort((a, b) => b.value - a.value), { empty: 'No open deals.' })),
      h('div', { class: 'section' }, h('h2', {}, 'Top ultra mega & mega projects'),
        table([
          { label: 'Project', render: (r) => h('a', { href: `#/deals/${r.id}` }, r.project_name) },
          { label: 'Category', render: (r) => r.project_category },
          { label: 'Cost (Cr)', num: true, render: (r) => fmtNum(r.project_cost_cr) },
          { label: 'Material', num: true, render: (r) => fmtL(r.material_value_l) },
          { label: 'Status', render: (r) => badge(r.sales_status) },
        ], d.topProjects, { empty: 'No open mega projects.' }))));
}

function chartCard(title, draw) {
  const canvas = h('canvas', { role: 'img', 'aria-label': title });
  state.onMount(() => draw(canvas));
  return h('div', { class: 'card' }, h('h2', {}, title), h('div', { class: 'chart-box' }, canvas));
}

function dashTable(title, subtitle, section) {
  const cols = section.columns;
  const showGeo = state.isManager;
  const cells = (row) => cols.flatMap((c, i) => [
    h('td', { class: `num ${i ? 'sep' : ''}` }, row[c].nos || '–'),
    h('td', { class: 'num' }, row[c].value ? fmtNum(row[c].value) : '–'),
  ]);
  return h('div', { class: 'section' },
    h('h2', {}, title, ' ', h('span', { class: 'muted', style: { fontWeight: 400, fontSize: '13px' } }, `· ${subtitle} · ₹ lakhs`)),
    h('div', { class: 'table-wrap' }, h('table', { class: 'dash' },
      h('thead', {},
        h('tr', {},
          showGeo ? [h('th', { rowspan: 2 }, 'Cluster'), h('th', { rowspan: 2 }, 'Territory')] : null,
          h('th', { rowspan: 2 }, 'Salesperson'),
          cols.map((c) => h('th', { colspan: 2, class: 'group' }, LABELS[c] || c))),
        h('tr', {}, cols.flatMap((_, i) => [h('th', { class: `num ${i ? 'sep' : ''}` }, 'Nos'), h('th', { class: 'num' }, 'Value')]))),
      h('tbody', {}, section.rows.length ? section.rows.map((r) => h('tr', {},
        showGeo ? [h('td', {}, r.person.cluster), h('td', {}, r.person.territory)] : null,
        h('td', {}, r.person.name), cells(r)))
        : h('tr', {}, h('td', { colspan: cols.length * 2 + 3, class: 'empty' }, 'No salespeople yet.'))),
      h('tfoot', {}, h('tr', {}, h('td', { colspan: showGeo ? 3 : 1 }, 'Total'), cells(section.total))))));
}
