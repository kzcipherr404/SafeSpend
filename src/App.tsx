import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import {
  ArrowDownLeftIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  BudgetsIcon,
  CloseIcon,
  HomeIcon,
  LockIcon,
  MoonIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SunIcon,
  TargetIcon,
  TransactionsIcon,
  TransferIcon,
  TrendingDownIcon,
  TrendingUpIcon,
  WalletIcon,
} from './components/Icons'
import { ConfirmDialog, ModalDialog } from './components/ModalDialog'
import { accountBalanceNgwee, spendingNgwee } from './data/calculations'
import {
  type AccountName,
  type AccountRecord,
  type BudgetRecord,
  type PlanningSettingsRecord,
  type RecurringBillRecord,
  type SavingsGoalRecord,
  type TransactionKind,
  type TransactionRecord,
} from './data/database'
import { formatNgwee, ngweeToInputString, parseMoneyToNgwee } from './data/money'
import { calculateSafeToSpendToday } from './data/safeSpend'
import {
  feesByProvider,
  feesByTransactionType,
  projectGoalDate,
  sixMonthKeys,
  spendingByCategory,
  spendingTrend,
} from './data/reports'
import { repository, type SecurityStatus } from './data/repository'
import { minimumPassphraseLength, minimumPbkdf2Iterations } from './data/crypto'
import { SmsImport } from './SmsImport'
import { readSession, saveSession, supabase, supabaseConfigured } from './data/supabase'

type Page = 'Home' | 'Transactions' | 'Budgets' | 'Settings'
type Theme = 'light' | 'dark'
const THEME_STORAGE_KEY = 'budgetwise-theme'
const AUTO_SYNC_STORAGE_KEY = 'budgetwise-auto-sync-until'
const pages: { name: Page; renderIcon: () => ReactNode }[] = [
  { name: 'Home', renderIcon: () => <HomeIcon size={19} /> },
  { name: 'Transactions', renderIcon: () => <TransactionsIcon size={19} /> },
  { name: 'Budgets', renderIcon: () => <BudgetsIcon size={19} /> },
  { name: 'Settings', renderIcon: () => <SettingsIcon size={19} /> },
]
const categories = ['Food & groceries', 'Transport', 'Airtime & data', 'Bills', 'Shopping', 'Health', 'Income', 'Other']
const localToday = () => {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function budgetBarClass(usedNgwee: number, limitNgwee: number): string {
  if (limitNgwee <= 0) return 'svg-bar'
  const ratio = usedNgwee / limitNgwee
  if (ratio > 1) return 'svg-bar-danger'
  if (ratio >= 0.8) return 'svg-bar-warn'
  return 'svg-bar'
}

function App() {
  const { needRefresh: [needRefresh, setNeedRefresh], updateServiceWorker } = useRegisterSW()
  const [theme, setTheme] = useState<Theme>(() => (window.localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light'))
  const [activePage, setActivePage] = useState<Page>('Home')
  const [accounts, setAccounts] = useState<AccountRecord[]>([])
  const [transactions, setTransactions] = useState<TransactionRecord[]>([])
  const [budgets, setBudgets] = useState<BudgetRecord[]>([])
  const [bills, setBills] = useState<RecurringBillRecord[]>([])
  const [goals, setGoals] = useState<SavingsGoalRecord[]>([])
  const [planning, setPlanning] = useState<PlanningSettingsRecord>({ id: 1, nextIncomeDate: '' })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [security, setSecurity] = useState<SecurityStatus | null>(null)
  const [vaultUnlocked, setVaultUnlocked] = useState(false)
  const [syncStatus, setSyncStatus] = useState<{ state: 'offline' | 'syncing' | 'synced' | 'error'; lastSyncedAt?: string; message?: string }>({ state: 'offline' })
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<TransactionRecord | null>(null)

  const updatePrompt = needRefresh ? (
    <aside className="update-prompt" role="status">
      <span>A new version of Budgetwise is ready.</span>
      <button className="primary-button" onClick={() => { void updateServiceWorker(true) }}>Update now</button>
      <button className="update-dismiss" onClick={() => setNeedRefresh(false)}>Later</button>
    </aside>
  ) : null

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    window.localStorage.setItem(THEME_STORAGE_KEY, theme)
    const metaTheme = document.querySelector('meta[name="theme-color"]')
    if (metaTheme) metaTheme.setAttribute('content', theme === 'dark' ? '#101612' : '#f6f8f4')
  }, [theme])

  const refresh = useCallback(async () => {
    const [nextAccounts, nextTransactions, nextBudgets, nextBills, nextGoals, nextPlanning] = await Promise.all([
      repository.listAccounts(),
      repository.listTransactions(),
      repository.listBudgets(),
      repository.listRecurringBills(),
      repository.listSavingsGoals(),
      repository.getPlanningSettings(),
    ])
    setAccounts(nextAccounts)
    setTransactions(nextTransactions)
    setBudgets(nextBudgets)
    setBills(nextBills)
    setGoals(nextGoals)
    setPlanning(nextPlanning)
  }, [])

  useEffect(() => {
    let mounted = true
    repository.initialize().then((status) => {
      if (!mounted) return
      setSecurity(status)
      setLoading(false)
    }).catch(() => {
      if (mounted) {
        setError('Your local data could not be opened. Check this browser’s storage settings.')
        setLoading(false)
      }
    })
    return () => { mounted = false }
  }, [refresh])

  const lockNow = useCallback(() => {
    repository.lock()
    setVaultUnlocked(false)
    setAccounts([])
    setTransactions([])
    setBudgets([])
    setBills([])
    setGoals([])
    setPlanning({ id: 1, nextIncomeDate: '' })
    setFormOpen(false)
    setEditing(null)
  }, [])

  useEffect(() => {
    if (!vaultUnlocked) return
    const idleLimit = 5 * 60 * 1000
    let lastActivity = Date.now()
    let timer: number
    const armTimer = (delay = idleLimit) => {
      window.clearTimeout(timer)
      timer = window.setTimeout(lockNow, delay)
    }
    const resetIdleTimer = () => { lastActivity = Date.now(); armTimer() }
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return
      const remaining = idleLimit - (Date.now() - lastActivity)
      if (remaining <= 0) lockNow()
      else armTimer(remaining)
    }
    armTimer()
    window.addEventListener('pointerdown', resetIdleTimer)
    window.addEventListener('keydown', resetIdleTimer)
    window.addEventListener('touchstart', resetIdleTimer)
    window.addEventListener('scroll', resetIdleTimer)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pointerdown', resetIdleTimer)
      window.removeEventListener('keydown', resetIdleTimer)
      window.removeEventListener('touchstart', resetIdleTimer)
      window.removeEventListener('scroll', resetIdleTimer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [vaultUnlocked, lockNow])

  useEffect(() => {
    if (!vaultUnlocked) { setSyncStatus({ state: 'offline' }); return }
    let active = true
    let timer = 0
    let running = false
    const sync = async () => {
      if (!active || running) return
      if (!navigator.onLine) { setSyncStatus({ state: 'offline' }); return }
      running = true
      try {
        await repository.syncEncryptedData()
      } catch (syncError) {
        if (active) setSyncStatus({ state: 'error', message: syncError instanceof Error ? syncError.message : 'Sync failed.' })
      } finally { running = false }
    }
    const onStatus = (event: Event) => setSyncStatus((event as CustomEvent<typeof syncStatus>).detail)
    const autoSyncAllowed = () => Number(window.localStorage.getItem(AUTO_SYNC_STORAGE_KEY) ?? 0) > Date.now()
    const onChange = () => { if (!autoSyncAllowed()) return; window.clearTimeout(timer); timer = window.setTimeout(() => void sync(), 350) }
    const onOnline = () => { if (!navigator.onLine) setSyncStatus({ state: 'offline' }); else if (readSession() && autoSyncAllowed()) void sync() }
    const onAutoSync = () => onOnline()
    window.addEventListener('budgetwise:sync-status', onStatus)
    window.addEventListener('budgetwise:local-change', onChange)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOnline)
    window.addEventListener('focus', onOnline)
    window.addEventListener('budgetwise:account-session', onOnline)
    window.addEventListener('budgetwise:auto-sync-changed', onAutoSync)
    document.addEventListener('visibilitychange', onOnline)
    onOnline()
    const interval = window.setInterval(() => { if (autoSyncAllowed()) void sync() }, 60_000)
    return () => {
      active = false
      window.clearInterval(interval)
      window.clearTimeout(timer)
      window.removeEventListener('budgetwise:sync-status', onStatus)
      window.removeEventListener('budgetwise:local-change', onChange)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOnline)
      window.removeEventListener('focus', onOnline)
      window.removeEventListener('budgetwise:account-session', onOnline)
      window.removeEventListener('budgetwise:auto-sync-changed', onAutoSync)
      document.removeEventListener('visibilitychange', onOnline)
    }
  }, [vaultUnlocked])

  const setupVault = async (passphrase: string) => {
    await repository.setupVault(passphrase)
    await refresh()
    setSecurity({ hasVault: true, hasLegacyData: false })
    setVaultUnlocked(true)
  }
  const unlockVault = async (passphrase: string) => {
    await repository.unlock(passphrase)
    try {
      await refresh()
      setVaultUnlocked(true)
    } catch (unlockError) {
      repository.lock()
      throw unlockError
    }
  }
  const changePassphrase = async (passphrase: string) => repository.changePassphrase(passphrase)
  const wipeVault = async () => {
    await repository.wipeAllData()
    setAccounts([])
    setTransactions([])
    setBudgets([])
    setBills([])
    setGoals([])
    setPlanning({ id: 1, nextIncomeDate: '' })
    setVaultUnlocked(false)
    setSecurity({ hasVault: false, hasLegacyData: false })
  }

  if (loading || !security) return <>{updatePrompt}<VaultLoading error={error} /></>
  if (!security.hasVault) return <>{updatePrompt}<VaultGate mode="setup" hasLegacyData={security.hasLegacyData} onSubmit={setupVault} /></>
  if (!vaultUnlocked) return <>{updatePrompt}<VaultGate mode="unlock" hasLegacyData={false} onSubmit={unlockVault} /></>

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
  const incomeCount = monthly.filter((item) => item.kind === 'income').length
  const expenseCount = monthly.filter((item) => item.kind === 'expense').length
  const safeSpend = calculateSafeToSpendToday({ totalBalanceNgwee: balance, bills, goals, nextIncomeDate: planning.nextIncomeDate, today: localToday() })

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Primary">
        <a className="brand" href="#home" onClick={(event) => { event.preventDefault(); setActivePage('Home') }}>
          <span className="brand-mark">b.</span>
          <span>budget<span className="brand-light">wise</span></span>
        </a>
        <div className="workspace-label">YOUR MONEY</div>
        <nav className="side-nav" aria-label="Sidebar">
          {pages.map((page) => (
            <NavButton
              key={page.name}
              page={page}
              activePage={activePage}
              onChoose={setActivePage}
              count={page.name === 'Transactions' ? transactions.length : undefined}
            />
          ))}
        </nav>
        <div className="sidebar-footer">
          <span className="privacy-dot" aria-hidden="true" />
          Your data stays on this device
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="mobile-brand">
            <span className="brand-mark">b.</span>
            <span>budget<span className="brand-light">wise</span></span>
          </div>
          <div className="topbar-spacer" />
          <span className={`offline-pill sync-${syncStatus.state}`} title={syncStatus.message ?? undefined}>
            <span className="privacy-dot" aria-hidden="true" />
            {syncStatus.state === 'offline'
              ? 'Offline'
              : syncStatus.state === 'syncing'
                ? 'Syncing…'
                : syncStatus.state === 'error'
                  ? 'Sync error'
                  : `Synced ${syncStatus.lastSyncedAt ? new Date(syncStatus.lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}`}
          </span>
          <button
            type="button"
            className="profile-button"
            aria-label="Open settings"
            onClick={() => setActivePage('Settings')}
          >
            <SettingsIcon size={19} />
          </button>
        </header>

        <div className="content-wrap">
          <div className="page-stage" key={activePage}>
            <div className="page-heading">
              <div>
                <div className="eyebrow">YOUR FINANCES, IN FOCUS</div>
                <h1>{activePage}</h1>
              </div>
              {activePage !== 'Settings' && (
                <button type="button" className="primary-button" onClick={openNewTransaction}>
                  <PlusIcon size={18} />
                  Add transaction
                </button>
              )}
            </div>
            {error && <div role="alert" className="notice error-notice">{error}</div>}
            {activePage === 'Home' ? (
              <HomePage
                accounts={accounts}
                transactions={transactions}
                budgets={budgets}
                balance={balance}
                income={income}
                spending={spending}
                incomeCount={incomeCount}
                expenseCount={expenseCount}
                goals={goals}
                safeSpend={safeSpend}
                onOpenBudgets={() => setActivePage('Budgets')}
                onAdd={openNewTransaction}
              />
            ) : activePage === 'Transactions' ? (
              <TransactionsPage
                accounts={accounts}
                transactions={transactions}
                onAdd={openNewTransaction}
                onEdit={editTransaction}
                onDelete={deleteTransaction}
                onImportSave={async (records) => { await repository.addTransactions(records); await refresh() }}
                onManual={openNewTransaction}
              />
            ) : activePage === 'Settings' ? (
              <SettingsPage
                accounts={accounts}
                transactions={transactions}
                theme={theme}
                onThemeChange={setTheme}
                onUpdate={async (id, name, amount) => { await repository.updateAccountOpeningBalance(id, name, amount); await refresh() }}
                onChangePassphrase={changePassphrase}
                onLock={lockNow}
                onWipe={wipeVault}
                onRestoreBackup={async (backup, passphrase) => { await repository.restoreBackup(backup, passphrase); lockNow() }}
              />
            ) : (
              <PlanningPage
                accounts={accounts}
                budgets={budgets}
                bills={bills}
                goals={goals}
                planning={planning}
                transactions={transactions}
                onRefresh={refresh}
              />
            )}
          </div>
        </div>
      </main>

      <nav className="bottom-nav" aria-label="Bottom navigation">
        {pages.map((page) => (
          <NavButton key={page.name} page={page} activePage={activePage} onChoose={setActivePage} mobile />
        ))}
      </nav>
      {updatePrompt}
      {formOpen && (
        <TransactionForm
          accounts={accounts}
          initial={editing}
          onClose={() => { setFormOpen(false); setEditing(null) }}
          onSave={saveTransaction}
        />
      )}
    </div>
  )
}

function VaultLoading({ error }: { error: string }) {
  return (
    <main className="security-screen">
      <section className="vault-card">
        <div className="vault-brand">
          <span className="brand-mark">b.</span>
          <span>budget<span className="brand-light">wise</span></span>
        </div>
        <h1>Private by design</h1>
        <p>{error || 'Opening your local vault…'}</p>
      </section>
    </main>
  )
}

function VaultGate({ mode, hasLegacyData, onSubmit }: { mode: 'setup' | 'unlock'; hasLegacyData: boolean; onSubmit: (passphrase: string) => Promise<void> }) {
  const [passphrase, setPassphrase] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [formError, setFormError] = useState('')
  const [working, setWorking] = useState(false)
  const isSetup = mode === 'setup'
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (passphrase.length < minimumPassphraseLength) {
      setFormError(`Use at least ${minimumPassphraseLength} characters for your passphrase.`)
      return
    }
    if (isSetup && passphrase !== confirmation) {
      setFormError('Those passphrases do not match.')
      return
    }
    const secret = passphrase
    setPassphrase('')
    setConfirmation('')
    setFormError('')
    setWorking(true)
    try { await onSubmit(secret) }
    catch (error) { setFormError(error instanceof Error ? error.message : 'Could not open the vault.') }
    finally { setWorking(false) }
  }
  return (
    <main className="security-screen">
      <section className="vault-card">
        <div className="vault-brand">
          <span className="brand-mark">b.</span>
          <span>budget<span className="brand-light">wise</span></span>
        </div>
        <div className="eyebrow">YOUR MONEY. YOUR DEVICE.</div>
        <h1>{isSetup ? 'Create your private vault' : 'Unlock your vault'}</h1>
        <p>{isSetup ? 'Your accounts and transactions will be encrypted on this device.' : 'Enter your passphrase to decrypt your local data.'}</p>
        {isSetup && hasLegacyData && <div className="migration-notice">Existing local records will be encrypted with this passphrase.</div>}
        <form onSubmit={submit}>
          <label className="form-field">
            <span>Passphrase</span>
            <input type="password" autoComplete="off" minLength={minimumPassphraseLength} required value={passphrase} onChange={(event) => setPassphrase(event.target.value)} />
          </label>
          {isSetup && (
            <label className="form-field">
              <span>Confirm passphrase</span>
              <input type="password" autoComplete="off" minLength={minimumPassphraseLength} required value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
            </label>
          )}
          {isSetup && (
            <p className="recovery-warning">
              <strong>Keep this passphrase safe.</strong> If you forget it, your encrypted data cannot be recovered.
            </p>
          )}
          {formError && <p role="alert" className="form-error">{formError}</p>}
          <button className="primary-button vault-submit" disabled={working}>
            {working ? 'Working…' : isSetup ? 'Create vault' : 'Unlock'}
          </button>
        </form>
        <div className="vault-footer">
          <span className="privacy-dot" aria-hidden="true" />
          Encrypted locally with Web Crypto
        </div>
      </section>
    </main>
  )
}

function NavButton({ page, activePage, onChoose, mobile = false, count }: { page: { name: Page; renderIcon: () => ReactNode }; activePage: Page; onChoose: (page: Page) => void; mobile?: boolean; count?: number }) {
  return (
    <button
      type="button"
      className={`${mobile ? 'bottom-nav-item' : 'nav-item'} ${activePage === page.name ? 'active' : ''}`}
      onClick={() => onChoose(page.name)}
      aria-current={activePage === page.name ? 'page' : undefined}
    >
      {page.renderIcon()}
      <span>{page.name}</span>
      {count !== undefined && !mobile && <span className="nav-count">{count}</span>}
    </button>
  )
}

function HomePage({
  accounts,
  transactions,
  budgets,
  balance,
  income,
  spending,
  incomeCount,
  expenseCount,
  goals,
  safeSpend,
  onOpenBudgets,
  onAdd,
}: {
  accounts: AccountRecord[]
  transactions: TransactionRecord[]
  budgets: BudgetRecord[]
  balance: number
  income: number
  spending: number
  incomeCount: number
  expenseCount: number
  goals: SavingsGoalRecord[]
  safeSpend: ReturnType<typeof calculateSafeToSpendToday>
  onOpenBudgets: () => void
  onAdd: () => void
}) {
  const [showBreakdown, setShowBreakdown] = useState(false)
  const month = localToday().slice(0, 7)
  const monthBudgets = budgets.filter((item) => item.month === month).slice(0, 4)
  const usedByCategory = (name: string) =>
    transactions
      .filter((item) => item.kind === 'expense' && item.category === name && item.occurredAt.startsWith(month))
      .reduce((sum, item) => sum + item.amountNgwee + item.feeNgwee, 0)
  const recent = transactions.slice(0, 4)

  return (
    <>
      <section className="welcome-row">
        <div>
          <h2>Your money, at a glance</h2>
          <p>{accounts.length} accounts, one clear picture.</p>
        </div>
        <div className="month-select">{new Date().toLocaleDateString('en-ZM', { month: 'long', year: 'numeric' })}</div>
      </section>

      <button
        type="button"
        className="safe-spend-hero"
        onClick={() => setShowBreakdown(true)}
        aria-label={`Safe to spend today ${formatNgwee(safeSpend.safeToSpendNgwee)}. Tap for breakdown`}
      >
        <span className="eyebrow">SAFE TO SPEND TODAY</span>
        <strong>{formatNgwee(safeSpend.safeToSpendNgwee)}</strong>
        <span>
          {safeSpend.isPastIncomeDate
            ? 'Your next income date has passed · Update your plan'
            : !safeSpend.hasNextIncomeDate
              ? 'Set your next income date to see your daily amount'
              : safeSpend.daysUntilIncome === 0
                ? 'Income expected today · Tap for breakdown'
                : `${safeSpend.daysUntilIncome} days until next income · Tap for breakdown`}
          <ArrowRightIcon size={15} />
        </span>
      </button>

      {showBreakdown && (
        <ModalDialog labelledBy="safe-breakdown-title" onClose={() => setShowBreakdown(false)}>
          <header className="sheet-header">
            <div>
              <div className="eyebrow">YOUR DAILY PLAN</div>
              <h1 id="safe-breakdown-title">Safe to spend breakdown</h1>
            </div>
            <button type="button" className="close-sheet" aria-label="Close breakdown" onClick={() => setShowBreakdown(false)}>
              <CloseIcon size={18} />
            </button>
          </header>
          <div className="safe-breakdown-body">
            <BreakdownRow label="Total balance" value={safeSpend.totalBalanceNgwee} />
            <BreakdownRow label="Unpaid bills due before next income" value={-safeSpend.billsDueNgwee} />
            <BreakdownRow label="Savings set aside this period" value={-safeSpend.savingsSetAsideNgwee} />
            <div className="breakdown-total">
              <span>Available for this period</span>
              <strong>{formatNgwee(safeSpend.remainderNgwee)}</strong>
            </div>
            <p>
              {safeSpend.isPastIncomeDate
                ? 'Your next income date is in the past. Update it in Budgets to calculate a daily amount.'
                : !safeSpend.hasNextIncomeDate
                  ? 'Add your next income date in Budgets to calculate a daily amount.'
                  : safeSpend.daysUntilIncome === 0
                    ? 'Income is expected today, using a one day window.'
                    : `Available amount divided by ${safeSpend.daysUntilIncome} days until income.`}
            </p>
            <div className="breakdown-result">
              <span>Safe to spend today</span>
              <strong>{formatNgwee(safeSpend.safeToSpendNgwee)}</strong>
            </div>
            <button
              type="button"
              className="secondary-button"
              onClick={() => { setShowBreakdown(false); onOpenBudgets() }}
            >
              Open budgets and plan
              <ArrowRightIcon size={16} />
            </button>
          </div>
        </ModalDialog>
      )}

      <section className="summary-grid" aria-label="Monthly summary">
        <article className="summary-card balance-card">
          <div className="card-header-row">
            <span className="card-label">TOTAL BALANCE</span>
            <span className="summary-badge brand"><WalletIcon size={17} /></span>
          </div>
          <div className="amount">{formatNgwee(balance)}</div>
          <div className="card-note">
            <span className="soft-pill">ZMW</span> Across {accounts.length} accounts
          </div>
          <div className="balance-decoration" aria-hidden="true" />
        </article>

        <article className="summary-card">
          <div className="card-header-row">
            <span className="card-label">INCOME THIS MONTH</span>
            <span className="summary-badge income"><TrendingUpIcon size={17} /></span>
          </div>
          <div className="amount">{formatNgwee(income)}</div>
          <div className="card-note">
            {incomeCount === 0
              ? 'No income entries yet'
              : `${incomeCount} income ${incomeCount === 1 ? 'entry' : 'entries'} recorded`}
          </div>
        </article>

        <article className="summary-card">
          <div className="card-header-row">
            <span className="card-label">SPENT THIS MONTH</span>
            <span className="summary-badge expense"><TrendingDownIcon size={17} /></span>
          </div>
          <div className="amount">{formatNgwee(spending)}</div>
          <div className="card-note">
            {expenseCount === 0
              ? 'Includes transaction fees'
              : `${expenseCount} ${expenseCount === 1 ? 'expense' : 'expenses'} · incl. fees`}
          </div>
        </article>
      </section>

      <HomeReports accounts={accounts} transactions={transactions} goals={goals} />

      <section className="account-strip">
        <div className="panel-heading">
          <div>
            <div className="eyebrow">YOUR WALLETS</div>
            <h3>Accounts</h3>
          </div>
          <span className="account-count">{accounts.length} accounts</span>
        </div>
        <div className="account-cards">
          {accounts.map((account) => (
            <article className="account-card" key={account.id}>
              <span className="account-initial" aria-hidden="true">
                {account.name === 'Airtel Money' ? 'A' : account.name === 'MTN MoMo' ? 'M' : account.name === 'Zamtel' ? 'Z' : account.name === 'Cash' ? 'K' : 'B'}
              </span>
              <div className="account-card-text">
                <div className="account-name">{account.name}</div>
                <div className="account-amount">{formatNgwee(accountBalanceNgwee(account, transactions))}</div>
              </div>
            </article>
          ))}
        </div>
      </section>

      <div className="section-grid">
        <section className="panel budgets-panel">
          <div className="panel-heading">
            <div>
              <div className="eyebrow">KEEPING ON TRACK</div>
              <h3>Budget overview</h3>
            </div>
            <button type="button" className="text-button" onClick={onOpenBudgets}>
              View budgets
              <ArrowRightIcon size={15} />
            </button>
          </div>
          {monthBudgets.length ? (
            <div className="home-budget-list">
              {monthBudgets.map((item) => {
                const used = usedByCategory(item.category)
                const percent = item.limitNgwee > 0 ? Math.min(100, Math.round((used * 100) / item.limitNgwee)) : 0
                const remaining = item.limitNgwee - used
                const statusClass = remaining < 0 ? 'danger' : used * 10 >= item.limitNgwee * 8 ? 'warn' : ''
                return (
                  <div className="home-budget-row" key={item.id}>
                    <div className="home-budget-meta">
                      <strong>{item.category}</strong>
                      <span>{formatNgwee(used)} / {formatNgwee(item.limitNgwee)}</span>
                    </div>
                    <svg className="budget-progress" viewBox="0 0 100 7" preserveAspectRatio="none" role="img" aria-label={`${percent}% of ${item.category} budget used`}>
                      <rect className="svg-track" x="0" y="0" width="100" height="7" />
                      <rect className={budgetBarClass(used, item.limitNgwee)} x="0" y="0" width={percent} height="7" />
                    </svg>
                    <span className={`home-budget-status ${statusClass}`}>
                      {remaining < 0
                        ? `Over by ${formatNgwee(-remaining)}`
                        : remaining === 0
                          ? 'Limit reached'
                          : `${statusClass === 'warn' ? 'Near limit · ' : ''}${formatNgwee(remaining)} left`}
                    </span>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="budget-empty">
              <div className="empty-illustration"><TargetIcon size={28} /></div>
              <h4>Your plan starts here</h4>
              <p>Create a budget to give every kwacha a purpose.</p>
              <button type="button" className="secondary-button" onClick={onOpenBudgets}>
                Set up a budget
                <ArrowRightIcon size={15} />
              </button>
            </div>
          )}
        </section>

        <section className="panel activity-panel">
          <div className="panel-heading">
            <div>
              <div className="eyebrow">THE LATEST</div>
              <h3>Recent activity</h3>
            </div>
            <button type="button" className="text-button" onClick={onAdd}>
              Add one
              <PlusIcon size={15} />
            </button>
          </div>
          {recent.length ? (
            <div className="home-recent">
              {recent.map((item) => <TransactionRow key={item.id} item={item} accounts={accounts} compact />)}
            </div>
          ) : (
            <div className="activity-empty">
              <div className="activity-icon"><TransactionsIcon size={22} /></div>
              <p>No transactions yet</p>
              <span>Your recent activity will show up here.</span>
            </div>
          )}
        </section>
      </div>

      <footer className="home-footer">
        <span><span className="privacy-dot" aria-hidden="true" /> Private by design</span>
        <span>Every kwacha counts.</span>
      </footer>
    </>
  )
}

function HomeReports({ accounts, transactions, goals }: { accounts: AccountRecord[]; transactions: TransactionRecord[]; goals: SavingsGoalRecord[] }) {
  const currentMonth = localToday().slice(0, 7)
  const months = sixMonthKeys(currentMonth)
  const categorySpend = spendingByCategory(transactions, currentMonth)
  const trend = spendingTrend(transactions, months)
  const providers = feesByProvider(transactions, (id) => accounts.find((item) => item.id === id)?.name ?? 'Other account')
  const feeTypes = feesByTransactionType(transactions)
  const totalFees = transactions.reduce((sum, item) => sum + item.feeNgwee, 0)
  const expenseCategories = [...new Set(transactions.filter((item) => item.kind === 'expense').map((item) => item.category))].sort()
  const [goalId, setGoalId] = useState(String(goals[0]?.id ?? ''))
  const [category, setCategory] = useState(expenseCategories[0] ?? '')
  const [cutPercent, setCutPercent] = useState(20)
  const selectedGoal = goals.find((item) => String(item.id) === goalId) ?? goals[0]
  const selectedCategory = category || expenseCategories[0] || ''
  const categorySixMonthTotal = months.reduce((sum, month) => sum + (spendingByCategory(transactions, month).find((item) => item.label === selectedCategory)?.amountNgwee ?? 0), 0)
  const averageCategorySpend = Math.floor(categorySixMonthTotal / 6)
  const projection = selectedGoal
    ? projectGoalDate({ targetNgwee: selectedGoal.targetNgwee, savedNgwee: selectedGoal.savedNgwee, monthlySetAsideNgwee: selectedGoal.setAsideNgwee, categoryMonthlySpendNgwee: averageCategorySpend, cutPercent, today: localToday() })
    : null
  const highestCategory = Math.max(1, ...categorySpend.map((item) => item.amountNgwee))
  const highestMonth = Math.max(1, ...trend.map((item) => item.amountNgwee))
  const monthName = (value: string) => { const [year, month] = value.split('-').map(Number); return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-ZM', { month: 'short', timeZone: 'UTC' }) }
  const dateLabel = (value: string) => new Date(`${value}T12:00:00`).toLocaleDateString('en-ZM', { day: 'numeric', month: 'long', year: 'numeric' })

  return (
    <section className="home-reports" aria-label="Spending reports">
      <div className="report-heading">
        <div>
          <div className="eyebrow">SPENDING INSIGHTS</div>
          <h2>Where it goes</h2>
        </div>
        <span>From your encrypted records</span>
      </div>
      <div className="report-grid">
        <section className="panel report-card">
          <div className="report-card-heading">
            <div>
              <h3>Monthly spending by category</h3>
              <p>{new Date(`${currentMonth}-01T12:00:00`).toLocaleDateString('en-ZM', { month: 'long', year: 'numeric' })}</p>
            </div>
          </div>
          {categorySpend.length ? (
            <div className="report-bars">
              {categorySpend.map((item) => (
                <div className="report-bar-row" key={item.label}>
                  <div><span>{item.label}</span><strong>{formatNgwee(item.amountNgwee)}</strong></div>
                  <svg className="report-track-svg" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true">
                    <rect className="svg-track" x="0" y="0" width="100" height="8" />
                    <rect className="svg-bar" x="0" y="0" width={Math.max(3, Math.round((item.amountNgwee * 100) / highestCategory))} height="8" />
                  </svg>
                </div>
              ))}
            </div>
          ) : (
            <div className="report-empty">
              <strong>No spending recorded this month</strong>
              <span>Add an expense to see how your spending is split by category.</span>
            </div>
          )}
        </section>

        <section className="panel report-card">
          <div className="report-card-heading">
            <div>
              <h3>Six-month spending trend</h3>
              <p>Expenses and fees, month by month</p>
            </div>
          </div>
          {trend.some((item) => item.amountNgwee > 0) ? (
            <div className="trend-list">
              {trend.map((item) => (
                <div className="trend-row" key={item.month}>
                  <span className="trend-month">{monthName(item.month)}</span>
                  <svg className="report-track-svg" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true">
                    <rect className="svg-track" x="0" y="0" width="100" height="8" />
                    <rect className="svg-bar" x="0" y="0" width={Math.max(item.amountNgwee ? 3 : 0, Math.round((item.amountNgwee * 100) / highestMonth))} height="8" />
                  </svg>
                  <strong>{formatNgwee(item.amountNgwee)}</strong>
                </div>
              ))}
            </div>
          ) : (
            <div className="report-empty">
              <strong>Your six-month trend starts with a transaction</strong>
              <span>Expenses and fees will appear here as you record activity.</span>
            </div>
          )}
        </section>

        <section className="panel report-card fee-report">
          <div className="report-card-heading">
            <div>
              <h3>Fee leak</h3>
              <p>All recorded fees · total {formatNgwee(totalFees)}</p>
            </div>
          </div>
          {totalFees > 0 ? (
            <div className="fee-breakdowns">
              <FeeBreakdown title="By provider" groups={providers} />
              <FeeBreakdown title="By transaction type" groups={feeTypes} />
            </div>
          ) : (
            <div className="report-empty">
              <strong>No fees recorded</strong>
              <span>Fees from income, expenses, and transfers will be grouped here.</span>
            </div>
          )}
        </section>

        <section className="panel report-card what-if-card">
          <div className="report-card-heading">
            <div>
              <h3>What if I cut spending?</h3>
              <p>Estimate when a savings goal could be reached.</p>
            </div>
          </div>
          {goals.length && expenseCategories.length ? (
            <div className="what-if-controls">
              <label className="form-field">
                <span>Savings goal</span>
                <select value={selectedGoal?.id ?? ''} onChange={(event) => setGoalId(event.target.value)}>
                  {goals.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </label>
              <label className="form-field">
                <span>Category to reduce</span>
                <select value={selectedCategory} onChange={(event) => setCategory(event.target.value)}>
                  {expenseCategories.map((item) => <option key={item}>{item}</option>)}
                </select>
              </label>
              <label className="cut-slider">
                <span>Cut <strong>{cutPercent}%</strong> of the six-month average ({formatNgwee(averageCategorySpend)} per month)</span>
                <input aria-label="Category spending reduction percent" type="range" min="0" max="100" step="5" value={cutPercent} onChange={(event) => setCutPercent(Number(event.target.value))} />
              </label>
              {projection ? (
                <div className="projection-result">
                  <span>{projection.months === 0 ? 'Goal already reached' : 'Estimated goal date'}</span>
                  <strong>{dateLabel(projection.date)}</strong>
                  <small>Includes {formatNgwee(selectedGoal?.setAsideNgwee ?? 0)} currently set aside each period plus the estimated category cut.</small>
                </div>
              ) : (
                <div className="projection-empty">No monthly savings are set yet. Increase the cut or add an amount set aside to estimate a goal date.</div>
              )}
            </div>
          ) : (
            <div className="report-empty">
              <strong>{goals.length ? 'Add an expense category first' : 'Add a savings goal to try a what-if'}</strong>
              <span>{goals.length ? 'Record an expense so there is a category to adjust.' : 'Create a goal in Budgets, then compare a spending cut with your target.'}</span>
            </div>
          )}
        </section>
      </div>
    </section>
  )
}

function FeeBreakdown({ title, groups }: { title: string; groups: { label: string; amountNgwee: number }[] }) {
  return (
    <div className="fee-group">
      <h4>{title}</h4>
      {groups.length ? groups.map((item) => (
        <div className="fee-row" key={item.label}><span>{item.label}</span><strong>{formatNgwee(item.amountNgwee)}</strong></div>
      )) : <p>No recorded fees</p>}
    </div>
  )
}

function TransactionsPage({
  accounts,
  transactions,
  onAdd,
  onEdit,
  onDelete,
  onImportSave,
  onManual,
}: {
  accounts: AccountRecord[]
  transactions: TransactionRecord[]
  onAdd: () => void
  onEdit: (item: TransactionRecord) => void
  onDelete: (id: number) => Promise<void>
  onImportSave: (records: TransactionRecord[]) => Promise<void>
  onManual: () => void
}) {
  const [query, setQuery] = useState('')
  const [month, setMonth] = useState('')
  const [accountId, setAccountId] = useState('')
  const [category, setCategory] = useState('')
  const [smsOpen, setSmsOpen] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<TransactionRecord | null>(null)
  const accountName = (id: number) => accounts.find((account) => account.id === id)?.name ?? 'Account'
  const categoriesInUse = useMemo(() => [...new Set(transactions.map((item) => item.category))].sort(), [transactions])
  const filtered = transactions.filter((item) => {
    const text = `${item.payee} ${item.note} ${item.category} ${accountName(item.accountId)} ${item.toAccountId ? accountName(item.toAccountId) : ''}`.toLowerCase()
    return (!query || text.includes(query.toLowerCase())) && (!month || item.occurredAt.startsWith(month)) && (!accountId || String(item.accountId) === accountId || String(item.toAccountId) === accountId) && (!category || item.category === category)
  })
  if (smsOpen) {
    return (
      <SmsImport
        accounts={accounts}
        transactions={transactions}
        onCancel={() => setSmsOpen(false)}
        onSave={async (records) => { await onImportSave(records); setSmsOpen(false) }}
        onManual={onManual}
      />
    )
  }
  return (
    <section className="transactions-page">
      <div className="transaction-toolbar">
        <label className="search-field">
          <SearchIcon size={17} />
          <input aria-label="Search transactions" placeholder="Search payee, note or category" value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <label className="filter-field">
          <span className="sr-only">Filter by month</span>
          <input type="month" aria-label="Filter by month" value={month} onChange={(event) => setMonth(event.target.value)} />
        </label>
        <label className="filter-field">
          <span className="sr-only">Filter by account</span>
          <select aria-label="Filter by account" value={accountId} onChange={(event) => setAccountId(event.target.value)}>
            <option value="">All accounts</option>
            {accounts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="filter-field">
          <span className="sr-only">Filter by category</span>
          <select aria-label="Filter by category" value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="">All categories</option>
            {categoriesInUse.map((item) => <option key={item}>{item}</option>)}
          </select>
        </label>
      </div>
      <div className="panel transaction-list">
        <div className="list-heading">
          <div>
            <div className="eyebrow">YOUR ACTIVITY</div>
            <h3>Transactions <span>{filtered.length}</span></h3>
          </div>
          <div className="transaction-actions">
            <button type="button" className="secondary-button" onClick={() => setSmsOpen(true)}>Paste SMS</button>
          </div>
        </div>
        {filtered.length ? (
          <div>
            {filtered.map((item) => (
              <TransactionRow key={item.id} item={item} accounts={accounts} onEdit={onEdit} onRequestDelete={setPendingDelete} />
            ))}
          </div>
        ) : (
          <div className="list-empty">
            <div className="activity-icon"><SearchIcon size={22} /></div>
            <h3>{transactions.length ? 'No matching transactions' : 'Nothing here yet'}</h3>
            <p>{transactions.length ? 'Try changing your search or filters.' : 'Add your first income, expense or transfer.'}</p>
            {!transactions.length && (
              <button type="button" className="secondary-button" onClick={onAdd}>
                <PlusIcon size={16} />
                Add transaction
              </button>
            )}
          </div>
        )}
      </div>
      {pendingDelete && (
        <ConfirmDialog
          title="Delete transaction?"
          description={`Remove ${pendingDelete.payee || pendingDelete.category} (${formatNgwee(pendingDelete.amountNgwee)}) from your local records?`}
          confirmLabel="Delete"
          onCancel={() => setPendingDelete(null)}
          onConfirm={async () => {
            const id = pendingDelete.id
            setPendingDelete(null)
            if (id !== undefined) await onDelete(id)
          }}
        />
      )}
    </section>
  )
}

function TransactionRow({
  item,
  accounts,
  compact = false,
  onEdit,
  onRequestDelete,
}: {
  item: TransactionRecord
  accounts: AccountRecord[]
  compact?: boolean
  onEdit?: (item: TransactionRecord) => void
  onRequestDelete?: (item: TransactionRecord) => void
}) {
  const accountName = (id: number) => accounts.find((account) => account.id === id)?.name ?? 'Account'
  const title = item.payee || item.category
  const signedAmount = item.kind === 'income' ? `+${formatNgwee(item.amountNgwee)}` : `−${formatNgwee(item.amountNgwee)}`
  return (
    <article className={`transaction-row ${compact ? 'compact' : ''}`}>
      <span className={`transaction-kind-icon ${item.kind}`}>
        {item.kind === 'income' ? <ArrowDownLeftIcon size={18} /> : item.kind === 'transfer' ? <TransferIcon size={17} /> : <ArrowUpRightIcon size={18} />}
      </span>
      <div className="transaction-description">
        <strong>{title}</strong>
        <span>
          {item.kind === 'transfer'
            ? `${accountName(item.accountId)} → ${accountName(item.toAccountId ?? 0)}`
            : `${item.category} · ${accountName(item.accountId)}`}
          {item.feeNgwee > 0 ? ` · Fee ${formatNgwee(item.feeNgwee)}` : ''}
        </span>
        {!compact && item.note && <small>{item.note}</small>}
      </div>
      <time dateTime={item.occurredAt}>{compact ? '' : item.occurredAt}</time>
      <strong className={`transaction-amount ${item.kind}`}>{signedAmount}</strong>
      {!compact && (
        <div className="row-actions">
          <button type="button" className="row-action" aria-label={`Edit ${title}`} onClick={() => onEdit?.(item)}>Edit</button>
          <button type="button" className="row-action delete-action" aria-label={`Delete ${title}`} onClick={() => onRequestDelete?.(item)}>Delete</button>
        </div>
      )}
    </article>
  )
}

function SettingsPage({
  accounts,
  transactions,
  theme,
  onThemeChange,
  onUpdate,
  onChangePassphrase,
  onLock,
  onWipe,
  onRestoreBackup,
}: {
  accounts: AccountRecord[]
  transactions: TransactionRecord[]
  theme: Theme
  onThemeChange: (theme: Theme) => void
  onUpdate: (id: number, name: AccountName, amount: number) => Promise<void>
  onChangePassphrase: (passphrase: string) => Promise<void>
  onLock: () => void
  onWipe: () => Promise<void>
  onRestoreBackup: (backup: unknown, passphrase: string) => Promise<void>
}) {
  return (
    <section className="settings-page">
      <section className="panel appearance-settings">
        <div>
          <div className="eyebrow">MAKE IT YOURS</div>
          <h2>Appearance</h2>
          <p>Choose the colors you prefer. This setting stays on this device.</p>
        </div>
        <div className="theme-options" role="group" aria-label="Color theme">
          <button type="button" className={`theme-option ${theme === 'light' ? 'selected' : ''}`} aria-pressed={theme === 'light'} onClick={() => onThemeChange('light')}>
            <SunIcon size={17} />
            Light
          </button>
          <button type="button" className={`theme-option ${theme === 'dark' ? 'selected' : ''}`} aria-pressed={theme === 'dark'} onClick={() => onThemeChange('dark')}>
            <MoonIcon size={17} />
            Dark
          </button>
        </div>
      </section>
      <SupabaseAccountSettings />
      <div className="settings-intro">
        <div className="eyebrow">WHERE YOUR MONEY LIVES</div>
        <h2>Accounts</h2>
        <p>Set each opening balance. New activity updates the current balance automatically.</p>
      </div>
      <div className="account-settings-list">
        {accounts.map((account) => <AccountSettings key={account.id} account={account} transactions={transactions} onUpdate={onUpdate} />)}
      </div>
      <SecuritySettings onChangePassphrase={onChangePassphrase} onLock={onLock} onWipe={onWipe} onRestoreBackup={onRestoreBackup} />
      <div className="privacy-note">
        <span className="privacy-dot" aria-hidden="true" />
        All account and transaction data stays encrypted in this browser on this device.
      </div>
    </section>
  )
}

function SupabaseAccountSettings() {
  const [session, setSession] = useState(() => readSession())
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [syncPassphrase, setSyncPassphrase] = useState('')
  const [needsLink, setNeedsLink] = useState(false)
  const [changeKeyOpen, setChangeKeyOpen] = useState(false)
  const [autoSyncUntil, setAutoSyncUntil] = useState(() => Number(window.localStorage.getItem(AUTO_SYNC_STORAGE_KEY) ?? 0))
  const [autoSyncDuration, setAutoSyncDuration] = useState('24h')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [conflicts, setConflicts] = useState<Array<{ id: string; collection: string; createdAt: string; reason: string }>>([])

  useEffect(() => {
    if (!session) return
    const refreshConflicts = () => { void repository.listSyncConflicts().then(setConflicts).catch(() => setConflicts([])) }
    refreshConflicts()
    window.addEventListener('budgetwise:sync-status', refreshConflicts)
    return () => window.removeEventListener('budgetwise:sync-status', refreshConflicts)
  }, [session, message])

  useEffect(() => {
    if (!session) { setNeedsLink(false); return }
    void repository.requiresSyncPassphrase().then(setNeedsLink).catch(() => setNeedsLink(true))
  }, [session])

  if (!supabaseConfigured) {
    return (
      <section className="panel supabase-settings">
        <div className="eyebrow">OPTIONAL CLOUD ACCOUNT</div>
        <h2>Supabase sync</h2>
        <p>Local vault use does not need an account. To enable an account, put your project URL and publishable key in <code>.env.local</code>, then restart the app.</p>
      </section>
    )
  }

  const signIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true); setMessage('')
    try {
      const result = await supabase.signIn(email, password)
      setSession(result); setPassword('')
      setMessage('Signed in.')
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not sign in.') }
    finally { setBusy(false) }
  }
  const signUp = async () => {
    setBusy(true); setMessage('')
    try {
      const result = await supabase.signUp(email, password)
      setSession(result); setPassword('')
      setMessage(result ? 'Account created and signed in.' : 'Check your email to confirm the account, then sign in.')
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not create an account.') }
    finally { setBusy(false) }
  }
  const signOut = async () => {
    try { await supabase.signOut() }
    finally { saveSession(null); setSession(null); setMessage('Signed out. Local vault data is unchanged.') }
  }
  const sync = async () => {
    const linkNeeded = await repository.requiresSyncPassphrase().catch(() => true)
    if (linkNeeded && syncPassphrase.length < minimumPassphraseLength) {
      setNeedsLink(true)
      setMessage(`Link this device once with the sync passphrase. Use at least ${minimumPassphraseLength} characters; it is separate from your Supabase account password.`)
      return
    }
    setBusy(true); setMessage('')
    try {
      const hasRemoteKey = await repository.hasRemoteSyncKey()
      if (linkNeeded && hasRemoteKey) {
        const backup = await repository.exportBackup()
        const blobUrl = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: 'application/json' }))
        const link = document.createElement('a')
        link.href = blobUrl
        link.download = `budgetwise-before-cloud-sync-${new Date().toISOString().slice(0, 10)}.json`
        document.body.append(link)
        link.click()
        link.remove()
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1_000)
      }
      const result = await repository.syncEncryptedData(linkNeeded ? syncPassphrase : undefined)
      setConflicts(await repository.listSyncConflicts())
      setNeedsLink(false)
      setMessage(result === 'created'
        ? 'Sync is set up. This device is linked; future syncs do not need the sync passphrase.'
        : 'Encrypted records synced. This device is linked; future syncs do not need the sync passphrase.')
      setSyncPassphrase('')
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not sync encrypted records.') }
    finally { setBusy(false) }
  }
  const updateSyncPassphrase = async () => {
    if (!syncPassphrase || syncPassphrase.length < minimumPassphraseLength) {
      setMessage(`Use at least ${minimumPassphraseLength} characters for the sync passphrase.`)
      return
    }
    setBusy(true)
    try {
      await repository.changeSyncPassphrase(syncPassphrase)
      setSyncPassphrase(''); setNeedsLink(false); setChangeKeyOpen(false)
      setMessage('Sync key changed. Other devices will need the new sync passphrase once to link again.')
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not change the sync passphrase.') }
    finally { setBusy(false) }
  }
  const enableAutoSync = () => {
    const durations: Record<string, number> = { '24h': 24 * 60 * 60_000, '3d': 3 * 24 * 60 * 60_000, '1w': 7 * 24 * 60 * 60_000, '1m': 30 * 24 * 60 * 60_000 }
    const until = Date.now() + durations[autoSyncDuration]
    window.localStorage.setItem(AUTO_SYNC_STORAGE_KEY, String(until))
    setAutoSyncUntil(until)
    window.dispatchEvent(new Event('budgetwise:auto-sync-changed'))
  }
  const disableAutoSync = () => {
    window.localStorage.removeItem(AUTO_SYNC_STORAGE_KEY)
    setAutoSyncUntil(0)
    window.dispatchEvent(new Event('budgetwise:auto-sync-changed'))
  }

  return (
    <section className="panel supabase-settings">
      <div className="eyebrow">OPTIONAL CLOUD ACCOUNT</div>
      <h2>Supabase account</h2>
      <p>Cloud access is optional. Your financial records stay encrypted before they leave this device.</p>
      {session ? (
        <>
          <div className="cloud-account-row">
            <strong>{session.user.email ?? 'Signed in'}</strong>
            <button type="button" className="secondary-button" onClick={() => void signOut()}>Sign out</button>
          </div>
          {(needsLink || changeKeyOpen) && (
            <label className="form-field sync-passphrase-field">
              <span>{needsLink ? 'One-time sync passphrase to link this device' : 'New sync passphrase'}</span>
              <input type="password" autoComplete="new-password" minLength={minimumPassphraseLength} value={syncPassphrase} onChange={(event) => setSyncPassphrase(event.target.value)} />
            </label>
          )}
          <div className="sync-actions">
            <button type="button" className="primary-button" disabled={busy} onClick={() => void (changeKeyOpen ? updateSyncPassphrase() : sync())}>
              {busy ? 'Working…' : changeKeyOpen ? 'Save new sync passphrase' : 'Sync encrypted data'}
            </button>
            {!needsLink && (
              <button type="button" className="secondary-button" disabled={busy} onClick={() => { setChangeKeyOpen((open) => !open); setSyncPassphrase('') }}>
                {changeKeyOpen ? 'Cancel' : 'Change sync passphrase'}
              </button>
            )}
          </div>
          <div className="auto-sync-settings">
            <div>
              <strong>Automatic sync</strong>
              <span>{autoSyncUntil > Date.now() ? `On until ${new Date(autoSyncUntil).toLocaleString()}` : 'Off. Sync manually whenever you like.'}</span>
            </div>
            <div className="auto-sync-controls">
              <label className="form-field">
                <span>Keep automatic sync on for</span>
                <select value={autoSyncDuration} onChange={(event) => setAutoSyncDuration(event.target.value)}>
                  <option value="24h">24 hours</option>
                  <option value="3d">3 days</option>
                  <option value="1w">1 week</option>
                  <option value="1m">1 month</option>
                </select>
              </label>
              {autoSyncUntil > Date.now()
                ? <button type="button" className="secondary-button" onClick={disableAutoSync}>Turn off</button>
                : <button type="button" className="secondary-button" onClick={enableAutoSync}>Enable</button>}
            </div>
          </div>
          {conflicts.length > 0 && (
            <div className="sync-conflicts">
              <h3>Conflict copies</h3>
              <p>These encrypted copies lost a sync conflict. Restore one to make it the current version.</p>
              {conflicts.map((conflict) => (
                <div className="conflict-row" key={conflict.id}>
                  <span>{conflict.collection} · {new Date(conflict.createdAt).toLocaleString()}</span>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true)
                      try {
                        await repository.restoreSyncConflict(conflict.id)
                        await repository.syncEncryptedData()
                        setConflicts(await repository.listSyncConflicts())
                      } catch (error) {
                        setMessage(error instanceof Error ? error.message : 'Could not restore this copy.')
                      } finally { setBusy(false) }
                    }}
                  >
                    Restore copy
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <form className="supabase-auth-form" onSubmit={(event) => void signIn(event)}>
          <label className="form-field">
            <span>Email</span>
            <input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
          <label className="form-field">
            <span>Account password</span>
            <input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>
          <div className="supabase-auth-actions">
            <button className="primary-button" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
            <button className="secondary-button" type="button" disabled={busy} onClick={() => void signUp()}>Create account</button>
          </div>
        </form>
      )}
      {message && <p className="security-message" role="status">{message}</p>}
    </section>
  )
}

function SecuritySettings({
  onChangePassphrase,
  onLock,
  onWipe,
  onRestoreBackup,
}: {
  onChangePassphrase: (passphrase: string) => Promise<void>
  onLock: () => void
  onWipe: () => Promise<void>
  onRestoreBackup: (backup: unknown, passphrase: string) => Promise<void>
}) {
  const [nextPassphrase, setNextPassphrase] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const backupInput = useRef<HTMLInputElement>(null)
  const [pendingImportFile, setPendingImportFile] = useState<File | null>(null)
  const [pendingBackup, setPendingBackup] = useState<{ name: string; value: unknown } | null>(null)
  const [backupPassphrase, setBackupPassphrase] = useState('')
  const [backupBusy, setBackupBusy] = useState(false)
  const [backupMessage, setBackupMessage] = useState('')
  const [confirmWipe, setConfirmWipe] = useState(false)

  const exportBackup = async () => {
    try {
      const backup = await repository.exportBackup()
      const blobUrl = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = blobUrl
      link.download = `budgetwise-backup-${new Date().toISOString().slice(0, 10)}.json`
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1_000)
      setBackupMessage('Encrypted backup downloaded. Keep the vault passphrase safe; it is needed to restore this file.')
    } catch { setBackupMessage('Could not create the backup file.') }
  }
  const chooseBackup = (file: File | undefined) => {
    if (!file) return
    if (file.size > 16 * 1024 * 1024) { setBackupMessage('This backup file is too large to import.'); return }
    setPendingImportFile(file)
  }
  const confirmImportFile = async () => {
    const file = pendingImportFile
    setPendingImportFile(null)
    if (!file) return
    try {
      const value: unknown = JSON.parse(await file.text())
      setPendingBackup({ name: file.name, value })
      setBackupPassphrase('')
      setBackupMessage('Enter the passphrase used when this backup was created. The backup will be checked before any data is replaced.')
    } catch { setBackupMessage('That file is not a readable Budgetwise backup.') }
  }
  const restoreBackup = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!pendingBackup || !backupPassphrase) return
    const secret = backupPassphrase
    setBackupPassphrase('')
    setBackupBusy(true)
    try { await onRestoreBackup(pendingBackup.value, secret); setPendingBackup(null) }
    catch { setBackupMessage('Could not verify this backup. Nothing on this device was replaced. Check the file and its passphrase.') }
    finally { setBackupBusy(false) }
  }
  const changePassphrase = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (nextPassphrase.length < minimumPassphraseLength) { setMessage(`Use at least ${minimumPassphraseLength} characters.`); return }
    if (nextPassphrase !== confirmation) { setMessage('Those passphrases do not match.'); return }
    const secret = nextPassphrase
    setNextPassphrase('')
    setConfirmation('')
    setBusy(true)
    try { await onChangePassphrase(secret); setMessage('Passphrase changed.') }
    catch { setMessage('Could not change the passphrase.') }
    finally { setBusy(false) }
  }

  return (
    <section className="security-settings panel">
      <div className="security-settings-heading">
        <div>
          <div className="eyebrow">PRIVATE ON THIS DEVICE</div>
          <h3>Vault security</h3>
        </div>
        <button type="button" className="secondary-button" onClick={onLock}>
          <LockIcon size={16} />
          Lock now
        </button>
      </div>
      <p className="security-summary">AES-GCM 256-bit encryption · PBKDF2-SHA-256 at {minimumPbkdf2Iterations.toLocaleString()} iterations · automatically locks after 5 idle minutes.</p>
      <form className="change-passphrase-form" onSubmit={changePassphrase}>
        <div className="eyebrow">CHANGE PASSPHRASE</div>
        <div className="passphrase-fields">
          <label className="form-field">
            <span>New passphrase</span>
            <input type="password" autoComplete="off" minLength={minimumPassphraseLength} required value={nextPassphrase} onChange={(event) => setNextPassphrase(event.target.value)} />
          </label>
          <label className="form-field">
            <span>Confirm new passphrase</span>
            <input type="password" autoComplete="off" minLength={minimumPassphraseLength} required value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
          </label>
          <button className="secondary-button change-passphrase-button" disabled={busy}>{busy ? 'Saving…' : 'Change passphrase'}</button>
        </div>
        {message && <p className="security-message" role="status">{message}</p>}
      </form>
      <div className="backup-settings">
        <div>
          <div className="eyebrow">MOVE YOUR DATA</div>
          <strong>Encrypted backup</strong>
          <span>Export a portable encrypted copy, or restore one from another device.</span>
        </div>
        <div className="backup-buttons">
          <button type="button" className="secondary-button" onClick={() => void exportBackup()}>Export backup</button>
          <button type="button" className="secondary-button" onClick={() => backupInput.current?.click()}>Import backup</button>
          <input ref={backupInput} className="sr-only" type="file" accept="application/json,.json" aria-label="Choose encrypted backup file" onChange={(event) => { chooseBackup(event.target.files?.[0]); event.currentTarget.value = '' }} />
        </div>
        {backupMessage && <p className="security-message backup-message" role="status">{backupMessage}</p>}
      </div>
      {pendingImportFile && (
        <ConfirmDialog
          title="Replace local data with backup?"
          description="Importing this backup will replace all accounts, transactions, budgets, bills, goals and settings on this device after verification."
          confirmLabel="Continue"
          onCancel={() => setPendingImportFile(null)}
          onConfirm={confirmImportFile}
        />
      )}
      {pendingBackup && (
        <ModalDialog labelledBy="backup-restore-title" closeOnBackdrop={!backupBusy} onClose={() => { if (!backupBusy) setPendingBackup(null) }}>
          <form className="backup-restore-body" onSubmit={restoreBackup}>
            <div className="eyebrow">VERIFY BEFORE RESTORE</div>
            <h1 id="backup-restore-title">Restore encrypted backup</h1>
            <p>File: {pendingBackup.name}. Your current data will only be replaced after the passphrase and every encrypted record are verified. You will be locked after restore.</p>
            <label className="form-field">
              <span>Backup passphrase</span>
              <input type="password" autoComplete="off" autoFocus required value={backupPassphrase} onChange={(event) => setBackupPassphrase(event.target.value)} />
            </label>
            <div className="backup-dialog-actions">
              <button className="cancel-button" type="button" disabled={backupBusy} onClick={() => setPendingBackup(null)}>Cancel</button>
              <button className="primary-button" disabled={backupBusy}>{backupBusy ? 'Verifying…' : 'Verify and restore'}</button>
            </div>
          </form>
        </ModalDialog>
      )}
      <div className="wipe-row">
        <div>
          <strong>Wipe all data</strong>
          <span>Erase encrypted records and the vault key from this device.</span>
        </div>
        <button type="button" className="wipe-button" onClick={() => setConfirmWipe(true)}>Wipe all data</button>
      </div>
      {confirmWipe && (
        <ConfirmDialog
          title="Wipe all local data?"
          description="Permanently erase every account, transaction, budget, and encryption key on this device. This cannot be undone."
          confirmLabel="Wipe all data"
          onCancel={() => setConfirmWipe(false)}
          onConfirm={async () => { setConfirmWipe(false); await onWipe() }}
        />
      )}
      <p className="recovery-warning settings-warning">
        <strong>There is no recovery option.</strong> If you forget your passphrase, your encrypted data cannot be recovered.
      </p>
    </section>
  )
}

function AccountSettings({
  account,
  transactions,
  onUpdate,
}: {
  account: AccountRecord
  transactions: TransactionRecord[]
  onUpdate: (id: number, name: AccountName, amount: number) => Promise<void>
}) {
  const [opening, setOpening] = useState(ngweeToInputString(account.openingBalanceNgwee))
  const [saved, setSaved] = useState(false)
  const [balanceError, setBalanceError] = useState('')
  const current = accountBalanceNgwee(account, transactions)
  return (
    <article className="account-setting panel">
      <div className="account-setting-top">
        <div>
          <h3>{account.name}</h3>
          <span>Current balance <strong>{formatNgwee(current)}</strong></span>
        </div>
        <span className="account-initial" aria-hidden="true">{account.name.charAt(0)}</span>
      </div>
      <label className="setting-balance">
        Opening balance (ZMW)
        <input
          inputMode="decimal"
          value={opening}
          onChange={(event) => { setOpening(event.target.value); setSaved(false); setBalanceError('') }}
          aria-label={`${account.name} opening balance`}
        />
      </label>
      {balanceError && <p className="setting-error" role="alert">{balanceError}</p>}
      <button
        type="button"
        className="secondary-button save-opening"
        onClick={async () => {
          const amount = parseMoneyToNgwee(opening)
          if (amount === null) { setBalanceError('Enter a valid amount with up to two decimals.'); return }
          if (account.id === undefined) return
          await onUpdate(account.id, account.name, amount)
          setSaved(true)
        }}
      >
        {saved ? 'Saved' : 'Save opening balance'}
      </button>
    </article>
  )
}

function TransactionForm({
  accounts,
  initial,
  onClose,
  onSave,
}: {
  accounts: AccountRecord[]
  initial: TransactionRecord | null
  onClose: () => void
  onSave: (record: TransactionRecord) => Promise<void>
}) {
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
    if (amountNgwee === null || amountNgwee <= 0 || feeNgwee === null) {
      setFormError('Enter an amount above K 0.00 and a fee with up to two decimals.')
      return
    }
    if (kind === 'transfer' && accountId === toAccountId) {
      setFormError('Choose a different receiving account.')
      return
    }
    const item: TransactionRecord = {
      ...(initial?.id === undefined ? {} : { id: initial.id }),
      amountNgwee,
      feeNgwee,
      kind,
      category: kind === 'transfer' ? 'Transfer' : category,
      accountId: Number(accountId),
      ...(kind === 'transfer' ? { toAccountId: Number(toAccountId) } : {}),
      payee: payee.trim(),
      note: note.trim(),
      occurredAt,
      ...(initial?.externalId ? { externalId: initial.externalId } : {}),
      ...(initial?.reportedBalanceNgwee === undefined ? {} : { reportedBalanceNgwee: initial.reportedBalanceNgwee }),
    }
    setSaving(true)
    try { await onSave(item) }
    catch { setFormError('Could not save this transaction. Your existing data is unchanged.') }
    finally { setSaving(false) }
  }

  return (
    <ModalDialog labelledBy="form-title" variant="sheet" className="transaction-sheet" onClose={onClose}>
      <header className="sheet-header">
        <div>
          <div className="eyebrow">{initial ? 'UPDATE YOUR RECORD' : 'ADD TO YOUR ACTIVITY'}</div>
          <h1 id="form-title">{initial ? 'Edit transaction' : 'New transaction'}</h1>
        </div>
        <button type="button" className="close-sheet" aria-label="Close form" onClick={onClose}>
          <CloseIcon size={18} />
        </button>
      </header>
      <form onSubmit={submit}>
        <div className="kind-tabs" role="group" aria-label="Transaction type">
          {(['expense', 'income', 'transfer'] as const).map((item) => (
            <button
              type="button"
              key={item}
              className={kind === item ? 'selected' : ''}
              aria-pressed={kind === item}
              onClick={() => { setKind(item); setFormError('') }}
            >
              {item[0].toUpperCase() + item.slice(1)}
            </button>
          ))}
        </div>
        <label className="form-field amount-field">
          <span>Amount <small>ZMW</small></span>
          <div className="amount-input-wrap">
            <span>K</span>
            <input required autoFocus inputMode="decimal" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} aria-label="Amount in ZMW" />
          </div>
        </label>
        <div className="form-two-col">
          <label className="form-field">
            <span>{kind === 'transfer' ? 'From account' : 'Account'}</span>
            <select
              required
              value={accountId}
              onChange={(event) => {
                setAccountId(event.target.value)
                if (event.target.value === toAccountId) {
                  setToAccountId(String(accounts.find((item) => String(item.id) !== event.target.value)?.id ?? ''))
                }
              }}
            >
              {accounts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          {kind === 'transfer' ? (
            <label className="form-field">
              <span>To account</span>
              <select required value={toAccountId} onChange={(event) => setToAccountId(event.target.value)}>
                {accounts.filter((item) => String(item.id) !== accountId).map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </label>
          ) : (
            <label className="form-field">
              <span>Category</span>
              <select value={category} onChange={(event) => setCategory(event.target.value)}>
                {categories.map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
          )}
        </div>
        <div className="form-two-col">
          <label className="form-field">
            <span>Fee <small>ZMW</small></span>
            <input inputMode="decimal" placeholder="0.00" value={fee} onChange={(event) => setFee(event.target.value)} aria-label="Fee in ZMW" />
          </label>
          <label className="form-field">
            <span>Date</span>
            <input type="date" required value={occurredAt} onChange={(event) => setOccurredAt(event.target.value)} />
          </label>
        </div>
        <label className="form-field">
          <span>{kind === 'transfer' ? 'Payee / reference' : 'Payee'}</span>
          <input value={payee} onChange={(event) => setPayee(event.target.value)} placeholder={kind === 'transfer' ? 'Optional transfer reference' : 'Who was this with?'} />
        </label>
        <label className="form-field">
          <span>Note <small>Optional</small></span>
          <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Add a little context" />
        </label>
        {formError && <p className="form-error" role="alert">{formError}</p>}
        <div className="sheet-actions">
          <button className="cancel-button" type="button" onClick={onClose}>Cancel</button>
          <button className="primary-button submit-button" disabled={saving}>{saving ? 'Saving…' : initial ? 'Save changes' : `Save ${kind}`}</button>
        </div>
      </form>
    </ModalDialog>
  )
}

function BreakdownRow({ label, value }: { label: string; value: number }) {
  return <div className="breakdown-row"><span>{label}</span><strong>{formatNgwee(value)}</strong></div>
}

function PlanningPage({
  accounts,
  budgets,
  bills,
  goals,
  planning,
  transactions,
  onRefresh,
}: {
  accounts: AccountRecord[]
  budgets: BudgetRecord[]
  bills: RecurringBillRecord[]
  goals: SavingsGoalRecord[]
  planning: PlanningSettingsRecord
  transactions: TransactionRecord[]
  onRefresh: () => Promise<void>
}) {
  const [month, setMonth] = useState(localToday().slice(0, 7))
  const [category, setCategory] = useState(categories[0])
  const [budgetAmount, setBudgetAmount] = useState('')
  const [editingBudget, setEditingBudget] = useState<BudgetRecord | null>(null)
  const [nextIncomeDate, setNextIncomeDate] = useState(planning.nextIncomeDate)
  const [billName, setBillName] = useState('')
  const [billAmount, setBillAmount] = useState('')
  const [billDueDate, setBillDueDate] = useState(localToday())
  const [billFrequency, setBillFrequency] = useState<RecurringBillRecord['frequency']>('monthly')
  const [billAccountId, setBillAccountId] = useState(String(accounts[0]?.id ?? ''))
  const [goalName, setGoalName] = useState('')
  const [goalTarget, setGoalTarget] = useState('')
  const [goalSaved, setGoalSaved] = useState('')
  const [goalSetAside, setGoalSetAside] = useState('')
  const [notice, setNotice] = useState('')
  const [pendingConfirm, setPendingConfirm] = useState<{ title: string; description: string; action: () => Promise<void> } | null>(null)

  const monthBudgets = budgets.filter((item) => item.month === month)
  const usedByCategory = (name: string) =>
    transactions
      .filter((item) => item.kind === 'expense' && item.category === name && item.occurredAt.startsWith(month))
      .reduce((sum, item) => sum + item.amountNgwee + item.feeNgwee, 0)

  const saveBudget = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const limitNgwee = parseMoneyToNgwee(budgetAmount)
    if (limitNgwee === null || limitNgwee <= 0) { setNotice('Enter a budget amount above K 0.00.'); return }
    const record: BudgetRecord = { ...(editingBudget?.id === undefined ? {} : { id: editingBudget.id }), name: category, category, month, limitNgwee }
    try {
      if (editingBudget?.id !== undefined) await repository.updateBudget(editingBudget.id, record)
      else await repository.addBudget(record)
      setBudgetAmount(''); setEditingBudget(null); setNotice('Budget saved.'); await onRefresh()
    } catch { setNotice('Could not save this budget.') }
  }
  const saveBill = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const amountNgwee = parseMoneyToNgwee(billAmount)
    if (!billName.trim() || amountNgwee === null || amountNgwee <= 0 || !billDueDate || !billAccountId) {
      setNotice('Enter the bill name, amount, due date and account.')
      return
    }
    try {
      await repository.addRecurringBill({ name: billName.trim(), amountNgwee, dueDate: billDueDate, frequency: billFrequency, accountId: Number(billAccountId), paid: false })
      setBillName(''); setBillAmount(''); setNotice('Recurring bill saved.'); await onRefresh()
    } catch { setNotice('Could not save this bill.') }
  }
  const saveGoal = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const targetNgwee = parseMoneyToNgwee(goalTarget)
    const savedNgwee = parseMoneyToNgwee(goalSaved || '0')
    const setAsideNgwee = parseMoneyToNgwee(goalSetAside || '0')
    if (!goalName.trim() || targetNgwee === null || targetNgwee <= 0 || savedNgwee === null || setAsideNgwee === null) {
      setNotice('Enter a goal name and valid amounts.')
      return
    }
    try {
      await repository.addSavingsGoal({ name: goalName.trim(), targetNgwee, savedNgwee, setAsideNgwee })
      setGoalName(''); setGoalTarget(''); setGoalSaved(''); setGoalSetAside(''); setNotice('Savings goal saved.'); await onRefresh()
    } catch { setNotice('Could not save this goal.') }
  }
  const accountName = (id: number) => accounts.find((item) => item.id === id)?.name ?? 'Account'

  return (
    <section className="planning-page">
      <section className="panel planning-section income-plan">
        <div className="planning-heading">
          <div>
            <div className="eyebrow">PLAN AHEAD</div>
            <h2>Next income date</h2>
            <p>Used to divide the available money into a daily amount.</p>
          </div>
        </div>
        <form className="inline-plan-form" onSubmit={async (event) => {
          event.preventDefault()
          try { await repository.savePlanningSettings(nextIncomeDate); setNotice('Next income date saved.'); await onRefresh() }
          catch { setNotice('Could not save the income date.') }
        }}>
          <label className="form-field">
            <span>Expected date</span>
            <input type="date" value={nextIncomeDate} onChange={(event) => setNextIncomeDate(event.target.value)} />
          </label>
          <button className="primary-button">Save date</button>
        </form>
      </section>

      <section className="panel planning-section">
        <div className="planning-heading">
          <div>
            <div className="eyebrow">SPENDING LIMITS</div>
            <h2>Monthly category budgets</h2>
            <p>Track recorded expenses and fees against a category limit.</p>
          </div>
          <label className="filter-field planning-month">
            <span className="sr-only">Budget month</span>
            <input type="month" value={month} onChange={(event) => setMonth(event.target.value)} />
          </label>
        </div>
        <form className="planning-form budget-form" onSubmit={saveBudget}>
          <label className="form-field">
            <span>Category</span>
            <select value={category} onChange={(event) => setCategory(event.target.value)}>
              {categories.filter((item) => item !== 'Income').map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          <label className="form-field">
            <span>Monthly limit (ZMW)</span>
            <input inputMode="decimal" placeholder="0.00" value={budgetAmount} onChange={(event) => setBudgetAmount(event.target.value)} />
          </label>
          <button className="primary-button">{editingBudget ? 'Update budget' : 'Add budget'}</button>
          {editingBudget && (
            <button type="button" className="secondary-button" onClick={() => { setEditingBudget(null); setBudgetAmount('') }}>Cancel edit</button>
          )}
        </form>
        <div className="plan-list">
          {monthBudgets.map((item) => {
            const used = usedByCategory(item.category)
            const percent = item.limitNgwee > 0 ? Math.min(100, Math.round((used * 100) / item.limitNgwee)) : 0
            const remaining = item.limitNgwee - used
            return (
              <article className="plan-list-row" key={item.id}>
                <div className="plan-list-main">
                  <strong>{item.category}</strong>
                  <span>
                    {formatNgwee(used)} of {formatNgwee(item.limitNgwee)} used
                    {remaining < 0 ? ` · Over by ${formatNgwee(-remaining)}` : ''}
                  </span>
                  <svg className="budget-progress" viewBox="0 0 100 7" preserveAspectRatio="none" role="img" aria-label={`${percent}% of ${item.category} budget used`}>
                    <rect className="svg-track" x="0" y="0" width="100" height="7" />
                    <rect className={budgetBarClass(used, item.limitNgwee)} x="0" y="0" width={percent} height="7" />
                  </svg>
                </div>
                <div className="plan-row-buttons">
                  <button type="button" className="row-action" onClick={() => { setEditingBudget(item); setCategory(item.category); setBudgetAmount(ngweeToInputString(item.limitNgwee)) }}>Edit</button>
                  <button type="button" className="row-action delete-action" onClick={() => {
                    if (item.id === undefined) return
                    const id = item.id
                    setPendingConfirm({
                      title: `Delete ${item.category} budget?`,
                      description: `Remove the ${month} budget limit of ${formatNgwee(item.limitNgwee)}?`,
                      action: async () => { await repository.deleteBudget(id); await onRefresh() },
                    })
                  }}>Delete</button>
                </div>
              </article>
            )
          })}
          {!monthBudgets.length && <p className="plan-empty">No budgets for this month yet.</p>}
        </div>
      </section>

      <section className="panel planning-section">
        <div className="planning-heading">
          <div>
            <div className="eyebrow">UPCOMING PAYMENTS</div>
            <h2>Recurring bills</h2>
            <p>Unpaid bills due before next income are reserved automatically.</p>
          </div>
        </div>
        <form className="planning-form bill-form" onSubmit={saveBill}>
          <label className="form-field"><span>Bill name</span><input value={billName} onChange={(event) => setBillName(event.target.value)} placeholder="Rent, electricity…" /></label>
          <label className="form-field"><span>Amount (ZMW)</span><input inputMode="decimal" placeholder="0.00" value={billAmount} onChange={(event) => setBillAmount(event.target.value)} /></label>
          <label className="form-field"><span>Due date</span><input type="date" value={billDueDate} onChange={(event) => setBillDueDate(event.target.value)} /></label>
          <label className="form-field">
            <span>Repeats</span>
            <select value={billFrequency} onChange={(event) => setBillFrequency(event.target.value as RecurringBillRecord['frequency'])}>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
          </label>
          <label className="form-field">
            <span>Pay from</span>
            <select value={billAccountId} onChange={(event) => setBillAccountId(event.target.value)}>
              {accounts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <button className="primary-button">Add bill</button>
        </form>
        <div className="plan-list">
          {bills.map((item) => (
            <article className="plan-list-row" key={item.id}>
              <label className="bill-paid">
                <input type="checkbox" checked={item.paid} onChange={async () => { if (item.id !== undefined) { await repository.updateRecurringBill(item.id, { ...item, paid: !item.paid }); await onRefresh() } }} />
                <span>{item.paid ? 'Paid' : 'Unpaid'}</span>
              </label>
              <div className="plan-list-main">
                <strong>{item.name}</strong>
                <span>{formatNgwee(item.amountNgwee)} · due {item.dueDate} · {item.frequency} · {accountName(item.accountId)}</span>
              </div>
              <button type="button" className="row-action delete-action" onClick={() => {
                if (item.id === undefined) return
                const id = item.id
                setPendingConfirm({
                  title: `Delete ${item.name}?`,
                  description: `Remove this recurring bill (${formatNgwee(item.amountNgwee)}) from your plan?`,
                  action: async () => { await repository.deleteRecurringBill(id); await onRefresh() },
                })
              }}>Delete</button>
            </article>
          ))}
          {!bills.length && <p className="plan-empty">Add bills you expect to pay regularly.</p>}
        </div>
      </section>

      <section className="panel planning-section">
        <div className="planning-heading">
          <div>
            <div className="eyebrow">SAVING WITH PURPOSE</div>
            <h2>Savings goals</h2>
            <p>Set aside an amount for this period to reserve it in your daily plan.</p>
          </div>
        </div>
        <form className="planning-form goal-form" onSubmit={saveGoal}>
          <label className="form-field"><span>Goal name</span><input value={goalName} onChange={(event) => setGoalName(event.target.value)} placeholder="Emergency fund…" /></label>
          <label className="form-field"><span>Target (ZMW)</span><input inputMode="decimal" placeholder="0.00" value={goalTarget} onChange={(event) => setGoalTarget(event.target.value)} /></label>
          <label className="form-field"><span>Saved so far (ZMW)</span><input inputMode="decimal" placeholder="0.00" value={goalSaved} onChange={(event) => setGoalSaved(event.target.value)} /></label>
          <label className="form-field"><span>Set aside this period (ZMW)</span><input inputMode="decimal" placeholder="0.00" value={goalSetAside} onChange={(event) => setGoalSetAside(event.target.value)} /></label>
          <button className="primary-button">Add goal</button>
        </form>
        <div className="plan-list">
          {goals.map((item) => (
            <article className="plan-list-row" key={item.id}>
              <div className="plan-list-main">
                <strong>{item.name}</strong>
                <span>{formatNgwee(item.savedNgwee)} saved of {formatNgwee(item.targetNgwee)} · {formatNgwee(item.setAsideNgwee)} set aside this period</span>
              </div>
              <button type="button" className="row-action delete-action" onClick={() => {
                if (item.id === undefined) return
                const id = item.id
                setPendingConfirm({
                  title: `Delete ${item.name}?`,
                  description: `Remove this savings goal (${formatNgwee(item.targetNgwee)} target)?`,
                  action: async () => { await repository.deleteSavingsGoal(id); await onRefresh() },
                })
              }}>Delete</button>
            </article>
          ))}
          {!goals.length && <p className="plan-empty">Add a goal and choose how much to reserve this period.</p>}
        </div>
      </section>
      {notice && <p className="plan-notice" role="status">{notice}</p>}
      {pendingConfirm && (
        <ConfirmDialog
          title={pendingConfirm.title}
          description={pendingConfirm.description}
          confirmLabel="Delete"
          onCancel={() => setPendingConfirm(null)}
          onConfirm={async () => {
            const run = pendingConfirm.action
            setPendingConfirm(null)
            await run()
          }}
        />
      )}
    </section>
  )
}

export default App
