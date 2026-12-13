import { api, qs } from '../api.js';
import { h, plural, field, table, badge, fmtL, fmtNum, fmtMonth, fmtPct, kpi } from '../ui.js';
import { state, pageHead, baseChartOptions, chartTheme } from '../state.js';

let from = '';

export async function render() {
  const d = await api.get('/winloss' + qs({ from }));
  from = d.from;
  const period = field({ name: 'from', label: 'Closed since', type: 'month' }, from);
  period.addEventListener('change', (e) => { from = e.target.value; state.rerender(); });

  const barChart = (title, rows, color) => {
    const canvas = h('canvas', { role: 'img', 'aria-label': title });
    if (rows.length) {
      state.onMount(() => state.chart(canvas, {
        type: 'bar',
        data: { labels: rows.map((r) => `${r.name} (${r.nos})`), datasets: [{ data: rows.map((r) => r.value), backgroundColor: color, borderRadius: 4 }] },
        options: baseChartOptions({ horizontal: true }),
      }));
    }
    return h('div', { class: 'card' }, h('h2', {}, title),
      rows.length ? h('div', { class: 'chart-box', style: { height: `${Math.max(140, rows.length * 34 + 40)}px` } }, canvas)
        : h('p', { class: 'muted' }, 'Nothing recorded yet.'));
  };
  const t = chartTheme();

  return h('div', {},
    pageHead('Win / loss analysis'),
    h('div', { class: 'filters' }, period),
    h('div', { class: 'grid kpis' },
      kpi('Won', fmtL(d.won.value), plural(d.won.nos, 'deal'), 'good'),
      kpi('Lost', fmtL(d.lost.value), plural(d.lost.nos, 'deal'), d.lost.nos ? 'bad' : ''),
      kpi('Win rate (count)', fmtPct(d.winRateByCount)),
      kpi('Win rate (value)', fmtPct(d.winRateByValue)),
      ...d.lossBuckets.map((b) => kpi(`Lost ${b.name.toLowerCase()}`, fmtL(b.value), plural(b.nos, 'deal')))),
    h('div', { class: 'grid two' },
      barChart('Main reasons for losses', d.lossReasons, t.series[2]),
      barChart('Lost against (competitors)', d.lostAgainst, t.series[4])),
    h('div', { class: 'grid two' },
      barChart('All loss reasons (1st–3rd)', d.lossReasonsAll, t.series[2]),
      barChart('Main reasons for wins', d.winReasons, t.series[3])),
    h('h2', {}, `Closed deals since ${fmtMonth(d.from)}`),
    table([
      { label: 'Month', render: (r) => fmtMonth(r.outcome_month) },
      { label: 'Project', render: (r) => h('div', {}, h('strong', {}, r.project_name), h('div', { class: 'muted' }, r.client_name)) },
      state.isManager ? { label: 'Salesperson', key: 'owner_name' } : null,
      { label: 'Segment', render: (r) => h('div', {}, r.business_segment, h('div', { class: 'muted' }, r.product_segment)) },
      { label: 'Value (L)', num: true, render: (r) => fmtNum(r.material_value_l) },
      { label: 'Quote (L)', num: true, render: (r) => fmtNum(r.quotation_value_l) },
      { label: 'Result', render: (r) => badge(r.sales_status) },
      { label: 'Our pos.', key: 'our_position' },
      { label: 'Against', key: 'won_lost_against' },
      { label: 'Main reason', key: 'reason1' },
    ].filter(Boolean), d.deals, {
      onRow: (r) => { location.hash = `#/deals/${r.id}`; },
      empty: 'No deals won or lost in this period. Mark a deal WON or LOST on its page to record the outcome.',
    }));
}
