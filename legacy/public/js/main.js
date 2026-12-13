import { api } from './api.js';
import { h, mount, field, readForm, toast } from './ui.js';
import { state } from './state.js';
import * as dashboard from './views/dashboard.js';
import * as deals from './views/deals.js';
import * as orders from './views/orders.js';
import * as winloss from './views/winloss.js';
import * as mustwin from './views/mustwin.js';
import * as directory from './views/directory.js';
import * as admin from './views/admin.js';

const app = document.getElementById('app');

const NAV = [
  ['#/', 'Dashboard', dashboard.render],
  ['#/deals', 'Funnel', deals.renderList],
  ['#/orders', 'Order book', orders.render],
  ['#/winloss', 'Win / Loss', winloss.render],
  ['#/mustwin', 'Must win', mustwin.render],
  ['#/accounts', 'Accounts', directory.renderAccounts],
  ['#/channel', 'Channel', directory.renderChannel],
];

const ROUTES = [
  [/^#\/deals\/new$/, deals.renderNew],
  [/^#\/deals\/(\d+)$/, deals.renderDetail],
  [/^#\/accounts\/(\d+)$/, directory.renderAccountDetail],
  [/^#\/admin$/, admin.render],
  [/^#\/me$/, admin.renderMe],
  ...NAV.map(([hash, , fn]) => [new RegExp(`^${hash.replace('/', '\\/')}$`), fn]),
];

async function start() {
  try {
    const s = await api.get('/session');
    if (s.needsSetup) return renderAuth('setup');
    if (!s.user) return renderAuth('login');
    state.user = s.user;
    await state.loadMeta();
    renderShell();
  } catch (err) {
    mount(app, h('div', { class: 'auth' }, h('div', { class: 'card' }, h('h1', {}, 'Cannot reach the server'), h('p', { class: 'muted' }, err.message))));
  }
}

function renderAuth(mode) {
  const setup = mode === 'setup';
  const err = h('div');
  const fields = setup
    ? [
      { name: 'name', label: 'Your name', required: true, autocomplete: 'name' },
      { name: 'email', label: 'Email', type: 'email', required: true, autocomplete: 'email' },
      { name: 'password', label: 'Password (8+ characters)', type: 'password', required: true, autocomplete: 'new-password' },
      { name: 'region', label: 'Region', placeholder: 'e.g. WEST1' },
      { name: 'cluster', label: 'Cluster', placeholder: 'e.g. MUMBAI' },
    ]
    : [
      { name: 'email', label: 'Email', type: 'email', required: true, autocomplete: 'username' },
      { name: 'password', label: 'Password', type: 'password', required: true, autocomplete: 'current-password' },
    ];
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const btn = form.querySelector('button');
      btn.disabled = true;
      try {
        await api.post(setup ? '/setup' : '/login', readForm(form));
        location.hash = '#/';
        start();
      } catch (ex) {
        mount(err, h('div', { class: 'error-box' }, ex.message));
        btn.disabled = false;
      }
    },
  }, fields.map((f) => field(f)), err, h('button', { class: 'primary', type: 'submit' }, setup ? 'Create admin account' : 'Sign in'));
  mount(app, h('div', { class: 'auth' }, h('div', { class: 'card' },
    h('h1', {}, 'Sales Funnel'),
    h('p', { class: 'muted', style: { margin: 0 } }, setup
      ? 'First run: create the admin account. You can add your team afterwards.'
      : 'Sign in to your team workspace.'),
    form)));
}

let mainEl;
function renderShell() {
  const isAdmin = state.user.role === 'admin';
  const links = [...NAV.map(([hash, label]) => [hash, label]), ...(isAdmin ? [['#/admin', 'Team & settings']] : [])];
  const nav = h('nav', { class: 'nav', 'aria-label': 'Main' }, links.map(([hash, label]) => h('a', { href: hash, 'data-hash': hash }, label)));
  mainEl = h('main', { class: 'main', id: 'main' });
  const shell = h('div', { class: 'shell' },
    h('aside', { class: 'sidebar' },
      h('div', { class: 'brand' }, state.meta.settings.company_name || 'Sales Funnel', h('small', {}, 'Values in ₹ lakhs')),
      nav,
      h('div', { class: 'spacer' }),
      h('div', { class: 'who' },
        h('div', {}, h('strong', {}, state.user.name)),
        h('div', { class: 'role' }, [state.user.role, state.user.territory || state.user.cluster].filter(Boolean).join(' · ')),
        h('div', { style: { marginTop: '8px', display: 'flex', gap: '12px' } },
          h('a', { href: '#/me' }, 'My account'),
          h('button', { class: 'link', onclick: logout }, 'Sign out')))),
    mainEl);
  shell.addEventListener('click', (e) => {
    if (e.target.closest('.nav a')) shell.classList.remove('nav-open');
  });
  state.toggleNav = () => shell.classList.toggle('nav-open');
  mount(app, shell);
  route();
}

async function logout() {
  await api.post('/logout').catch(() => {});
  state.user = null;
  renderAuth('login');
}

let routeToken = 0;
async function route() {
  if (!mainEl || !state.user) return;
  const hash = location.hash || '#/';
  for (const a of document.querySelectorAll('.nav a')) {
    const target = a.dataset.hash;
    a.classList.toggle('active', target === '#/' ? hash === '#/' : hash.startsWith(target));
  }
  const match = ROUTES.map(([re, fn]) => [hash.match(re), fn]).find(([m]) => m);
  const token = ++routeToken;
  state.destroyCharts();
  mount(mainEl, h('div', { class: 'muted' }, 'Loading…'));
  if (!match) return mount(mainEl, h('div', { class: 'empty' }, 'Page not found. ', h('a', { href: '#/' }, 'Go to the dashboard')));
  const [m, fn] = match;
  try {
    await state.freshMeta();
    const view = await fn(...m.slice(1));
    if (token === routeToken) { mount(mainEl, view); state.flushMount(); }
  } catch (err) {
    if (token === routeToken) mount(mainEl, h('div', { class: 'error-box' }, err.message));
  }
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);
window.addEventListener('signed-out', () => {
  if (state.user) { state.user = null; toast('Your session ended. Please sign in again.', 'error'); renderAuth('login'); }
});
state.rerender = route;
start();
