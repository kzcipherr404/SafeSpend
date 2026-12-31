import { ACCOUNT_NAMES, database, type AccountName, type AccountRecord, type BudgetRecord, type PlanningSettingsRecord, type RecurringBillRecord, type SavingsGoalRecord, type StoredRecord, type TransactionRecord } from './database'
import { activateVaultKey, createVaultMaterial, decryptRecord, decryptRecordWithKey, encryptRecord, encryptRecordWithKey, isVaultUnlocked, lockVaultKey, recordAdditionalData, unwrapVaultKey, wrapActiveKey, type VaultMetadata } from './crypto'
import type { EncryptedEnvelope, RemoteWrappedKey } from './supabase'
import { supabase } from './supabase'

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
  const { id, uuid, updatedAt: _updatedAt, deletedAt, ...payload } = record as T & { id?: number; uuid?: string; updatedAt?: string; deletedAt?: string | null }
  const original = record as T & { updatedAt?: string }
  const metadata = { uuid: uuid ?? crypto.randomUUID(), updatedAt: original.updatedAt ?? new Date().toISOString(), deletedAt: deletedAt ?? null }
  const encrypted = await encryptRecord({ ...payload, __budgetwiseLocalId: id, ...metadata }, recordAdditionalData(metadata.uuid, metadata.updatedAt, metadata.deletedAt))
  return { ...(id === undefined ? {} : { id }), ...metadata, ...encrypted }
}

async function unseal<T>(record: StoredRecord): Promise<T & { id?: number }> {
  if (!record.uuid || !record.updatedAt || record.deletedAt === undefined) throw new Error('Record metadata migration is required before reading this record.')
  const metadata = { uuid: record.uuid, updatedAt: record.updatedAt, deletedAt: record.deletedAt }
  const payload = await decryptRecord<T>(record, recordAdditionalData(metadata.uuid, metadata.updatedAt, metadata.deletedAt))
  const inner = payload as T & { uuid?: string; updatedAt?: string; deletedAt?: string | null; __budgetwiseLocalId?: number }
  if (inner.uuid !== metadata.uuid || inner.updatedAt !== metadata.updatedAt || inner.deletedAt !== metadata.deletedAt) throw new Error('Record sync metadata did not authenticate.')
  const { __budgetwiseLocalId, ...value } = payload as T & { __budgetwiseLocalId?: number }
  return { ...value, ...(record.id === undefined && __budgetwiseLocalId === undefined ? {} : { id: record.id ?? __budgetwiseLocalId }) } as T & { id?: number }
}

async function unsealWithKey<T>(record: StoredRecord, key: CryptoKey): Promise<T & { id?: number }> {
  if (!record.uuid || !record.updatedAt || record.deletedAt === undefined) throw new Error('Cloud record is missing authenticated sync metadata.')
  const metadata = { uuid: record.uuid, updatedAt: record.updatedAt, deletedAt: record.deletedAt }
  const payload = await decryptRecordWithKey<T>(record, key, recordAdditionalData(metadata.uuid, metadata.updatedAt, metadata.deletedAt))
  const inner = payload as T & { uuid?: string; updatedAt?: string; deletedAt?: string | null; __budgetwiseLocalId?: number }
  if (inner.uuid !== metadata.uuid || inner.updatedAt !== metadata.updatedAt || inner.deletedAt !== metadata.deletedAt) throw new Error('Cloud record sync metadata did not authenticate.')
  const { __budgetwiseLocalId, ...value } = payload as T & { __budgetwiseLocalId?: number }
  return { ...value, ...(record.id === undefined && __budgetwiseLocalId === undefined ? {} : { id: record.id ?? __budgetwiseLocalId }) } as T & { id?: number }
}

type RecordTable = {
  toArray(): Promise<StoredRecord[]>
  bulkPut(records: StoredRecord[]): Promise<unknown>
}

async function migrateLegacyTable(table: RecordTable): Promise<void> {
  const records = await table.toArray()
  const migrated: StoredRecord[] = []
  for (const record of records) {
    if (record.uuid && record.updatedAt && record.deletedAt !== undefined) {
      const payload = await decryptRecord<Record<string, unknown>>(record, recordAdditionalData(record.uuid, record.updatedAt, record.deletedAt))
      if (!Object.prototype.hasOwnProperty.call(payload, '__budgetwiseLocalId')) {
        const value = await unseal<Record<string, unknown>>(record)
        migrated.push(await seal({ ...value, uuid: record.uuid, updatedAt: record.updatedAt, deletedAt: record.deletedAt }))
      }
      continue
    }
    const payload = await decryptRecord<Record<string, unknown>>(record)
    migrated.push(await seal({ ...payload, ...(record.id === undefined ? {} : { id: record.id }) }))
  }
  if (migrated.length) await table.bulkPut(migrated)
}

async function migrateLegacySyncMetadata(): Promise<void> {
  for (const table of [database.accounts, database.transactions, database.budgets, database.recurringBills, database.savingsGoals, database.planning]) {
    await migrateLegacyTable(table)
  }
}

async function softDelete(table: { get(id: number): Promise<StoredRecord | undefined>; put(record: StoredRecord): Promise<unknown> }, id: number): Promise<void> {
  const stored = await table.get(id)
  if (!stored) return
  const record = await unseal<Record<string, unknown>>(stored)
  const now = new Date().toISOString()
  await table.put(await seal({ ...record, id, updatedAt: now, deletedAt: now }))
}

async function encryptCollection<T extends object>(records: T[]): Promise<StoredRecord[]> {
  return Promise.all(records.map((record) => seal(record)))
}

function mergeRecords(records: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  const merged = new Map<string, Record<string, unknown>>()
  for (const item of records) {
    if (typeof item.uuid !== 'string') continue
    const current = merged.get(item.uuid)
    if (!current || String(item.updatedAt ?? '') >= String(current.updatedAt ?? '')) merged.set(item.uuid, item)
  }
  return [...merged.values()].sort((left, right) => String(left.updatedAt ?? '').localeCompare(String(right.updatedAt ?? '')))
}

function remapAccountId(id: unknown, names: Map<number, string>, ids: Map<string, number>): unknown {
  return typeof id === 'number' ? ids.get(names.get(id) ?? '') ?? id : id
}

function remapTransaction(record: Record<string, unknown>, names: Map<number, string>, ids: Map<string, number>): Record<string, unknown> {
  return { ...record, accountId: remapAccountId(record.accountId, names, ids), ...(record.toAccountId === undefined ? {} : { toAccountId: remapAccountId(record.toAccountId, names, ids) }) }
}

function remapAccountItem(record: Record<string, unknown>, names: Map<number, string>, ids: Map<string, number>): Record<string, unknown> {
  return { ...record, accountId: remapAccountId(record.accountId, names, ids) }
}

export interface SecurityStatus {
  hasVault: boolean
  hasLegacyData: boolean
}

export interface EncryptedBackup {
  format: 'budget-tracker-encrypted-backup'
  version: 1 | 2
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
  if (backup.format !== 'budget-tracker-encrypted-backup' || (backup.version !== 1 && backup.version !== 2) || typeof backup.createdAt !== 'string' || !Number.isFinite(Date.parse(backup.createdAt)) || !vault || vault.id !== 'main' || vault.version !== 1 || !Number.isSafeInteger(vault.iterations) || vault.iterations < 600_000 || vault.iterations > 10_000_000 || base64ByteLength(vault.salt) !== 16 || base64ByteLength(vault.wrappedIv) !== 12 || base64ByteLength(vault.wrappedKey) !== 48) {
    throw new Error('This backup file is damaged or uses an unsupported format.')
  }
  const collections = ['accounts', 'transactions', 'budgets', 'recurringBills', 'savingsGoals', 'planning'] as const
  if (!backup.records || typeof backup.records !== 'object') throw new Error('This backup is missing encrypted records.')
  for (const collection of collections) {
    const records = backup.records[collection]
    if (!Array.isArray(records) || records.length > 20_000) throw new Error('This backup has an invalid record list.')
    const uuids = new Set<string>()
    for (const record of records) {
      const hasSyncFields = typeof record?.uuid === 'string' && typeof record.updatedAt === 'string' && record.deletedAt !== undefined
      if (!record || typeof record !== 'object' || (record.id !== undefined && (!Number.isSafeInteger(record.id) || record.id < 1)) || Object.keys(record).some((key) => !['id', 'iv', 'ciphertext', 'uuid', 'updatedAt', 'deletedAt'].includes(key)) || base64ByteLength(record.iv) !== 12 || (base64ByteLength(record.ciphertext) ?? 0) < 16 || (backup.version === 2 && (!hasSyncFields || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(record.uuid ?? '') || !Number.isFinite(Date.parse(record.updatedAt ?? '')) || (record.deletedAt !== null && (typeof record.deletedAt !== 'string' || !Number.isFinite(Date.parse(record.deletedAt))))))) {
        throw new Error('This backup contains an invalid encrypted record.')
      }
      if (backup.version === 2 && record.uuid) {
        if (uuids.has(record.uuid)) throw new Error('This backup contains duplicate record UUIDs.')
        uuids.add(record.uuid)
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
    try {
      await migrateLegacySyncMetadata()
    } catch (error) {
      lockVaultKey()
      throw error
    }
  },

  lock(): void {
    lockVaultKey()
  },

  async changePassphrase(passphrase: string): Promise<void> {
    requireUnlocked()
    const metadata = await wrapActiveKey(passphrase)
    await database.vault.put(metadata)
  },

  async saveSyncPassphrase(passphrase: string): Promise<RemoteWrappedKey> {
    requireUnlocked()
    const metadata = await wrapActiveKey(passphrase)
    await database.vault.put(metadata)
    return { version: metadata.version, salt: metadata.salt, iterations: metadata.iterations, iv: metadata.wrappedIv, ciphertext: metadata.wrappedKey }
  },

  async hasRemoteSyncKey(): Promise<boolean> {
    return Boolean(await supabase.getWrappedKey())
  },

  async syncEncryptedData(passphrase: string): Promise<'created' | 'merged'> {
    requireUnlocked()
    const remoteKey = await supabase.getWrappedKey()
    if (!remoteKey) {
      const wrapped = await this.saveSyncPassphrase(passphrase)
      await supabase.putWrappedKey(wrapped)
      await supabase.putEncryptedRecords(await this.encryptedSyncSnapshot())
      return 'created'
    }
    const records = await supabase.getEncryptedRecords()
    await this.mergeRemoteSync(passphrase, remoteKey, records)
    await supabase.putEncryptedRecords(await this.encryptedSyncSnapshot())
    return 'merged'
  },

  async changeSyncPassphrase(passphrase: string): Promise<void> {
    const wrapped = await this.saveSyncPassphrase(passphrase)
    await supabase.putWrappedKey(wrapped)
  },

  async adoptSyncPassphrase(passphrase: string, remote: RemoteWrappedKey): Promise<void> {
    const metadata: VaultMetadata = { id: 'main', version: remote.version as 1, salt: remote.salt, iterations: remote.iterations, wrappedIv: remote.iv, wrappedKey: remote.ciphertext }
    const unwrapped = await unwrapVaultKey(passphrase, metadata)
    activateVaultKey(unwrapped.key, unwrapped.rawKey)
    await database.vault.put(metadata)
  },

  async encryptedSyncSnapshot(): Promise<Array<Omit<EncryptedEnvelope, 'server_sequence'>>> {
    requireUnlocked()
    const collections = [
      ['accounts', database.accounts], ['transactions', database.transactions], ['budgets', database.budgets],
      ['recurringBills', database.recurringBills], ['savingsGoals', database.savingsGoals], ['planning', database.planning],
    ] as const
    const output: Array<Omit<EncryptedEnvelope, 'server_sequence'>> = []
    for (const [collection, table] of collections) {
      for (const record of await table.toArray()) {
        if (!record.uuid || !record.updatedAt || record.deletedAt === undefined) throw new Error('A record needs migration before it can sync.')
        await unseal(record)
        output.push({ id: record.uuid, collection, version: 1, iv: record.iv, ciphertext: record.ciphertext, updated_at: record.updatedAt, deleted_at: record.deletedAt })
      }
    }
    return output
  },

  async replaceFromEncryptedSync(rows: EncryptedEnvelope[]): Promise<void> {
    requireUnlocked()
    if (rows.length > 20_000) throw new Error('The cloud account has too many records to sync at once.')
    const names = ['accounts', 'transactions', 'budgets', 'recurringBills', 'savingsGoals', 'planning'] as const
    const tables = { accounts: database.accounts, transactions: database.transactions, budgets: database.budgets, recurringBills: database.recurringBills, savingsGoals: database.savingsGoals, planning: database.planning }
    const grouped: Record<(typeof names)[number], StoredRecord[]> = { accounts: [], transactions: [], budgets: [], recurringBills: [], savingsGoals: [], planning: [] }
    const seen = new Set<string>()
    for (const row of rows) {
      if (!names.includes(row.collection as (typeof names)[number]) || !/^[0-9a-f-]{36}$/i.test(row.id) || seen.has(row.id) || row.version !== 1 || typeof row.iv !== 'string' || typeof row.ciphertext !== 'string' || !Number.isFinite(Date.parse(row.updated_at)) || (row.deleted_at !== null && !Number.isFinite(Date.parse(row.deleted_at)))) throw new Error('Cloud sync returned a malformed encrypted record.')
      seen.add(row.id)
      const stored: StoredRecord = { uuid: row.id, updatedAt: row.updated_at, deletedAt: row.deleted_at, iv: row.iv, ciphertext: row.ciphertext }
      const clear = await unseal<Record<string, unknown>>(stored)
      const localId = clear.id
      const encrypted = await seal({ ...clear, id: localId, uuid: row.id, updatedAt: row.updated_at, deletedAt: row.deleted_at })
      grouped[row.collection as (typeof names)[number]].push(encrypted)
    }
    await database.transaction('rw', Object.values(tables), async () => {
      for (const name of names) {
        const table = tables[name]
        await table.clear()
        if (grouped[name].length) await table.bulkPut(grouped[name])
      }
    })
  },

  async mergeRemoteSync(passphrase: string, remoteKey: RemoteWrappedKey, remoteRows: EncryptedEnvelope[]): Promise<void> {
    requireUnlocked()
    const names = ['accounts', 'transactions', 'budgets', 'recurringBills', 'savingsGoals', 'planning'] as const
    const tables = { accounts: database.accounts, transactions: database.transactions, budgets: database.budgets, recurringBills: database.recurringBills, savingsGoals: database.savingsGoals, planning: database.planning }
    type Collection = (typeof names)[number]
    const local: Record<Collection, Array<Record<string, unknown>>> = { accounts: [], transactions: [], budgets: [], recurringBills: [], savingsGoals: [], planning: [] }
    const accountNamesById: Record<Collection, Map<number, string>> = { accounts: new Map(), transactions: new Map(), budgets: new Map(), recurringBills: new Map(), savingsGoals: new Map(), planning: new Map() }
    for (const name of names) {
      const rows = await tables[name].toArray()
      local[name] = await Promise.all(rows.map(async (row) => await unseal<Record<string, unknown>>(row) as Record<string, unknown>))
      if (name === 'accounts') for (const account of local.accounts) if (typeof account.id === 'number' && typeof account.name === 'string') accountNamesById.accounts.set(account.id, account.name)
    }
    const metadata: VaultMetadata = { id: 'main', version: remoteKey.version as 1, salt: remoteKey.salt, iterations: remoteKey.iterations, wrappedIv: remoteKey.iv, wrappedKey: remoteKey.ciphertext }
    const remoteDataKey = await unwrapVaultKey(passphrase, metadata)
    const remote: Record<Collection, Array<Record<string, unknown>>> = { accounts: [], transactions: [], budgets: [], recurringBills: [], savingsGoals: [], planning: [] }
    for (const row of remoteRows) {
      if (!names.includes(row.collection as Collection)) throw new Error('Cloud sync returned an unknown record collection.')
      const stored: StoredRecord = { uuid: row.id, updatedAt: row.updated_at, deletedAt: row.deleted_at, iv: row.iv, ciphertext: row.ciphertext }
      remote[row.collection as Collection].push(await unsealWithKey<Record<string, unknown>>(stored, remoteDataKey.key) as Record<string, unknown>)
    }
    activateVaultKey(remoteDataKey.key, remoteDataKey.rawKey)
    const remoteAccountNames = new Map<number, string>()
    for (const account of remote.accounts) if (typeof account.id === 'number' && typeof account.name === 'string') remoteAccountNames.set(account.id, account.name)
    const accountIds = new Map<string, number>(ACCOUNT_NAMES.map((name, index) => [name, index + 1]))
    const localHasUserRecords = names.some((name) => name !== 'accounts' && local[name].length > 0)
    const accountLatest = [...local.accounts, ...remote.accounts].reduce((latest, item) => {
      if (typeof item.name !== 'string') return latest
      const old = latest.get(item.name)
      const localSeedOnly = !localHasUserRecords && local.accounts.some((account) => account.name === item.name && account.uuid === item.uuid)
      const preferCloudBalance = old && local.accounts.some((account) => account.uuid === old.uuid) && remote.accounts.some((account) => account.uuid === item.uuid) && old.openingBalanceNgwee === 0 && typeof item.openingBalanceNgwee === 'number' && item.openingBalanceNgwee > 0
      if (!old || preferCloudBalance || (localSeedOnly && remote.accounts.some((account) => account.name === item.name)) || String(item.updatedAt) > String(old.updatedAt)) latest.set(item.name, item)
      return latest
    }, new Map<string, Record<string, unknown>>())
    const merged: Record<Collection, Array<Record<string, unknown>>> = {
      accounts: [...accountLatest.values()].map((item) => ({ ...item, id: accountIds.get(String(item.name)) ?? item.id })),
      transactions: mergeRecords([...local.transactions.map((item) => remapTransaction(item, accountNamesById.accounts, accountIds)), ...remote.transactions.map((item) => remapTransaction(item, remoteAccountNames, accountIds))]),
      budgets: mergeRecords([...local.budgets, ...remote.budgets]),
      recurringBills: mergeRecords([...local.recurringBills.map((item) => remapAccountItem(item, accountNamesById.accounts, accountIds)), ...remote.recurringBills.map((item) => remapAccountItem(item, remoteAccountNames, accountIds))]),
      savingsGoals: mergeRecords([...local.savingsGoals, ...remote.savingsGoals]),
      planning: mergeRecords([...local.planning, ...remote.planning]).slice(-1),
    }
    const sealed: Record<Collection, StoredRecord[]> = { accounts: [], transactions: [], budgets: [], recurringBills: [], savingsGoals: [], planning: [] }
    for (const name of names) {
      const values = merged[name].map((item, index) => ({ ...item, id: name === 'accounts' ? item.id : name === 'planning' ? 1 : index + 1 }))
      sealed[name] = await Promise.all(values.map((item) => seal(item)))
    }
    await database.transaction('rw', [...Object.values(tables), database.vault], async () => {
      for (const name of names) {
        await tables[name].clear()
        if (sealed[name].length) await tables[name].bulkPut(sealed[name])
      }
      await database.vault.put(metadata)
    })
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
      format: 'budget-tracker-encrypted-backup', version: 2, createdAt: new Date().toISOString(), vault: vault as VaultMetadata,
      records: { accounts, transactions, budgets, recurringBills, savingsGoals, planning },
    }
  },

  async restoreBackup(value: unknown, passphrase: string): Promise<void> {
    requireUnlocked()
    validateBackupShape(value)
    const backup = value
    const importedKey = await unwrapVaultKey(passphrase, backup.vault)
    const verifiedRecords: EncryptedBackup['records'] = { accounts: [], transactions: [], budgets: [], recurringBills: [], savingsGoals: [], planning: [] }
    const collections = Object.keys(backup.records) as Array<keyof EncryptedBackup['records']>
    try {
      for (const collection of collections) {
        const records = backup.records[collection]
        for (let offset = 0; offset < records.length; offset += 50) {
          const batch = records.slice(offset, offset + 50)
          for (const record of batch) {
            if (backup.version === 2) {
              const payload = await decryptRecordWithKey<Record<string, unknown>>(record, importedKey.key, recordAdditionalData(record.uuid!, record.updatedAt!, record.deletedAt!))
              if (payload.uuid !== record.uuid || payload.updatedAt !== record.updatedAt || payload.deletedAt !== record.deletedAt) throw new Error('Sync metadata does not match encrypted record.')
              verifiedRecords[collection].push(record)
            } else {
              const payload = await decryptRecordWithKey<Record<string, unknown>>(record, importedKey.key)
              const metadata = { uuid: crypto.randomUUID(), updatedAt: new Date().toISOString(), deletedAt: null }
              const encrypted = await encryptRecordWithKey({ ...payload, ...metadata }, importedKey.key, recordAdditionalData(metadata.uuid, metadata.updatedAt, metadata.deletedAt))
              verifiedRecords[collection].push({ ...(record.id === undefined ? {} : { id: record.id }), ...metadata, ...encrypted })
            }
          }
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
      if (verifiedRecords.accounts.length) await database.accounts.bulkAdd(verifiedRecords.accounts)
      if (verifiedRecords.transactions.length) await database.transactions.bulkAdd(verifiedRecords.transactions)
      if (verifiedRecords.budgets.length) await database.budgets.bulkAdd(verifiedRecords.budgets)
      if (verifiedRecords.recurringBills.length) await database.recurringBills.bulkAdd(verifiedRecords.recurringBills)
      if (verifiedRecords.savingsGoals.length) await database.savingsGoals.bulkAdd(verifiedRecords.savingsGoals)
      if (verifiedRecords.planning.length) await database.planning.bulkAdd(verifiedRecords.planning)
      await database.vault.put(backup.vault)
    })
    lockVaultKey()
  },

  async listAccounts(): Promise<AccountRecord[]> {
    requireUnlocked()
    const records = await database.accounts.toArray()
    return Promise.all(records.filter((record) => !record.deletedAt).map((record) => unseal<AccountRecord>(record)))
  },

  async updateAccountOpeningBalance(id: number, name: AccountName, openingBalanceNgwee: number): Promise<number> {
    requireUnlocked()
    assertNgwee(openingBalanceNgwee)
    const account = await this.listAccounts().then((records) => records.find((record) => record.id === id))
    if (!account) throw new Error('Account not found.')
    const encrypted = await seal({ ...account, name, openingBalanceNgwee, updatedAt: new Date().toISOString() })
    await database.accounts.put({ ...encrypted, id })
    return 1
  },

  async listTransactions(): Promise<TransactionRecord[]> {
    requireUnlocked()
    const records = await database.transactions.toArray()
    const decrypted = await Promise.all(records.filter((record) => !record.deletedAt).map((record) => unseal<TransactionRecord>(record)))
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
    const prior = await database.transactions.get(id)
    const previous = prior ? await unseal<TransactionRecord>(prior) : null
    const encrypted = await seal({ ...record, id, uuid: previous?.uuid, updatedAt: new Date().toISOString(), deletedAt: null })
    await database.transactions.put(encrypted)
    return id
  },

  async deleteTransaction(id: number): Promise<void> {
    requireUnlocked()
    await softDelete(database.transactions, id)
  },

  async listBudgets(): Promise<BudgetRecord[]> {
    requireUnlocked()
    const records = await database.budgets.toArray()
    const decrypted = await Promise.all(records.filter((record) => !record.deletedAt).map((record) => unseal<BudgetRecord>(record)))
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
    const prior = await database.budgets.get(id)
    const previous = prior ? await unseal<BudgetRecord>(prior) : null
    await database.budgets.put({ ...await seal({ ...record, id, uuid: previous?.uuid, updatedAt: new Date().toISOString(), deletedAt: null }), id })
  },

  async deleteBudget(id: number): Promise<void> {
    requireUnlocked()
    await softDelete(database.budgets, id)
  },

  async listRecurringBills(): Promise<RecurringBillRecord[]> {
    requireUnlocked()
    const records = await database.recurringBills.toArray()
    return Promise.all(records.filter((record) => !record.deletedAt).map((record) => unseal<RecurringBillRecord>(record)))
  },

  async addRecurringBill(record: RecurringBillRecord): Promise<number | undefined> {
    requireUnlocked()
    assertNgwee(record.amountNgwee)
    return database.recurringBills.add(await seal(record))
  },

  async updateRecurringBill(id: number, record: RecurringBillRecord): Promise<void> {
    requireUnlocked()
    assertNgwee(record.amountNgwee)
    const prior = await database.recurringBills.get(id)
    const previous = prior ? await unseal<RecurringBillRecord>(prior) : null
    await database.recurringBills.put({ ...await seal({ ...record, id, uuid: previous?.uuid, updatedAt: new Date().toISOString(), deletedAt: null }), id })
  },

  async deleteRecurringBill(id: number): Promise<void> {
    requireUnlocked()
    await softDelete(database.recurringBills, id)
  },

  async listSavingsGoals(): Promise<SavingsGoalRecord[]> {
    requireUnlocked()
    const records = await database.savingsGoals.toArray()
    return Promise.all(records.filter((record) => !record.deletedAt).map((record) => unseal<SavingsGoalRecord>(record)))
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
    const prior = await database.savingsGoals.get(id)
    const previous = prior ? await unseal<SavingsGoalRecord>(prior) : null
    await database.savingsGoals.put({ ...await seal({ ...record, id, uuid: previous?.uuid, updatedAt: new Date().toISOString(), deletedAt: null }), id })
  },

  async deleteSavingsGoal(id: number): Promise<void> {
    requireUnlocked()
    await softDelete(database.savingsGoals, id)
  },

  async getPlanningSettings(): Promise<PlanningSettingsRecord> {
    requireUnlocked()
    const record = await database.planning.get(1)
    return record && !record.deletedAt ? unseal<PlanningSettingsRecord>(record) : { id: 1, nextIncomeDate: '' }
  },

  async savePlanningSettings(nextIncomeDate: string): Promise<void> {
    requireUnlocked()
    if (nextIncomeDate && !/^\d{4}-\d{2}-\d{2}$/.test(nextIncomeDate)) throw new RangeError('Choose a valid next income date.')
    const existing = await database.planning.get(1)
    const current = existing ? await unseal<PlanningSettingsRecord>(existing) : null
    await database.planning.put({ ...await seal({ ...current, id: 1, uuid: current?.uuid, updatedAt: new Date().toISOString(), nextIncomeDate, deletedAt: null }), id: 1 })
  },
}
