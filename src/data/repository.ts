import { ACCOUNT_NAMES, database, type AccountName, type AccountRecord, type BudgetRecord, type PlanningSettingsRecord, type RecurringBillRecord, type SavingsGoalRecord, type StoredRecord, type TransactionRecord } from './database'
import { activateVaultKey, createVaultMaterial, decryptRecord, decryptRecordWithKey, encryptRecord, isVaultUnlocked, lockVaultKey, unwrapVaultKey, wrapActiveKey, type VaultMetadata } from './crypto'

// All IndexedDB reads and writes belong in this module. Application filters run after decryption.
function assertNgwee(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new RangeError('Money amounts must be non-negative integer ngwee.')
}

function requireUnlocked(): void {
  if (!isVaultUnlocked()) throw new Error('Unlock the vault first.')
}

function validateTransaction(record: TransactionRecord): void {
  assertNgwee(record.amountNgwee)
  assertNgwee(record.feeNgwee)
  if (record.kind === 'transfer' && (!record.toAccountId || record.toAccountId === record.accountId)) {
    throw new RangeError('Choose two different accounts for a transfer.')
  }
}

async function seal<T extends object>(record: T): Promise<StoredRecord> {
  const { id, ...payload } = record as T & { id?: number }
  const encrypted = await encryptRecord(payload)
  return id === undefined ? encrypted : { id, ...encrypted }
}

async function unseal<T>(record: StoredRecord): Promise<T & { id?: number }> {
  const payload = await decryptRecord<T>(record)
  return { ...payload, ...(record.id === undefined ? {} : { id: record.id }) }
}

async function encryptCollection<T extends object>(records: T[]): Promise<StoredRecord[]> {
  return Promise.all(records.map((record) => seal(record)))
}

export interface SecurityStatus {
  hasVault: boolean
  hasLegacyData: boolean
}

export interface EncryptedBackup {
  format: 'budget-tracker-encrypted-backup'
  version: 1
  createdAt: string
  vault: VaultMetadata
  records: {
    accounts: StoredRecord[]
    transactions: StoredRecord[]
    budgets: StoredRecord[]
    recurringBills: StoredRecord[]
    savingsGoals: StoredRecord[]
    planning: StoredRecord[]
  }
}

function base64ByteLength(value: unknown): number | null {
  if (typeof value !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return null
  return Math.floor(value.length * 3 / 4) - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0)
}

function validateBackupShape(value: unknown): asserts value is EncryptedBackup {
  if (!value || typeof value !== 'object') throw new Error('This is not a Budgetwise backup file.')
  const backup = value as Partial<EncryptedBackup>
  const vault = backup.vault
  if (backup.format !== 'budget-tracker-encrypted-backup' || backup.version !== 1 || typeof backup.createdAt !== 'string' || !Number.isFinite(Date.parse(backup.createdAt)) || !vault || vault.id !== 'main' || vault.version !== 1 || !Number.isSafeInteger(vault.iterations) || vault.iterations < 600_000 || vault.iterations > 10_000_000 || base64ByteLength(vault.salt) !== 16 || base64ByteLength(vault.wrappedIv) !== 12 || base64ByteLength(vault.wrappedKey) !== 48) {
    throw new Error('This backup file is damaged or uses an unsupported format.')
  }
  const collections = ['accounts', 'transactions', 'budgets', 'recurringBills', 'savingsGoals', 'planning'] as const
  if (!backup.records || typeof backup.records !== 'object') throw new Error('This backup is missing encrypted records.')
  for (const collection of collections) {
    const records = backup.records[collection]
    if (!Array.isArray(records) || records.length > 20_000) throw new Error('This backup has an invalid record list.')
    for (const record of records) {
      if (!record || typeof record !== 'object' || (record.id !== undefined && (!Number.isSafeInteger(record.id) || record.id < 1)) || Object.keys(record).some((key) => !['id', 'iv', 'ciphertext'].includes(key)) || base64ByteLength(record.iv) !== 12 || (base64ByteLength(record.ciphertext) ?? 0) < 16) {
        throw new Error('This backup contains an invalid encrypted record.')
      }
    }
  }
}

export const repository = {
  async initialize(): Promise<SecurityStatus> {
    await database.open()
    const metadata = await database.vault.get('main')
    if (metadata) return { hasVault: true, hasLegacyData: false }
    const [accounts, transactions, budgets, bills, goals, planning] = await Promise.all([
      database.accounts.count(), database.transactions.count(), database.budgets.count(), database.recurringBills.count(), database.savingsGoals.count(), database.planning.count(),
    ])
    return { hasVault: false, hasLegacyData: accounts + transactions + budgets + bills + goals + planning > 0 }
  },

  async setupVault(passphrase: string): Promise<void> {
    const existing = await database.vault.get('main')
    if (existing) throw new Error('A vault already exists. Unlock it first.')
    const [storedAccounts, storedTransactions, storedBudgets, storedBills, storedGoals, storedPlanning] = await Promise.all([
      database.accounts.toArray(), database.transactions.toArray(), database.budgets.toArray(), database.recurringBills.toArray(), database.savingsGoals.toArray(), database.planning.toArray(),
    ])
    const legacyAccounts = storedAccounts as unknown as AccountRecord[]
    const fallbackAccountId = legacyAccounts.find((account) => account.name === 'Cash')?.id ?? 4
    const legacyTransactions = (storedTransactions as unknown as Array<Partial<TransactionRecord> & { id?: number }>).map((record) => ({
      id: record.id,
      amountNgwee: record.amountNgwee ?? 0,
      feeNgwee: Number.isSafeInteger(record.feeNgwee) ? record.feeNgwee as number : 0,
      kind: record.kind === 'income' || record.kind === 'transfer' ? record.kind : 'expense',
      category: record.category ?? 'Other',
      accountId: Number.isSafeInteger(record.accountId) ? record.accountId as number : fallbackAccountId,
      ...(record.toAccountId === undefined ? {} : { toAccountId: record.toAccountId }),
      payee: record.payee ?? '',
      note: record.note ?? '',
      occurredAt: record.occurredAt ?? new Date().toISOString().slice(0, 10),
      ...(record.externalId === undefined ? {} : { externalId: record.externalId }),
      ...(record.reportedBalanceNgwee === undefined ? {} : { reportedBalanceNgwee: record.reportedBalanceNgwee }),
    })) as TransactionRecord[]
    const legacyBudgets = (storedBudgets as unknown as Array<Partial<BudgetRecord> & { id?: number }>).map((record) => ({ ...record, name: record.name ?? record.category ?? 'Other', category: record.category ?? 'Other', limitNgwee: record.limitNgwee ?? 0, month: record.month ?? new Date().toISOString().slice(0, 7) })) as BudgetRecord[]
    const accounts = legacyAccounts.length ? legacyAccounts : ACCOUNT_NAMES.map((name, index) => ({ id: index + 1, name, openingBalanceNgwee: 0 }))
    const material = await createVaultMaterial(passphrase)
    activateVaultKey(material.key, material.rawKey)
    try {
      const [encryptedAccounts, encryptedTransactions, encryptedBudgets, encryptedBills, encryptedGoals, encryptedPlanning] = await Promise.all([
        encryptCollection(accounts), encryptCollection(legacyTransactions), encryptCollection(legacyBudgets), encryptCollection(storedBills), encryptCollection(storedGoals), encryptCollection(storedPlanning),
      ])
      await database.transaction('rw', [database.accounts, database.transactions, database.budgets, database.recurringBills, database.savingsGoals, database.planning, database.vault], async () => {
        await database.accounts.clear()
        await database.transactions.clear()
        await database.budgets.clear()
        await database.recurringBills.clear()
        await database.savingsGoals.clear()
        await database.planning.clear()
        if (encryptedAccounts.length) await database.accounts.bulkAdd(encryptedAccounts)
        if (encryptedTransactions.length) await database.transactions.bulkAdd(encryptedTransactions)
        if (encryptedBudgets.length) await database.budgets.bulkAdd(encryptedBudgets)
        if (encryptedBills.length) await database.recurringBills.bulkAdd(encryptedBills)
        if (encryptedGoals.length) await database.savingsGoals.bulkAdd(encryptedGoals)
        if (encryptedPlanning.length) await database.planning.bulkAdd(encryptedPlanning)
        await database.vault.put(material.metadata)
      })
    } catch (error) {
      lockVaultKey()
      throw error
    }
  },

  async unlock(passphrase: string): Promise<void> {
    const metadata = await database.vault.get('main')
    if (!metadata) throw new Error('Set up a vault before unlocking.')
    const unwrapped = await unwrapVaultKey(passphrase, metadata as VaultMetadata)
    activateVaultKey(unwrapped.key, unwrapped.rawKey)
  },

  lock(): void {
    lockVaultKey()
  },

  async changePassphrase(passphrase: string): Promise<void> {
    requireUnlocked()
    const metadata = await wrapActiveKey(passphrase)
    await database.vault.put(metadata)
  },

  async wipeAllData(): Promise<void> {
    try {
      await database.transaction('rw', [database.accounts, database.transactions, database.budgets, database.recurringBills, database.savingsGoals, database.planning, database.vault], async () => {
        await database.accounts.clear()
        await database.transactions.clear()
        await database.budgets.clear()
        await database.recurringBills.clear()
        await database.savingsGoals.clear()
        await database.planning.clear()
        await database.vault.clear()
      })
    } finally {
      lockVaultKey()
    }
  },

  async exportBackup(): Promise<EncryptedBackup> {
    requireUnlocked()
    const [vault, accounts, transactions, budgets, recurringBills, savingsGoals, planning] = await Promise.all([
      database.vault.get('main'), database.accounts.toArray(), database.transactions.toArray(), database.budgets.toArray(), database.recurringBills.toArray(), database.savingsGoals.toArray(), database.planning.toArray(),
    ])
    if (!vault) throw new Error('The vault key is missing.')
    return {
      format: 'budget-tracker-encrypted-backup', version: 1, createdAt: new Date().toISOString(), vault: vault as VaultMetadata,
      records: { accounts, transactions, budgets, recurringBills, savingsGoals, planning },
    }
  },

  async restoreBackup(value: unknown, passphrase: string): Promise<void> {
    requireUnlocked()
    validateBackupShape(value)
    const backup = value
    const importedKey = await unwrapVaultKey(passphrase, backup.vault)
    const collections = Object.values(backup.records)
    try {
      for (const records of collections) {
        for (let offset = 0; offset < records.length; offset += 50) {
          await Promise.all(records.slice(offset, offset + 50).map((record) => decryptRecordWithKey(record, importedKey.key)))
        }
      }
    } catch {
      importedKey.rawKey.fill(0)
      throw new Error('This backup could not be verified. Nothing was replaced.')
    }
    importedKey.rawKey.fill(0)
    await database.transaction('rw', [database.accounts, database.transactions, database.budgets, database.recurringBills, database.savingsGoals, database.planning, database.vault], async () => {
      await database.accounts.clear()
      await database.transactions.clear()
      await database.budgets.clear()
      await database.recurringBills.clear()
      await database.savingsGoals.clear()
      await database.planning.clear()
      if (backup.records.accounts.length) await database.accounts.bulkAdd(backup.records.accounts)
      if (backup.records.transactions.length) await database.transactions.bulkAdd(backup.records.transactions)
      if (backup.records.budgets.length) await database.budgets.bulkAdd(backup.records.budgets)
      if (backup.records.recurringBills.length) await database.recurringBills.bulkAdd(backup.records.recurringBills)
      if (backup.records.savingsGoals.length) await database.savingsGoals.bulkAdd(backup.records.savingsGoals)
      if (backup.records.planning.length) await database.planning.bulkAdd(backup.records.planning)
      await database.vault.put(backup.vault)
    })
    lockVaultKey()
  },

  async listAccounts(): Promise<AccountRecord[]> {
    requireUnlocked()
    const records = await database.accounts.toArray()
    return Promise.all(records.map((record) => unseal<AccountRecord>(record)))
  },

  async updateAccountOpeningBalance(id: number, name: AccountName, openingBalanceNgwee: number): Promise<number> {
    requireUnlocked()
    assertNgwee(openingBalanceNgwee)
    const account = await this.listAccounts().then((records) => records.find((record) => record.id === id))
    if (!account) throw new Error('Account not found.')
    const encrypted = await seal({ ...account, name, openingBalanceNgwee })
    await database.accounts.put({ ...encrypted, id })
    return 1
  },

  async listTransactions(): Promise<TransactionRecord[]> {
    requireUnlocked()
    const records = await database.transactions.toArray()
    const decrypted = await Promise.all(records.map((record) => unseal<TransactionRecord>(record)))
    return decrypted.sort((left, right) => right.occurredAt.localeCompare(left.occurredAt))
  },

  async addTransaction(record: TransactionRecord): Promise<number | undefined> {
    requireUnlocked()
    validateTransaction(record)
    return database.transactions.add(await seal(record))
  },

  async addTransactions(records: TransactionRecord[]): Promise<void> {
    requireUnlocked()
    records.forEach(validateTransaction)
    const encrypted = await Promise.all(records.map((record) => seal(record)))
    await database.transactions.bulkAdd(encrypted)
  },

  async updateTransaction(id: number, record: TransactionRecord): Promise<number | undefined> {
    requireUnlocked()
    validateTransaction(record)
    const encrypted = await seal({ ...record, id })
    await database.transactions.put(encrypted)
    return id
  },

  async deleteTransaction(id: number): Promise<void> {
    requireUnlocked()
    return database.transactions.delete(id)
  },

  async listBudgets(): Promise<BudgetRecord[]> {
    requireUnlocked()
    const records = await database.budgets.toArray()
    const decrypted = await Promise.all(records.map((record) => unseal<BudgetRecord>(record)))
    return decrypted.map((record) => ({ ...record, month: record.month ?? new Date().toISOString().slice(0, 7) }))
  },

  async addBudget(record: BudgetRecord): Promise<number | undefined> {
    requireUnlocked()
    assertNgwee(record.limitNgwee)
    return database.budgets.add(await seal(record))
  },

  async updateBudget(id: number, record: BudgetRecord): Promise<void> {
    requireUnlocked()
    assertNgwee(record.limitNgwee)
    await database.budgets.put({ ...await seal({ ...record, id }), id })
  },

  async deleteBudget(id: number): Promise<void> {
    requireUnlocked()
    await database.budgets.delete(id)
  },

  async listRecurringBills(): Promise<RecurringBillRecord[]> {
    requireUnlocked()
    const records = await database.recurringBills.toArray()
    return Promise.all(records.map((record) => unseal<RecurringBillRecord>(record)))
  },

  async addRecurringBill(record: RecurringBillRecord): Promise<number | undefined> {
    requireUnlocked()
    assertNgwee(record.amountNgwee)
    return database.recurringBills.add(await seal(record))
  },

  async updateRecurringBill(id: number, record: RecurringBillRecord): Promise<void> {
    requireUnlocked()
    assertNgwee(record.amountNgwee)
    await database.recurringBills.put({ ...await seal({ ...record, id }), id })
  },

  async deleteRecurringBill(id: number): Promise<void> {
    requireUnlocked()
    await database.recurringBills.delete(id)
  },

  async listSavingsGoals(): Promise<SavingsGoalRecord[]> {
    requireUnlocked()
    const records = await database.savingsGoals.toArray()
    return Promise.all(records.map((record) => unseal<SavingsGoalRecord>(record)))
  },

  async addSavingsGoal(record: SavingsGoalRecord): Promise<number | undefined> {
    requireUnlocked()
    assertNgwee(record.targetNgwee)
    assertNgwee(record.savedNgwee)
    assertNgwee(record.setAsideNgwee)
    return database.savingsGoals.add(await seal(record))
  },

  async updateSavingsGoal(id: number, record: SavingsGoalRecord): Promise<void> {
    requireUnlocked()
    assertNgwee(record.targetNgwee)
    assertNgwee(record.savedNgwee)
    assertNgwee(record.setAsideNgwee)
    await database.savingsGoals.put({ ...await seal({ ...record, id }), id })
  },

  async deleteSavingsGoal(id: number): Promise<void> {
    requireUnlocked()
    await database.savingsGoals.delete(id)
  },

  async getPlanningSettings(): Promise<PlanningSettingsRecord> {
    requireUnlocked()
    const record = await database.planning.get(1)
    return record ? unseal<PlanningSettingsRecord>(record) : { id: 1, nextIncomeDate: '' }
  },

  async savePlanningSettings(nextIncomeDate: string): Promise<void> {
    requireUnlocked()
    if (nextIncomeDate && !/^\d{4}-\d{2}-\d{2}$/.test(nextIncomeDate)) throw new RangeError('Choose a valid next income date.')
    await database.planning.put({ ...await seal({ id: 1, nextIncomeDate }), id: 1 })
  },
}
