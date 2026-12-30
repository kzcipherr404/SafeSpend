import { describe, expect, it } from 'vitest'
import { parseSmsBatch, parseSmsMessage } from './smsParser'

const samples: Array<{ label: string; message: string; expected: { kind: string; amountNgwee?: number; feeNgwee?: number; payee?: string; balance?: number; id?: string; date?: string } }> = [
  { label: 'MTN Yello mobile payment with bundle message', message: "Y'ello. Payment of ZMW 10.00 to Mobile Money successful at 2026-12-30 02:49:11.Message:- Y'ello! You have successfully subscribed to K10: 7GB 24hrs valid until 2026-12-31 02:49:11.646.Dial 5601 to activate Callertunes.. Your new balance: 18.14 ZMW.Financial Transaction ID: 11550134573. Enjoy quicker & easier transactions on the MoMo app.", expected: { kind: 'expense', amountNgwee: 1_000, payee: 'Mobile Money', balance: 1_814, id: '11550134573', date: '2026-12-30T02:49:11' } },
  { label: 'MTN transfer to named recipient', message: 'You have transferred 20.00 ZMW to BELINDA MWACHILENGA (260769075561) from your mobile money account 71840983 at 2026-12-24 05:35:55. Your new balance: 247.46 ZMW. Message from sender: yango. Message to receiver: yango. Financial Transaction ID: 11488239235', expected: { kind: 'expense', amountNgwee: 2_000, payee: 'BELINDA MWACHILENGA', balance: 24_746, id: '11488239235', date: '2026-12-24T05:35:55' } },
  { label: 'MTN payment with explicit Transport detail', message: "Y'ello. Payment of ZMW 100.00 to AIRTEL NFS successful at 2026-12-24 06:57:26.Message:- Allan mwachilenga,Transport. Your new balance: 144.64 ZMW.Financial Transaction ID: 11488535332. Enjoy quicker & easier transactions on the MoMo app.", expected: { kind: 'expense', amountNgwee: 10_000, payee: 'AIRTEL NFS', balance: 14_464, id: '11488535332', date: '2026-12-24T06:57:26' } },
  { label: 'MTN withdrawal to cash', message: 'You have withdrawn 200.00 ZMW from your mobile money account at on 2026-12-16 10:48:08. Your new balance:1289.05 ZMW. Financial Transaction Id: 11412470994', expected: { kind: 'transfer', amountNgwee: 20_000, payee: 'Cash withdrawal', balance: 128_905, id: '11412470994', date: '2026-12-16T10:48:08' } },
  { label: 'MTN second withdrawal', message: 'You have withdrawn 420.00 ZMW from your mobile money account at on 2026-12-16 11:38:54. Your new balance:859.05 ZMW. Financial Transaction Id: 11412947084', expected: { kind: 'transfer', amountNgwee: 42_000, balance: 85_905, id: '11412947084', date: '2026-12-16T11:38:54' } },
  { label: 'MTN third withdrawal', message: 'You have withdrawn 195.00 ZMW from your mobile money account at on 2026-12-16 12:12:10. Your new balance:659.05 ZMW. Financial Transaction Id: 11413262918', expected: { kind: 'transfer', amountNgwee: 19_500, balance: 65_905, id: '11413262918', date: '2026-12-16T12:12:10' } },
  { label: 'MTN data bundle payment', message: 'Yello, Payment of ZMW 10.00 to Mobile Money Data Bundle successful at 2026-12-17 09:41:56. Message -: CBP. Your new balance:649.05 ZMW.', expected: { kind: 'expense', amountNgwee: 1_000, payee: 'Mobile Money Data Bundle', balance: 64_905, date: '2026-12-17T09:41:56' } },
  { label: 'Airtel till payment with balance and TID', message: 'Payment of ZMW 10.00 Till Number SOCHESCARE AIRTEL NETWORKS SELF CARE SOCHE. Airtel Money bal is ZMW 1.85. TID : MP261116.0127.F81904.', expected: { kind: 'expense', amountNgwee: 1_000, payee: 'SOCHESCARE AIRTEL NETWORKS SELF CARE SOCHE', balance: 185, id: 'MP261116.0127.F81904' } },
  { label: 'Airtel received K200 with reason', message: 'You have received K200 from KONDWANI ZULU. Txn. ID: CI261202.1406.E58719. Reason: savings.', expected: { kind: 'income', amountNgwee: 20_000, payee: 'KONDWANI ZULU', id: 'CI261202.1406.E58719' } },
  { label: 'Airtel paired Money received notification', message: 'Money received ZMW 200.00 from 0245971 NFS SETTLEMENT ACCOUNT. Dial *115# to check balance. Deposits are free. TID: CI261202.1406.E58719', expected: { kind: 'income', amountNgwee: 20_000, payee: '0245971 NFS SETTLEMENT ACCOUNT', id: 'CI261202.1406.E58719' } },
  { label: 'Airtel payment with no message date', message: 'Payment of ZMW 200.00 Till Number SOCHESCARE AIRTEL NETWORKS SELF CARE SOCHE. Airtel Money bal is ZMW 1.85. TID : MP261202.1407.M56354.', expected: { kind: 'expense', amountNgwee: 20_000, balance: 185, id: 'MP261202.1407.M56354' } },
  { label: 'MTN dated K10 bundle payment', message: "Y'ello. Payment of ZMW 10.00 to Mobile Money successful at 2026-12-25 09:55:35.Message:- Y'ello! You have successfully subscribed to K10: 7GB 24hrs valid until 2026-12-26 09:55:35.187.Dial 5601 to activate Callertunes.. Your new balance: 124.64 ZMW.Financial Transaction ID: 11501879725.", expected: { kind: 'expense', amountNgwee: 1_000, balance: 12_464, id: '11501879725', date: '2026-12-25T09:55:35' } },
  { label: 'MTN dated K5 bundle payment', message: "Y'ello. Payment of ZMW 5.00 to Mobile Money successful at 2026-12-25 14:09:16.Message:- Y'ello! You have successfully subscribed to K5: 11Min + 12MB + 100SMS valid until 2027-01-05 19:19:38.0.Dial 5601 to activate Callertunes.. Your new balance: 119.64 ZMW.Financial Transaction ID: 11504575068.", expected: { kind: 'expense', amountNgwee: 500, balance: 11_964, id: '11504575068', date: '2026-12-25T14:09:16' } },
  { label: 'Airtel received ZMW410 payment', message: 'You have received ZMW 410.00 from 976772287 kalima phiri. Dial *115# to check your new Bal. TID: PP261012.1412.C70684.', expected: { kind: 'income', amountNgwee: 41_000, payee: '976772287 kalima phiri', id: 'PP261012.1412.C70684' } },
  { label: 'Airtel paid transaction with charge, balance and date', message: 'PAID ZMW 120.00 to GLOBAL PAY COLLECTIONS Charge ZMW 0.00, TID XX261021.2211.G85732. Bal ZMW 0.82 Date: 21-October-2026 22:11. https://bit.ly/3ZgpiNw', expected: { kind: 'expense', amountNgwee: 12_000, feeNgwee: 0, payee: 'GLOBAL PAY COLLECTIONS', balance: 82, id: 'XX261021.2211.G85732', date: '2026-10-21T22:11:00' } },
  { label: 'Airtel reversal notice', message: 'SUCCESS. ZMW 120.00 has been reversed into your account. BAL ZMW 120.82. TXN ID:XX261021.2211.G85732', expected: { kind: 'income', amountNgwee: 12_000, balance: 12_082, id: 'XX261021.2211.G85732' } },
  { label: 'Airtel second paid transaction', message: 'PAID ZMW 120.00 to GLOBAL PAY COLLECTIONS Charge ZMW 0.00, TID XX261021.2213.I81064. Bal ZMW 0.82 Date: 21-October-2026 22:13. https://bit.ly/3ZgpiNw', expected: { kind: 'expense', amountNgwee: 12_000, payee: 'GLOBAL PAY COLLECTIONS', balance: 82, id: 'XX261021.2213.I81064', date: '2026-10-21T22:13:00' } },
]

describe('SMS parsers for supplied samples', () => {
  it.each(samples)('extracts the known fields from $label', ({ message, expected }) => {
    const result = parseSmsMessage(message)
    expect(result.recognized).toBe(true)
    if (!result.recognized) return
    expect(result.kind).toBe(expected.kind)
    if (expected.amountNgwee !== undefined) expect(result.amountNgwee).toBe(expected.amountNgwee)
    if (expected.feeNgwee !== undefined) expect(result.feeNgwee).toBe(expected.feeNgwee)
    if (expected.payee !== undefined) expect(result.payee).toBe(expected.payee)
    if (expected.balance !== undefined) expect(result.reportedBalanceNgwee).toBe(expected.balance)
    if (expected.id !== undefined) expect(result.externalId).toBe(expected.id)
    if (expected.date !== undefined) expect(result.occurredAt).toBe(expected.date)
  })

  it('leaves unrelated email and malformed or incomplete messages unrecognised', () => {
    expect(parseSmsMessage('Hello, your application was unsuccessful. Kind regards.').recognized).toBe(false)
    expect(parseSmsMessage('You have withdrawn 200 ZMW from your mobile money account at on 2026-12-16.').recognized).toBe(false)
    expect(parseSmsMessage('Payment of ZMW ten Till Number unknown Airtel Money bal is ZMW one. TID: bad').recognized).toBe(false)
  })

  it('does not invent an absent fee or date', () => {
    const result = parseSmsMessage('Payment of ZMW 10.00 Till Number SOCHESCARE AIRTEL NETWORKS SELF CARE SOCHE. Airtel Money bal is ZMW 1.85. TID : MP261116.0127.F81904.')
    expect(result.recognized).toBe(true)
    if (result.recognized) {
      expect(result.feeNgwee).toBeUndefined()
      expect(result.occurredAt).toBeUndefined()
    }
  })

  it('accepts several messages separated by blank lines', () => {
    const results = parseSmsBatch(`${samples[0].message}\n\n${samples[7].message}`)
    expect(results).toHaveLength(2)
    expect(results.every((result) => result.recognized)).toBe(true)
  })
})
