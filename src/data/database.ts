import Dexie, { type EntityTable } from 'dexie'
import type { EncryptedPayload, VaultMetadata } from './crypto'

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
  externalId?: string
  reportedBalanceNgwee?: number
}

export interface BudgetRecord {
  id?: number
  name: string
  limitNgwee: number
  category: string
  month: string
}

export type BillFrequency = 'weekly' | 'monthly' | 'yearly'

export interface RecurringBillRecord {
  id?: number
  name: string
  amountNgwee: number
  dueDate: string
  frequency: BillFrequency
  accountId: number
  paid: boolean
}

export interface SavingsGoalRecord {
  id?: number
  name: string
  targetNgwee: number
  savedNgwee: number
  setAsideNgwee: number
}

export interface PlanningSettingsRecord {
  id?: number
  nextIncomeDate: string
}

export interface StoredRecord extends EncryptedPayload {
  id?: number
}

class BudgetDatabase extends Dexie {
  accounts!: EntityTable<StoredRecord, 'id'>
  transactions!: EntityTable<StoredRecord, 'id'>
  budgets!: EntityTable<StoredRecord, 'id'>
  recurringBills!: EntityTable<StoredRecord, 'id'>
  savingsGoals!: EntityTable<StoredRecord, 'id'>
  planning!: EntityTable<StoredRecord, 'id'>
  vault!: EntityTable<VaultMetadata, 'id'>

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
    })
    this.version(3).stores({
      accounts: '++id',
      transactions: '++id',
      budgets: '++id',
      vault: '&id',
    })
    this.version(4).stores({
      accounts: '++id',
      transactions: '++id',
      budgets: '++id',
      recurringBills: '++id',
      savingsGoals: '++id',
      planning: '++id',
      vault: '&id',
    })
  }
}

export const database = new BudgetDatabase()
