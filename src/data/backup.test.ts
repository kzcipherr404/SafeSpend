import { beforeEach, describe, expect, it, vi } from 'vitest'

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
  const db = { accounts: table(), transactions: table(), budgets: table(), recurringBills: table(), savingsGoals: table(), planning: table(), vault: table(), async open() {}, async transaction(_mode: string, _tables: unknown[], callback: () => Promise<void>) { await callback() } }
  return { database: db }
})

vi.mock('./database', () => ({
  ACCOUNT_NAMES: ['Airtel Money', 'MTN MoMo', 'Zamtel', 'Cash', 'Bank'],
  database,
}))

import { repository } from './repository'

const purchase = (payee: string) => ({ amountNgwee: 12_345, feeNgwee: 100, kind: 'expense' as const, category: 'Food', accountId: 4, payee, note: 'local record', occurredAt: '2026-12-20' })

describe('encrypted backup and restore', () => {
  beforeEach(async () => {
    await Promise.all([database.accounts.clear(), database.transactions.clear(), database.budgets.clear(), database.recurringBills.clear(), database.savingsGoals.clear(), database.planning.clear(), database.vault.clear()])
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
    expect((await repository.listTransactions()).map((item) => item.payee)).toEqual(['Original payee', 'Current payee'])
  })
})
