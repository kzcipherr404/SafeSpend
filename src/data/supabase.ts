const projectUrl = (import.meta.env.VITE_SUPABASE_URL ?? '').replace(/\/$/, '')
const publicKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY ?? ''

export const supabaseConfigured = Boolean(projectUrl && publicKey)

export interface AccountSession {
  access_token: string
  refresh_token: string
  token_type: string
  expires_in: number
  user: { id: string; email?: string }
}

export interface SupabaseFactor {
  id: string
  factor_type: string
  status: string
  friendly_name?: string
}

export interface EncryptedEnvelope {
  id: string
  collection: string
  version: number
  server_sequence: number
  iv: string
  ciphertext: string
  updated_at: string
  deleted_at: string | null
}

export interface RemoteWrappedKey {
  version: number
  salt: string
  iterations: number
  iv: string
  ciphertext: string
}

export interface RemoteKeyRow extends RemoteWrappedKey {
  user_id: string
  updated_at: string
}

const sessionStorageKey = 'budgetwise-supabase-session'

export function readSession(): AccountSession | null {
  try {
    const value = sessionStorage.getItem(sessionStorageKey)
    return value ? JSON.parse(value) as AccountSession : null
  } catch { return null }
}

export function saveSession(session: AccountSession | null): void {
  if (session) sessionStorage.setItem(sessionStorageKey, JSON.stringify(session))
  else sessionStorage.removeItem(sessionStorageKey)
}

async function request<T>(path: string, options: { method?: string; body?: unknown; token?: string; prefer?: string; retryAuth?: boolean } = {}): Promise<T> {
  if (!supabaseConfigured) throw new Error('Add the Supabase project URL and publishable key to .env.local first.')
  const response = await fetch(`${projectUrl}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      apikey: publicKey,
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(options.prefer ? { Prefer: options.prefer } : {}),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  })
  if (response.status === 401 && options.token && options.retryAuth !== false && !path.includes('/auth/v1/token')) {
    const current = readSession()
    if (current?.access_token === options.token) {
      const refreshed = await request<AccountSession>('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: current.refresh_token } })
      saveSession(refreshed)
      return await request<T>(path, { ...options, token: refreshed.access_token, retryAuth: false })
    }
  }
  if (!response.ok) {
    let message = 'Supabase request failed.'
    try { const error = await response.json() as { msg?: string; message?: string; error_description?: string }; message = error.msg ?? error.message ?? error.error_description ?? message } catch { /* use generic error */ }
    throw new Error(message)
  }
  if (response.status === 204) return undefined as T
  return await response.json() as T
}

export const supabase = {
  async signUp(email: string, password: string): Promise<AccountSession | null> {
    const result = await request<{ access_token?: string; refresh_token?: string; token_type?: string; expires_in?: number; user: AccountSession['user'] }>('/auth/v1/signup', { method: 'POST', body: { email, password } })
    if (!result.access_token || !result.refresh_token) return null
    const session: AccountSession = { access_token: result.access_token, refresh_token: result.refresh_token, token_type: result.token_type ?? 'bearer', expires_in: result.expires_in ?? 3600, user: result.user }
    saveSession(session)
    return session
  },
  async signIn(email: string, password: string): Promise<AccountSession> {
    const result = await request<AccountSession>('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } })
    saveSession(result)
    return result
  },
  async signOut(): Promise<void> {
    const session = readSession()
    if (session) await request('/auth/v1/logout', { method: 'POST', token: session.access_token })
    saveSession(null)
  },
  async refresh(): Promise<AccountSession> {
    const session = readSession()
    if (!session) throw new Error('Sign in to your Supabase account first.')
    const result = await request<AccountSession>('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: session.refresh_token } })
    saveSession(result)
    return result
  },
  async listFactors(): Promise<SupabaseFactor[]> {
    const session = readSession()
    if (!session) throw new Error('Sign in first.')
    const result = await request<{ all?: SupabaseFactor[]; totp?: SupabaseFactor[]; phone?: SupabaseFactor[] }>('/auth/v1/factors', { token: session.access_token })
    return result.all ?? [...(result.totp ?? []), ...(result.phone ?? [])]
  },
  async enrollTotp(): Promise<{ id: string; totp: { qr_code: string; secret: string; uri: string } }> {
    const session = readSession()
    if (!session) throw new Error('Sign in first.')
    return await request('/auth/v1/factors', { method: 'POST', token: session.access_token, body: { factor_type: 'totp', friendly_name: 'Budgetwise' } })
  },
  async challenge(factorId: string): Promise<{ id: string }> {
    const session = readSession()
    if (!session) throw new Error('Sign in first.')
    return await request(`/auth/v1/factors/${encodeURIComponent(factorId)}/challenge`, { method: 'POST', token: session.access_token, body: {} })
  },
  async verify(factorId: string, challengeId: string, code: string): Promise<AccountSession> {
    const session = readSession()
    if (!session) throw new Error('Sign in first.')
    const result = await request<AccountSession>(`/auth/v1/factors/${encodeURIComponent(factorId)}/verify`, { method: 'POST', token: session.access_token, body: { challenge_id: challengeId, code } })
    saveSession(result)
    return result
  },
  async select<T>(table: string, query: string): Promise<T[]> {
    const session = readSession()
    if (!session) throw new Error('Sign in to sync your encrypted records.')
    return await request<T[]>(`/rest/v1/${table}?${query}`, { token: session.access_token })
  },
  async upsert<T>(table: string, rows: T[]): Promise<void> {
    const session = readSession()
    if (!session) throw new Error('Sign in to sync your encrypted records.')
    await request(`/rest/v1/${table}`, { method: 'POST', token: session.access_token, body: rows, prefer: 'resolution=merge-duplicates,return=minimal' })
  },
  async remove(table: string): Promise<void> {
    const session = readSession()
    if (!session) throw new Error('Sign in to sync your encrypted records.')
    await request(`/rest/v1/${table}?user_id=eq.${encodeURIComponent(session.user.id)}`, { method: 'DELETE', token: session.access_token })
  },
  async getWrappedKey(): Promise<RemoteKeyRow | null> {
    const rows = await this.select<RemoteKeyRow>('wrapped_data_keys', 'select=user_id,version,salt,iterations,iv,ciphertext,updated_at&limit=1')
    return rows[0] ?? null
  },
  async putWrappedKey(key: RemoteWrappedKey): Promise<void> {
    const session = readSession()
    if (!session) throw new Error('Sign in to sync your encrypted data.')
    await this.upsert('wrapped_data_keys', [{ user_id: session.user.id, ...key, updated_at: new Date().toISOString() }])
  },
  async getEncryptedRecords(): Promise<EncryptedEnvelope[]> {
    const rows: EncryptedEnvelope[] = []
    for (let offset = 0; offset < 20_000; offset += 1000) {
      const page = await this.select<EncryptedEnvelope>('encrypted_records', `select=id,collection,version,server_sequence,iv,ciphertext,updated_at,deleted_at&order=server_sequence.asc&limit=1000&offset=${offset}`)
      rows.push(...page)
      if (page.length < 1000) return rows
    }
    throw new Error('This cloud account has more than 20,000 records. Export a backup before syncing more data.')
  },
  async putEncryptedRecords(rows: Array<Omit<EncryptedEnvelope, 'server_sequence'>>): Promise<void> {
    const session = readSession()
    if (!session) throw new Error('Sign in to sync your encrypted data.')
    for (let offset = 0; offset < rows.length; offset += 100) {
      await this.upsert('encrypted_records', rows.slice(offset, offset + 100).map((row) => ({ ...row, user_id: session.user.id })))
    }
  },
}
