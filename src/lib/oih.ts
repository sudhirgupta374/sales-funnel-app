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

const sumOf = (per: { k: string; packs: number }[], f: (k: string) => boolean) => +per.filter((p) => f(p.k)).reduce((s, p) => s + p.packs, 0).toFixed(3)
/** Whole packs spread evenly over n months, adding up exactly to the total (any fraction goes on the last month). */
function spreadEven(total: number, months: string[]) {
  const whole = Math.floor(total)
  const base = Math.floor(whole / months.length)
  const extra = whole % months.length
  return months.map((k, i) => ({ k, packs: base + (i < extra ? 1 : 0) + (i === months.length - 1 ? +(total - whole).toFixed(3) : 0) }))
}
/** The execution months from `from` (or the start, if later) to the end of the duration. */
function executionMonths(execStart: string, duration: number, from: string) {
  const end = addMonths(execStart, Math.ceil(duration) - 1)
  const out: string[] = []
  for (let k = execStart > from ? execStart : from; k <= end; k = addMonths(k, 1)) out.push(k)
  return out
}
const hasExecution = (execStart: string | null | undefined, duration: number | null | undefined) => !!execStart && MONTH_KEY.test(execStart) && Number(duration) > 0

/**
 * A cycle's projection from one number: the packs for next month (the cycle month). Left out, it is the automatic
 * value — the balance spread evenly over the execution months still to come, from the cycle month (or the start, if
 * later) to the end of the duration. Either way the rest of the balance is spread evenly over the execution months
 * after next month (the month after, if the duration is over), which gives the next 3 months and this year.
 * No execution start or duration: no automatic value; a typed next month then counts for all three.
 */
export function projectFrom(balance: number, execStart: string | null | undefined, duration: number | null | undefined, cycle: string, nextMonth?: number | null) {
  const typed = nextMonth != null && Number.isFinite(nextMonth)
  if (!hasExecution(execStart, duration)) {
    if (!typed) return null
    return { nextMonthPacks: nextMonth!, cyPacks: nextMonth!, next3Packs: nextMonth! }
  }
  if (!(balance > 0)) return { nextMonthPacks: typed ? nextMonth! : 0, cyPacks: typed ? nextMonth! : 0, next3Packs: typed ? nextMonth! : 0 }
  let nm = nextMonth ?? 0
  if (!typed) {
    const all = executionMonths(execStart!, Number(duration), cycle)
    nm = !all.length ? balance : all[0] === cycle ? spreadEven(balance, all)[0].packs : 0
  }
  const later = executionMonths(execStart!, Number(duration), addMonths(cycle, 1))
  const per = spreadEven(Math.max(0, +(balance - nm).toFixed(3)), later.length ? later : [addMonths(cycle, 1)])
  const { year, next3 } = cycleMonths(cycle)
  return { nextMonthPacks: nm, cyPacks: +(nm + sumOf(per, (k) => k.startsWith(year))).toFixed(3), next3Packs: +(nm + sumOf(per, (k) => next3.includes(k))).toFixed(3) }
}

/** The automatic projection (nothing typed). */
export const autoProjection = (balance: number, execStart: string | null | undefined, duration: number | null | undefined, cycle: string) =>
  projectFrom(balance, execStart, duration, cycle, null)
