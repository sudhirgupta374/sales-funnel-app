const crypto = require('node:crypto');

const SESSION_DAYS = 30;
const COOKIE = 'sf_session';

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  const [scheme, saltHex, hashHex] = String(stored).split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 8) return 'Password must be at least 8 characters';
  return null;
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expires);
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(new Date().toISOString());
  return token;
}

function sessionCookie(req, token, maxAgeSec) {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`;
}

const PUBLIC_USER = 'id, name, email, role, region, cluster, territory, active';

// Attaches req.user when a valid session cookie is present.
function sessionMiddleware(db) {
  const find = db.prepare(`
    SELECT ${PUBLIC_USER.split(', ').map((c) => 'u.' + c).join(', ')}
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND s.expires_at > ? AND u.active = 1`);
  return (req, _res, next) => {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (token) {
      req.user = find.get(token, new Date().toISOString()) || null;
      req.sessionToken = token;
    }
    next();
  };
}

function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Not signed in' });
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Not signed in' });
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Not allowed' });
    next();
  };
}

const isManager = (user) => user.role === 'manager' || user.role === 'admin';

// Simple in-memory throttle for login attempts.
const attempts = new Map();
function loginThrottled(key) {
  const now = Date.now();
  const rec = attempts.get(key) || { count: 0, since: now };
  if (now - rec.since > 15 * 60e3) { rec.count = 0; rec.since = now; }
  rec.count += 1;
  attempts.set(key, rec);
  return rec.count > 10;
}
function clearThrottle(key) { attempts.delete(key); }

module.exports = {
  COOKIE, SESSION_DAYS, PUBLIC_USER, hashPassword, verifyPassword, validatePassword, createSession,
  sessionCookie, sessionMiddleware, requireUser, requireRole, isManager, loginThrottled, clearThrottle,
};
