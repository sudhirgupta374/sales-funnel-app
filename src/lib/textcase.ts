// Names (masters, companies, competitors, cities) are kept exactly as the user typed them: capitals and small letters
// are never changed (ABB India, CPWD, Delhi Metro Rail Corporation (DMRC)). Only stray spaces are cleaned up.
// Duplicate checks still compare names without regard to case.

export type CaseStyle = 'sentence' | 'title'

/** Trims and collapses runs of spaces; the letters are left exactly as typed. (`style` is kept for callers; it no longer changes case.) */
export function tidyName(input: string, _style?: CaseStyle): string {
  return String(input ?? '').replace(/\s+/g, ' ').trim()
}
