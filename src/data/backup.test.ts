import { beforeEach, describe, expect, it, vi } from 'vitest'
import { decryptRecord, decryptRecordWithKey, encryptRecord, encryptRecordWithKey, recordAdditionalData, unwrapVaultKey } from './crypto'
import type { StoredRecord } from './database'

const { database } = vi.hoisted(() => {
  const table = () => {
    const rows = new Map<string | number, Record<string, unknown>>()
    let nextId = 1
    return {
      async toArray() { return [...rows.values()].map((row) => ({ ...row })) },
      async get(id: string | number) { const row = rows.get(id); return row ? { ...row } : undefined },
      async count() { return rows.size },
      async clear() { rows.clear() },
      async bulkAdd(records: Record<string, unknown>[]) {
        for (const record of records) {
          const id = typeof record.id === 'number' || typeof record.id === 'string' ? record.id : nextId++
          rows.set(id, { ...record, id })
        }
      },
      async bulkPut(records: Record<string, unknown>[]) {
        for (const record of records) {
          const id = typeof record.id === 'number' || typeof record.id === 'string' ? record.id : nextId++
          rows.set(id, { ...record, id })
        }
      },
      async add(record: Record<string, unknown>) {
        const id = typeof record.id === 'number' ? record.id : nextId++
        rows.set(id, { ...record, id })
        return id
      },
      async put(record: Record<string, unknown>) {
        const id = record.id as string | number
        rows.set(id, { ...record })
        return id
      },
      async delete(id: string | number) { rows.delete(id) },
    }
  }
  const db = { accounts: table(), transactions: table(), budgets: table(), recurringBills: table(), savingsGoals: table(), planning: table(), vault: table(), syncOutbox: table(), syncConflicts: table(), async open() {}, async transaction(...args: unknown[]) { await (args.at(-1) as () => Promise<void>)() } }
  return { database: db }
})

vi.mock('./database', () => ({
  ACCOUNT_NAMES: ['Airtel Money', 'MTN MoMo', 'Zamtel', 'Cash', 'Bank'],
  database,
}))

const remote = vi.hoisted(() => ({ key: null as unknown, rows: new Map<string, Record<string, unknown>>(), online: true, failAfterCommit: false, timestamp: (value: unknown) => typeof value === 'string' ? value.replace(/Z$/, '+00:00') : value }))
vi.mock('./supabase', () => ({
  supabase: {
    async getWrappedKey() { return remote.key },
    async putWrappedKey(key: unknown) { remote.key = key },
    async getEncryptedRecords() { if (!remote.online) throw new Error('offline'); return [...remote.rows.values()].map((row) => ({ ...row })) },
    async syncEncryptedRecords(changes: Array<Record<string, unknown>>) {
      if (!remote.online) throw new Error('offline')
      const results = changes.map((change) => {
        const current = remote.rows.get(String(change.id))
        const base = Number(change.base_version)
        if (!current && base === 0) {
          const saved = { ...change, updated_at: remote.timestamp(change.updated_at), deleted_at: remote.timestamp(change.deleted_at), version: 1, server_sequence: remote.rows.size + 1, accepted: true }
          remote.rows.set(String(change.id), saved)
          return saved
        }
        if (current && base === Number(current.version)) {
          const saved = { ...change, updated_at: remote.timestamp(change.updated_at), deleted_at: remote.timestamp(change.deleted_at), version: Number(current.version) + 1, server_sequence: remote.rows.size + 1, accepted: true }
          remote.rows.set(String(change.id), saved)
          return saved
        }
        return { ...(current ?? change), version: Number(current?.version ?? 0), server_sequence: Number(current?.server_sequence ?? 0), accepted: false }
      })
      if (remote.failAfterCommit) { remote.failAfterCommit = false; throw new Error('connection interrupted') }
      return results
    },
  }
}))

import { repository } from './repository'

const purchase = (payee: string) => ({ amountNgwee: 12_345, feeNgwee: 100, kind: 'expense' as const, category: 'Food', accountId: 4, payee, note: 'local record', occurredAt: '2026-12-20' })

async function seedCloud(passphrase = 'two device sync passphrase') {
  await repository.setupVault('device passphrase')
  const wrapper = await repository.saveSyncPassphrase(passphrase)
  remote.key = wrapper
  const id = await repository.addTransaction(purchase('Shared base'))
  const local = (await database.transactions.get(id!))!
  await repository.syncEncryptedData()
  return { id: id!, uuid: String(local.uuid), wrapper }
}

async function simulateRemoteEdit(uuid: string, passphrase: string, payee: string, updatedAt = new Date(Date.now() + 60_000).toISOString(), deletedAt: string | null = null) {
  const row = remote.rows.get(uuid)!
  const stored = await database.vault.get('main')
  const key = await unwrapVaultKey(passphrase, stored as never)
  const oldMeta = { uuid, updatedAt: new Date(String(row.updated_at)).toISOString(), deletedAt: row.deleted_at ? new Date(String(row.deleted_at)).toISOString() : null }
  const payload = await decryptRecordWithKey<Record<string, unknown>>(row as never, key.key, recordAdditionalData(oldMeta.uuid, oldMeta.updatedAt, oldMeta.deletedAt))
  const metadata = { uuid, updatedAt, deletedAt }
  const ciphertext = await encryptRecordWithKey({ ...payload, payee, ...metadata }, key.key, recordAdditionalData(uuid, updatedAt, deletedAt))
  key.rawKey.fill(0)
  remote.rows.set(uuid, { ...row, ...ciphertext, updated_at: remote.timestamp(updatedAt), deleted_at: remote.timestamp(deletedAt), version: Number(row.version) + 1, server_sequence: Number(row.server_sequence) + 1 })
}

describe('encrypted backup and restore', () => {
  beforeEach(async () => {
    await Promise.all([database.accounts.clear(), database.transactions.clear(), database.budgets.clear(), database.recurringBills.clear(), database.savingsGoals.clear(), database.planning.clear(), database.vault.clear(), database.syncOutbox.clear(), database.syncConflicts.clear()])
    remote.key = null; remote.rows.clear(); remote.online = true; remote.failAfterCommit = false
    repository.lock()
  })

  it('exports and restores encrypted records end to end, locking until the imported vault is unlocked', async () => {
    await repository.setupVault('backup passphrase')
    await repository.addTransaction(purchase('Original payee'))
    const backup = await repository.exportBackup()
    const backupText = JSON.stringify(backup)
    expect(backupText).not.toContain('Original payee')
    expect(backupText).not.toContain('12345')
    await repository.wipeAllData()
    await repository.setupVault('different device passphrase')
    await repository.addTransaction(purchase('Temporary device record'))

    await repository.restoreBackup(backup, 'backup passphrase')
    await expect(repository.listTransactions()).rejects.toThrow('Unlock the vault first.')
    await repository.unlock('backup passphrase')
    const restored = await repository.listTransactions()
    expect(restored).toHaveLength(1)
    expect(restored[0].payee).toBe('Original payee')
    expect(restored.some((item) => item.payee === 'Temporary device record')).toBe(false)
    expect(await repository.listAccounts()).toHaveLength(5)
  })

  it('rejects a wrong passphrase and tampered ciphertext without replacing current records', async () => {
    await repository.setupVault('backup passphrase')
    await repository.addTransaction(purchase('Original payee'))
    const backup = await repository.exportBackup()
    await repository.addTransaction(purchase('Current payee'))

    await expect(repository.restoreBackup(backup, 'incorrect passphrase')).rejects.toThrow()
    const tampered = structuredClone(backup)
    const encrypted = tampered.records.transactions[0]
    encrypted.ciphertext = `${encrypted.ciphertext.slice(0, -4)}AAAA`
    await expect(repository.restoreBackup(tampered, 'backup passphrase')).rejects.toThrow('This backup could not be verified. Nothing was replaced.')
    const changedMetadata = structuredClone(backup)
    changedMetadata.records.transactions[0].deletedAt = '2026-12-31T00:00:00.000Z'
    await expect(repository.restoreBackup(changedMetadata, 'backup passphrase')).rejects.toThrow('This backup could not be verified. Nothing was replaced.')
    expect((await repository.listTransactions()).map((item) => item.payee)).toEqual(['Original payee', 'Current payee'])
  })

  it('migrates encrypted v4 rows without changing their financial contents', async () => {
    await repository.setupVault('migration passphrase')
    await repository.addTransaction(purchase('Preserved payee'))
    await repository.addBudget({ name: 'Food', category: 'Food', month: '2026-12', limitNgwee: 350_000 })
    await repository.addRecurringBill({ name: 'Power', amountNgwee: 42_500, dueDate: '2026-12-28', frequency: 'monthly', accountId: 4, paid: false })
    await repository.addSavingsGoal({ name: 'Rainy day', targetNgwee: 900_000, savedNgwee: 125_000, setAsideNgwee: 25_000 })
    await repository.savePlanningSettings('2027-01-15')
    const tables = [database.accounts, database.transactions, database.budgets, database.recurringBills, database.savingsGoals, database.planning]
    for (const table of tables) {
      const records = await table.toArray() as unknown as StoredRecord[]
      for (const record of records) {
        const metadata = { uuid: record.uuid!, updatedAt: record.updatedAt!, deletedAt: record.deletedAt! }
        const payload = await decryptRecord<Record<string, unknown>>(record, recordAdditionalData(metadata.uuid, metadata.updatedAt, metadata.deletedAt))
        const { uuid: _uuid, updatedAt: _updatedAt, deletedAt: _deletedAt, ...oldPayload } = payload
        const legacyCiphertext = await encryptRecord(oldPayload)
        await table.put({ ...(record.id === undefined ? {} : { id: record.id }), ...legacyCiphertext })
      }
    }

    repository.lock()
    await repository.unlock('migration passphrase')
    const transactions = await repository.listTransactions()
    const accounts = await repository.listAccounts()
    expect(transactions).toHaveLength(1)
    expect(transactions[0]).toMatchObject({ amountNgwee: 12_345, feeNgwee: 100, payee: 'Preserved payee', note: 'local record', occurredAt: '2026-12-20' })
    expect(await repository.listBudgets()).toMatchObject([{ category: 'Food', limitNgwee: 350_000 }])
    expect(await repository.listRecurringBills()).toMatchObject([{ name: 'Power', amountNgwee: 42_500 }])
    expect(await repository.listSavingsGoals()).toMatchObject([{ name: 'Rainy day', savedNgwee: 125_000 }])
    expect(await repository.getPlanningSettings()).toMatchObject({ nextIncomeDate: '2027-01-15' })
    const allRecords = [...transactions, ...accounts, ...await repository.listBudgets(), ...await repository.listRecurringBills(), ...await repository.listSavingsGoals(), await repository.getPlanningSettings()]
    expect(new Set(allRecords.map((item) => item.uuid)).size).toBe(allRecords.length)
    for (const item of allRecords) {
      expect(item.uuid).toMatch(/^[0-9a-f-]{36}$/i)
      expect(item.updatedAt).toBeTruthy()
      expect(item.deletedAt).toBeNull()
    }
  })

  it('imports a v1 encrypted backup and upgrades it to sync-ready records', async () => {
    await repository.setupVault('legacy backup passphrase')
    await repository.addTransaction(purchase('Legacy backup payee'))
    const current = await repository.exportBackup()
    const dataKey = await unwrapVaultKey('legacy backup passphrase', current.vault)
    const legacy = structuredClone(current)
    legacy.version = 1
    for (const collection of Object.keys(legacy.records) as Array<keyof typeof legacy.records>) {
      legacy.records[collection] = await Promise.all(legacy.records[collection].map(async (record) => {
        const payload = await decryptRecordWithKey<Record<string, unknown>>(record, dataKey.key, recordAdditionalData(record.uuid!, record.updatedAt!, record.deletedAt!))
        const { uuid: _uuid, updatedAt: _updatedAt, deletedAt: _deletedAt, ...oldPayload } = payload
        const oldCiphertext = await encryptRecordWithKey(oldPayload, dataKey.key)
        return { ...(record.id === undefined ? {} : { id: record.id }), ...oldCiphertext }
      }))
    }
    dataKey.rawKey.fill(0)
    await repository.wipeAllData()
    await repository.setupVault('receiving device passphrase')

    await repository.restoreBackup(legacy, 'legacy backup passphrase')
    await repository.unlock('legacy backup passphrase')
    const restored = await repository.listTransactions()
    expect(restored).toHaveLength(1)
    expect(restored[0].payee).toBe('Legacy backup payee')
    expect(restored[0].uuid).toMatch(/^[0-9a-f-]{36}$/i)
  })

  it('soft deletes records with an updated tombstone while hiding them from active lists', async () => {
    await repository.setupVault('soft delete passphrase')
    const id = await repository.addTransaction(purchase('Deleted payee'))
    const before = (await database.transactions.toArray())[0] as unknown as StoredRecord
    expect(before.uuid).toMatch(/^[0-9a-f-]{36}$/i)
    expect(before.deletedAt).toBeNull()

    await repository.deleteTransaction(id!)
    expect(await repository.listTransactions()).toHaveLength(0)
    const [after] = await database.transactions.toArray() as unknown as StoredRecord[]
    expect(after.uuid).toBe(before.uuid)
    expect(after.deletedAt).not.toBeNull()
    expect(after.updatedAt).not.toBe(before.updatedAt)
    expect((await repository.exportBackup()).records.transactions).toHaveLength(1)
  })

  it('merges and re-encrypts local records under the shared sync key without losing either device', async () => {
    await repository.setupVault('first local passphrase')
    await repository.updateAccountOpeningBalance(4, 'Cash', 50_000)
    await repository.addTransaction(purchase('Cloud payee'))
    const syncKey = await repository.saveSyncPassphrase('separate sync passphrase')
    const remote = (await repository.encryptedSyncSnapshot()).map((row, index) => ({ ...row, server_sequence: index + 1 }))

    await repository.wipeAllData()
    await repository.setupVault('second local passphrase')
    await repository.addTransaction(purchase('Laptop payee'))
    await repository.mergeRemoteSync('separate sync passphrase', syncKey, remote)

    expect((await repository.listTransactions()).map((item) => item.payee).sort()).toEqual(['Cloud payee', 'Laptop payee'])
    expect((await repository.listAccounts()).find((account) => account.name === 'Cash')?.openingBalanceNgwee).toBe(50_000)
    const merged = await repository.encryptedSyncSnapshot()
    expect(JSON.stringify(merged)).not.toContain('Cloud payee')
    expect(JSON.stringify(merged)).not.toContain('Laptop payee')
    repository.lock()
    await repository.unlock('separate sync passphrase')
    expect((await repository.listTransactions()).map((item) => item.payee).sort()).toEqual(['Cloud payee', 'Laptop payee'])
  })

  it('rejects a wrong cloud passphrase or tampered envelope without locking out local data', async () => {
    await repository.setupVault('local passphrase')
    await repository.addTransaction(purchase('Keep this local payee'))
    const remoteWrapped = await repository.saveSyncPassphrase('cloud sync passphrase')
    const rows = (await repository.encryptedSyncSnapshot()).map((row, index) => ({ ...row, server_sequence: index + 1 }))
    await expect(repository.mergeRemoteSync('wrong sync passphrase', remoteWrapped, rows)).rejects.toThrow()
    const changed = structuredClone(rows)
    changed[0].ciphertext = `${changed[0].ciphertext.slice(0, -4)}AAAA`
    await expect(repository.mergeRemoteSync('cloud sync passphrase', remoteWrapped, changed)).rejects.toThrow()
    expect((await repository.listTransactions()).map((item) => item.payee)).toEqual(['Keep this local payee'])
  })

  it('keeps offline local edits in the outbox and pushes them after reconnecting', async () => {
    await seedCloud()
    remote.online = false
    const id = await repository.addTransaction(purchase('Saved while offline'))
    expect(await database.syncOutbox.count()).toBeGreaterThan(0)
    await expect(repository.syncEncryptedData()).rejects.toThrow('offline')
    remote.online = true
    await repository.syncEncryptedData()
    expect(await database.syncOutbox.count()).toBe(0)
    const local = await database.transactions.get(id!)
    expect(remote.rows.has(String(local?.uuid))).toBe(true)
  })

  it('only requires a sync passphrase when creating or relinking a device key', async () => {
    await repository.setupVault('local device passphrase')
    expect(await repository.requiresSyncPassphrase()).toBe(true)
    const sharedKey = await repository.saveSyncPassphrase('shared sync passphrase')
    remote.key = sharedKey
    expect(await repository.requiresSyncPassphrase()).toBe(false)
    await repository.saveSyncPassphrase('different wrapper passphrase')
    expect(await repository.requiresSyncPassphrase()).toBe(true)
  })

  it('keeps the latest edit and records the stale device copy for restore', async () => {
    const { id, uuid } = await seedCloud()
    await repository.updateTransaction(id, { ...purchase('Local last edit'), id })
    await simulateRemoteEdit(uuid, 'two device sync passphrase', 'Other device edit', new Date(Date.now() - 60_000).toISOString())
    await repository.syncEncryptedData()
    expect((await repository.listTransactions()).find((item) => item.id === id)?.payee).toBe('Local last edit')
    const conflicts = await repository.listSyncConflicts()
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0].reason).toBe('stale-version')
    await repository.restoreSyncConflict(conflicts[0].id)
    expect((await repository.listTransactions()).find((item) => item.id === id)?.payee).toBe('Other device edit')
  })

  it('lets a tombstone beat a later edit and keeps the deleted record from reappearing', async () => {
    const { id, uuid } = await seedCloud()
    await repository.deleteTransaction(id)
    await simulateRemoteEdit(uuid, 'two device sync passphrase', 'Edit from other device')
    await repository.syncEncryptedData()
    expect(await repository.listTransactions()).toHaveLength(0)
    expect(remote.rows.get(uuid)?.deleted_at).not.toBeNull()
    expect((await database.syncConflicts.toArray())).toHaveLength(1)
  })

  it('retains the outbox after an interrupted response and clears it on idempotent retry', async () => {
    await seedCloud()
    const id = await repository.addTransaction(purchase('Interrupted response'))
    remote.failAfterCommit = true
    await expect(repository.syncEncryptedData()).rejects.toThrow('connection interrupted')
    expect(await database.syncOutbox.count()).toBeGreaterThan(0)
    await repository.syncEncryptedData()
    expect(await database.syncOutbox.count()).toBe(0)
    expect((await repository.listTransactions()).find((item) => item.id === id)?.payee).toBe('Interrupted response')
    expect(await database.syncConflicts.count()).toBe(0)
  })
})
