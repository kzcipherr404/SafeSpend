import { ACCOUNT_NAMES, database, type AccountName, type AccountRecord, type BudgetRecord, type PlanningSettingsRecord, type RecurringBillRecord, type SavingsGoalRecord, type StoredRecord, type SyncCollection, type SyncConflictRecord, type SyncOutboxRecord, type TransactionRecord } from './database'
import { activateVaultKey, createVaultMaterial, decryptRecord, decryptRecordWithKey, encryptRecord, encryptRecordWithKey, isVaultUnlocked, lockVaultKey, recordAdditionalData, unwrapVaultKey, wrapActiveKey, type VaultMetadata } from './crypto'
import type { EncryptedEnvelope, EncryptedSyncChange, RemoteWrappedKey } from './supabase'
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
  const { id, uuid, updatedAt: _updatedAt, deletedAt, remoteVersion, ...payload } = record as T & { id?: number; uuid?: string; updatedAt?: string; deletedAt?: string | null; remoteVersion?: number }
  const original = record as T & { updatedAt?: string; remoteVersion?: number }
  const metadata = { uuid: uuid ?? crypto.randomUUID(), updatedAt: original.updatedAt ?? new Date().toISOString(), deletedAt: deletedAt ?? null }
  const encrypted = await encryptRecord({ ...payload, __budgetwiseLocalId: id, ...metadata }, recordAdditionalData(metadata.uuid, metadata.updatedAt, metadata.deletedAt))
  return { ...(id === undefined ? {} : { id }), ...metadata, ...(remoteVersion === undefined ? {} : { remoteVersion }), ...encrypted }
}

async function unseal<T>(record: StoredRecord): Promise<T & { id?: number }> {
  if (!record.uuid || !record.updatedAt || record.deletedAt === undefined) throw new Error('Record metadata migration is required before reading this record.')
  const metadata = { uuid: record.uuid, updatedAt: record.updatedAt, deletedAt: record.deletedAt }
  const payload = await decryptRecord<T>(record, recordAdditionalData(metadata.uuid, metadata.updatedAt, metadata.deletedAt))
  const inner = payload as T & { uuid?: string; updatedAt?: string; deletedAt?: string | null; __budgetwiseLocalId?: number }
  if (inner.uuid !== metadata.uuid || inner.updatedAt !== metadata.updatedAt || inner.deletedAt !== metadata.deletedAt) throw new Error('Record sync metadata did not authenticate.')
  const { __budgetwiseLocalId, ...value } = payload as T & { __budgetwiseLocalId?: number }
  return { ...value, ...(record.id === undefined && __budgetwiseLocalId === undefined ? {} : { id: record.id ?? __budgetwiseLocalId }), ...(record.remoteVersion === undefined ? {} : { remoteVersion: record.remoteVersion }) } as T & { id?: number }
}

async function unsealWithKey<T>(record: StoredRecord, key: CryptoKey): Promise<T & { id?: number }> {
  if (!record.uuid || !record.updatedAt || record.deletedAt === undefined) throw new Error('Cloud record is missing authenticated sync metadata.')
  const metadata = { uuid: record.uuid, updatedAt: record.updatedAt, deletedAt: record.deletedAt }
  const payload = await decryptRecordWithKey<T>(record, key, recordAdditionalData(metadata.uuid, metadata.updatedAt, metadata.deletedAt))
  const inner = payload as T & { uuid?: string; updatedAt?: string; deletedAt?: string | null; __budgetwiseLocalId?: number }
  if (inner.uuid !== metadata.uuid || inner.updatedAt !== metadata.updatedAt || inner.deletedAt !== metadata.deletedAt) throw new Error('Cloud record sync metadata did not authenticate.')
  const { __budgetwiseLocalId, ...value } = payload as T & { __budgetwiseLocalId?: number }
  return { ...value, ...(record.id === undefined && __budgetwiseLocalId === undefined ? {} : { id: record.id ?? __budgetwiseLocalId }), ...(record.remoteVersion === undefined ? {} : { remoteVersion: record.remoteVersion }) } as T & { id?: number }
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

type WritableRecordTable = { get(id: number): Promise<StoredRecord | undefined>; put(record: StoredRecord): Promise<unknown>; add(record: StoredRecord): Promise<number | undefined>; toArray(): Promise<StoredRecord[]> }

function announceLocalChange(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('budgetwise:local-change'))
}

function nextUpdatedAt(previous?: string): string {
  const now = Date.now()
  const prior = previous ? Date.parse(previous) : Number.NaN
  return new Date(Number.isFinite(prior) && prior >= now ? prior + 1 : now).toISOString()
}

async function persistSealedAndQueue(table: WritableRecordTable, collection: SyncCollection, encrypted: StoredRecord, localId?: number): Promise<number | undefined> {
  if (!encrypted.uuid || !encrypted.updatedAt || encrypted.deletedAt === undefined) throw new Error('Cannot queue a record without sync metadata.')
  let assignedId = localId
  await database.transaction('rw', table as never, database.syncOutbox, async () => {
    const current = localId === undefined ? undefined : await table.get(localId)
    const queued = await database.syncOutbox.get(encrypted.uuid!)
    const baseVersion = queued?.baseVersion ?? current?.remoteVersion ?? encrypted.remoteVersion ?? 0
    const stored = { ...encrypted, ...(localId === undefined ? {} : { id: localId }) }
    if (localId === undefined) assignedId = await table.add(stored)
    else await table.put(stored)
    const outbox: SyncOutboxRecord = {
      id: encrypted.uuid!, collection, baseVersion, iv: encrypted.iv, ciphertext: encrypted.ciphertext,
      updatedAt: encrypted.updatedAt!, deletedAt: encrypted.deletedAt!, queuedAt: new Date().toISOString(),
    }
    await database.syncOutbox.put(outbox)
  })
  announceLocalChange()
  return assignedId
}

async function softDelete(table: WritableRecordTable, collection: SyncCollection, id: number): Promise<void> {
  const stored = await table.get(id)
  if (!stored) return
  const record = await unseal<Record<string, unknown>>(stored)
  const now = nextUpdatedAt(stored.updatedAt)
  await persistSealedAndQueue(table, collection, await seal({ ...record, id, updatedAt: now, deletedAt: now, remoteVersion: stored.remoteVersion }), id)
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

function importIdentity(record: Pick<TransactionRecord, 'externalId' | 'accountId'>, providerById: Map<number, string>): string | null {
  return record.externalId ? `${providerById.get(record.accountId) ?? `account-${record.accountId}`}|${record.externalId.trim().toUpperCase()}` : null
}

function mergeSmsDuplicates(records: Array<Record<string, unknown>>, providerById: Map<number, string>): Array<Record<string, unknown>> {
  const byUuid = mergeRecords(records)
  const seen = new Map<string, Record<string, unknown>>()
  const withoutSmsId: Array<Record<string, unknown>> = []
  for (const record of byUuid) {
    const key = typeof record.externalId === 'string' && typeof record.accountId === 'number'
      ? `${providerById.get(record.accountId) ?? `account-${record.accountId}`}|${record.externalId.trim().toUpperCase()}`
      : null
    if (!key) { withoutSmsId.push(record); continue }
    const previous = seen.get(key)
    if (!previous || String(record.updatedAt ?? '') >= String(previous.updatedAt ?? '')) seen.set(key, record)
  }
  return [...withoutSmsId, ...seen.values()].sort((left, right) => String(left.updatedAt ?? '').localeCompare(String(right.updatedAt ?? '')))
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

const syncTables = { accounts: database.accounts, transactions: database.transactions, budgets: database.budgets, recurringBills: database.recurringBills, savingsGoals: database.savingsGoals, planning: database.planning } as const
type SyncTableName = keyof typeof syncTables

function emitSyncStatus(detail: { state: 'offline' | 'syncing' | 'synced' | 'error'; lastSyncedAt?: string; message?: string }): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('budgetwise:sync-status', { detail }))
}

function sameWrappedKey(local: VaultMetadata, remote: RemoteWrappedKey): boolean {
  return local.version === remote.version && local.salt === remote.salt && local.iterations === remote.iterations && local.wrappedIv === remote.iv && local.wrappedKey === remote.ciphertext
}

function normalizeSyncTimestamp(value: string): string {
  const milliseconds = Date.parse(value)
  if (!Number.isFinite(milliseconds)) throw new Error('Cloud sync returned an invalid timestamp.')
  return new Date(milliseconds).toISOString()
}

function normalizeDeletedTimestamp(value: string | null): string | null {
  return value === null ? null : normalizeSyncTimestamp(value)
}

async function queueAllLocalRecords(): Promise<void> {
  for (const [collection, table] of Object.entries(syncTables) as Array<[SyncTableName, (typeof syncTables)[SyncTableName]]>) {
    for (const record of await table.toArray()) {
      if (!record.uuid || !record.updatedAt || record.deletedAt === undefined) continue
      if (!(await database.syncOutbox.get(record.uuid))) await database.syncOutbox.put({ id: record.uuid, collection, baseVersion: record.remoteVersion ?? 0, iv: record.iv, ciphertext: record.ciphertext, updatedAt: record.updatedAt, deletedAt: record.deletedAt, queuedAt: new Date().toISOString() })
    }
  }
}

async function recordConflict(collection: SyncCollection, originalUuid: string, envelope: Pick<EncryptedEnvelope, 'iv' | 'ciphertext' | 'updated_at' | 'deleted_at'>, remoteVersion: number, reason: SyncConflictRecord['reason']): Promise<void> {
  await database.syncConflicts.put({ id: crypto.randomUUID(), originalUuid, collection, createdAt: new Date().toISOString(), reason, updatedAt: envelope.updated_at, deletedAt: envelope.deleted_at, remoteVersion, iv: envelope.iv, ciphertext: envelope.ciphertext })
}

function validRemoteRow(row: EncryptedEnvelope): boolean {
  return /^[0-9a-f-]{36}$/i.test(row.id) && Object.hasOwn(syncTables, row.collection) && Number.isSafeInteger(Number(row.version)) && Number(row.version) > 0 && typeof row.iv === 'string' && typeof row.ciphertext === 'string' && Number.isFinite(Date.parse(row.updated_at)) && (row.deleted_at === null || Number.isFinite(Date.parse(row.deleted_at)))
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
      if (!record || typeof record !== 'object' || (record.id !== undefined && (!Number.isSafeInteger(record.id) || record.id < 1)) || (record.remoteVersion !== undefined && (!Number.isSafeInteger(record.remoteVersion) || record.remoteVersion < 0)) || Object.keys(record).some((key) => !['id', 'iv', 'ciphertext', 'uuid', 'updatedAt', 'deletedAt', 'remoteVersion'].includes(key)) || base64ByteLength(record.iv) !== 12 || (base64ByteLength(record.ciphertext) ?? 0) < 16 || (backup.version === 2 && (!hasSyncFields || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(record.uuid ?? '') || !Number.isFinite(Date.parse(record.updatedAt ?? '')) || (record.deletedAt !== null && (typeof record.deletedAt !== 'string' || !Number.isFinite(Date.parse(record.deletedAt))))))) {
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
      await database.transaction('rw', [database.accounts, database.transactions, database.budgets, database.recurringBills, database.savingsGoals, database.planning, database.vault, database.syncOutbox, database.syncConflicts], async () => {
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
        await database.syncOutbox.clear()
        await database.syncConflicts.clear()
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

  async requiresSyncPassphrase(): Promise<boolean> {
    const [remoteKey, localKey] = await Promise.all([supabase.getWrappedKey(), database.vault.get('main') as Promise<VaultMetadata | undefined>])
    return !remoteKey || !localKey || !sameWrappedKey(localKey, remoteKey)
  },

  async syncEncryptedData(passphrase?: string): Promise<'created' | 'merged'> {
    requireUnlocked()
    if (typeof navigator !== 'undefined' && !navigator.onLine) { emitSyncStatus({ state: 'offline' }); return 'merged' }
    emitSyncStatus({ state: 'syncing' })
    try {
      let created = false
      const remoteKey = await supabase.getWrappedKey()
      const localKey = await database.vault.get('main') as VaultMetadata | undefined
      if (!remoteKey) {
        if (!passphrase) throw new Error('Enter a sync passphrase to start syncing this account.')
        const wrapped = await this.saveSyncPassphrase(passphrase)
        await supabase.putWrappedKey(wrapped)
        created = true
      } else if (!localKey || !sameWrappedKey(localKey, remoteKey)) {
        if (!passphrase) throw new Error('Enter the sync passphrase to link this device.')
        const rows = await supabase.getEncryptedRecords()
        await this.mergeRemoteSync(passphrase, remoteKey, rows)
        created = false
      }
      await queueAllLocalRecords()
      await this.flushOutboxAndPull()
      emitSyncStatus({ state: 'synced', lastSyncedAt: new Date().toISOString() })
      return created ? 'created' : 'merged'
    } catch (error) {
      emitSyncStatus({ state: 'error', message: error instanceof Error ? error.message : 'Sync failed.' })
      throw error
    }
  },

  async flushOutboxAndPull(): Promise<void> {
    requireUnlocked()
    for (let attempt = 0; attempt < 4; attempt++) {
      const queued = await database.syncOutbox.toArray()
      if (!queued.length) break
      const changes: EncryptedSyncChange[] = queued.map((item) => ({ id: item.id, collection: item.collection, base_version: item.baseVersion, iv: item.iv, ciphertext: item.ciphertext, updated_at: item.updatedAt, deleted_at: item.deletedAt }))
      const results = await supabase.syncEncryptedRecords(changes)
      for (const result of results) {
        if (!validRemoteRow(result)) throw new Error('Cloud sync returned a malformed encrypted record.')
        const outbox = await database.syncOutbox.get(result.id)
        if (!outbox) continue
        const collection = result.collection as SyncCollection
        const table = syncTables[collection]
        const local = (await table.toArray()).find((item) => item.uuid === result.id)
        if (result.accepted) {
          await database.transaction('rw', table as never, database.syncOutbox, async () => {
            if (local) await table.put({ ...local, remoteVersion: Number(result.version) })
            await database.syncOutbox.delete(result.id)
          })
          continue
        }
        const remoteStored: StoredRecord = { uuid: result.id, updatedAt: normalizeSyncTimestamp(result.updated_at), deletedAt: normalizeDeletedTimestamp(result.deleted_at), remoteVersion: Number(result.version), iv: result.iv, ciphertext: result.ciphertext }
        const remoteValue = await unseal<Record<string, unknown>>(remoteStored)
        const localValue = local ? await unseal<Record<string, unknown>>(local) : null
        const sameContent = local && local.updatedAt === remoteStored.updatedAt && local.deletedAt === remoteStored.deletedAt && local.ciphertext === remoteStored.ciphertext
        if (sameContent) {
          await database.transaction('rw', table as never, database.syncOutbox, async () => { await table.put(remoteStored); await database.syncOutbox.delete(result.id) })
          continue
        }
        const localDeleted = Boolean(localValue?.deletedAt)
        const remoteDeleted = Boolean(remoteValue.deletedAt)
        const localWins = localDeleted || (!remoteDeleted && String(localValue?.updatedAt ?? '') > String(remoteValue.updatedAt ?? ''))
        if (localValue && localWins) {
          await recordConflict(collection, result.id, { iv: remoteStored.iv, ciphertext: remoteStored.ciphertext, updated_at: remoteStored.updatedAt!, deleted_at: remoteStored.deletedAt! }, Number(result.version), localDeleted ? 'delete-won' : 'stale-version')
          await database.syncOutbox.put({ ...outbox, baseVersion: Number(result.version), queuedAt: new Date().toISOString() })
        } else {
          if (local) await recordConflict(collection, result.id, { iv: local.iv, ciphertext: local.ciphertext, updated_at: local.updatedAt!, deleted_at: local.deletedAt! }, Number(result.version), remoteDeleted ? 'delete-won' : 'stale-version')
          await database.transaction('rw', table as never, database.syncOutbox, async () => {
            if (local) await table.put({ ...remoteStored, ...(local.id === undefined ? {} : { id: local.id }) })
            await database.syncOutbox.delete(result.id)
          })
        }
      }
    }
    if ((await database.syncOutbox.count()) > 0) throw new Error('Sync could not settle the latest changes. It will retry automatically.')
    const remoteRows = await supabase.getEncryptedRecords()
    const remoteIds = new Set<string>()
    for (const row of remoteRows) {
      if (!validRemoteRow(row)) throw new Error('Cloud sync returned a malformed encrypted record.')
      remoteIds.add(row.id)
      const collection = row.collection as SyncCollection
      const table = syncTables[collection]
      const local = (await table.toArray()).find((item) => item.uuid === row.id)
      if (local && (await database.syncOutbox.get(row.id))) continue
      if (local && Number(local.remoteVersion ?? 0) >= Number(row.version)) continue
      const remote = { uuid: row.id, updatedAt: normalizeSyncTimestamp(row.updated_at), deletedAt: normalizeDeletedTimestamp(row.deleted_at), remoteVersion: Number(row.version), iv: row.iv, ciphertext: row.ciphertext } satisfies StoredRecord
      await unseal(remote)
      if (local) await table.put({ ...remote, ...(local.id === undefined ? {} : { id: local.id }) })
      else await table.add(remote)
    }
    const accounts = await this.listAccounts()
    const providers = new Map(accounts.map((account) => [account.id!, account.name]))
    const transactions = await database.transactions.toArray()
    const importedIds = new Map<string, { id: number; updatedAt: string }>()
    for (const stored of transactions) {
      if (stored.deletedAt) continue
      const transaction = await unseal<TransactionRecord>(stored)
      const key = importIdentity(transaction, providers)
      if (!key || transaction.id === undefined) continue
      const previous = importedIds.get(key)
      if (!previous) { importedIds.set(key, { id: transaction.id, updatedAt: transaction.updatedAt ?? '' }); continue }
      const currentIsNewer = String(transaction.updatedAt ?? '') > previous.updatedAt
      const removeId = currentIsNewer ? previous.id : transaction.id
      if (currentIsNewer) importedIds.set(key, { id: transaction.id, updatedAt: transaction.updatedAt ?? '' })
      await softDelete(database.transactions, 'transactions', removeId)
    }
    if (await database.syncOutbox.count()) await this.flushOutboxAndPull()
  },

  async listSyncConflicts(): Promise<Array<Pick<SyncConflictRecord, 'id' | 'collection' | 'createdAt' | 'reason'>>> {
    requireUnlocked()
    return (await database.syncConflicts.toArray()).map(({ id, collection, createdAt, reason }) => ({ id, collection, createdAt, reason })).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  },

  async restoreSyncConflict(id: string): Promise<void> {
    requireUnlocked()
    const conflict = await database.syncConflicts.get(id)
    if (!conflict) throw new Error('That conflict copy is no longer available.')
    const table = syncTables[conflict.collection]
    const current = (await table.toArray()).find((item) => item.uuid === conflict.originalUuid)
    const payload = await decryptRecord<Record<string, unknown>>(conflict, recordAdditionalData(conflict.originalUuid, conflict.updatedAt, conflict.deletedAt))
    const now = new Date().toISOString()
    const restored = await seal({ ...payload, ...(current?.id === undefined ? {} : { id: current.id }), uuid: conflict.originalUuid, updatedAt: now, deletedAt: null, remoteVersion: current?.remoteVersion ?? conflict.remoteVersion })
    await persistSealedAndQueue(table, conflict.collection, restored, current?.id)
    await database.syncConflicts.delete(id)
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
        output.push({ id: record.uuid, collection, version: record.remoteVersion ?? 1, iv: record.iv, ciphertext: record.ciphertext, updated_at: record.updatedAt, deleted_at: record.deletedAt })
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
      if (!names.includes(row.collection as (typeof names)[number]) || !/^[0-9a-f-]{36}$/i.test(row.id) || seen.has(row.id) || !Number.isSafeInteger(Number(row.version)) || Number(row.version) < 1 || typeof row.iv !== 'string' || typeof row.ciphertext !== 'string' || !Number.isFinite(Date.parse(row.updated_at)) || (row.deleted_at !== null && !Number.isFinite(Date.parse(row.deleted_at)))) throw new Error('Cloud sync returned a malformed encrypted record.')
      seen.add(row.id)
      const stored: StoredRecord = { uuid: row.id, updatedAt: normalizeSyncTimestamp(row.updated_at), deletedAt: normalizeDeletedTimestamp(row.deleted_at), remoteVersion: Number(row.version), iv: row.iv, ciphertext: row.ciphertext }
      const clear = await unseal<Record<string, unknown>>(stored)
      const localId = clear.id
      const encrypted = await seal({ ...clear, id: localId, uuid: row.id, updatedAt: stored.updatedAt, deletedAt: stored.deletedAt })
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
      const stored: StoredRecord = { uuid: row.id, updatedAt: normalizeSyncTimestamp(row.updated_at), deletedAt: normalizeDeletedTimestamp(row.deleted_at), iv: row.iv, ciphertext: row.ciphertext }
      remote[row.collection as Collection].push(await unsealWithKey<Record<string, unknown>>({ ...stored, remoteVersion: Number(row.version) }, remoteDataKey.key) as Record<string, unknown>)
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
      transactions: mergeSmsDuplicates([...local.transactions.map((item) => remapTransaction(item, accountNamesById.accounts, accountIds)), ...remote.transactions.map((item) => remapTransaction(item, remoteAccountNames, accountIds))], new Map([...accountIds].map(([name, id]) => [id, name]))),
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
      await database.transaction('rw', [database.accounts, database.transactions, database.budgets, database.recurringBills, database.savingsGoals, database.planning, database.vault, database.syncOutbox, database.syncConflicts], async () => {
        await database.accounts.clear()
        await database.transactions.clear()
        await database.budgets.clear()
        await database.recurringBills.clear()
        await database.savingsGoals.clear()
        await database.planning.clear()
        await database.syncOutbox.clear()
        await database.syncConflicts.clear()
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
    await database.transaction('rw', [database.accounts, database.transactions, database.budgets, database.recurringBills, database.savingsGoals, database.planning, database.vault, database.syncOutbox, database.syncConflicts], async () => {
      await database.accounts.clear()
      await database.transactions.clear()
      await database.budgets.clear()
      await database.recurringBills.clear()
      await database.savingsGoals.clear()
      await database.planning.clear()
      await database.syncOutbox.clear()
      await database.syncConflicts.clear()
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
    const encrypted = await seal({ ...account, name, openingBalanceNgwee, updatedAt: new Date().toISOString(), remoteVersion: account.remoteVersion })
    await persistSealedAndQueue(database.accounts, 'accounts', encrypted, id)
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
    const accounts = await this.listAccounts()
    const providers = new Map(accounts.map((account) => [account.id!, account.name]))
    const key = importIdentity(record, providers)
    if (key) {
      const existing = await database.transactions.toArray()
      for (const stored of existing) {
        const transaction = await unseal<TransactionRecord>(stored)
        if (importIdentity(transaction, providers) === key) return undefined
      }
    }
    return persistSealedAndQueue(database.transactions, 'transactions', await seal(record))
  },

  async addTransactions(records: TransactionRecord[]): Promise<void> {
    requireUnlocked()
    records.forEach(validateTransaction)
    const accounts = await this.listAccounts()
    const providers = new Map(accounts.map((account) => [account.id!, account.name]))
    const seen = new Set<string>()
    for (const stored of await database.transactions.toArray()) {
      const transaction = await unseal<TransactionRecord>(stored)
      const key = importIdentity(transaction, providers)
      if (key) seen.add(key)
    }
    const encrypted: StoredRecord[] = []
    for (const record of records) {
      const key = importIdentity(record, providers)
      if (key && seen.has(key)) continue
      if (key) seen.add(key)
      encrypted.push(await seal(record))
    }
    for (const item of encrypted) await persistSealedAndQueue(database.transactions, 'transactions', item)
  },

  async updateTransaction(id: number, record: TransactionRecord): Promise<number | undefined> {
    requireUnlocked()
    validateTransaction(record)
    const prior = await database.transactions.get(id)
    const previous = prior ? await unseal<TransactionRecord>(prior) : null
    const encrypted = await seal({ ...record, id, uuid: previous?.uuid, remoteVersion: previous?.remoteVersion, updatedAt: new Date().toISOString(), deletedAt: null })
    await persistSealedAndQueue(database.transactions, 'transactions', encrypted, id)
    return id
  },

  async deleteTransaction(id: number): Promise<void> {
    requireUnlocked()
    await softDelete(database.transactions, 'transactions', id)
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
    return persistSealedAndQueue(database.budgets, 'budgets', await seal(record))
  },

  async updateBudget(id: number, record: BudgetRecord): Promise<void> {
    requireUnlocked()
    assertNgwee(record.limitNgwee)
    const prior = await database.budgets.get(id)
    const previous = prior ? await unseal<BudgetRecord>(prior) : null
    await persistSealedAndQueue(database.budgets, 'budgets', await seal({ ...record, id, uuid: previous?.uuid, remoteVersion: previous?.remoteVersion, updatedAt: new Date().toISOString(), deletedAt: null }), id)
  },

  async deleteBudget(id: number): Promise<void> {
    requireUnlocked()
    await softDelete(database.budgets, 'budgets', id)
  },

  async listRecurringBills(): Promise<RecurringBillRecord[]> {
    requireUnlocked()
    const records = await database.recurringBills.toArray()
    return Promise.all(records.filter((record) => !record.deletedAt).map((record) => unseal<RecurringBillRecord>(record)))
  },

  async addRecurringBill(record: RecurringBillRecord): Promise<number | undefined> {
    requireUnlocked()
    assertNgwee(record.amountNgwee)
    return persistSealedAndQueue(database.recurringBills, 'recurringBills', await seal(record))
  },

  async updateRecurringBill(id: number, record: RecurringBillRecord): Promise<void> {
    requireUnlocked()
    assertNgwee(record.amountNgwee)
    const prior = await database.recurringBills.get(id)
    const previous = prior ? await unseal<RecurringBillRecord>(prior) : null
    await persistSealedAndQueue(database.recurringBills, 'recurringBills', await seal({ ...record, id, uuid: previous?.uuid, remoteVersion: previous?.remoteVersion, updatedAt: new Date().toISOString(), deletedAt: null }), id)
  },

  async deleteRecurringBill(id: number): Promise<void> {
    requireUnlocked()
    await softDelete(database.recurringBills, 'recurringBills', id)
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
    return persistSealedAndQueue(database.savingsGoals, 'savingsGoals', await seal(record))
  },

  async updateSavingsGoal(id: number, record: SavingsGoalRecord): Promise<void> {
    requireUnlocked()
    assertNgwee(record.targetNgwee)
    assertNgwee(record.savedNgwee)
    assertNgwee(record.setAsideNgwee)
    const prior = await database.savingsGoals.get(id)
    const previous = prior ? await unseal<SavingsGoalRecord>(prior) : null
    await persistSealedAndQueue(database.savingsGoals, 'savingsGoals', await seal({ ...record, id, uuid: previous?.uuid, remoteVersion: previous?.remoteVersion, updatedAt: new Date().toISOString(), deletedAt: null }), id)
  },

  async deleteSavingsGoal(id: number): Promise<void> {
    requireUnlocked()
    await softDelete(database.savingsGoals, 'savingsGoals', id)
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
    await persistSealedAndQueue(database.planning, 'planning', await seal({ ...current, id: 1, uuid: current?.uuid, remoteVersion: current?.remoteVersion, updatedAt: new Date().toISOString(), nextIncomeDate, deletedAt: null }), 1)
  },
}
