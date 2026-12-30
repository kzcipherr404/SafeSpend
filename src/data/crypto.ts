const ITERATIONS = 600_000
const IV_BYTES = 12
const KEY_BYTES = 32
const encoder = new TextEncoder()
const decoder = new TextDecoder()

export interface VaultMetadata {
  id: 'main'
  version: 1
  iterations: number
  salt: string
  wrappedIv: string
  wrappedKey: string
}

export interface EncryptedPayload {
  iv: string
  ciphertext: string
}

let activeKey: CryptoKey | null = null
let activeRawKey: Uint8Array | null = null

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

async function deriveWrappingKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

async function importDataKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
}

export async function createVaultMaterial(passphrase: string): Promise<{ metadata: VaultMetadata; key: CryptoKey; rawKey: Uint8Array }> {
  const rawKey = crypto.getRandomValues(new Uint8Array(KEY_BYTES))
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const wrappedIv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const wrappingKey = await deriveWrappingKey(passphrase, salt, ITERATIONS)
  const wrapped = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: wrappedIv }, wrappingKey, rawKey)
  return {
    metadata: { id: 'main', version: 1, iterations: ITERATIONS, salt: toBase64(salt), wrappedIv: toBase64(wrappedIv), wrappedKey: toBase64(new Uint8Array(wrapped)) },
    key: await importDataKey(rawKey),
    rawKey,
  }
}

export async function unwrapVaultKey(passphrase: string, metadata: VaultMetadata): Promise<{ key: CryptoKey; rawKey: Uint8Array }> {
  try {
    if (metadata.version !== 1 || metadata.iterations < ITERATIONS) throw new Error('Vault settings are invalid.')
    const wrappingKey = await deriveWrappingKey(passphrase, fromBase64(metadata.salt), metadata.iterations)
    const rawKey = new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(metadata.wrappedIv) }, wrappingKey, fromBase64(metadata.wrappedKey),
    ))
    if (rawKey.byteLength !== KEY_BYTES) throw new Error('Invalid data key.')
    return { key: await importDataKey(rawKey), rawKey }
  } catch {
    throw new Error('That passphrase could not unlock this vault.')
  }
}

export function activateVaultKey(key: CryptoKey, rawKey: Uint8Array): void {
  lockVaultKey()
  activeKey = key
  activeRawKey = rawKey
}

export function lockVaultKey(): void {
  activeRawKey?.fill(0)
  activeRawKey = null
  activeKey = null
}

export async function wrapActiveKey(passphrase: string): Promise<VaultMetadata> {
  if (!activeRawKey) throw new Error('Unlock the vault first.')
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const wrappedIv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const wrappingKey = await deriveWrappingKey(passphrase, salt, ITERATIONS)
  const wrapped = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: wrappedIv }, wrappingKey, activeRawKey)
  return { id: 'main', version: 1, iterations: ITERATIONS, salt: toBase64(salt), wrappedIv: toBase64(wrappedIv), wrappedKey: toBase64(new Uint8Array(wrapped)) }
}

export function recordAdditionalData(uuid: string, updatedAt: string, deletedAt: string | null): Uint8Array {
  return encoder.encode(`${uuid}\n${updatedAt}\n${deletedAt ?? ''}`)
}

export async function encryptRecord(value: unknown, additionalData?: Uint8Array): Promise<EncryptedPayload> {
  if (!activeKey) throw new Error('Unlock the vault first.')
  return encryptRecordWithKey(value, activeKey, additionalData)
}

export async function encryptRecordWithKey(value: unknown, key: CryptoKey, additionalData?: Uint8Array): Promise<EncryptedPayload> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, ...(additionalData ? { additionalData } : {}) }, key, encoder.encode(JSON.stringify(value)))
  return { iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(ciphertext)) }
}

export async function decryptRecord<T>(payload: EncryptedPayload, additionalData?: Uint8Array): Promise<T> {
  if (!activeKey) throw new Error('Unlock the vault first.')
  return decryptRecordWithKey<T>(payload, activeKey, additionalData)
}

export async function decryptRecordWithKey<T>(payload: EncryptedPayload, key: CryptoKey, additionalData?: Uint8Array): Promise<T> {
  try {
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(payload.iv), ...(additionalData ? { additionalData } : {}) }, key, fromBase64(payload.ciphertext))
    return JSON.parse(decoder.decode(plaintext)) as T
  } catch {
    throw new Error('Encrypted data failed authentication. The record may be damaged or altered.')
  }
}

export function isVaultUnlocked(): boolean {
  return activeKey !== null
}

export const minimumPassphraseLength = 8
export const minimumPbkdf2Iterations = ITERATIONS
