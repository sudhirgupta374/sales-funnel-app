// Small DOM helpers. Text is always set via textContent so user data cannot inject markup.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function mount(target, ...children) {
  target.replaceChildren();
  append(target, children);
}

// ---------- formatting ----------
const nf = (d) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: d, minimumFractionDigits: 0 });
export const fmtNum = (v, d = 2) => (v == null || v === '' ? '' : nf(d).format(Number(v)));
export const fmtL = (v) => (v == null || v === '' ? '' : `₹${fmtNum(v, 2)} L`);
export const fmtPct = (v) => (v == null ? '–' : `${Math.round(v * 100)}%`);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fmtMonth = (k) => {
  if (!k || !/^\d{4}-\d{2}$/.test(k)) return k || '';
  const [y, m] = k.split('-');
  return `${MONTHS[Number(m) - 1]} ${y}`;
};
export const fmtDate = (s) => (s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '');
export const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const badge = (text, cls = text) => (text ? h('span', { class: `badge ${cls}` }, text) : '');

// ---------- feedback ----------
let toastTimer;
export function toast(message, kind = '') {
  document.querySelector('.toast')?.remove();
  const el = h('div', { class: `toast ${kind}`, role: 'status' }, message);
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), kind === 'error' ? 5000 : 2500);
}

export function modal(title, body, { size = '' } = {}) {
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const back = h('div', { class: 'modal-back', onmousedown: (e) => { if (e.target === back) close(); } },
    h('div', { class: `modal ${size}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'modal-head' }, h('h2', { style: { margin: 0 } }, title), h('button', { onclick: close, 'aria-label': 'Close' }, '✕')),
      body));
  document.addEventListener('keydown', onKey);
  document.body.append(back);
  back.querySelector('input, select, textarea')?.focus();
  return close;
}

export function confirmBox(message, { ok = 'Delete', danger = true } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; close(); resolve(v); } };
    const close = modal('Please confirm', h('div', {},
      h('p', {}, message),
      h('div', { class: 'form-actions' },
        h('button', { onclick: () => finish(false) }, 'Cancel'),
        h('button', { class: danger ? 'danger' : 'primary', onclick: () => finish(true) }, ok))), { size: 'small' });
  });
}

// ---------- forms ----------
// field: {name, label, type: text|number|select|month|textarea|checkbox|email|password, options, required, hint, wide, list, step}
export function field(f, value) {
  const id = `f_${f.name}_${Math.random().toString(36).slice(2, 7)}`;
  let input;
  if (f.type === 'select') {
    input = h('select', { id, name: f.name, required: f.required },
      f.noBlank ? null : h('option', { value: '' }, f.placeholder || '—'),
      (f.options || []).map((o) => {
        const [val, text] = Array.isArray(o) ? o : typeof o === 'object' ? [o.value, o.label] : [o, o];
        return h('option', { value: String(val), selected: String(value ?? '') === String(val) }, text);
      }));
  } else if (f.type === 'textarea') {
    input = h('textarea', { id, name: f.name, required: f.required, rows: f.rows || 3 });
    input.value = value ?? '';
  } else if (f.type === 'checkbox') {
    input = h('input', { id, name: f.name, type: 'checkbox', checked: !!value });
    return h('div', { class: `field check ${f.wide ? 'wide' : ''}` }, input, h('label', { for: id }, f.label));
  } else {
    input = h('input', {
      id, name: f.name, type: f.type || 'text', required: f.required, list: f.list,
      step: f.type === 'number' ? (f.step || 'any') : null, min: f.type === 'number' ? (f.min ?? 0) : null,
      max: f.max, autocomplete: f.autocomplete || 'off', placeholder: f.placeholder,
    });
    input.value = value ?? '';
  }
  return h('div', { class: `field ${f.wide ? 'wide' : ''}` },
    h('label', { for: id }, f.label, f.required ? ' *' : ''), input, f.hint ? h('div', { class: 'hint' }, f.hint) : null);
}

export function readForm(form) {
  const out = {};
  for (const el of form.querySelectorAll('input[name], select[name], textarea[name]')) {
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else out[el.name] = el.value;
  }
  return out;
}

export function table(columns, rows, { onRow, empty = 'Nothing here yet.', footer } = {}) {
  if (!rows.length) return h('div', { class: 'table-wrap' }, h('div', { class: 'empty' }, empty));
  return h('div', { class: 'table-wrap' }, h('table', {},
    h('thead', {}, h('tr', {}, columns.map((c) => h('th', { class: c.num ? 'num' : '' }, c.label)))),
    h('tbody', {}, rows.map((r) => h('tr', {
      class: onRow ? 'clickable' : '', tabindex: onRow ? 0 : null,
      onclick: onRow ? () => onRow(r) : null,
      onkeydown: onRow ? (e) => { if (e.key === 'Enter') onRow(r); } : null,
    }, columns.map((c) => h('td', { class: c.num ? 'num' : '' }, c.render ? c.render(r) : r[c.key]))))),
    footer ? h('tfoot', {}, h('tr', {}, columns.map((c) => h('td', { class: c.num ? 'num' : '' }, footer[c.key] ?? '')))) : null));
}

export function kpi(label, value, sub, cls = '') {
  return h('div', { class: `card kpi ${cls}` }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), sub ? h('div', { class: 'sub' }, sub) : null);
}

export function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function debounce(fn, ms = 250) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
