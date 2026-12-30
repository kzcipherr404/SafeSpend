import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import App from './App'

describe('Budget Tracker shell', () => {
  it('shows the home dashboard and ZMW summary', () => {
    render(<App />)
    expect(screen.getByRole('heading', { name: 'Home' })).toBeInTheDocument()
    expect(screen.getByText('TOTAL BALANCE')).toBeInTheDocument()
    expect(screen.getAllByText('K 0.00').length).toBeGreaterThan(0)
  })

  it('navigates between the main sections', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getAllByRole('button', { name: /Budgets/ })[0])
    expect(screen.getByRole('heading', { name: 'Budgets' })).toBeInTheDocument()
    expect(screen.getByText('Make a plan for your kwacha')).toBeInTheDocument()
  })
})
