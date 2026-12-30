import { describe, expect, it } from 'vitest'
import { calculateSafeToSpendToday } from './safeSpend'
import type { RecurringBillRecord, SavingsGoalRecord } from './database'

const bill = (id: number, amountNgwee: number, dueDate: string, paid = false): RecurringBillRecord => ({ id, name: `Bill ${id}`, amountNgwee, dueDate, frequency: 'monthly', accountId: 1, paid })
const goal = (id: number, setAsideNgwee: number): SavingsGoalRecord => ({ id, name: `Goal ${id}`, targetNgwee: 100_000, savedNgwee: 0, setAsideNgwee })

describe('safe to spend today', () => {
  it('subtracts unpaid bills due before income and savings set aside, then divides by remaining days', () => {
    const result = calculateSafeToSpendToday({
      totalBalanceNgwee: 1_000_000,
      bills: [bill(1, 100_000, '2026-12-31'), bill(2, 50_000, '2027-01-03'), bill(3, 20_000, '2026-12-30', true)],
      goals: [goal(1, 250_000), goal(2, 50_000)],
      nextIncomeDate: '2027-01-04',
      today: '2027-01-01',
    })
    expect(result.billsDueNgwee).toBe(150_000)
    expect(result.savingsSetAsideNgwee).toBe(300_000)
    expect(result.remainderNgwee).toBe(550_000)
    expect(result.daysUntilIncome).toBe(3)
    expect(result.safeToSpendNgwee).toBe(183_333)
  })

  it('keeps a negative daily result negative instead of clamping it to zero', () => {
    const result = calculateSafeToSpendToday({ totalBalanceNgwee: 100, bills: [bill(1, 1_000, '2026-12-31')], goals: [goal(1, 100)], nextIncomeDate: '2027-01-02', today: '2027-01-01' })
    expect(result.remainderNgwee).toBe(-1_000)
    expect(result.safeToSpendNgwee).toBe(-1_000)
  })

  it('returns zero and reports a past income date', () => {
    const result = calculateSafeToSpendToday({ totalBalanceNgwee: 500_000, bills: [bill(1, 100_000, '2026-12-30')], goals: [goal(1, 50_000)], nextIncomeDate: '2026-12-31', today: '2027-01-01' })
    expect(result.daysUntilIncome).toBe(-1)
    expect(result.isPastIncomeDate).toBe(true)
    expect(result.safeToSpendNgwee).toBe(0)
  })

  it('returns zero until a valid next income date is set', () => {
    const result = calculateSafeToSpendToday({ totalBalanceNgwee: 500_000, bills: [bill(1, 100_000, '2027-01-02')], goals: [goal(1, 50_000)], nextIncomeDate: '', today: '2027-01-01' })
    expect(result.hasNextIncomeDate).toBe(false)
    expect(result.daysUntilIncome).toBeNull()
    expect(result.safeToSpendNgwee).toBe(0)
  })

  it('uses one day when income is due today', () => {
    const result = calculateSafeToSpendToday({ totalBalanceNgwee: 12_345, bills: [], goals: [], nextIncomeDate: '2027-01-01', today: '2027-01-01' })
    expect(result.daysUntilIncome).toBe(0)
    expect(result.safeToSpendNgwee).toBe(12_345)
  })
})
