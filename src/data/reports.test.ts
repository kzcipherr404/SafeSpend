import { describe, expect, it } from 'vitest'
import { feesByProvider, feesByTransactionType, projectGoalDate, sixMonthKeys, spendingByCategory, spendingTrend } from './reports'
import type { TransactionRecord } from './database'

const transaction = (input: Partial<TransactionRecord> & Pick<TransactionRecord, 'kind' | 'occurredAt'>): TransactionRecord => ({ amountNgwee: 0, feeNgwee: 0, category: 'Other', accountId: 1, payee: '', note: '', ...input })

describe('spending reports', () => {
  const records = [
    transaction({ kind: 'expense', occurredAt: '2026-12-02', category: 'Food', amountNgwee: 10_000, feeNgwee: 100, accountId: 1 }),
    transaction({ kind: 'expense', occurredAt: '2026-12-12', category: 'Food', amountNgwee: 5_000, feeNgwee: 50, accountId: 2 }),
    transaction({ kind: 'transfer', occurredAt: '2026-12-20', amountNgwee: 30_000, feeNgwee: 250, accountId: 1 }),
    transaction({ kind: 'income', occurredAt: '2026-11-02', amountNgwee: 80_000, feeNgwee: 100, accountId: 2 }),
  ]

  it('groups category spending, including expense fees and other transaction fees', () => {
    expect(spendingByCategory(records, '2026-12')).toEqual([{ label: 'Food', amountNgwee: 15_150 }, { label: 'Transaction fees', amountNgwee: 250 }])
  })

  it('returns six consecutive months and includes fees in monthly trend totals', () => {
    expect(sixMonthKeys('2027-02')).toEqual(['2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02'])
    expect(spendingTrend(records, ['2026-11', '2026-12'])).toEqual([{ month: '2026-11', amountNgwee: 100 }, { month: '2026-12', amountNgwee: 15_400 }])
  })

  it('groups fees by source provider and transaction type', () => {
    expect(feesByProvider(records, (id) => id === 1 ? 'Airtel Money' : 'MTN MoMo')).toEqual([{ label: 'Airtel Money', amountNgwee: 350 }, { label: 'MTN MoMo', amountNgwee: 150 }])
    expect(feesByTransactionType(records)).toEqual([{ label: 'Transfer', amountNgwee: 250 }, { label: 'Expense', amountNgwee: 150 }, { label: 'Income', amountNgwee: 100 }])
  })

  it('projects a goal date from whole-ngwee monthly savings and a category cut', () => {
    expect(projectGoalDate({ targetNgwee: 1_000_000, savedNgwee: 200_000, monthlySetAsideNgwee: 50_000, categoryMonthlySpendNgwee: 100_000, cutPercent: 50, today: '2026-01-31' })).toEqual({ date: '2026-09-30', months: 8 })
  })

  it('returns no projected date if no money is being set aside or cut', () => {
    expect(projectGoalDate({ targetNgwee: 100_000, savedNgwee: 0, monthlySetAsideNgwee: 0, categoryMonthlySpendNgwee: 0, cutPercent: 20, today: '2026-01-01' })).toBeNull()
  })
})
