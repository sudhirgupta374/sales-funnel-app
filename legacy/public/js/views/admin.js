import { api } from '../api.js';
import { h, mount, field, readForm, table, badge, toast, modal } from '../ui.js';
import { state, pageHead } from '../state.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export async function render() {
  if (state.user.role !== 'admin') return h('div', { class: 'error-box' }, 'Only admins can open this page.');
  const users = await api.get('/users');
  const refresh = async () => { await state.loadMeta(); state.rerender(); };

  const userDialog = (u = {}) => {
    const isNew = !u.id;
    const err = h('div');
    const form = h('form', {},
      h('div', { class: 'form-grid' },
        field({ name: 'name', label: 'Name', required: true }, u.name),
        field({ name: 'email', label: 'Email', type: 'email', required: true }, u.email),
        field({ name: 'role', label: 'Role', type: 'select', noBlank: true,
          options: [['sales', 'Sales — sees own deals'], ['manager', 'Manager — sees all deals'], ['admin', 'Admin — manager + team settings']] }, u.role || 'sales'),
        field({ name: 'region', label: 'Region', placeholder: 'e.g. WEST1' }, u.region),
        field({ name: 'cluster', label: 'Cluster', placeholder: 'e.g. MUMBAI', list: 'clusters' }, u.cluster),
        field({ name: 'territory', label: 'Territory', placeholder: 'e.g. CS_Navi Mumbai' }, u.territory),
        field({ name: 'password', label: isNew ? 'Temporary password' : 'Reset password', type: 'password', required: isNew,
          autocomplete: 'new-password', hint: isNew ? 'At least 8 characters. Ask them to change it after signing in.' : 'Leave blank to keep the current password' }),
        !isNew ? field({ name: 'active', label: 'Active (can sign in)', type: 'checkbox' }, u.active) : null),
      h('datalist', { id: 'clusters' }, state.clusters.map((c) => h('option', { value: c }))),
      err,
      h('div', { class: 'form-actions' }, h('button', { class: 'primary', type: 'submit' }, isNew ? 'Add person' : 'Save')));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const data = readForm(form);
      if (!data.password) delete data.password;
      try {
        if (isNew) await api.post('/users', data); else await api.put(`/users/${u.id}`, data);
        close();
        toast(isNew ? 'Person added' : 'Saved');
        refresh();
      } catch (ex) { mount(err, h('div', { class: 'error-box' }, ex.message)); }
    });
    const close = modal(isNew ? 'Add a team member' : u.name, form);
  };

  const settings = state.meta.settings;
  const settingsForm = h('form', {},
    h('div', { class: 'form-grid' },
      field({ name: 'company_name', label: 'Workspace name', required: true }, settings.company_name),
      field({ name: 'fy_start_month', label: 'Financial year starts in', type: 'select', noBlank: true,
        options: MONTHS.map((m, i) => [i + 1, m]), hint: 'Used for "YTD" loss and win-loss periods' }, settings.fy_start_month)),
    h('div', { class: 'form-actions' }, h('button', { class: 'primary', type: 'submit' }, 'Save settings')));
  settingsForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api.put('/settings', readForm(settingsForm)); toast('Settings saved'); await state.loadMeta(); location.reload(); } catch (ex) { toast(ex.message, 'error'); }
  });

  const productForm = h('form', { class: 'filters' },
    h('div', { class: 'field search' }, field({ name: 'name', label: 'New product name', required: true })),
    field({ name: 'family', label: 'Family', list: 'families' }),
    field({ name: 'category', label: 'Category', type: 'select', options: ['FOCUS PRODUCTS', 'STAR PRODUCTS', 'FIGHTER PRODUCTS'] }),
    h('datalist', { id: 'families' }, Object.keys(state.meta.familySegment).map((f) => h('option', { value: f }))),
    h('button', { class: 'primary', type: 'submit' }, 'Add product'));
  productForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api.post('/products', readForm(productForm)); toast('Product added'); refresh(); } catch (ex) { toast(ex.message, 'error'); }
  });

  const productTable = h('div');
  const drawProducts = (q = '') => {
    const rows = state.meta.products.filter((p) => !q || p.name.toLowerCase().includes(q) || p.family.toLowerCase().includes(q));
    mount(productTable, table([
      { label: 'Product', key: 'name' },
      { label: 'Family', key: 'family' },
      { label: 'Category', key: 'category' },
      { label: 'In catalogue', render: (p) => h('input', { type: 'checkbox', checked: !!p.active, 'aria-label': `${p.name} active`, onchange: async (e) => {
        try { await api.put(`/products/${p.id}`, { active: e.target.checked }); p.active = e.target.checked ? 1 : 0; } catch (ex) { toast(ex.message, 'error'); }
      } }) },
    ], rows.slice(0, 300)));
  };
  drawProducts();
  const productSearch = h('input', { type: 'search', placeholder: 'Filter products…', 'aria-label': 'Filter products', oninput: (e) => drawProducts(e.target.value.trim().toLowerCase()) });

  return h('div', {},
    pageHead('Team & settings', h('button', { class: 'primary', onclick: () => userDialog() }, '+ Add team member')),
    h('div', { class: 'section' }, h('h2', {}, 'Team'),
      table([
        { label: 'Name', render: (u) => h('strong', {}, u.name) },
        { label: 'Email', key: 'email' },
        { label: 'Role', render: (u) => badge(u.role, u.role === 'admin' ? 'warn' : '') },
        { label: 'Region', key: 'region' },
        { label: 'Cluster', key: 'cluster' },
        { label: 'Territory', key: 'territory' },
        { label: 'Status', render: (u) => (u.active ? badge('Active', 'good') : badge('Inactive', 'bad')) },
      ], users, { onRow: userDialog })),
    h('div', { class: 'card section' }, h('h2', {}, 'Settings'), settingsForm),
    h('div', { class: 'section' }, h('h2', {}, `Product catalogue (${state.meta.products.length})`),
      h('p', { class: 'muted' }, 'Suggested when entering deals and orders. Untick to hide a product from suggestions.'),
      productForm, h('div', { class: 'filters' }, h('div', { class: 'field search' }, productSearch)), productTable));
}

export async function renderMe() {
  const err = h('div');
  const form = h('form', {},
    h('div', { class: 'form-grid' },
      field({ name: 'current', label: 'Current password', type: 'password', required: true, autocomplete: 'current-password' }),
      field({ name: 'password', label: 'New password (8+ characters)', type: 'password', required: true, autocomplete: 'new-password' })),
    err,
    h('div', { class: 'form-actions' }, h('button', { class: 'primary', type: 'submit' }, 'Change password')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api.post('/me/password', readForm(form)); form.reset(); mount(err); toast('Password changed'); } catch (ex) { mount(err, h('div', { class: 'error-box' }, ex.message)); }
  });
  const u = state.user;
  return h('div', {},
    pageHead('My account'),
    h('div', { class: 'grid two' },
      h('div', { class: 'card' }, h('h2', {}, u.name),
        h('p', { class: 'muted' }, u.email),
        h('p', {}, `Role: ${u.role}`, h('br'), `Region / cluster / territory: ${[u.region, u.cluster, u.territory].filter(Boolean).join(' / ') || '–'}`),
        h('p', { class: 'muted' }, 'Ask an admin to change your role or territory.')),
      h('div', { class: 'card' }, h('h2', {}, 'Change password'), form)));
}
