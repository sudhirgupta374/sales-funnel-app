// Win probability (hybrid): the open sales status gives a base %, then weightage points are added or taken away
// for the specification status, "handled by specifications", the number of competitors, an applicator being
// assigned and an overdue conversion month. The score is shown as one of three levels: 10%, 30% or 70%.
// All numbers come from the admin master "Win probability" (table probability_weights).

export type Weights = Record<string, number>

export const LEVELS = [
  { pct: 10, label: 'Low' },
  { pct: 30, label: 'Medium' },
  { pct: 70, label: 'High' },
] as const
export type Level = (typeof LEVELS)[number]

/** Nearest level: under 20 → 10%, 20 to under 50 → 30%, 50 or more → 70%. */
export function levelFor(score: number): Level {
  return score >= 50 ? LEVELS[2] : score >= 20 ? LEVELS[1] : LEVELS[0]
}

/** The fixed factors (besides the per-status base % and the per-specification-status points). */
export const FACTORS: { key: string; group: string; label: string; def: number }[] = [
  { key: 'specHandled:yes', group: 'Handled by specifications', label: 'Yes', def: 10 },
  { key: 'competitors:0-1', group: 'Number of competitors', label: '0 or 1', def: 5 },
  { key: 'competitors:2', group: 'Number of competitors', label: '2', def: 0 },
  { key: 'competitors:3+', group: 'Number of competitors', label: '3 or more', def: -10 },
  { key: 'applicator:yes', group: 'Applicator (PA) assigned', label: 'Yes', def: 5 },
  { key: 'overdue:yes', group: 'Expected conversion month has passed', label: 'Yes', def: -10 },
]

/** Starting values when an entry has no weight yet (matched by name, case-insensitive). */
export const DEFAULT_STATUS_BASE: Record<string, number> = { inprocess: 10, quoted: 30, negotiation: 60 }
export const DEFAULT_SPEC_POINTS: Record<string, number> = { approved: 20, class1: 15, class2: 10, notapproved: -15 }
/** Name key for the defaults: lower case, no spaces or hyphens ("Class 1" = "CLASS1", "In-process" = "inprocess"). */
export const defaultKey = (name: string) => name.toLowerCase().replace(/[\s-]+/g, '')
export const FALLBACK_STATUS_BASE = 10

export interface ProbabilityInput {
  salesStatusId: number
  specStatusId: number | null
  specHandled: boolean
  competitorCount: number
  hasApplicator: boolean
  expectedConv: string | null | undefined
}

export interface Probability { score: number; level: Level; parts: { label: string; points: number }[] }

/**
 * The win probability of an open opportunity. `nameOf` gives master names for the breakdown;
 * `today` is a YYYY-MM month key.
 */
export function probabilityOf(o: ProbabilityInput, w: Weights, nameOf: (id: number | null) => string, today: string): Probability {
  const parts: { label: string; points: number }[] = []
  const base = w[`status:${o.salesStatusId}`] ?? FALLBACK_STATUS_BASE
  parts.push({ label: `Status: ${nameOf(o.salesStatusId)}`, points: base })
  const add = (label: string, points: number | undefined) => { if (points) parts.push({ label, points }) }
  if (o.specStatusId) add(`Specification: ${nameOf(o.specStatusId)}`, w[`spec:${o.specStatusId}`])
  if (o.specHandled) add('Handled by specifications', w['specHandled:yes'])
  const comp = o.competitorCount <= 1 ? '0-1' : o.competitorCount === 2 ? '2' : '3+'
  add(`${o.competitorCount} competitor${o.competitorCount === 1 ? '' : 's'}`, w[`competitors:${comp}`])
  if (o.hasApplicator) add('Applicator assigned', w['applicator:yes'])
  if (o.expectedConv && o.expectedConv < today) add('Conversion month has passed', w['overdue:yes'])
  const score = parts.reduce((s, p) => s + p.points, 0)
  return { score, level: levelFor(score), parts }
}

/** One level for several open opportunities: their scores averaged by value (equal weights when all values are 0). */
export function combinedLevel(items: { score: number; valueL: number }[]): Level | null {
  if (!items.length) return null
  const total = items.reduce((s, i) => s + i.valueL, 0)
  const score = total > 0 ? items.reduce((s, i) => s + i.score * i.valueL, 0) / total : items.reduce((s, i) => s + i.score, 0) / items.length
  return levelFor(score)
}
