// Order statuses (order in hand), shared by the list and the order page.
export const OIH_LABEL: Record<string, string> = { active: 'Active', on_hold: 'On hold', short_closed: 'Short-closed', completed: 'Completed' }
export const oihKind = (s: string) => (s === 'completed' ? 'good' : s === 'short_closed' ? 'bad' : s === 'on_hold' ? 'warn' : 'open')

const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/
export const addMonths = (key: string, n: number) => {
  const [y, m] = key.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + n, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/**
 * The projection cycle on a given day (YYYY-MM-DD, India time). Projections for the next month are made from the 22nd
 * to the 25th; on the 26th only managers can still change them; then they stay frozen until the next 22nd. Before the
 * 22nd the current month's (frozen) cycle is the one shown.
 */
export function projectionCycle(today: string) {
  const day = Number(today.slice(8, 10))
  const month = today.slice(0, 7)
  const cycle = day >= 22 ? addMonths(month, 1) : month
  const made = addMonths(cycle, -1)
  const state: WindowState = day >= 22 && day <= 25 ? 'open' : day === 26 ? 'manager' : 'closed'
  return { cycle, state, windowFrom: `${made}-22`, windowTo: `${made}-25`, managerDay: `${made}-26` }
}
export type WindowState = 'open' | 'manager' | 'closed'
/** Admin override of the window: by the dates (default), open now, or closed now. */
export const WINDOW_MODES = { auto: 'By the dates (22–25, managers on the 26th)', open: 'Open now (everyone)', closed: 'Closed now (no one)' } as const
export type WindowMode = keyof typeof WINDOW_MODES
/** Who can change this cycle's projections now. */
export const canProject = (mode: string, state: WindowState, manager: boolean) =>
  mode === 'open' ? true : mode === 'closed' ? false : state === 'open' || (state === 'manager' && manager)

/** The months a cycle reports on: this year = the cycle month to December; next 3 months = the cycle month and the 2 after. */
export const cycleMonths = (cycle: string) => ({
  year: cycle.slice(0, 4),
  next3: [cycle, addMonths(cycle, 1), addMonths(cycle, 2)],
  crossesYear: Number(cycle.slice(5, 7)) >= 11, // Nov and Dec cycles: the next 3 months run into the next year
})

/**
 * Automatic projection: the balance (packs) spread evenly over the execution months still to come, from the cycle
 * month (or the execution start, if later) to the end of the duration; whole packs, adding up exactly to the balance.
 * If the duration is over, the whole balance falls in the cycle month. No execution start or duration: no auto value.
 */
export function autoProjection(balance: number, execStart: string | null | undefined, duration: number | null | undefined, cycle: string) {
  if (!execStart || !MONTH_KEY.test(execStart) || !(Number(duration) > 0)) return null
  if (!(balance > 0)) return { nextMonthPacks: 0, cyPacks: 0, next3Packs: 0 }
  const end = addMonths(execStart, Math.ceil(Number(duration)) - 1)
  const months: string[] = []
  for (let k = execStart > cycle ? execStart : cycle; k <= end; k = addMonths(k, 1)) months.push(k)
  if (!months.length) months.push(cycle)
  const whole = Math.floor(balance)
  const base = Math.floor(whole / months.length)
  const extra = whole % months.length
  const per = months.map((k, i) => ({ k, packs: base + (i < extra ? 1 : 0) + (i === months.length - 1 ? balance - whole : 0) }))
  const { year, next3 } = cycleMonths(cycle)
  const sum = (f: (k: string) => boolean) => +per.filter((p) => f(p.k)).reduce((s, p) => s + p.packs, 0).toFixed(3)
  return { nextMonthPacks: sum((k) => k === cycle), cyPacks: sum((k) => k.startsWith(year)), next3Packs: sum((k) => next3.includes(k)) }
}
