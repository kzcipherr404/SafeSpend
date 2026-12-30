import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import App from './App'

vi.mock('./data/repository', () => ({
  repository: {
    initialize: async () => undefined,
    listAccounts: async () => [
      { id: 1, name: 'Airtel Money', openingBalanceNgwee: 0 },
      { id: 2, name: 'MTN MoMo', openingBalanceNgwee: 0 },
      { id: 3, name: 'Zamtel', openingBalanceNgwee: 0 },
      { id: 4, name: 'Cash', openingBalanceNgwee: 0 },
      { id: 5, name: 'Bank', openingBalanceNgwee: 0 },
    ],
    listTransactions: async () => [],
  },
}))

describe('Budget Tracker shell', () => {
  it('loads the five local accounts and ZMW overview', async () => {
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Home' })).toBeInTheDocument()
    expect(screen.getByText('Across 5 accounts')).toBeInTheDocument()
    expect(screen.getByText('Airtel Money')).toBeInTheDocument()
  })

  it('opens the quick add form from the main navigation', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.click((await screen.findAllByRole('button', { name: /Add transaction/ }))[0])
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Expense' })).toHaveClass('selected')
  })
})
