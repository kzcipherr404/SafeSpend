import { ACCOUNT_NAMES, database, type AccountName, type AccountRecord, type BudgetRecord, type TransactionRecord } from './database'

// All IndexedDB reads and writes belong in this module.
function assertNgwee(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError('Money amounts must be non-negative integer ngwee.')
  }
}

function validateTransaction(record: TransactionRecord): void {
  assertNgwee(record.amountNgwee)
  assertNgwee(record.feeNgwee)
  if (record.kind === 'transfer' && (!record.toAccountId || record.toAccountId === record.accountId)) {
    throw new RangeError('Choose two different accounts for a transfer.')
  }
}

export const repository = {
  async initialize(): Promise<void> {
    await database.open()
    await database.transaction('rw', database.accounts, async () => {
      for (const name of ACCOUNT_NAMES) {
        const exists = await database.accounts.where('name').equals(name).count()
        if (!exists) await database.accounts.add({ name, openingBalanceNgwee: 0 })
      }
    })
  },
  listAccounts(): Promise<AccountRecord[]> {
    return database.accounts.orderBy('id').toArray()
  },
  updateAccountOpeningBalance(id: number, name: AccountName, openingBalanceNgwee: number): Promise<number> {
    assertNgwee(openingBalanceNgwee)
    return database.accounts.update(id, { name, openingBalanceNgwee })
  },
  listTransactions(): Promise<TransactionRecord[]> {
    return database.transactions.orderBy('occurredAt').reverse().toArray()
  },
  addTransaction(record: TransactionRecord): Promise<number | undefined> {
    validateTransaction(record)
    return database.transactions.add(record)
  },
  updateTransaction(id: number, record: TransactionRecord): Promise<number | undefined> {
    validateTransaction(record)
    return database.transactions.update(id, record)
  },
  deleteTransaction(id: number): Promise<void> {
    return database.transactions.delete(id)
  },
  listBudgets(): Promise<BudgetRecord[]> {
    return database.budgets.toArray()
  },
  addBudget(record: BudgetRecord): Promise<number | undefined> {
    assertNgwee(record.limitNgwee)
    return database.budgets.add(record)
  },
}
