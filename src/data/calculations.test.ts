import { describe, expect, it } from 'vitest'
import { accountBalanceNgwee, spendingNgwee, transactionFeeNgwee } from './calculations'
import type { AccountRecord, TransactionRecord } from './database'

const source: AccountRecord = { id: 1, name: 'Airtel Money', openingBalanceNgwee: 100_000 }
const destination: AccountRecord = { id: 2, name: 'Cash', openingBalanceNgwee: 50_000 }
const transactions: TransactionRecord[] = [
  { id: 1, kind: 'income', amountNgwee: 10_000, feeNgwee: 100, category: 'Income', accountId: 1, payee: 'Work', note: '', occurredAt: '2026-12-01' },
  { id: 2, kind: 'expense', amountNgwee: 2_000, feeNgwee: 50, category: 'Food', accountId: 1, payee: 'Market', note: '', occurredAt: '2026-12-02' },
  { id: 3, kind: 'transfer', amountNgwee: 3_000, feeNgwee: 25, category: 'Transfer', accountId: 1, toAccountId: 2, payee: '', note: '', occurredAt: '2026-12-03' },
]

describe('money calculations', () => {
  it('applies income, expenses, transfer principal and fees to each account balance', () => {
    expect(accountBalanceNgwee(source, transactions)).toBe(104_825)
    expect(accountBalanceNgwee(destination, transactions)).toBe(53_000)
  })

  it('counts expense amounts and every fee as spending, but excludes transfer principal', () => {
    expect(transactionFeeNgwee(transactions[2])).toBe(25)
    expect(spendingNgwee(transactions)).toBe(2_175)
  })
})
