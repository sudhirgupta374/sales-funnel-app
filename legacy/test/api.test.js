const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');

let server;
let base;
const today = new Date(2026, 11, 13); // Dec 2026; FY (April start) begins 2026-04

before(async () => {
  const db = openDb(':memory:');
  server = createApp(db, { today: () => today }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => server.close());

function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data };
  };
  return { get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b), put: (p, b) => call('PUT', p, b), del: (p) => call('DELETE', p) };
}

const admin = client();
const sales = client();
const sales2 = client();
let salesId;
let sales2Id;

test('first run setup creates the admin, then is locked', async () => {
  assert.equal((await admin.get('/session')).data.needsSetup, true);
  const r = await admin.post('/setup', { name: 'Admin', email: 'admin@example.com', password: 'secret123', cluster: 'MUMBAI' });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.role, 'admin');
  assert.equal((await client().post('/setup', { name: 'X', email: 'x@example.com', password: 'secret123' })).status, 409);
});

test('admin adds salespeople who can sign in', async () => {
  const a = await admin.post('/users', { name: 'Satilal', email: 'sati@example.com', password: 'password1', role: 'sales', cluster: 'MUMBAI', territory: 'CS_Navi Mumbai' });
  assert.equal(a.status, 201);
  salesId = a.data.id;
  const b = await admin.post('/users', { name: 'Vinayak', email: 'vin@example.com', password: 'password2', role: 'sales', cluster: 'MUMBAI', territory: 'CS_Central Mumbai' });
  sales2Id = b.data.id;
  assert.equal((await sales.post('/login', { email: 'sati@example.com', password: 'wrong' })).status, 401);
  assert.equal((await sales.post('/login', { email: 'SATI@example.com', password: 'password1' })).status, 200);
  assert.equal((await sales2.post('/login', { email: 'vin@example.com', password: 'password2' })).status, 200);
  assert.equal((await sales.post('/users', { name: 'X', email: 'y@example.com', password: 'password1' })).status, 403);
});

test('unauthenticated and non-JSON requests are rejected', async () => {
  assert.equal((await client().get('/deals')).status, 401);
  const res = await fetch(base + '/login', { method: 'POST', body: 'email=a', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  assert.equal(res.status, 415);
});

let dealId;
test('deal validation and creation', async () => {
  assert.equal((await sales.post('/deals', { client_name: 'STT' })).status, 400);
  assert.equal((await sales.post('/deals', { project_name: 'X', business_segment: 'BUILDINGS', sub_segment: 'METRO' })).status, 400);
  assert.equal((await sales.post('/deals', { project_name: 'X', probability: 3 })).status, 400);
  const r = await sales.post('/deals', {
    project_name: 'STT DC 2', client_name: 'STT', business_segment: 'BUILDINGS', sub_segment: 'DATA CENTRE',
    product_segment: 'FLOORING', material_value_l: 150, expected_conv: '2026-12', probability: 0.7,
    spec_status: 'CLASS1', project_category: 'MEGA', project_cost_cr: 650, owner_id: sales2Id,
  });
  assert.equal(r.status, 201);
  assert.equal(r.data.owner_id, salesId, 'sales cannot assign deals to someone else');
  assert.equal(r.data.sales_status, 'IN-PROCESS');
  dealId = r.data.id;
  await sales.post('/deals', { project_name: 'Sify ESR', business_segment: 'BUILDINGS', product_segment: 'WATERPROOFING', material_value_l: 22.5, expected_conv: '2027-02' });
  await sales2.post('/deals', { project_name: 'Lodha Worli', business_segment: 'BUILDINGS', product_segment: 'WATERPROOFING', material_value_l: 40, expected_conv: '2026-10' });
});

test('salespeople only see their own deals; managers see all', async () => {
  assert.equal((await sales.get('/deals')).data.length, 2);
  assert.equal((await sales2.get('/deals')).data.length, 1);
  assert.equal((await sales2.get(`/deals/${dealId}`)).status, 404);
  assert.equal((await sales2.put(`/deals/${dealId}`, { material_value_l: 1 })).status, 404);
  assert.equal((await admin.get('/deals')).data.length, 3);
  assert.equal((await admin.get('/deals?q=sify')).data.length, 1);
  assert.equal((await admin.get(`/deals?owner=${sales2Id}`)).data.length, 1);
});

test('dashboard funnel numbers', async () => {
  const { data } = await admin.get('/dashboard');
  const row = data.funnel.rows.find((r) => r.person.id === salesId);
  assert.deepEqual(row.TOTAL, { nos: 2, value: 172.5 });
  assert.deepEqual(row.FLOORING, { nos: 1, value: 150 });
  assert.deepEqual(row['THIS MTH CONV'], { nos: 1, value: 150 });
  assert.deepEqual(row['3 MTHS CONV'], { nos: 2, value: 172.5 });
  assert.deepEqual(row.SPECIFIED, { nos: 1, value: 150 });
  assert.deepEqual(data.funnel.total.TOTAL, { nos: 3, value: 212.5 });
  assert.deepEqual(data.overdue, { nos: 1, value: 40 });
  assert.equal(data.topProjects[0].project_name, 'STT DC 2');
  const own = (await sales.get('/dashboard')).data;
  assert.equal(own.funnel.rows.length, 1);
  assert.equal(own.funnel.total.TOTAL.nos, 2);
});

test('must-win list is capped per cluster and only for open deals', async () => {
  for (let i = 0; i < 10; i++) {
    const r = await sales2.post('/deals', { project_name: `MW ${i}`, must_win: true });
    assert.equal(r.status, 201);
  }
  const over = await sales.put(`/deals/${dealId}`, { must_win: true });
  assert.equal(over.status, 400);
  assert.match(over.data.error, /must-win/);
  const lost = await sales2.get('/deals?q=MW 0');
  await sales2.put(`/deals/${lost.data[0].id}`, { sales_status: 'LOST', reason1: 'PRICE FACTOR' });
  assert.equal((await sales.put(`/deals/${dealId}`, { must_win: true, support_required: 'Pricing' })).data.must_win, 1);
});

test('losing a deal needs a reason and feeds loss analysis', async () => {
  const sify = (await sales.get('/deals?q=Sify')).data[0];
  assert.equal((await sales.put(`/deals/${sify.id}`, { sales_status: 'LOST' })).status, 400);
  const r = await sales.put(`/deals/${sify.id}`, { sales_status: 'LOST', reason1: 'SPECIFICATION', won_lost_against: 'Sika' });
  assert.equal(r.data.outcome_month, '2026-12');
  const { data } = await admin.get('/dashboard');
  const row = data.loss.rows.find((x) => x.person.id === salesId);
  assert.deepEqual(row['YTD LOSS'], { nos: 1, value: 22.5 });
  assert.deepEqual(row['ON SPECS'], { nos: 1, value: 22.5 });
  const wl = (await admin.get('/winloss')).data;
  assert.equal(wl.lost.nos, 2);
  assert.equal(wl.lostAgainst[0].name, 'Sika');
  const detail = (await sales.get(`/deals/${sify.id}`)).data;
  assert.ok(detail.activity.some((a) => a.note.includes('IN-PROCESS → LOST')));
});

test('orders in hand: only on won deals, values computed', async () => {
  assert.equal((await sales.post('/orders', { deal_id: dealId, material_qty: 10 })).status, 400);
  const won = await sales.put(`/deals/${dealId}`, { sales_status: 'WON', reason1: 'SUPERIOR PRODUCT' });
  assert.equal(won.data.must_win, 0, 'closed deals leave the must-win list');
  assert.equal((await sales.post('/orders', { deal_id: dealId, material_qty: 10, billed_qty: 20 })).status, 400);
  const o = await sales.post('/orders', {
    deal_id: dealId, material_qty: 6500, material_unit: 'KGS', price_per_unit: 2380, billed_qty: 1800, cy_proj_qty: 4000, next3_proj_qty: 2500,
  });
  assert.equal(o.status, 201);
  assert.equal(o.data.total_value_l, 154.7);
  assert.equal(o.data.billed_value_l, 42.84);
  assert.equal(o.data.bal_value_l, 111.86);
  assert.equal(o.data.cy_proj_value_l, 95.2);
  assert.equal(o.data.spill_qty, 700);
  assert.equal(o.data.spill_value_l, 16.66);
  const dash = (await admin.get('/dashboard')).data;
  const row = dash.oih.rows.find((x) => x.person.id === salesId);
  assert.deepEqual(row['BAL ORDER BOOK'], { nos: 1, value: 111.86 });
  assert.deepEqual(row.FLOORING, { nos: 1, value: 111.86 });
  assert.equal((await sales2.get('/orders')).data.length, 0);
});

test('accounts and channel partners are shared but only owners or managers edit', async () => {
  const a = await sales.post('/accounts', { name: 'Arwade Infra', account_type: 'EPC', coverage: 'NATIONAL' });
  assert.equal(a.status, 201);
  assert.equal((await sales2.get('/accounts')).data.length, 1);
  assert.equal((await sales2.put(`/accounts/${a.data.id}`, { remarks: 'x' })).status, 403);
  assert.equal((await admin.put(`/accounts/${a.data.id}`, { remarks: 'ok' })).data.remarks, 'ok');
  assert.equal((await sales.put(`/deals/${dealId}`, { account_id: a.data.id })).status, 200);
  assert.equal((await sales.get(`/accounts/${a.data.id}`)).data.deals.length, 1);
  assert.equal((await sales2.get(`/accounts/${a.data.id}`)).data.deals.length, 0);
  const c = await sales.post('/channel', { name: 'Aqua Floor Solutions', partner_type: 'PBA', cy_plan_l: 40, ytd_sales_l: 23.87 });
  assert.equal(c.status, 201);
  assert.equal((await sales.post('/accounts', { name: 'Bad', account_type: 'NOPE' })).status, 400);
});

test('CSV export escapes formulas and respects visibility', async () => {
  await sales2.post('/deals', { project_name: '=HYPERLINK("x")' });
  const res = await fetch(base + '/export/deals.csv', { headers: { cookie: '' } });
  assert.equal(res.status, 401);
  const r = await sales2.get('/export/deals');
  assert.ok(r.data.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(!r.data.includes('STT DC 2'));
});

test('admin cannot lock themselves out; deactivated users lose access', async () => {
  const me = (await admin.get('/session')).data.user;
  assert.equal((await admin.put(`/users/${me.id}`, { role: 'sales' })).status, 400);
  assert.equal((await admin.put(`/users/${sales2Id}`, { active: false })).status, 200);
  assert.equal((await sales2.get('/deals')).status, 401);
});
