// Duplicate detection for company and project names.
// Names are normalised (lower case, punctuation and common company suffixes removed) and then compared;
// two names are "similar" when they are at least 90% alike.

const SUFFIXES = new Set([
  'pvt', 'private', 'ltd', 'limited', 'llp', 'llc', 'inc', 'india', 'co', 'company', 'corp', 'corporation',
  'and', 'associates', 'the', 'group', 'p',
])

export function normalizeName(name: string) {
  const words = name.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean)
  const kept = words.filter((w) => !SUFFIXES.has(w))
  return (kept.length ? kept : words).join(' ')
}

function levenshtein(a: string, b: string) {
  if (a === b) return 0
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[b.length]
}

/** 0–1: how alike two names are after normalising (spaces ignored). */
export function similarity(a: string, b: string) {
  const x = normalizeName(a).replace(/ /g, '')
  const y = normalizeName(b).replace(/ /g, '')
  if (!x || !y) return 0
  if (x === y) return 1
  return 1 - levenshtein(x, y) / Math.max(x.length, y.length)
}

export const SIMILAR_THRESHOLD = 0.9

export function findSimilar<T extends { name: string }>(name: string, rows: T[], threshold = SIMILAR_THRESHOLD) {
  return rows
    .map((r) => ({ row: r, score: similarity(name, r.name) }))
    .filter((m) => m.score >= threshold)
    .sort((a, b) => b.score - a.score)
    .map((m) => m.row)
}
