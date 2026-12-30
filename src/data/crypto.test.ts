// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { activateVaultKey, createVaultMaterial, decryptRecord, encryptRecord, lockVaultKey, unwrapVaultKey, wrapActiveKey } from './crypto'

let metadata: Awaited<ReturnType<typeof createVaultMaterial>>['metadata']

beforeAll(async () => {
  const material = await createVaultMaterial('correct passphrase')
  metadata = material.metadata
  activateVaultKey(material.key, material.rawKey)
})

afterAll(() => lockVaultKey())

describe('local vault encryption', () => {
  it('stores account names and money values only inside authenticated ciphertext', async () => {
    const record = { name: 'Airtel Money', openingBalanceNgwee: 123_456, payee: 'Private shop' }
    const stored = await encryptRecord(record)
    const serialized = JSON.stringify(stored)
    expect(serialized).not.toContain('Airtel Money')
    expect(serialized).not.toContain('123456')
    expect(serialized).not.toContain('Private shop')
    await expect(decryptRecord(stored)).resolves.toEqual(record)
  })

  it('rejects a wrong passphrase', async () => {
    expect(metadata.iterations).toBeGreaterThanOrEqual(600_000)
    await expect(unwrapVaultKey('not the passphrase', metadata)).rejects.toThrow('could not unlock')
  })

  it('rejects a record whose encrypted data was tampered with', async () => {
    const stored = await encryptRecord({ name: 'Cash', amountNgwee: 9_876 })
    const changed = `${stored.ciphertext[0] === 'A' ? 'B' : 'A'}${stored.ciphertext.slice(1)}`
    await expect(decryptRecord({ ...stored, ciphertext: changed })).rejects.toThrow('failed authentication')
  })

  it('uses a fresh IV for each record encryption', async () => {
    const first = await encryptRecord({ value: 1 })
    const second = await encryptRecord({ value: 1 })
    expect(first.iv).not.toBe(second.iv)
  })

  it('changes the wrapping passphrase without changing the data key', async () => {
    const record = await encryptRecord({ amountNgwee: 444 })
    const changedMetadata = await wrapActiveKey('new private passphrase')
    await expect(unwrapVaultKey('correct passphrase', changedMetadata)).rejects.toThrow()
    const reopened = await unwrapVaultKey('new private passphrase', changedMetadata)
    activateVaultKey(reopened.key, reopened.rawKey)
    await expect(decryptRecord(record)).resolves.toEqual({ amountNgwee: 444 })
  })
})
