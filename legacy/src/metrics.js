// Calculations behind the DASH sheet: funnel, order book (OIH) and loss analysis.
const {
  OPEN_STATUSES, SPECIFIED_STATUSES, PRICE_REASONS, SPEC_REASONS, PRODUCT_SEGMENTS,
} = require('./lookups');

const BUSINESS = ['BUILDINGS', 'INDUSTRY', 'INFRA'];
const LAKH = 1e5;

const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

function addMonths(key, n) {
  const [y, m] = key.split('-').map(Number);
  return monthKey(new Date(y, m - 1 + n, 1));
}

// First month (YYYY-MM) of the financial year containing `today`.
function fyStart(today, startMonth) {
  const y = today.getMonth() + 1 >= startMonth ? today.getFullYear() : today.getFullYear() - 1;
  return `${y}-${String(startMonth).padStart(2, '0')}`;
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

// Derived values for one order-in-hand line. Quantities are material units, values are in lakhs.
function orderValues(o) {
  const price = num(o.price_per_unit);
  const qty = num(o.material_qty);
  const billed = Math.min(num(o.billed_qty), qty);
  const bal = Math.max(qty - billed, 0);
  const cy = Math.min(num(o.cy_proj_qty), bal);
  const next3 = Math.min(num(o.next3_proj_qty), bal);
  const spill = Math.max(bal - cy, 0);
  const v = (q) => round((q * price) / LAKH, 3);
  return {
    total_value_l: v(qty), billed_value_l: v(billed), bal_qty: bal, bal_value_l: v(bal),
    cy_proj_value_l: v(cy), next3_value_l: v(next3), spill_qty: spill, spill_value_l: v(spill),
  };
}

function lossBucket(reason) {
  if (PRICE_REASONS.includes(reason)) return 'ON PRICE';
  if (SPEC_REASONS.includes(reason)) return 'ON SPECS';
  return 'OTHERS';
}

const cell = () => ({ nos: 0, value: 0 });
function add(c, value) { c.nos += 1; c.value += num(value); }
function roundRow(row) {
  for (const k of Object.keys(row)) if (row[k] && typeof row[k].value === 'number') row[k].value = round(row[k].value);
  return row;
}

/**
 * @param {object} p
 * @param {Array} p.people  [{id, name, cluster, territory}] rows to show
 * @param {Array} p.deals   deals visible to the viewer
 * @param {Array} p.orders  orders joined with deal fields (owner_id, business_segment, product_segment)
 * @param {Date}  p.today
 * @param {number} p.fyStartMonth
 */
function dashboard({ people, deals, orders, today = new Date(), fyStartMonth = 4 }) {
  const thisMonth = monthKey(today);
  const in3 = addMonths(thisMonth, 2);
  const fy = fyStart(today, fyStartMonth);

  const funnelCols = ['TOTAL', ...BUSINESS, ...PRODUCT_SEGMENTS, '3 MTHS CONV', 'THIS MTH CONV', 'SPECIFIED'];
  const oihCols = ['BAL ORDER BOOK', ...BUSINESS, ...PRODUCT_SEGMENTS, 'CY PROJ', '3 MTH PROJ', 'SPILL OVER'];
  const lossCols = ['YTD LOSS', ...BUSINESS, ...PRODUCT_SEGMENTS, 'ON PRICE', 'ON SPECS', 'OTHERS'];

  const blank = (cols) => Object.fromEntries(cols.map((c) => [c, cell()]));
  const sections = { funnel: new Map(), oih: new Map(), loss: new Map() };
  const rowFor = (map, cols, id) => { if (!map.has(id)) map.set(id, blank(cols)); return map.get(id); };

  const categories = new Map();
  const stages = new Map();
  const pipelineByMonth = new Map();
  let overdue = cell();

  for (const d of deals) {
    const v = num(d.material_value_l);
    if (OPEN_STATUSES.includes(d.sales_status)) {
      const r = rowFor(sections.funnel, funnelCols, d.owner_id);
      add(r.TOTAL, v);
      if (r[d.business_segment]) add(r[d.business_segment], v);
      if (r[d.product_segment]) add(r[d.product_segment], v);
      if (d.expected_conv && d.expected_conv >= thisMonth && d.expected_conv <= in3) add(r['3 MTHS CONV'], v);
      if (d.expected_conv === thisMonth) add(r['THIS MTH CONV'], v);
      if (SPECIFIED_STATUSES.includes(d.spec_status)) add(r.SPECIFIED, v);
      if (d.expected_conv && d.expected_conv < thisMonth) add(overdue, v);

      const cat = d.project_category || 'UNSPECIFIED';
      if (!categories.has(cat)) categories.set(cat, cell());
      add(categories.get(cat), v);
      if (d.expected_conv && d.expected_conv >= thisMonth && d.expected_conv <= addMonths(thisMonth, 11)) {
        const m = pipelineByMonth.get(d.expected_conv) || { value: 0, weighted: 0 };
        m.value += v;
        m.weighted += v * (d.probability == null ? 0 : num(d.probability));
        pipelineByMonth.set(d.expected_conv, m);
      }
    }
    if (!stages.has(d.sales_status)) stages.set(d.sales_status, cell());
    add(stages.get(d.sales_status), v);

    if (d.sales_status === 'LOST' && (d.outcome_month || '') >= fy) {
      const r = rowFor(sections.loss, lossCols, d.owner_id);
      add(r['YTD LOSS'], v);
      if (r[d.business_segment]) add(r[d.business_segment], v);
      if (r[d.product_segment]) add(r[d.product_segment], v);
      add(r[lossBucket(d.reason1)], v);
    }
  }

  for (const o of orders) {
    const ov = orderValues(o);
    if (ov.bal_qty <= 0) continue;
    const r = rowFor(sections.oih, oihCols, o.owner_id);
    add(r['BAL ORDER BOOK'], ov.bal_value_l);
    if (r[o.business_segment]) add(r[o.business_segment], ov.bal_value_l);
    if (r[o.product_segment]) add(r[o.product_segment], ov.bal_value_l);
    if (ov.cy_proj_value_l > 0) add(r['CY PROJ'], ov.cy_proj_value_l);
    if (ov.next3_value_l > 0) add(r['3 MTH PROJ'], ov.next3_value_l);
    if (ov.spill_value_l > 0) add(r['SPILL OVER'], ov.spill_value_l);
  }

  const build = (map, cols) => {
    const ids = new Set([...people.map((p) => p.id), ...map.keys()]);
    const byId = new Map(people.map((p) => [p.id, p]));
    const rows = [...ids].map((id) => {
      const p = byId.get(id) || { id, name: 'Unknown', cluster: '', territory: '' };
      return { person: { id: p.id, name: p.name, cluster: p.cluster, territory: p.territory }, ...roundRow(map.get(id) || blank(cols)) };
    }).sort((a, b) => (a.person.cluster + a.person.territory + a.person.name).localeCompare(b.person.cluster + b.person.territory + b.person.name));
    const total = blank(cols);
    for (const r of rows) for (const c of cols) { total[c].nos += r[c].nos; total[c].value += r[c].value; }
    return { columns: cols, rows, total: roundRow(total) };
  };

  const months = [];
  for (let i = 0; i < 12; i++) {
    const k = addMonths(thisMonth, i);
    const m = pipelineByMonth.get(k) || { value: 0, weighted: 0 };
    months.push({ month: k, value: round(m.value), weighted: round(m.weighted) });
  }

  return {
    asOf: thisMonth,
    fyStart: fy,
    funnel: build(sections.funnel, funnelCols),
    oih: build(sections.oih, oihCols),
    loss: build(sections.loss, lossCols),
    categories: [...categories].map(([category, c]) => ({ category, ...roundRow({ c }).c })),
    stages: [...stages].map(([status, c]) => ({ status, nos: c.nos, value: round(c.value) })),
    pipelineByMonth: months,
    overdue: { nos: overdue.nos, value: round(overdue.value) },
  };
}

// Win-loss analysis for closed deals in the given period.
function winLoss(deals, fromMonth) {
  const closed = deals.filter((d) => (d.sales_status === 'WON' || d.sales_status === 'LOST') && (d.outcome_month || '') >= fromMonth);
  const sum = (arr) => round(arr.reduce((s, d) => s + num(d.material_value_l), 0));
  const won = closed.filter((d) => d.sales_status === 'WON');
  const lost = closed.filter((d) => d.sales_status === 'LOST');
  const tally = (arr, key) => {
    const m = new Map();
    for (const d of arr) {
      for (const k of [].concat(key(d)).filter((x) => x && x !== 'NA')) {
        const c = m.get(k) || cell();
        add(c, d.material_value_l);
        m.set(k, c);
      }
    }
    return [...m].map(([name, c]) => ({ name, nos: c.nos, value: round(c.value) })).sort((a, b) => b.value - a.value);
  };
  return {
    from: fromMonth,
    won: { nos: won.length, value: sum(won) },
    lost: { nos: lost.length, value: sum(lost) },
    winRateByCount: closed.length ? round(won.length / closed.length, 3) : null,
    winRateByValue: sum(closed) ? round(sum(won) / sum(closed), 3) : null,
    lossReasons: tally(lost, (d) => d.reason1),
    lossReasonsAll: tally(lost, (d) => [d.reason1, d.reason2, d.reason3]),
    winReasons: tally(won, (d) => d.reason1),
    lossBuckets: tally(lost, (d) => lossBucket(d.reason1)),
    lostAgainst: tally(lost, (d) => (d.won_lost_against || '').split(',').map((s) => s.trim())),
  };
}

module.exports = { dashboard, winLoss, orderValues, lossBucket, monthKey, addMonths, fyStart };
