const path = require('node:path');
const express = require('express');
const { tx, getSettings } = require('./db');
const auth = require('./auth');
const { clean, ENTITIES, ValidationError } = require('./fields');
const { LISTS, BUSINESS_SEGMENTS, FAMILY_SEGMENT, OPEN_STATUSES } = require('./lookups');
const metrics = require('./metrics');

const MUST_WIN_LIMIT = 10;

function createApp(db, { today = () => new Date() } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
    });
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  // Mutating API calls must be JSON; with SameSite cookies this blocks cross-site form posts.
  app.use('/api', (req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method) && !req.is('application/json')) {
      return res.status(415).json({ error: 'Expected application/json' });
    }
    next();
  });
  app.use(auth.sessionMiddleware(db));

  const api = express.Router();
  app.use('/api', api);

  const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
  const userCount = () => db.prepare('SELECT COUNT(*) n FROM users').get().n;
  const getUser = (id) => db.prepare(`SELECT ${auth.PUBLIC_USER} FROM users WHERE id = ?`).get(id);

  // ---------- session ----------
  api.get('/session', (req, res) => {
    res.json({ user: req.user || null, needsSetup: userCount() === 0 });
  });

  api.post('/setup', (req, res) => {
    const { name, email, password } = req.body || {};
    const user = tx(db, () => {
      if (userCount() > 0) throw Object.assign(new Error('Setup already done'), { status: 409 });
      return insertUser({ name, email, password, role: 'admin', region: req.body.region, cluster: req.body.cluster, territory: req.body.territory });
    });
    const token = auth.createSession(db, user.id);
    res.set('Set-Cookie', auth.sessionCookie(req, token, auth.SESSION_DAYS * 86400)).json({ user });
  });

  api.post('/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const key = `${req.ip}|${email}`;
    if (auth.loginThrottled(key)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
    const row = db.prepare('SELECT id, password_hash, active FROM users WHERE email = ?').get(email);
    if (!row || !row.active || !auth.verifyPassword(String(req.body?.password || ''), row.password_hash)) {
      return res.status(401).json({ error: 'Wrong email or password' });
    }
    auth.clearThrottle(key);
    const token = auth.createSession(db, row.id);
    res.set('Set-Cookie', auth.sessionCookie(req, token, auth.SESSION_DAYS * 86400)).json({ user: getUser(row.id) });
  });

  api.post('/logout', (req, res) => {
    if (req.sessionToken) db.prepare('DELETE FROM sessions WHERE token = ?').run(req.sessionToken);
    res.set('Set-Cookie', auth.sessionCookie(req, '', 0)).json({ ok: true });
  });

  api.use(auth.requireUser);

  api.post('/me/password', (req, res) => {
    const { current, password } = req.body || {};
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
    if (!auth.verifyPassword(String(current || ''), row.password_hash)) throw new ValidationError('Current password is wrong');
    const err = auth.validatePassword(password);
    if (err) throw new ValidationError(err);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(auth.hashPassword(password), req.user.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?').run(req.user.id, req.sessionToken);
    res.json({ ok: true });
  });

  // ---------- reference data ----------
  api.get('/meta', (req, res) => {
    res.json({
      lists: LISTS,
      businessSegments: BUSINESS_SEGMENTS,
      familySegment: FAMILY_SEGMENT,
      products: db.prepare('SELECT id, name, family, category, active FROM products ORDER BY family, name').all(),
      users: db.prepare('SELECT id, name, role, region, cluster, territory, active FROM users ORDER BY name').all(),
      settings: getSettings(db),
      mustWinLimit: MUST_WIN_LIMIT,
      user: req.user,
    });
  });

  // ---------- users & settings (admin) ----------
  function insertUser({ name, email, password, role = 'sales', region = '', cluster = '', territory = '' }) {
    name = String(name || '').trim();
    email = String(email || '').trim().toLowerCase();
    if (!name) throw new ValidationError('Name is required');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ValidationError('A valid email is required');
    if (!LISTS.roles.includes(role)) throw new ValidationError('Invalid role');
    const err = auth.validatePassword(password);
    if (err) throw new ValidationError(err);
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new ValidationError('That email is already in use');
    const r = db.prepare(`INSERT INTO users (name, email, password_hash, role, region, cluster, territory)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(name, email, auth.hashPassword(password), role,
      String(region || '').trim(), String(cluster || '').trim(), String(territory || '').trim());
    return getUser(Number(r.lastInsertRowid));
  }

  api.get('/users', auth.requireRole('admin', 'manager'), (req, res) => {
    res.json(db.prepare(`SELECT ${auth.PUBLIC_USER}, created_at FROM users ORDER BY name`).all());
  });

  api.post('/users', auth.requireRole('admin'), (req, res) => {
    res.status(201).json(insertUser(req.body || {}));
  });

  api.put('/users/:id', auth.requireRole('admin'), (req, res) => {
    const id = Number(req.params.id);
    const existing = getUser(id);
    if (!existing) return res.status(404).json({ error: 'User not found' });
    const b = req.body || {};
    const next = { ...existing };
    for (const k of ['name', 'region', 'cluster', 'territory']) if (k in b) next[k] = String(b[k] || '').trim();
    if ('email' in b) {
      next.email = String(b.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next.email)) throw new ValidationError('A valid email is required');
      if (db.prepare('SELECT 1 FROM users WHERE email = ? AND id <> ?').get(next.email, id)) throw new ValidationError('That email is already in use');
    }
    if ('role' in b) {
      if (!LISTS.roles.includes(b.role)) throw new ValidationError('Invalid role');
      next.role = b.role;
    }
    if ('active' in b) next.active = b.active ? 1 : 0;
    if (!next.name) throw new ValidationError('Name is required');
    if (id === req.user.id && (next.role !== 'admin' || !next.active)) throw new ValidationError('You cannot remove your own admin access');
    tx(db, () => {
      db.prepare('UPDATE users SET name=?, email=?, role=?, region=?, cluster=?, territory=?, active=? WHERE id=?')
        .run(next.name, next.email, next.role, next.region, next.cluster, next.territory, next.active, id);
      if (b.password) {
        const err = auth.validatePassword(b.password);
        if (err) throw new ValidationError(err);
        db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(auth.hashPassword(b.password), id);
      }
      if (b.password || !next.active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    });
    res.json(getUser(id));
  });

  api.put('/settings', auth.requireRole('admin'), (req, res) => {
    const b = req.body || {};
    if ('fy_start_month' in b) {
      const m = Number(b.fy_start_month);
      if (!Number.isInteger(m) || m < 1 || m > 12) throw new ValidationError('Financial year start must be a month 1-12');
      db.prepare("UPDATE settings SET value = ? WHERE key = 'fy_start_month'").run(String(m));
    }
    if ('company_name' in b) {
      const name = String(b.company_name || '').trim().slice(0, 80);
      if (!name) throw new ValidationError('Company name is required');
      db.prepare("UPDATE settings SET value = ? WHERE key = 'company_name'").run(name);
    }
    res.json(getSettings(db));
  });

  api.post('/products', auth.requireRole('admin'), (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) throw new ValidationError('Product name is required');
    if (db.prepare('SELECT 1 FROM products WHERE name = ?').get(name)) throw new ValidationError('That product already exists');
    const r = db.prepare('INSERT INTO products (name, family, category) VALUES (?, ?, ?)')
      .run(name, String(req.body.family || '').trim(), String(req.body.category || '').trim());
    res.status(201).json(db.prepare('SELECT * FROM products WHERE id = ?').get(Number(r.lastInsertRowid)));
  });

  api.put('/products/:id', auth.requireRole('admin'), (req, res) => {
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(req.params.id));
    if (!p) return res.status(404).json({ error: 'Product not found' });
    db.prepare('UPDATE products SET active = ? WHERE id = ?').run(req.body?.active ? 1 : 0, p.id);
    res.json({ ...p, active: req.body?.active ? 1 : 0 });
  });

  // ---------- helpers ----------
  const manager = (u) => auth.isManager(u);

  // Salespeople see their own deals; managers and admins see everyone's.
  function dealScope(user, alias = 'd') {
    return manager(user) ? { sql: '1=1', params: [] } : { sql: `${alias}.owner_id = ?`, params: [user.id] };
  }

  function loadDeal(req, id) {
    const s = dealScope(req.user);
    const d = db.prepare(`SELECT d.*, u.name owner_name, u.cluster owner_cluster, u.territory owner_territory
      FROM deals d JOIN users u ON u.id = d.owner_id WHERE d.id = ? AND ${s.sql}`).get(Number(id), ...s.params);
    if (!d) throw Object.assign(new Error('Deal not found'), { status: 404 });
    return d;
  }

  function insertRow(table, data) {
    const keys = Object.keys(data);
    const r = db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`)
      .run(...keys.map((k) => data[k]));
    return Number(r.lastInsertRowid);
  }

  function updateRow(table, id, data) {
    const keys = Object.keys(data);
    if (!keys.length) return;
    db.prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...keys.map((k) => data[k]), now(), id);
  }

  function resolveOwner(req, requested, fallback) {
    if (requested == null || requested === '' || !manager(req.user)) return fallback;
    const u = db.prepare('SELECT id FROM users WHERE id = ? AND active = 1').get(Number(requested));
    if (!u) throw new ValidationError('Owner must be an active user');
    return u.id;
  }

  function logActivity(dealId, userId, note) {
    db.prepare('INSERT INTO deal_activity (deal_id, user_id, at, note) VALUES (?, ?, ?, ?)').run(dealId, userId, now(), note);
  }

  // Business rules shared by create and update. `merged` is the deal as it will be saved.
  function checkDeal(req, merged, previous) {
    if (merged.probability != null && (merged.probability < 0 || merged.probability > 1)) {
      throw new ValidationError('Winning probability must be between 0 and 1');
    }
    if (merged.sub_segment && merged.business_segment &&
        !(BUSINESS_SEGMENTS[merged.business_segment] || []).includes(merged.sub_segment)) {
      throw new ValidationError('Sub-segment does not belong to the business segment');
    }
    if (merged.account_id != null && !db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(merged.account_id)) {
      throw new ValidationError('Linked account does not exist');
    }
    if (merged.sales_status === 'LOST' && !merged.reason1) throw new ValidationError('Give the main reason for the loss');
    if (merged.must_win && !OPEN_STATUSES.includes(merged.sales_status)) merged.must_win = 0;
    if (merged.must_win && !(previous && previous.must_win)) {
      const owner = getUser(merged.owner_id);
      const n = db.prepare(`SELECT COUNT(*) n FROM deals d JOIN users u ON u.id = d.owner_id
        WHERE d.must_win = 1 AND u.cluster = ? AND d.id <> ?`).get(owner.cluster, previous ? previous.id : 0).n;
      if (n >= MUST_WIN_LIMIT) {
        throw new ValidationError(`The ${owner.cluster || 'cluster'} must-win list already has ${MUST_WIN_LIMIT} projects`);
      }
    }
  }

  // ---------- deals (FUNNEL) ----------
  api.get('/deals', (req, res) => {
    const s = dealScope(req.user);
    const where = [s.sql];
    const params = [...s.params];
    const q = req.query;
    if (q.status === 'open') where.push(`d.sales_status IN (${OPEN_STATUSES.map(() => '?').join(',')})`), params.push(...OPEN_STATUSES);
    else if (q.status === 'closed') where.push("d.sales_status IN ('WON','LOST')");
    else if (q.status) where.push('d.sales_status = ?'), params.push(String(q.status));
    for (const [param, col] of [['segment', 'business_segment'], ['product_segment', 'product_segment'], ['spec', 'spec_status'], ['category', 'project_category']]) {
      if (q[param]) where.push(`d.${col} = ?`), params.push(String(q[param]));
    }
    if (q.owner && manager(req.user)) where.push('d.owner_id = ?'), params.push(Number(q.owner));
    if (q.cluster && manager(req.user)) where.push('u.cluster = ?'), params.push(String(q.cluster));
    if (q.account) where.push('d.account_id = ?'), params.push(Number(q.account));
    if (q.must_win === '1') where.push('d.must_win = 1');
    if (q.conv_from) where.push("d.expected_conv <> '' AND d.expected_conv >= ?"), params.push(String(q.conv_from));
    if (q.conv_to) where.push("d.expected_conv <> '' AND d.expected_conv <= ?"), params.push(String(q.conv_to));
    if (q.q) {
      const like = `%${String(q.q).replace(/[%_\\]/g, (c) => '\\' + c)}%`;
      where.push(`(d.project_name LIKE ? ESCAPE '\\' OR d.client_name LIKE ? ESCAPE '\\' OR d.product_name LIKE ? ESCAPE '\\'
        OR d.consultant LIKE ? ESCAPE '\\' OR d.epc_contractor LIKE ? ESCAPE '\\' OR d.city LIKE ? ESCAPE '\\')`);
      params.push(like, like, like, like, like, like);
    }
    const rows = db.prepare(`SELECT d.*, u.name owner_name, u.cluster owner_cluster, u.territory owner_territory
      FROM deals d JOIN users u ON u.id = d.owner_id WHERE ${where.join(' AND ')}
      ORDER BY d.updated_at DESC, d.id DESC`).all(...params);
    res.json(rows);
  });

  api.get('/deals/:id', (req, res) => {
    const deal = loadDeal(req, req.params.id);
    const activity = db.prepare(`SELECT a.id, a.at, a.note, u.name user_name FROM deal_activity a
      LEFT JOIN users u ON u.id = a.user_id WHERE a.deal_id = ? ORDER BY a.at DESC, a.id DESC`).all(deal.id);
    const orders = db.prepare('SELECT * FROM orders WHERE deal_id = ? ORDER BY id').all(deal.id)
      .map((o) => ({ ...o, ...metrics.orderValues(o) }));
    const account = deal.account_id ? db.prepare('SELECT id, name FROM accounts WHERE id = ?').get(deal.account_id) : null;
    res.json({ ...deal, activity, orders, account });
  });

  api.post('/deals', (req, res) => {
    const data = clean('deals', req.body);
    data.owner_id = resolveOwner(req, req.body.owner_id, req.user.id);
    data.sales_status = data.sales_status || 'IN-PROCESS';
    if (['WON', 'LOST'].includes(data.sales_status) && !data.outcome_month) data.outcome_month = metrics.monthKey(today());
    checkDeal(req, data, null);
    const id = tx(db, () => {
      const id = insertRow('deals', data);
      logActivity(id, req.user.id, `Deal created (${data.sales_status})`);
      return id;
    });
    res.status(201).json(loadDeal(req, id));
  });

  api.put('/deals/:id', (req, res) => {
    const prev = loadDeal(req, req.params.id);
    const data = clean('deals', req.body, { partial: true });
    if ('owner_id' in (req.body || {})) data.owner_id = resolveOwner(req, req.body.owner_id, prev.owner_id);
    const merged = { ...prev, ...data };
    if (data.sales_status && data.sales_status !== prev.sales_status && ['WON', 'LOST'].includes(data.sales_status) && !merged.outcome_month) {
      merged.outcome_month = data.outcome_month = metrics.monthKey(today());
    }
    checkDeal(req, merged, prev);
    if (merged.must_win !== prev.must_win) data.must_win = merged.must_win;
    tx(db, () => {
      updateRow('deals', prev.id, data);
      if (data.sales_status && data.sales_status !== prev.sales_status) {
        logActivity(prev.id, req.user.id, `Status changed ${prev.sales_status} → ${data.sales_status}`);
      }
      if (data.owner_id && data.owner_id !== prev.owner_id) {
        logActivity(prev.id, req.user.id, `Owner changed ${prev.owner_name} → ${getUser(data.owner_id).name}`);
      }
      if ('must_win' in data && data.must_win !== prev.must_win) {
        logActivity(prev.id, req.user.id, data.must_win ? 'Added to must-win list' : 'Removed from must-win list');
      }
    });
    res.json(loadDeal(req, prev.id));
  });

  api.delete('/deals/:id', (req, res) => {
    const d = loadDeal(req, req.params.id);
    db.prepare('DELETE FROM deals WHERE id = ?').run(d.id);
    res.json({ ok: true });
  });

  api.post('/deals/:id/activity', (req, res) => {
    const d = loadDeal(req, req.params.id);
    const note = String(req.body?.note || '').trim();
    if (!note) throw new ValidationError('Write a note first');
    if (note.length > 2000) throw new ValidationError('Note is too long');
    logActivity(d.id, req.user.id, note);
    res.status(201).json({ ok: true });
  });

  // ---------- orders in hand (OIH) ----------
  function loadOrders(req, extraWhere = '', extraParams = []) {
    const s = dealScope(req.user);
    return db.prepare(`SELECT o.*, d.project_name, d.client_name, d.business_segment, d.sub_segment, d.product_segment,
        d.spec_status, d.outcome_month conv_month, d.owner_id, u.name owner_name, u.cluster owner_cluster
      FROM orders o JOIN deals d ON d.id = o.deal_id JOIN users u ON u.id = d.owner_id
      WHERE ${s.sql} ${extraWhere} ORDER BY d.outcome_month DESC, o.id DESC`).all(...s.params, ...extraParams)
      .map((o) => ({ ...o, ...metrics.orderValues(o) }));
  }

  function loadOrder(req, id) {
    const o = loadOrders(req, 'AND o.id = ?', [Number(id)])[0];
    if (!o) throw Object.assign(new Error('Order not found'), { status: 404 });
    return o;
  }

  function checkOrder(o) {
    if (o.billed_qty > o.material_qty) throw new ValidationError('Billed quantity cannot exceed the order quantity');
  }

  api.get('/orders', (req, res) => {
    let rows = loadOrders(req);
    if (req.query.balance === '1') rows = rows.filter((o) => o.bal_qty > 0);
    res.json(rows);
  });

  api.post('/orders', (req, res) => {
    const deal = loadDeal(req, req.body?.deal_id);
    if (deal.sales_status !== 'WON') throw new ValidationError('Orders can only be added to won deals');
    const data = clean('orders', req.body);
    data.product_name = data.product_name || deal.product_name;
    for (const k of ['material_qty', 'price_per_unit', 'billed_qty', 'cy_proj_qty', 'next3_proj_qty']) data[k] = data[k] ?? 0;
    checkOrder(data);
    const id = insertRow('orders', { ...data, deal_id: deal.id });
    logActivity(deal.id, req.user.id, `Order added: ${data.product_name || 'material'}`);
    res.status(201).json(loadOrder(req, id));
  });

  api.put('/orders/:id', (req, res) => {
    const prev = loadOrder(req, req.params.id);
    const data = clean('orders', req.body, { partial: true });
    for (const k of Object.keys(data)) if (data[k] === null) data[k] = 0;
    checkOrder({ ...prev, ...data });
    updateRow('orders', prev.id, data);
    res.json(loadOrder(req, prev.id));
  });

  api.delete('/orders/:id', (req, res) => {
    const o = loadOrder(req, req.params.id);
    db.prepare('DELETE FROM orders WHERE id = ?').run(o.id);
    res.json({ ok: true });
  });

  // ---------- accounts & channel partners (shared across the team) ----------
  for (const [route, table] of [['accounts', 'accounts'], ['channel', 'channel_partners']]) {
    const load = (id) => {
      const row = db.prepare(`SELECT t.*, u.name owner_name, u.cluster owner_cluster FROM ${table} t
        JOIN users u ON u.id = t.owner_id WHERE t.id = ?`).get(Number(id));
      if (!row) throw Object.assign(new Error('Record not found'), { status: 404 });
      return row;
    };
    const canEdit = (req, row) => manager(req.user) || row.owner_id === req.user.id;

    api.get(`/${route}`, (req, res) => {
      res.json(db.prepare(`SELECT t.*, u.name owner_name, u.cluster owner_cluster FROM ${table} t
        JOIN users u ON u.id = t.owner_id ORDER BY t.name COLLATE NOCASE`).all());
    });

    api.get(`/${route}/:id`, (req, res) => {
      const row = load(req.params.id);
      if (table === 'accounts') {
        const s = dealScope(req.user);
        row.deals = db.prepare(`SELECT d.id, d.project_name, d.sales_status, d.material_value_l, d.expected_conv, u.name owner_name
          FROM deals d JOIN users u ON u.id = d.owner_id WHERE d.account_id = ? AND ${s.sql} ORDER BY d.updated_at DESC`)
          .all(row.id, ...s.params);
      }
      res.json(row);
    });

    api.post(`/${route}`, (req, res) => {
      const data = clean(table, req.body);
      data.owner_id = resolveOwner(req, req.body.owner_id, req.user.id);
      res.status(201).json(load(insertRow(table, data)));
    });

    api.put(`/${route}/:id`, (req, res) => {
      const row = load(req.params.id);
      if (!canEdit(req, row)) return res.status(403).json({ error: 'Only the owner or a manager can edit this' });
      const data = clean(table, req.body, { partial: true });
      if ('owner_id' in (req.body || {})) data.owner_id = resolveOwner(req, req.body.owner_id, row.owner_id);
      updateRow(table, row.id, data);
      res.json(load(row.id));
    });

    api.delete(`/${route}/:id`, (req, res) => {
      const row = load(req.params.id);
      if (!canEdit(req, row)) return res.status(403).json({ error: 'Only the owner or a manager can delete this' });
      db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(row.id);
      res.json({ ok: true });
    });
  }

  // ---------- dashboard & analysis ----------
  function visibleDeals(req) {
    const s = dealScope(req.user);
    const where = [s.sql];
    const params = [...s.params];
    if (req.query.cluster && manager(req.user)) where.push('u.cluster = ?'), params.push(String(req.query.cluster));
    if (req.query.owner && manager(req.user)) where.push('d.owner_id = ?'), params.push(Number(req.query.owner));
    return { where: where.join(' AND '), params };
  }

  api.get('/dashboard', (req, res) => {
    const v = visibleDeals(req);
    const deals = db.prepare(`SELECT d.* FROM deals d JOIN users u ON u.id = d.owner_id WHERE ${v.where}`).all(...v.params);
    const orders = db.prepare(`SELECT o.*, d.owner_id, d.business_segment, d.product_segment FROM orders o
      JOIN deals d ON d.id = o.deal_id JOIN users u ON u.id = d.owner_id WHERE ${v.where}`).all(...v.params);
    let people;
    if (!manager(req.user)) people = [req.user];
    else {
      const where = ["active = 1 AND role = 'sales'"];
      const params = [];
      if (req.query.cluster) where.push('cluster = ?'), params.push(String(req.query.cluster));
      if (req.query.owner) where.push('id = ?'), params.push(Number(req.query.owner));
      people = db.prepare(`SELECT id, name, cluster, territory FROM users WHERE ${where.join(' AND ')}`).all(...params);
      const ownerIds = new Set([...deals.map((d) => d.owner_id), ...orders.map((o) => o.owner_id)]);
      const missing = [...ownerIds].filter((id) => !people.some((p) => p.id === id));
      if (missing.length) {
        people.push(...db.prepare(`SELECT id, name, cluster, territory FROM users WHERE id IN (${missing.map(() => '?').join(',')})`).all(...missing));
      }
    }
    const fyStartMonth = Number(getSettings(db).fy_start_month) || 4;
    const top = deals
      .filter((d) => OPEN_STATUSES.includes(d.sales_status) && ['MEGA', 'ULTRA MEGA'].includes(d.project_category))
      .sort((a, b) => (b.project_cost_cr || 0) - (a.project_cost_cr || 0)).slice(0, 10)
      .map(({ id, project_name, client_name, project_category, project_cost_cr, material_value_l, sales_status }) =>
        ({ id, project_name, client_name, project_category, project_cost_cr, material_value_l, sales_status }));
    res.json({ ...metrics.dashboard({ people, deals, orders, today: today(), fyStartMonth }), topProjects: top });
  });

  api.get('/winloss', (req, res) => {
    const v = visibleDeals(req);
    const fyStartMonth = Number(getSettings(db).fy_start_month) || 4;
    const from = /^\d{4}-\d{2}$/.test(req.query.from || '') ? req.query.from : metrics.fyStart(today(), fyStartMonth);
    const deals = db.prepare(`SELECT d.*, u.name owner_name FROM deals d JOIN users u ON u.id = d.owner_id WHERE ${v.where}`).all(...v.params);
    const closed = deals.filter((d) => ['WON', 'LOST'].includes(d.sales_status) && (d.outcome_month || '') >= from)
      .sort((a, b) => (b.outcome_month || '').localeCompare(a.outcome_month || ''));
    res.json({ ...metrics.winLoss(deals, from), deals: closed });
  });

  // ---------- CSV export ----------
  api.get('/export/:what', (req, res) => {
    const what = req.params.what.replace(/\.csv$/, '');
    let rows;
    let cols;
    const dealCols = ['id', 'owner_name', 'owner_cluster', 'owner_territory', ...Object.keys(ENTITIES.deals).filter((k) => k !== 'account_id'), 'created_at', 'updated_at'];
    if (what === 'deals') {
      const s = dealScope(req.user);
      rows = db.prepare(`SELECT d.*, u.name owner_name, u.cluster owner_cluster, u.territory owner_territory
        FROM deals d JOIN users u ON u.id = d.owner_id WHERE ${s.sql} ORDER BY d.id`).all(...s.params);
      cols = dealCols;
    } else if (what === 'orders') {
      rows = loadOrders(req);
      cols = ['id', 'deal_id', 'owner_name', 'conv_month', 'client_name', 'project_name', 'business_segment', 'product_segment',
        ...Object.keys(ENTITIES.orders), 'total_value_l', 'billed_value_l', 'bal_qty', 'bal_value_l', 'cy_proj_value_l', 'next3_value_l', 'spill_qty', 'spill_value_l'];
    } else if (what === 'accounts' || what === 'channel') {
      const table = what === 'accounts' ? 'accounts' : 'channel_partners';
      rows = db.prepare(`SELECT t.*, u.name owner_name FROM ${table} t JOIN users u ON u.id = t.owner_id ORDER BY t.name`).all();
      cols = ['id', 'owner_name', ...Object.keys(ENTITIES[table])];
    } else {
      return res.status(404).json({ error: 'Unknown export' });
    }
    const esc = (v) => {
      let s = v == null ? '' : String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // keep spreadsheet apps from running formulas
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\r\n');
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${what}-${metrics.monthKey(today())}.csv"` })
      .send('﻿' + csv);
  });

  api.use((req, res) => res.status(404).json({ error: 'Not found' }));

  // ---------- static front end ----------
  const chartJs = path.join(path.dirname(require.resolve('chart.js')), 'chart.umd.min.js');
  app.get('/vendor/chart.umd.min.js', (req, res) => res.sendFile(chartJs));
  app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong' : err.message });
  });

  return app;
}

module.exports = { createApp, MUST_WIN_LIMIT };
