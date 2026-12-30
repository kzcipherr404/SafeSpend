import Dexie, { type EntityTable } from 'dexie'

export const ACCOUNT_NAMES = ['Airtel Money', 'MTN MoMo', 'Zamtel', 'Cash', 'Bank'] as const
export type AccountName = (typeof ACCOUNT_NAMES)[number]
export type TransactionKind = 'income' | 'expense' | 'transfer'

export interface AccountRecord {
  id?: number
  name: AccountName
  openingBalanceNgwee: number
}

export interface TransactionRecord {
  id?: number
  amountNgwee: number
  feeNgwee: number
  kind: TransactionKind
  category: string
  accountId: number
  toAccountId?: number
  payee: string
  note: string
  occurredAt: string
}

export interface BudgetRecord {
  id?: number
  name: string
  limitNgwee: number
  category: string
}

class BudgetDatabase extends Dexie {
  accounts!: EntityTable<AccountRecord, 'id'>
  transactions!: EntityTable<TransactionRecord, 'id'>
  budgets!: EntityTable<BudgetRecord, 'id'>

  constructor() {
    super('budget-tracker-zambia')
    this.version(1).stores({
      transactions: '++id, kind, category, occurredAt',
      budgets: '++id, category',
    })
    this.version(2).stores({
      accounts: '++id, &name',
      transactions: '++id, kind, category, accountId, toAccountId, occurredAt',
      budgets: '++id, category',
    }).upgrade(async (transaction) => {
      const accounts = transaction.table('accounts')
      for (const name of ACCOUNT_NAMES) {
        await accounts.add({ name, openingBalanceNgwee: 0 })
      }
      const cash = await accounts.where('name').equals('Cash').first() as AccountRecord
      const oldTransactions = await transaction.table('transactions').toArray() as Array<Partial<TransactionRecord> & { id: number }>
      for (const old of oldTransactions) {
        await transaction.table('transactions').update(old.id, {
          feeNgwee: 0,
          accountId: cash.id,
          payee: '',
          kind: old.kind === 'income' ? 'income' : 'expense',
          category: old.category ?? 'Other',
          note: old.note ?? '',
          occurredAt: old.occurredAt ?? new Date().toISOString().slice(0, 10),
        })
      }
    })
  }
}

export const database = new BudgetDatabase()
