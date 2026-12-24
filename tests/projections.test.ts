import { describe, expect, test } from 'vitest'
import { autoProjection, canProject, projectionCycle } from '../src/lib/oih.ts'

describe('projection cycle', () => {
  test('made 22–25 for the next month; managers on the 26th; frozen otherwise', () => {
    expect(projectionCycle('2026-12-21')).toMatchObject({ cycle: '2026-12', state: 'closed' })
    expect(projectionCycle('2026-12-22')).toMatchObject({ cycle: '2027-01', state: 'open', windowFrom: '2026-12-22', windowTo: '2026-12-25' })
    expect(projectionCycle('2026-12-25')).toMatchObject({ cycle: '2027-01', state: 'open' })
    expect(projectionCycle('2026-12-26')).toMatchObject({ cycle: '2027-01', state: 'manager' })
    expect(projectionCycle('2026-12-27')).toMatchObject({ cycle: '2027-01', state: 'closed' })
  })
  test('who can change projections', () => {
    expect([canProject('auto', 'open', false), canProject('auto', 'manager', false), canProject('auto', 'manager', true), canProject('auto', 'closed', true)])
      .toEqual([true, false, true, false])
    expect([canProject('open', 'closed', false), canProject('closed', 'open', true)]).toEqual([true, false])
  })
})

describe('automatic projection', () => {
  test('₹24 L over 24 months from Feb (as 2,400 packs of ₹1,000)', () => {
    // January cycle: this year = Feb–Dec (11 months), next 3 months = Jan–Mar (only Feb and Mar), spill over 13 months
    expect(autoProjection(2400, '2027-02', 24, '2027-01')).toEqual({ nextMonthPacks: 0, cyPacks: 1100, next3Packs: 200 })
    // February cycle: next 3 months = Feb–Apr
    expect(autoProjection(2400, '2027-02', 24, '2027-02')).toEqual({ nextMonthPacks: 100, cyPacks: 1100, next3Packs: 300 })
    // Starting in March: 10 months this year
    expect(autoProjection(2400, '2027-03', 24, '2027-01')).toEqual({ nextMonthPacks: 0, cyPacks: 1000, next3Packs: 100 })
  })
  test('₹20 L from Jan 2027 over 20 months, billing ₹3 L in January (packs of ₹1,000)', () => {
    expect(autoProjection(2000, '2027-01', 20, '2027-01')).toEqual({ nextMonthPacks: 100, cyPacks: 1200, next3Packs: 300 }) // 1 L a month
    const feb = autoProjection(2000, '2027-01', 20, '2027-02')! // nothing billed: 19 months left → 1.05 L
    expect([feb.nextMonthPacks, feb.next3Packs, feb.cyPacks]).toEqual([106, 318, 1160])
    const mar = autoProjection(1700, '2027-01', 20, '2027-03')! // ₹3 L billed: 18 months left → 0.94 L
    expect([mar.nextMonthPacks, mar.next3Packs, mar.cyPacks]).toEqual([95, 285, 948])
  })
  test('after billing, the balance is spread over the remaining months', () => {
    // ₹20 L left after 3 months: 21 months remain (May 2027 – Jan 2029); whole packs that add up to the balance
    const a = autoProjection(2000, '2027-02', 24, '2027-05')!
    expect(a.cyPacks).toBe(765) // 8 months: 5 × 96 + 3 × 95
    expect(autoProjection(2000, '2027-02', 24, '2029-01')).toEqual({ nextMonthPacks: 2000, cyPacks: 2000, next3Packs: 2000 }) // last month: everything left
  })
  test('duration over, nothing left, or no execution details', () => {
    expect(autoProjection(50, '2025-01', 3, '2027-01')).toEqual({ nextMonthPacks: 50, cyPacks: 50, next3Packs: 50 })
    expect(autoProjection(0, '2027-02', 24, '2027-01')).toEqual({ nextMonthPacks: 0, cyPacks: 0, next3Packs: 0 })
    expect(autoProjection(50, '', 24, '2027-01')).toBeNull()
    expect(autoProjection(50, '2027-02', null, '2027-01')).toBeNull()
  })
})
