import { useMemo, useState, type FormEvent } from 'react'
import { AlertIcon, MessageIcon } from './components/Icons'
import { formatNgwee, ngweeToInputString, parseMoneyToNgwee } from './data/money'
import { parseSmsBatch, type ParsedSms, type SmsParseResult } from './data/smsParser'
import type { AccountRecord, TransactionKind, TransactionRecord } from './data/database'

export interface ImportRow {
  key: string
  parsed: SmsParseResult
  checked: boolean
  duplicate: boolean
  kind: TransactionKind
  amount: string
  fee: string
  payee: string
  category: string
  accountId: string
  toAccountId: string
  occurredAt: string
  note: string
  externalId?: string
  reportedBalanceNgwee?: number
  checkExpected?: number
}

const categories = ['Food & groceries', 'Transport', 'Airtime & data', 'Bills', 'Shopping', 'Health', 'Income', 'Other', 'Transfer']

function normalizedProvider(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function duplicateKey(provider: string | undefined, externalId: string | undefined): string | null {
  return provider && externalId ? `${normalizedProvider(provider)}|${externalId.trim().toUpperCase()}` : null
}

export function makeRows(results: SmsParseResult[], accounts: AccountRecord[], existing: TransactionRecord[]): ImportRow[] {
  const providerByAccount = new Map(accounts.map((account) => [account.id, normalizedProvider(account.name)]))
  const seen = new Set(existing.flatMap((item) => {
    const key = duplicateKey(providerByAccount.get(item.accountId), item.externalId)
    return key ? [key] : []
  }))
  const imported = new Set<string>()
  const rows = results.map((parsed, index): ImportRow => {
    if (!parsed.recognized) return { key: `manual-${index}`, parsed, checked: false, duplicate: false, kind: 'expense', amount: '', fee: '0.00', payee: '', category: 'Other', accountId: '', toAccountId: '', occurredAt: '', note: '' }
    const account = accounts.find((item) => item.name === parsed.accountName)
    const cash = accounts.find((item) => item.name === 'Cash')
    const row: ImportRow = {
      key: `${parsed.provider}-${index}`, parsed, checked: true, duplicate: false, kind: parsed.kind,
      amount: ngweeToInputString(parsed.amountNgwee), fee: parsed.feeNgwee === undefined ? '' : ngweeToInputString(parsed.feeNgwee), payee: parsed.payee,
      category: parsed.category, accountId: String(account?.id ?? ''), toAccountId: parsed.toCash ? String(cash?.id ?? '') : '',
      occurredAt: parsed.occurredAt ?? '', note: parsed.note, externalId: parsed.externalId,
      reportedBalanceNgwee: parsed.reportedBalanceNgwee,
    }
    const key = duplicateKey(parsed.provider, row.externalId)
    row.duplicate = key !== null && (seen.has(key) || imported.has(key))
    if (key && !row.duplicate) imported.add(key)
    if (key) seen.add(key)
    return row
  })

  return checkBalances(rows, existing)
}

function checkBalances(rows: ImportRow[], existing: TransactionRecord[]): ImportRow[] {
  const checkedRows = rows.map((row) => ({ ...row, checkExpected: undefined }))
  const events = [
    ...existing.filter((item) => item.reportedBalanceNgwee !== undefined).map((item) => ({ date: item.occurredAt, accountId: item.accountId, balance: item.reportedBalanceNgwee as number, row: null as ImportRow | null, order: -1 })),
    ...checkedRows.filter((row) => row.parsed.recognized && !row.duplicate && row.reportedBalanceNgwee !== undefined && row.occurredAt).map((row, index) => ({ date: row.occurredAt, accountId: Number(row.accountId), balance: row.reportedBalanceNgwee as number, row, order: index })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order)
  const previous = new Map<number, number>()
  for (const event of events) {
    if (event.row) {
      const amountNgwee = parseMoneyToNgwee(event.row.amount)
      const feeNgwee = parseMoneyToNgwee(event.row.fee)
      const oldBalance = previous.get(event.accountId)
      if (amountNgwee !== null && feeNgwee !== null && oldBalance !== undefined) {
        const expected = event.row.kind === 'income' ? oldBalance + amountNgwee - feeNgwee : oldBalance - amountNgwee - feeNgwee
        if (expected !== event.balance) event.row.checkExpected = expected
      }
    }
    previous.set(event.accountId, event.balance)
  }
  return checkedRows
}

export function SmsImport({ accounts, transactions, onCancel, onSave, onManual }: { accounts: AccountRecord[]; transactions: TransactionRecord[]; onCancel: () => void; onSave: (records: TransactionRecord[]) => Promise<void>; onManual: () => void }) {
  const [input, setInput] = useState('')
  const [rows, setRows] = useState<ImportRow[] | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const selectedCount = useMemo(() => rows?.filter((row) => row.parsed.recognized && row.checked && !row.duplicate).length ?? 0, [rows])

  const update = (key: string, change: Partial<ImportRow>) => setRows((current) => current ? checkBalances(current.map((row) => row.key === key ? { ...row, ...change } : row), transactions) : null)
  const parse = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (input.length > 1_000_000) { setError('Paste a maximum of 1 MB of SMS text at a time.'); return }
    const parsed = parseSmsBatch(input)
    if (!parsed.length) { setError('Paste one or more messages first.'); return }
    setRows(makeRows(parsed, accounts, transactions))
    setError('')
  }
  const save = async () => {
    if (!rows) return
    const selected = rows.filter((row) => row.parsed.recognized && row.checked && !row.duplicate)
    if (!selected.length) { setError('Select at least one recognised message to import.'); return }
    const records: TransactionRecord[] = []
    for (const row of selected) {
      const amountNgwee = parseMoneyToNgwee(row.amount)
      const feeNgwee = parseMoneyToNgwee(row.fee)
      if (!row.occurredAt || amountNgwee === null || amountNgwee <= 0 || feeNgwee === null || !row.accountId) {
        setError('Complete the date, account, amount, and fee on every selected message before saving. If no fee is stated, enter 0.00 only after confirming there was no fee.')
        return
      }
      if (row.kind === 'transfer' && (!row.toAccountId || row.toAccountId === row.accountId)) {
        setError('Choose a different receiving account for each selected transfer.')
        return
      }
      records.push({ kind: row.kind, amountNgwee, feeNgwee, category: row.category, accountId: Number(row.accountId), ...(row.kind === 'transfer' ? { toAccountId: Number(row.toAccountId) } : {}), payee: row.payee.trim(), note: row.note.trim(), occurredAt: row.occurredAt, ...(row.externalId ? { externalId: row.externalId } : {}), ...(row.reportedBalanceNgwee === undefined ? {} : { reportedBalanceNgwee: row.reportedBalanceNgwee }) })
    }
    setSaving(true)
    try { await onSave(records); setSaved(true); setError('') } catch { setError('Some messages could not be saved. Review your transaction list before trying again.') } finally { setSaving(false) }
  }

  return <section className="sms-import panel"><header className="sms-import-header"><div><div className="eyebrow">PRIVATE SMS IMPORT</div><h2>Paste SMS</h2><p>Messages are parsed on this device and encrypted when saved.</p></div><button className="cancel-button" onClick={onCancel}>Close</button></header>
    {!rows && <form className="sms-paste-form" onSubmit={parse}><label className="form-field"><span>Paste one or more messages <small>Separate messages with a blank line</small></span><textarea rows={8} value={input} onChange={(event) => setInput(event.target.value)} placeholder="Paste your SMS messages here…" /></label><button className="primary-button" type="submit">Review messages</button></form>}
    {rows && <><div className="sms-preview-summary"><strong>{rows.filter((row) => row.parsed.recognized).length} recognised</strong><span>{rows.filter((row) => !row.parsed.recognized).length} need manual entry</span><span>{rows.filter((row) => row.duplicate).length} duplicates</span></div>
      <div className="sms-preview-list">{rows.map((row) => row.parsed.recognized ? <SmsPreviewRow key={row.key} row={row} accounts={accounts} onChange={(change) => update(row.key, change)} /> : <article className="sms-unrecognised" key={row.key}><div className="sms-row-state manual"><MessageIcon size={15} />Manual entry</div><p>This message did not match a supported sample format. No fields were guessed.</p><blockquote>{row.parsed.raw}</blockquote><button className="secondary-button" onClick={onManual}>Open manual entry</button></article>)}</div>
      <div className="sms-import-actions"><button className="cancel-button" onClick={() => { setRows(null); setError(''); setSaved(false) }}>Edit pasted text</button><button className="primary-button" onClick={() => void save()} disabled={saving || saved || selectedCount === 0}>{saved ? 'Imported' : saving ? 'Saving…' : `Import ${selectedCount} message${selectedCount === 1 ? '' : 's'}`}</button></div>
    </>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>
}

function SmsPreviewRow({ row, accounts, onChange }: { row: ImportRow; accounts: AccountRecord[]; onChange: (change: Partial<ImportRow>) => void }) {
  const parsed = row.parsed as ParsedSms
  const amountNgwee = parseMoneyToNgwee(row.amount)
  const feeNgwee = parseMoneyToNgwee(row.fee)
  return <article className={`sms-preview-row ${row.checkExpected !== undefined ? 'needs-check' : ''} ${row.duplicate ? 'is-duplicate' : ''}`}>
    <div className="sms-preview-top"><label className="sms-include"><input type="checkbox" checked={row.checked && !row.duplicate} disabled={row.duplicate} onChange={(event) => onChange({ checked: event.target.checked })} /><span>{row.duplicate ? 'Duplicate' : row.checkExpected !== undefined ? 'Check this' : 'Include'}</span></label><span className="sms-provider">{parsed.provider}</span>{parsed.externalId && <code>{parsed.externalId}</code>}</div>
    {row.duplicate && <p className="sms-warning"><AlertIcon size={16} /><span>A message from this provider with the same transaction ID is already in your records or this batch.</span></p>}
    {row.checkExpected !== undefined && <p className="sms-warning"><AlertIcon size={16} /><span>Check this: previous balance suggests {formatNgwee(row.checkExpected)}, but the message says {formatNgwee(row.reportedBalanceNgwee ?? 0)}.</span></p>}
    <div className="sms-edit-grid"><label className="form-field"><span>Type</span><select value={row.kind} onChange={(event) => onChange({ kind: event.target.value as TransactionKind })}><option value="income">Income</option><option value="expense">Expense</option><option value="transfer">Transfer</option></select></label><label className="form-field"><span>Amount (ZMW)</span><input inputMode="decimal" value={row.amount} onChange={(event) => onChange({ amount: event.target.value })} /></label><label className="form-field"><span>Fee (ZMW)</span><input inputMode="decimal" value={row.fee} onChange={(event) => onChange({ fee: event.target.value })} /></label><label className="form-field"><span>Account</span><select value={row.accountId} onChange={(event) => onChange({ accountId: event.target.value })}>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>{row.kind === 'transfer' && <label className="form-field"><span>To account</span><select value={row.toAccountId} onChange={(event) => onChange({ toAccountId: event.target.value })}>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>}<label className="form-field"><span>Payee</span><input value={row.payee} onChange={(event) => onChange({ payee: event.target.value })} /></label><label className="form-field"><span>Category</span><select value={row.category} onChange={(event) => onChange({ category: event.target.value })}>{categories.map((category) => <option key={category}>{category}</option>)}</select></label><label className="form-field"><span>Date and time</span><input type="datetime-local" step="1" value={row.occurredAt} onChange={(event) => onChange({ occurredAt: event.target.value })} /></label><label className="form-field"><span>Note</span><input value={row.note} onChange={(event) => onChange({ note: event.target.value })} /></label></div>
    {amountNgwee === null || feeNgwee === null || !row.occurredAt ? <p className="sms-warning"><AlertIcon size={16} /><span>{feeNgwee === null ? 'Fee is not stated in this message; enter it manually.' : 'Add a valid date and amount before importing.'}</span></p> : null}
    {row.reportedBalanceNgwee !== undefined && <p className="sms-balance">Stated balance: {formatNgwee(row.reportedBalanceNgwee)}</p>}
  </article>
}
