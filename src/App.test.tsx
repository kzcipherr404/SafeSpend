import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import type { BudgetRecord, TransactionRecord } from './data/database'

const today = (() => {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
})()
const currentMonth = today.slice(0, 7)

let mockBudgets: BudgetRecord[] = []
let mockTransactions: TransactionRecord[] = []
const deleteTransactionMock = vi.fn(async (_id: number) => undefined)

vi.mock('./data/repository', () => ({
  repository: {
    initialize: async () => ({ hasVault: false, hasLegacyData: false }),
    setupVault: async () => undefined,
    unlock: async () => undefined,
    lock: () => undefined,
    changePassphrase: async () => undefined,
    wipeAllData: async () => undefined,
    listAccounts: async () => [
      { id: 1, name: 'Airtel Money', openingBalanceNgwee: 0 },
      { id: 2, name: 'MTN MoMo', openingBalanceNgwee: 0 },
      { id: 3, name: 'Zamtel', openingBalanceNgwee: 0 },
      { id: 4, name: 'Cash', openingBalanceNgwee: 0 },
      { id: 5, name: 'Bank', openingBalanceNgwee: 0 },
    ],
    listTransactions: async () => mockTransactions,
    listBudgets: async () => mockBudgets,
    listRecurringBills: async () => [],
    listSavingsGoals: async () => [],
    getPlanningSettings: async () => ({ id: 1, nextIncomeDate: '' }),
    deleteTransaction: (id: number) => deleteTransactionMock(id),
  },
}))

beforeEach(() => {
  mockBudgets = []
  mockTransactions = []
  deleteTransactionMock.mockClear()
})

afterEach(() => cleanup())

async function createVault(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole('heading', { name: 'Create your private vault' })
  await user.type(screen.getByLabelText(/^Passphrase$/), 'private passphrase')
  await user.type(screen.getByLabelText(/^Confirm passphrase$/), 'private passphrase')
  await user.click(screen.getByRole('button', { name: 'Create vault' }))
  await screen.findByRole('heading', { name: 'Home' })
}

describe('Budgetwise shell', () => {
  it('loads the five local accounts and ZMW overview', async () => {
    const user = userEvent.setup()
    render(<App />)
    await createVault(user)
    expect(screen.getByText('Across 5 accounts')).toBeInTheDocument()
    expect(screen.getByText('Airtel Money')).toBeInTheDocument()
  })

  it('opens the quick add form and dismisses it with Escape', async () => {
    const user = userEvent.setup()
    render(<App />)
    await createVault(user)
    await user.click((await screen.findAllByRole('button', { name: /Add transaction/ }))[0])
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Expense' })).toHaveClass('selected')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('renders live monthly budgets with overspent status on Home', async () => {
    mockBudgets = [{ id: 1, name: 'Food & groceries', category: 'Food & groceries', month: currentMonth, limitNgwee: 10_000 }]
    mockTransactions = [{ id: 1, kind: 'expense', amountNgwee: 12_500, feeNgwee: 0, category: 'Food & groceries', accountId: 1, payee: 'Shoprite', note: '', occurredAt: today }]
    const user = userEvent.setup()
    render(<App />)
    await createVault(user)
    expect(screen.getByText('Over by K 25.00')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: '100% of Food & groceries budget used' })).toBeInTheDocument()
  })

  it('uses the styled confirmation dialog before deleting a transaction', async () => {
    mockTransactions = [{ id: 7, kind: 'expense', amountNgwee: 5_000, feeNgwee: 0, category: 'Transport', accountId: 1, payee: 'Bus', note: '', occurredAt: today }]
    const user = userEvent.setup()
    render(<App />)
    await createVault(user)
    await user.click(screen.getAllByRole('button', { name: 'Transactions' })[0])
    await user.click(screen.getByRole('button', { name: 'Delete Bus' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Delete transaction?' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(deleteTransactionMock).not.toHaveBeenCalled()
  })

  it('lets the user switch between saved light and dark appearance', async () => {
    const user = userEvent.setup()
    render(<App />)
    await createVault(user)
    await user.click(screen.getAllByRole('button', { name: 'Settings' })[0])
    expect(screen.getByRole('heading', { name: 'Appearance' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Dark' }))
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    expect(window.localStorage.getItem('budgetwise-theme')).toBe('dark')
    await user.click(screen.getByRole('button', { name: 'Light' }))
    expect(document.documentElement).toHaveAttribute('data-theme', 'light')
    expect(window.localStorage.getItem('budgetwise-theme')).toBe('light')
  })
})
