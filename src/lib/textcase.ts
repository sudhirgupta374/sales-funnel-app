// Tidy capitalisation for master entries and company names (browser and server).
// - 'sentence' (masters):  "WET AREAS" → "Wet areas", "IN-PROCESS" → "In-process"
// - 'title' (companies, competitors): "LODHA GROUP (MACROTECH DEVELOPERS)" → "Lodha Group (Macrotech Developers)"
// Left alone: known short forms (kept in capitals), words with a digit, & or / (CLASS1, L&T, PA/PBA),
// and words that are deliberately mixed case (AquaArm, McNally).

export const SHORT_FORMS = new Set([
  'PMC', 'EPC', 'PA', 'PBA', 'IT', 'PU', 'MMA', 'NA', 'RCC', 'HDPE', 'PVC', 'MEP', 'MCGM', 'LLP', 'HO', 'RO', 'MMRDA', 'CIDCO',
])
const SMALL_WORDS = new Set(['a', 'an', 'and', 'of', 'the', 'for', 'in', 'on', 'at', 'to', 'by', 'or'])

export type CaseStyle = 'sentence' | 'title'

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()

export function tidyName(input: string, style: CaseStyle): string {
  const s = String(input ?? '').replace(/\s+/g, ' ').trim()
  let first = true
  // Words are runs of letters/digits plus & / ' . ; everything else (spaces, brackets, hyphens) separates them.
  return s.replace(/[\p{L}\p{N}&/'.]+/gu, (w) => {
    const isFirst = first
    first = false
    if (/[\d&/]/.test(w)) return w
    const bare = w.replace(/[.']/g, '')
    if (SHORT_FORMS.has(bare.toUpperCase())) return w.toUpperCase()
    if (/\p{Ll}/u.test(w) && /\p{Lu}/u.test(w.slice(1))) return w // AquaArm, McNally
    if (style === 'title') return !isFirst && SMALL_WORDS.has(w.toLowerCase()) ? w.toLowerCase() : cap(w)
    return isFirst ? cap(w) : w.toLowerCase()
  })
}
