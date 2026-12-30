import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App'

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
    listTransactions: async () => [],
    listBudgets: async () => [],
    listRecurringBills: async () => [],
    listSavingsGoals: async () => [],
    getPlanningSettings: async () => ({ id: 1, nextIncomeDate: '' }),
  },
}))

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

  it('opens the quick add form from the main navigation', async () => {
    const user = userEvent.setup()
    render(<App />)
    await createVault(user)
    await user.click((await screen.findAllByRole('button', { name: /Add transaction/ }))[0])
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Expense' })).toHaveClass('selected')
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
