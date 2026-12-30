import { ACCOUNT_NAMES, database, type AccountName, type AccountRecord, type BudgetRecord, type StoredRecord, type TransactionRecord } from './database'
import { activateVaultKey, createVaultMaterial, decryptRecord, encryptRecord, isVaultUnlocked, lockVaultKey, unwrapVaultKey, wrapActiveKey, type VaultMetadata } from './crypto'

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

export const repository = {
  async initialize(): Promise<SecurityStatus> {
    await database.open()
    const metadata = await database.vault.get('main')
    if (metadata) return { hasVault: true, hasLegacyData: false }
    const [accounts, transactions, budgets] = await Promise.all([
      database.accounts.count(), database.transactions.count(), database.budgets.count(),
    ])
    return { hasVault: false, hasLegacyData: accounts + transactions + budgets > 0 }
  },

  async setupVault(passphrase: string): Promise<void> {
    const existing = await database.vault.get('main')
    if (existing) throw new Error('A vault already exists. Unlock it first.')
    const [storedAccounts, storedTransactions, storedBudgets] = await Promise.all([
      database.accounts.toArray(), database.transactions.toArray(), database.budgets.toArray(),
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
    const legacyBudgets = storedBudgets as unknown as BudgetRecord[]
    const accounts = legacyAccounts.length ? legacyAccounts : ACCOUNT_NAMES.map((name, index) => ({ id: index + 1, name, openingBalanceNgwee: 0 }))
    const material = await createVaultMaterial(passphrase)
    activateVaultKey(material.key, material.rawKey)
    try {
      const [encryptedAccounts, encryptedTransactions, encryptedBudgets] = await Promise.all([
        encryptCollection(accounts), encryptCollection(legacyTransactions), encryptCollection(legacyBudgets),
      ])
      await database.transaction('rw', database.accounts, database.transactions, database.budgets, database.vault, async () => {
        await database.accounts.clear()
        await database.transactions.clear()
        await database.budgets.clear()
        if (encryptedAccounts.length) await database.accounts.bulkAdd(encryptedAccounts)
        if (encryptedTransactions.length) await database.transactions.bulkAdd(encryptedTransactions)
        if (encryptedBudgets.length) await database.budgets.bulkAdd(encryptedBudgets)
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
      await database.transaction('rw', database.accounts, database.transactions, database.budgets, database.vault, async () => {
        await database.accounts.clear()
        await database.transactions.clear()
        await database.budgets.clear()
        await database.vault.clear()
      })
    } finally {
      lockVaultKey()
    }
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
    return Promise.all(records.map((record) => unseal<BudgetRecord>(record)))
  },

  async addBudget(record: BudgetRecord): Promise<number | undefined> {
    requireUnlocked()
    assertNgwee(record.limitNgwee)
    return database.budgets.add(await seal(record))
  },
}
