import { database, type BudgetRecord, type TransactionRecord } from './database'

// All IndexedDB access belongs in this module.
function assertNgwee(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError('Money amounts must be non-negative integer ngwee.')
  }
}

export const repository = {
  listTransactions(): Promise<TransactionRecord[]> {
    return database.transactions.orderBy('occurredAt').reverse().toArray()
  },
  addTransaction(record: TransactionRecord): Promise<number> {
    assertNgwee(record.amountNgwee)
    return database.transactions.add(record)
  },
  listBudgets(): Promise<BudgetRecord[]> {
    return database.budgets.toArray()
  },
  addBudget(record: BudgetRecord): Promise<number> {
    assertNgwee(record.limitNgwee)
    return database.budgets.add(record)
  },
}
