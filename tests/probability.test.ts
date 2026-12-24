import { describe, expect, test } from 'vitest'
import { combinedLevel, levelFor, probabilityOf } from '../src/lib/probability.ts'

describe('win probability levels', () => {
  test('score → 10 / 30 / 70', () => {
    expect([5, 19.9, 20, 49, 50, 95].map((s) => levelFor(s).pct)).toEqual([10, 10, 30, 30, 70, 70])
  })
  test('overdue month and missing weights', () => {
    const p = probabilityOf({ salesStatusId: 1, specStatusId: 9, specHandled: false, competitorCount: 2, hasApplicator: false, expectedConv: '2026-01' },
      { 'status:1': 30, 'overdue:yes': -10 }, () => 'X', '2026-12')
    expect([p.score, p.level.pct, p.parts.map((x) => x.label)]).toEqual([20, 30, ['Status: X', 'Conversion month has passed']])
  })
  test('project level is the value-weighted average', () => {
    expect(combinedLevel([{ score: 80, valueL: 90 }, { score: 10, valueL: 10 }])!.pct).toBe(70) // 73
    expect(combinedLevel([{ score: 80, valueL: 10 }, { score: 10, valueL: 90 }])!.pct).toBe(10) // 17 → Low
  })
})
