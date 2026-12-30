import Dexie, { type EntityTable } from 'dexie'

export interface TransactionRecord {
  id?: number
  amountNgwee: number
  kind: 'income' | 'expense'
  category: string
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
  transactions!: EntityTable<TransactionRecord, 'id'>
  budgets!: EntityTable<BudgetRecord, 'id'>

  constructor() {
    super('budget-tracker-zambia')
    this.version(1).stores({
      transactions: '++id, kind, category, occurredAt',
      budgets: '++id, category',
    })
  }
}

export const database = new BudgetDatabase()
