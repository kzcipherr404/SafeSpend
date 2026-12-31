import Dexie, { type EntityTable } from 'dexie'
import type { EncryptedPayload, VaultMetadata } from './crypto'

export const ACCOUNT_NAMES = ['Airtel Money', 'MTN MoMo', 'Zamtel', 'Cash', 'Bank'] as const
export type AccountName = (typeof ACCOUNT_NAMES)[number]
export type TransactionKind = 'income' | 'expense' | 'transfer'

export interface SyncFields {
  uuid?: string
  updatedAt?: string
  deletedAt?: string | null
  remoteVersion?: number
}

export interface AccountRecord extends SyncFields {
  id?: number
  name: AccountName
  openingBalanceNgwee: number
}

export interface TransactionRecord extends SyncFields {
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

export interface BudgetRecord extends SyncFields {
  id?: number
  name: string
  limitNgwee: number
  category: string
  month: string
}

export type BillFrequency = 'weekly' | 'monthly' | 'yearly'

export interface RecurringBillRecord extends SyncFields {
  id?: number
  name: string
  amountNgwee: number
  dueDate: string
  frequency: BillFrequency
  accountId: number
  paid: boolean
}

export interface SavingsGoalRecord extends SyncFields {
  id?: number
  name: string
  targetNgwee: number
  savedNgwee: number
  setAsideNgwee: number
}

export interface PlanningSettingsRecord extends SyncFields {
  id?: number
  nextIncomeDate: string
}

export interface StoredRecord extends EncryptedPayload {
  id?: number
  uuid?: string
  updatedAt?: string
  deletedAt?: string | null
  remoteVersion?: number
}

export type SyncCollection = 'accounts' | 'transactions' | 'budgets' | 'recurringBills' | 'savingsGoals' | 'planning'

export interface SyncOutboxRecord extends EncryptedPayload {
  id: string
  collection: SyncCollection
  baseVersion: number
  updatedAt: string
  deletedAt: string | null
  queuedAt: string
}

export interface SyncConflictRecord extends EncryptedPayload {
  id: string
  originalUuid: string
  collection: SyncCollection
  createdAt: string
  reason: 'stale-version' | 'delete-won' | 'duplicate-import'
  updatedAt: string
  deletedAt: string | null
  remoteVersion: number
}

class BudgetDatabase extends Dexie {
  accounts!: EntityTable<StoredRecord, 'id'>
  transactions!: EntityTable<StoredRecord, 'id'>
  budgets!: EntityTable<StoredRecord, 'id'>
  recurringBills!: EntityTable<StoredRecord, 'id'>
  savingsGoals!: EntityTable<StoredRecord, 'id'>
  planning!: EntityTable<StoredRecord, 'id'>
  vault!: EntityTable<VaultMetadata, 'id'>
  syncOutbox!: EntityTable<SyncOutboxRecord, 'id'>
  syncConflicts!: EntityTable<SyncConflictRecord, 'id'>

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
    this.version(5).stores({
      accounts: '++id, &uuid, updatedAt, deletedAt',
      transactions: '++id, &uuid, updatedAt, deletedAt',
      budgets: '++id, &uuid, updatedAt, deletedAt',
      recurringBills: '++id, &uuid, updatedAt, deletedAt',
      savingsGoals: '++id, &uuid, updatedAt, deletedAt',
      planning: '++id, &uuid, updatedAt, deletedAt',
      vault: '&id',
    })
    this.version(6).stores({
      accounts: '++id, &uuid, updatedAt, deletedAt, remoteVersion',
      transactions: '++id, &uuid, updatedAt, deletedAt, remoteVersion',
      budgets: '++id, &uuid, updatedAt, deletedAt, remoteVersion',
      recurringBills: '++id, &uuid, updatedAt, deletedAt, remoteVersion',
      savingsGoals: '++id, &uuid, updatedAt, deletedAt, remoteVersion',
      planning: '++id, &uuid, updatedAt, deletedAt, remoteVersion',
      vault: '&id',
      syncOutbox: '&id, collection, baseVersion, queuedAt',
      syncConflicts: '&id, originalUuid, collection, createdAt',
    })
  }
}

export const database = new BudgetDatabase()
