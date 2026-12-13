import { api } from './api.js';
import { h, cssVar } from './ui.js';

const charts = [];
const mountQueue = [];

export const state = {
  user: null,
  meta: null,
  rerender: () => {},
  toggleNav: () => {},

  async loadMeta() {
    this.meta = await api.get('/meta');
    this.user = this.meta.user;
    this.metaAt = Date.now();
  },
  async freshMeta() {
    if (!this.metaAt || Date.now() - this.metaAt > 30e3) await this.loadMeta();
  },

  // Active users plus `keepId` (e.g. a record's current owner), so an owner select never silently changes.
  ownerOptions(keepId) {
    return this.meta.users.filter((u) => u.active || u.id === keepId).map((u) => [u.id, u.active ? u.name : `${u.name} (inactive)`]);
  },

  get isManager() { return this.user && (this.user.role === 'manager' || this.user.role === 'admin'); },
  get lists() { return this.meta.lists; },
  get activeUsers() { return this.meta.users.filter((u) => u.active); },
  get clusters() { return [...new Set(this.meta.users.map((u) => u.cluster).filter(Boolean))].sort(); },

  // Run after the current view is in the document (charts need layout).
  onMount(fn) { mountQueue.push(fn); },
  flushMount() { while (mountQueue.length) mountQueue.shift()(); },

  chart(canvas, config) {
    if (!window.Chart) return null;
    const c = new window.Chart(canvas, config);
    charts.push(c);
    return c;
  },
  destroyCharts() { while (charts.length) charts.pop().destroy(); mountQueue.length = 0; },
};

export function pageHead(title, ...actions) {
  return h('div', { class: 'page-head' },
    h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } },
      h('button', { class: 'menu-btn', onclick: () => state.toggleNav(), 'aria-label': 'Menu' }, '☰'),
      h('h1', {}, title)),
    h('div', { class: 'actions' }, actions));
}

export function chartTheme() {
  return {
    text: cssVar('--muted'),
    grid: cssVar('--border'),
    series: ['--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5'].map(cssVar),
  };
}

export function baseChartOptions({ horizontal = false, legend = false, money = true } = {}) {
  const t = chartTheme();
  const tick = (v) => (money ? `₹${new Intl.NumberFormat('en-IN', { notation: 'compact' }).format(v)} L` : v);
  const valueAxis = { beginAtZero: true, grid: { color: t.grid }, ticks: { color: t.text, callback: tick }, border: { display: false } };
  const catAxis = { grid: { display: false }, ticks: { color: t.text, autoSkip: !horizontal, maxRotation: 0 }, border: { color: t.grid } };
  return {
    responsive: true,
    maintainAspectRatio: false,
    indexAxis: horizontal ? 'y' : 'x',
    plugins: {
      legend: { display: legend, labels: { color: t.text, boxWidth: 12 } },
      tooltip: {
        callbacks: {
          label: (ctx) => {
            const v = horizontal ? ctx.parsed.x : ctx.parsed.y;
            return `${ctx.dataset.label ? ctx.dataset.label + ': ' : ''}${money ? '₹' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(v) + ' L' : v}`;
          },
        },
      },
    },
    scales: horizontal ? { x: valueAxis, y: catAxis } : { x: catAxis, y: valueAxis },
  };
}

export function personName(id) {
  return state.meta.users.find((u) => u.id === id)?.name || '';
}
