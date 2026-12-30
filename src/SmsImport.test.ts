import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { makeRows } from './SmsImport'
import { SmsImport } from './SmsImport'
import type { AccountRecord, TransactionRecord } from './data/database'
import { parseSmsBatch, parseSmsMessage } from './data/smsParser'

const accounts: AccountRecord[] = [
  { id: 1, name: 'Airtel Money', openingBalanceNgwee: 0 },
  { id: 2, name: 'MTN MoMo', openingBalanceNgwee: 0 },
  { id: 3, name: 'Zamtel', openingBalanceNgwee: 0 },
  { id: 4, name: 'Cash', openingBalanceNgwee: 0 },
  { id: 5, name: 'Bank', openingBalanceNgwee: 0 },
]

afterEach(() => cleanup())

describe('SMS import review', () => {
  it('marks a repeated transaction ID and matching type and amount as a duplicate', () => {
    const messages = parseSmsBatch([
      'You have received K200 from KONDWANI ZULU. Txn. ID: CI261202.1406.E58719. Reason: savings.',
      'Money received ZMW 200.00 from 0245971 NFS SETTLEMENT ACCOUNT. Dial *115# to check balance. Deposits are free. TID: CI261202.1406.E58719',
    ].join('\n\n'))
    const rows = makeRows(messages, accounts, [])
    expect(rows[0].duplicate).toBe(false)
    expect(rows[1].duplicate).toBe(true)
  })

  it('flags a statement balance that differs from the previous balance, amount, and stated fee', () => {
    const previous: TransactionRecord = { id: 1, amountNgwee: 0, feeNgwee: 0, kind: 'income', category: 'Other', accountId: 1, payee: '', note: '', occurredAt: '2026-10-20T10:00:00', reportedBalanceNgwee: 15_000 }
    const parsed = parseSmsMessage('PAID ZMW 120.00 to GLOBAL PAY COLLECTIONS Charge ZMW 0.00, TID XX261021.2211.G85732. Bal ZMW 0.82 Date: 21-October-2026 22:11. https://bit.ly/3ZgpiNw')
    const rows = makeRows([parsed], accounts, [previous])
    expect(rows[0].checkExpected).toBe(3_000)
    expect(rows[0].reportedBalanceNgwee).toBe(82)
  })

  it('includes MTN MoMo in the To account menu when MTN MoMo is the source', async () => {
    const user = userEvent.setup()
    render(createElement(SmsImport, { accounts, transactions: [], onCancel: () => undefined, onSave: async () => undefined, onManual: () => undefined }))
    await user.type(screen.getByLabelText(/Paste one or more messages/), 'You have withdrawn 200.00 ZMW from your mobile money account at on 2026-12-16 10:48:08. Your new balance:1289.05 ZMW. Financial Transaction Id: 11412470994')
    await user.click(screen.getByRole('button', { name: 'Review messages' }))
    const destination = screen.getByLabelText('To account')
    expect(Array.from((destination as HTMLSelectElement).options).map((option) => option.textContent)).toContain('MTN MoMo')
  })
})
