import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { accountBalanceNgwee, spendingNgwee } from './data/calculations'
import { type AccountName, type AccountRecord, type TransactionKind, type TransactionRecord } from './data/database'
import { formatNgwee, ngweeToInputString, parseMoneyToNgwee } from './data/money'
import { repository } from './data/repository'

type Page = 'Home' | 'Transactions' | 'Budgets' | 'Settings'
const pages: { name: Page; icon: string }[] = [
  { name: 'Home', icon: '⌂' }, { name: 'Transactions', icon: '↕' }, { name: 'Budgets', icon: '▤' }, { name: 'Settings', icon: '⚙' },
]
const categories = ['Food & groceries', 'Transport', 'Airtime & data', 'Bills', 'Shopping', 'Health', 'Income', 'Other']
const localToday = () => {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function App() {
  const [activePage, setActivePage] = useState<Page>('Home')
  const [accounts, setAccounts] = useState<AccountRecord[]>([])
  const [transactions, setTransactions] = useState<TransactionRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<TransactionRecord | null>(null)

  const refresh = useCallback(async () => {
    const [nextAccounts, nextTransactions] = await Promise.all([repository.listAccounts(), repository.listTransactions()])
    setAccounts(nextAccounts)
    setTransactions(nextTransactions)
  }, [])

  useEffect(() => {
    let mounted = true
    repository.initialize().then(async () => {
      if (!mounted) return
      await refresh()
      setLoading(false)
    }).catch(() => {
      if (mounted) { setError('Your local data could not be opened. Check this browser’s storage settings.'); setLoading(false) }
    })
    return () => { mounted = false }
  }, [refresh])

  const openNewTransaction = () => { setEditing(null); setFormOpen(true) }
  const saveTransaction = async (record: TransactionRecord) => {
    if (editing?.id) await repository.updateTransaction(editing.id, record)
    else await repository.addTransaction(record)
    await refresh()
    setFormOpen(false)
    setEditing(null)
  }
  const editTransaction = (record: TransactionRecord) => { setEditing(record); setFormOpen(true) }
  const deleteTransaction = async (id: number) => {
    await repository.deleteTransaction(id)
    await refresh()
  }

  const balance = accounts.reduce((sum, account) => sum + accountBalanceNgwee(account, transactions), 0)
  const month = localToday().slice(0, 7)
  const monthly = transactions.filter((item) => item.occurredAt.startsWith(month))
  const income = monthly.reduce((sum, item) => sum + (item.kind === 'income' ? item.amountNgwee : 0), 0)
  const spending = spendingNgwee(monthly)

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Main navigation">
        <a className="brand" href="#home" onClick={() => setActivePage('Home')}><span className="brand-mark">b.</span><span>budget<span className="brand-light">wise</span></span></a>
        <div className="workspace-label">YOUR MONEY</div>
        <nav className="side-nav">{pages.map((page) => <NavButton key={page.name} page={page} activePage={activePage} onChoose={setActivePage} count={page.name === 'Transactions' ? transactions.length : undefined} />)}</nav>
        <div className="sidebar-footer"><span className="privacy-dot" />Your data stays on this device</div>
      </aside>

      <main className="main-area">
        <header className="topbar"><div className="mobile-brand"><span className="brand-mark">b.</span><span>budget<span className="brand-light">wise</span></span></div><div className="topbar-spacer" /><span className="offline-pill"><span className="privacy-dot" /> Offline ready</span><button className="profile-button" aria-label="Open settings" onClick={() => setActivePage('Settings')}>K</button></header>
        <div className="content-wrap">
          <div className="page-heading"><div><div className="eyebrow">YOUR FINANCES, IN FOCUS</div><h1>{activePage}</h1></div>{activePage !== 'Settings' && <button className="primary-button" onClick={openNewTransaction}><span aria-hidden="true">＋</span> Add transaction</button>}</div>
          {error && <div role="alert" className="notice error-notice">{error}</div>}
          {loading ? <section className="panel loading-panel" aria-live="polite">Opening your private money tracker…</section> : activePage === 'Home' ? <HomePage accounts={accounts} transactions={transactions} balance={balance} income={income} spending={spending} onOpenBudgets={() => setActivePage('Budgets')} onAdd={openNewTransaction} /> : activePage === 'Transactions' ? <TransactionsPage accounts={accounts} transactions={transactions} onAdd={openNewTransaction} onEdit={editTransaction} onDelete={deleteTransaction} /> : activePage === 'Settings' ? <SettingsPage accounts={accounts} transactions={transactions} onUpdate={async (id, name, amount) => { await repository.updateAccountOpeningBalance(id, name, amount); await refresh() }} /> : <EmptyPage />}
        </div>
      </main>

      <nav className="bottom-nav" aria-label="Main navigation">{pages.map((page) => <NavButton key={page.name} page={page} activePage={activePage} onChoose={setActivePage} mobile count={page.name === 'Transactions' ? transactions.length : undefined} />)}</nav>
      {formOpen && <TransactionForm accounts={accounts} initial={editing} onClose={() => { setFormOpen(false); setEditing(null) }} onSave={saveTransaction} />}
    </div>
  )
}

function NavButton({ page, activePage, onChoose, mobile = false, count }: { page: { name: Page; icon: string }; activePage: Page; onChoose: (page: Page) => void; mobile?: boolean; count?: number }) {
  return <button className={`${mobile ? 'bottom-nav-item' : 'nav-item'} ${activePage === page.name ? 'active' : ''}`} onClick={() => onChoose(page.name)} aria-current={activePage === page.name ? 'page' : undefined}>{!mobile && <span className="nav-icon" aria-hidden="true">{page.icon}</span>}{mobile && <span aria-hidden="true">{page.icon}</span>}{page.name}{count !== undefined && !mobile && <span className="nav-count">{count}</span>}</button>
}

function HomePage({ accounts, transactions, balance, income, spending, onOpenBudgets, onAdd }: { accounts: AccountRecord[]; transactions: TransactionRecord[]; balance: number; income: number; spending: number; onOpenBudgets: () => void; onAdd: () => void }) {
  const recent = transactions.slice(0, 4)
  return <>
    <section className="welcome-row"><div><h2>Your money, at a glance <span aria-hidden="true">✳</span></h2><p>Five accounts, one clear picture.</p></div><div className="month-select">{new Date().toLocaleDateString('en-ZM', { month: 'long', year: 'numeric' })}</div></section>
    <section className="summary-grid" aria-label="Monthly summary">
      <article className="summary-card balance-card"><div className="card-label">TOTAL BALANCE <span className="card-symbol">↗</span></div><div className="amount">{formatNgwee(balance)}</div><div className="card-note"><span className="soft-pill">ZMW</span> Across {accounts.length} accounts</div><div className="balance-decoration" aria-hidden="true">◒</div></article>
      <article className="summary-card"><div className="card-label">INCOME THIS MONTH</div><div className="amount">{formatNgwee(income)}</div><div className="card-note"><span className="trend-icon">↗</span> Income recorded this month</div><div className="mini-bars" aria-hidden="true">{Array.from({ length: 12 }, (_, index) => <i key={index} />)}</div></article>
      <article className="summary-card"><div className="card-label">SPENT THIS MONTH</div><div className="amount">{formatNgwee(spending)}</div><div className="card-note"><span className="muted-dot" /> Includes transaction fees</div><div className="mini-bars spent-bars" aria-hidden="true">{Array.from({ length: 12 }, (_, index) => <i key={index} />)}</div></article>
    </section>
    <section className="account-strip"><div className="panel-heading"><div><div className="eyebrow">YOUR WALLETS</div><h3>Accounts</h3></div><span className="account-count">{accounts.length} accounts</span></div><div className="account-cards">{accounts.map((account) => <article className="account-card" key={account.id}><span className="account-initial">{account.name === 'Airtel Money' ? 'A' : account.name === 'MTN MoMo' ? 'M' : account.name === 'Zamtel' ? 'Z' : account.name === 'Cash' ? 'K' : 'B'}</span><div><div className="account-name">{account.name}</div><div className="account-amount">{formatNgwee(accountBalanceNgwee(account, transactions))}</div></div></article>)}</div></section>
    <div className="section-grid"><section className="panel budgets-panel"><div className="panel-heading"><div><div className="eyebrow">KEEPING ON TRACK</div><h3>Budget overview</h3></div><button className="text-button" onClick={onOpenBudgets}>View budgets <span aria-hidden="true">→</span></button></div><div className="budget-empty"><div className="empty-illustration" aria-hidden="true"><span>◌</span><i>＋</i></div><h4>Your plan starts here</h4><p>Create a budget to give every kwacha a purpose.</p><button className="secondary-button" onClick={onOpenBudgets}>Set up a budget <span aria-hidden="true">→</span></button></div></section>
      <section className="panel activity-panel"><div className="panel-heading"><div><div className="eyebrow">THE LATEST</div><h3>Recent activity</h3></div><button className="text-button" onClick={onAdd}>Add one <span aria-hidden="true">＋</span></button></div>{recent.length ? <div className="home-recent">{recent.map((item) => <TransactionRow key={item.id} item={item} accounts={accounts} compact />)}</div> : <div className="activity-empty"><div className="activity-icon" aria-hidden="true">↕</div><p>No transactions yet</p><span>Your recent activity will show up here.</span></div>}</section></div>
    <footer className="home-footer"><span><span className="privacy-dot" /> Private by design</span><span>Every kwacha counts.</span></footer>
  </>
}

function TransactionsPage({ accounts, transactions, onAdd, onEdit, onDelete }: { accounts: AccountRecord[]; transactions: TransactionRecord[]; onAdd: () => void; onEdit: (item: TransactionRecord) => void; onDelete: (id: number) => void }) {
  const [query, setQuery] = useState('')
  const [month, setMonth] = useState('')
  const [accountId, setAccountId] = useState('')
  const [category, setCategory] = useState('')
  const accountName = (id: number) => accounts.find((account) => account.id === id)?.name ?? 'Account'
  const categoriesInUse = useMemo(() => [...new Set(transactions.map((item) => item.category))].sort(), [transactions])
  const filtered = transactions.filter((item) => {
    const text = `${item.payee} ${item.note} ${item.category} ${accountName(item.accountId)} ${item.toAccountId ? accountName(item.toAccountId) : ''}`.toLowerCase()
    return (!query || text.includes(query.toLowerCase())) && (!month || item.occurredAt.startsWith(month)) && (!accountId || String(item.accountId) === accountId || String(item.toAccountId) === accountId) && (!category || item.category === category)
  })
  return <section className="transactions-page"><div className="transaction-toolbar"><label className="search-field"><span aria-hidden="true">⌕</span><input aria-label="Search transactions" placeholder="Search payee, note or category" value={query} onChange={(event) => setQuery(event.target.value)} /></label><label className="filter-field"><span className="sr-only">Filter by month</span><input type="month" aria-label="Filter by month" value={month} onChange={(event) => setMonth(event.target.value)} /></label><label className="filter-field"><span className="sr-only">Filter by account</span><select aria-label="Filter by account" value={accountId} onChange={(event) => setAccountId(event.target.value)}><option value="">All accounts</option>{accounts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label className="filter-field"><span className="sr-only">Filter by category</span><select aria-label="Filter by category" value={category} onChange={(event) => setCategory(event.target.value)}><option value="">All categories</option>{categoriesInUse.map((item) => <option key={item}>{item}</option>)}</select></label></div>
    <div className="panel transaction-list"><div className="list-heading"><div><div className="eyebrow">YOUR ACTIVITY</div><h3>Transactions <span>{filtered.length}</span></h3></div><button className="primary-button desktop-add" onClick={onAdd}><span aria-hidden="true">＋</span> Add transaction</button></div>{filtered.length ? <div>{filtered.map((item) => <TransactionRow key={item.id} item={item} accounts={accounts} onEdit={onEdit} onDelete={onDelete} />)}</div> : <div className="list-empty"><div className="activity-icon" aria-hidden="true">⌕</div><h3>{transactions.length ? 'No matching transactions' : 'Nothing here yet'}</h3><p>{transactions.length ? 'Try changing your search or filters.' : 'Add your first income, expense or transfer.'}</p>{!transactions.length && <button className="secondary-button" onClick={onAdd}>Add transaction <span aria-hidden="true">＋</span></button>}</div>}</div>
  </section>
}

function TransactionRow({ item, accounts, compact = false, onEdit, onDelete }: { item: TransactionRecord; accounts: AccountRecord[]; compact?: boolean; onEdit?: (item: TransactionRecord) => void; onDelete?: (id: number) => void }) {
  const accountName = (id: number) => accounts.find((account) => account.id === id)?.name ?? 'Account'
  const title = item.payee || item.category
  const signedAmount = item.kind === 'income' ? `+${formatNgwee(item.amountNgwee)}` : `−${formatNgwee(item.amountNgwee)}`
  return <article className={`transaction-row ${compact ? 'compact' : ''}`}><span className={`transaction-kind-icon ${item.kind}`} aria-hidden="true">{item.kind === 'income' ? '↙' : item.kind === 'transfer' ? '⇄' : '↗'}</span><div className="transaction-description"><strong>{title}</strong><span>{item.kind === 'transfer' ? `${accountName(item.accountId)} → ${accountName(item.toAccountId ?? 0)}` : `${item.category} · ${accountName(item.accountId)}`}{item.feeNgwee > 0 ? ` · Fee ${formatNgwee(item.feeNgwee)}` : ''}</span>{!compact && item.note && <small>{item.note}</small>}</div><time dateTime={item.occurredAt}>{compact ? '' : item.occurredAt}</time><strong className={`transaction-amount ${item.kind}`}>{signedAmount}</strong>{!compact && <div className="row-actions"><button className="row-action" aria-label={`Edit ${title}`} onClick={() => onEdit?.(item)}>Edit</button><button className="row-action delete-action" aria-label={`Delete ${title}`} onClick={() => { if (item.id !== undefined && window.confirm('Delete this transaction?')) onDelete?.(item.id) }}>Delete</button></div>}</article>
}

function SettingsPage({ accounts, transactions, onUpdate }: { accounts: AccountRecord[]; transactions: TransactionRecord[]; onUpdate: (id: number, name: AccountName, amount: number) => Promise<void> }) {
  return <section className="settings-page"><div className="settings-intro"><div className="eyebrow">WHERE YOUR MONEY LIVES</div><h2>Accounts</h2><p>Set each opening balance. New activity updates the current balance automatically.</p></div><div className="account-settings-list">{accounts.map((account) => <AccountSettings key={account.id} account={account} transactions={transactions} onUpdate={onUpdate} />)}</div><div className="privacy-note"><span className="privacy-dot" /> All account and transaction data stays in this browser on this device.</div></section>
}

function AccountSettings({ account, transactions, onUpdate }: { account: AccountRecord; transactions: TransactionRecord[]; onUpdate: (id: number, name: AccountName, amount: number) => Promise<void> }) {
  const [opening, setOpening] = useState(ngweeToInputString(account.openingBalanceNgwee))
  const [saved, setSaved] = useState(false)
  const current = accountBalanceNgwee(account, transactions)
  return <article className="account-setting panel"><div className="account-setting-top"><div><h3>{account.name}</h3><span>Current balance <strong>{formatNgwee(current)}</strong></span></div><span className="account-initial">{account.name.charAt(0)}</span></div><label className="setting-balance">Opening balance (ZMW)<input inputMode="decimal" value={opening} onChange={(event) => { setOpening(event.target.value); setSaved(false) }} aria-label={`${account.name} opening balance`} /></label><button className="secondary-button save-opening" onClick={async () => { const amount = parseMoneyToNgwee(opening); if (amount === null || account.id === undefined) return; await onUpdate(account.id, account.name, amount); setSaved(true) }}>{saved ? 'Saved' : 'Save opening balance'}</button></article>
}

function TransactionForm({ accounts, initial, onClose, onSave }: { accounts: AccountRecord[]; initial: TransactionRecord | null; onClose: () => void; onSave: (record: TransactionRecord) => Promise<void> }) {
  const [kind, setKind] = useState<TransactionKind>(initial?.kind ?? 'expense')
  const [amount, setAmount] = useState(initial ? ngweeToInputString(initial.amountNgwee) : '')
  const [fee, setFee] = useState(initial ? ngweeToInputString(initial.feeNgwee) : '0.00')
  const [accountId, setAccountId] = useState(String(initial?.accountId ?? accounts[0]?.id ?? ''))
  const [toAccountId, setToAccountId] = useState(String(initial?.toAccountId ?? accounts.find((item) => item.id !== Number(accountId))?.id ?? ''))
  const [category, setCategory] = useState(initial?.category ?? categories[0])
  const [payee, setPayee] = useState(initial?.payee ?? '')
  const [occurredAt, setOccurredAt] = useState(initial?.occurredAt ?? localToday())
  const [note, setNote] = useState(initial?.note ?? '')
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const amountNgwee = parseMoneyToNgwee(amount)
    const feeNgwee = parseMoneyToNgwee(fee)
    if (amountNgwee === null || amountNgwee <= 0 || feeNgwee === null) { setFormError('Enter an amount above K 0.00 and a fee with up to two decimals.'); return }
    if (kind === 'transfer' && accountId === toAccountId) { setFormError('Choose a different receiving account.'); return }
    const item: TransactionRecord = { ...(initial?.id === undefined ? {} : { id: initial.id }), amountNgwee, feeNgwee, kind, category: kind === 'transfer' ? 'Transfer' : category, accountId: Number(accountId), ...(kind === 'transfer' ? { toAccountId: Number(toAccountId) } : {}), payee: payee.trim(), note: note.trim(), occurredAt }
    setSaving(true)
    try { await onSave(item) } catch { setFormError('Could not save this transaction. Your existing data is unchanged.') } finally { setSaving(false) }
  }
  return <div className="form-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}><section className="transaction-sheet" role="dialog" aria-modal="true" aria-labelledby="form-title"><header className="sheet-header"><div><div className="eyebrow">{initial ? 'UPDATE YOUR RECORD' : 'ADD TO YOUR ACTIVITY'}</div><h2 id="form-title">{initial ? 'Edit transaction' : 'New transaction'}</h2></div><button className="close-sheet" aria-label="Close form" onClick={onClose}>×</button></header>
    <form onSubmit={submit}><div className="kind-tabs" role="group" aria-label="Transaction type">{(['expense', 'income', 'transfer'] as const).map((item) => <button type="button" key={item} className={kind === item ? 'selected' : ''} onClick={() => { setKind(item); setFormError('') }}>{item[0].toUpperCase() + item.slice(1)}</button>)}</div>
      <label className="form-field amount-field"><span>Amount <small>ZMW</small></span><div className="amount-input-wrap"><span>K</span><input required autoFocus inputMode="decimal" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} aria-label="Amount in ZMW" /></div></label>
      <div className="form-two-col"><label className="form-field"><span>{kind === 'transfer' ? 'From account' : 'Account'}</span><select required value={accountId} onChange={(event) => { setAccountId(event.target.value); if (event.target.value === toAccountId) setToAccountId(String(accounts.find((item) => String(item.id) !== event.target.value)?.id ?? '')) }}>{accounts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>{kind === 'transfer' ? <label className="form-field"><span>To account</span><select required value={toAccountId} onChange={(event) => setToAccountId(event.target.value)}>{accounts.filter((item) => String(item.id) !== accountId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label> : <label className="form-field"><span>Category</span><select value={category} onChange={(event) => setCategory(event.target.value)}>{categories.map((item) => <option key={item}>{item}</option>)}</select></label>}</div>
      <div className="form-two-col"><label className="form-field"><span>Fee <small>ZMW</small></span><input inputMode="decimal" placeholder="0.00" value={fee} onChange={(event) => setFee(event.target.value)} aria-label="Fee in ZMW" /></label><label className="form-field"><span>Date</span><input type="date" required value={occurredAt} onChange={(event) => setOccurredAt(event.target.value)} /></label></div>
      <label className="form-field"><span>{kind === 'transfer' ? 'Payee / reference' : 'Payee'}</span><input value={payee} onChange={(event) => setPayee(event.target.value)} placeholder={kind === 'transfer' ? 'Optional transfer reference' : 'Who was this with?'} /></label>
      <label className="form-field"><span>Note <small>Optional</small></span><input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Add a little context" /></label>
      {formError && <p className="form-error" role="alert">{formError}</p>}
      <div className="sheet-actions"><button className="cancel-button" type="button" onClick={onClose}>Cancel</button><button className="primary-button submit-button" disabled={saving}>{saving ? 'Saving…' : initial ? 'Save changes' : `Save ${kind}`}</button></div>
    </form></section></div>
}

function EmptyPage() {
  return <section className="page-empty panel"><div className="page-empty-icon" aria-hidden="true">▤</div><h2>Make a plan for your kwacha</h2><p>Set spending limits that work for your life.</p></section>
}

export default App
