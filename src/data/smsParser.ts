import type { AccountName, TransactionKind } from './database'
import { parseMoneyToNgwee } from './money'

export interface ParsedSms {
  raw: string
  recognized: true
  provider: 'AirtelMoney' | 'MTN MoMo'
  kind: TransactionKind
  amountNgwee: number
  feeNgwee?: number
  payee: string
  category: string
  note: string
  accountName: AccountName
  toCash: boolean
  externalId?: string
  occurredAt?: string
  reportedBalanceNgwee?: number
}

export interface ManualSms {
  raw: string
  recognized: false
}

export type SmsParseResult = ParsedSms | ManualSms

function amount(value: string): number | null {
  return parseMoneyToNgwee(value)
}

function transactionId(value: string): string {
  return value.replace(/\.$/, '')
}

function payeeText(value: string): string {
  return value.trim().replace(/\.$/, '')
}

function dateTime(date: string, time: string): string {
  return `${date}T${time}`
}

function airtelDate(day: string, monthName: string, year: string, time: string): string | undefined {
  const months: Record<string, string> = {
    january: '01', february: '02', march: '03', april: '04', may: '05', june: '06',
    july: '07', august: '08', september: '09', october: '10', november: '11', december: '12',
  }
  const month = months[monthName.toLowerCase()]
  return month ? `${year}-${month}-${day.padStart(2, '0')}T${time}:00` : undefined
}

function airtel(raw: string, text: string): ParsedSms | null {
  let match = /^Payment of ZMW ([\d,]+(?:\.\d{1,2})?) Till Number (.+?) Airtel Money bal is ZMW ([\d,]+(?:\.\d{1,2})?)\. TID\s*:\s*([A-Z0-9.]+)\.?$/i.exec(text)
  if (match) {
    const amountNgwee = amount(match[1])
    const reportedBalanceNgwee = amount(match[3])
    if (amountNgwee === null || reportedBalanceNgwee === null) return null
    return { raw, recognized: true, provider: 'AirtelMoney', kind: 'expense', amountNgwee, payee: payeeText(match[2]), category: 'Other', note: '', accountName: 'Airtel Money', toCash: false, reportedBalanceNgwee, externalId: transactionId(match[4]) }
  }

  match = /^You have received K([\d,]+(?:\.\d{1,2})?) from (.+?)\. Txn\. ID:\s*([A-Z0-9.]+)\. Reason:\s*(.+?)\.?$/i.exec(text)
  if (match) {
    const amountNgwee = amount(match[1])
    if (amountNgwee === null) return null
    return { raw, recognized: true, provider: 'AirtelMoney', kind: 'income', amountNgwee, payee: payeeText(match[2]), category: 'Other', note: `Reason: ${match[4].trim()}`, accountName: 'Airtel Money', toCash: false, externalId: transactionId(match[3]) }
  }

  match = /^You have received K([\d,]+(?:\.\d{1,2})?) from (.+?)\. Txn\. ID:\s*([A-Z0-9.]+)\.?$/i.exec(text)
  if (match) {
    const amountNgwee = amount(match[1])
    if (amountNgwee === null) return null
    return { raw, recognized: true, provider: 'AirtelMoney', kind: 'income', amountNgwee, payee: payeeText(match[2]), category: 'Other', note: '', accountName: 'Airtel Money', toCash: false, externalId: transactionId(match[3]) }
  }

  match = /^You have received ZMW ([\d,]+(?:\.\d{1,2})?) from (.+?)\. Dial \*115# to check your new Bal\. TID:\s*([A-Z0-9.]+)\.?$/i.exec(text)
  if (match) {
    const amountNgwee = amount(match[1])
    if (amountNgwee === null) return null
    return { raw, recognized: true, provider: 'AirtelMoney', kind: 'income', amountNgwee, payee: payeeText(match[2]), category: 'Other', note: '', accountName: 'Airtel Money', toCash: false, externalId: transactionId(match[3]) }
  }

  match = /^Money received ZMW ([\d,]+(?:\.\d{1,2})?) from (.+?)\. Dial \*115# to check balance\. Deposits are free\. TID:\s*([A-Z0-9.]+)\.?$/i.exec(text)
  if (match) {
    const amountNgwee = amount(match[1])
    if (amountNgwee === null) return null
    return { raw, recognized: true, provider: 'AirtelMoney', kind: 'income', amountNgwee, feeNgwee: 0, payee: payeeText(match[2]), category: 'Other', note: '', accountName: 'Airtel Money', toCash: false, externalId: transactionId(match[3]) }
  }

  match = /^PAID ZMW ([\d,]+(?:\.\d{1,2})?) to (.+?) Charge ZMW ([\d,]+(?:\.\d{1,2})?), TID ([A-Z0-9.]+)\. Bal ZMW ([\d,]+(?:\.\d{1,2})+) Date: (\d{1,2})-([A-Za-z]+)-(\d{4}) (\d{2}:\d{2})\.?/i.exec(text)
  if (match) {
    const amountNgwee = amount(match[1])
    const feeNgwee = amount(match[3])
    const reportedBalanceNgwee = amount(match[5])
    const occurredAt = airtelDate(match[6], match[7], match[8], match[9])
    if (amountNgwee === null || feeNgwee === null || reportedBalanceNgwee === null) return null
    return { raw, recognized: true, provider: 'AirtelMoney', kind: 'expense', amountNgwee, feeNgwee, payee: payeeText(match[2]), category: 'Other', note: '', accountName: 'Airtel Money', toCash: false, externalId: transactionId(match[4]), reportedBalanceNgwee, occurredAt }
  }

  match = /^SUCCESS\. ZMW ([\d,]+(?:\.\d{1,2})?) has been reversed into your account\. BAL ZMW ([\d,]+(?:\.\d{1,2})+)\. TXN ID:\s*([A-Z0-9.]+)\.?$/i.exec(text)
  if (match) {
    const amountNgwee = amount(match[1])
    const reportedBalanceNgwee = amount(match[2])
    if (amountNgwee === null || reportedBalanceNgwee === null) return null
    return { raw, recognized: true, provider: 'AirtelMoney', kind: 'income', amountNgwee, payee: 'Reversal', category: 'Other', note: 'Reversed payment', accountName: 'Airtel Money', toCash: false, externalId: transactionId(match[3]), reportedBalanceNgwee }
  }
  return null
}

function mtn(raw: string, text: string): ParsedSms | null {
  let match = /^Y['’]ello\. Payment of ZMW ([\d,]+(?:\.\d{1,2})?) to (.+?) successful at (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})\.Message:\s*-\s*(.+?) Your new balance:\s*([\d,]+(?:\.\d{1,2})?) ZMW\.Financial Transaction ID:\s*(\d+)\./i.exec(text)
  if (match) {
    const amountNgwee = amount(match[1])
    const reportedBalanceNgwee = amount(match[6])
    if (amountNgwee === null || reportedBalanceNgwee === null) return null
    const note = match[5].trim()
    const category = /,\s*Transport\b/i.test(note) ? 'Transport' : 'Other'
    return { raw, recognized: true, provider: 'MTN MoMo', kind: 'expense', amountNgwee, payee: payeeText(match[2]), category, note, accountName: 'MTN MoMo', toCash: false, occurredAt: dateTime(match[3], match[4]), reportedBalanceNgwee, externalId: transactionId(match[7]) }
  }

  match = /^Yello, Payment of ZMW ([\d,]+(?:\.\d{1,2})?) to (.+?) successful at (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})\. Message\s*-:\s*(.+?)\. Your new balance:\s*([\d,]+(?:\.\d{1,2})?) ZMW\.?(?: Financial Transaction ID:\s*(\d+)\.?)?$/i.exec(text)
  if (match) {
    const amountNgwee = amount(match[1])
    const reportedBalanceNgwee = amount(match[6])
    if (amountNgwee === null || reportedBalanceNgwee === null) return null
    return { raw, recognized: true, provider: 'MTN MoMo', kind: 'expense', amountNgwee, payee: payeeText(match[2]), category: 'Other', note: match[5].trim(), accountName: 'MTN MoMo', toCash: false, occurredAt: dateTime(match[3], match[4]), reportedBalanceNgwee, ...(match[7] ? { externalId: transactionId(match[7]) } : {}) }
  }

  match = /^You have transferred ([\d,]+(?:\.\d{1,2})?) ZMW to (.+?) \(\d+\) from your mobile money account \d+ at (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})\. Your new balance:\s*([\d,]+(?:\.\d{1,2})?) ZMW\. Message from sender:\s*(.+?)\. Message to receiver:\s*(.+?)\. Financial Transaction ID:\s*(\d+)$/i.exec(text)
  if (match) {
    const amountNgwee = amount(match[1])
    const reportedBalanceNgwee = amount(match[5])
    if (amountNgwee === null || reportedBalanceNgwee === null) return null
    return { raw, recognized: true, provider: 'MTN MoMo', kind: 'expense', amountNgwee, payee: payeeText(match[2]), category: 'Other', note: `Sender: ${match[6]}; receiver: ${match[7]}`, accountName: 'MTN MoMo', toCash: false, occurredAt: dateTime(match[3], match[4]), reportedBalanceNgwee, externalId: transactionId(match[8]) }
  }

  match = /^You have withdrawn ([\d,]+(?:\.\d{1,2})?) ZMW from your mobile money account at\s*on (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})\. Your new balance:\s*([\d,]+(?:\.\d{1,2})?) ZMW\. Financial Transaction Id:\s*(\d+)\.?$/i.exec(text)
  if (match) {
    const amountNgwee = amount(match[1])
    const reportedBalanceNgwee = amount(match[4])
    if (amountNgwee === null || reportedBalanceNgwee === null) return null
    return { raw, recognized: true, provider: 'MTN MoMo', kind: 'transfer', amountNgwee, payee: 'Cash withdrawal', category: 'Transfer', note: 'Withdrawn to cash', accountName: 'MTN MoMo', toCash: true, occurredAt: dateTime(match[2], match[3]), reportedBalanceNgwee, externalId: transactionId(match[5]) }
  }
  return null
}

export function splitSmsMessages(value: string): string[] {
  return value.split(/\r?\n\s*\r?\n+/).map((message) => message.replace(/\s+/g, ' ').trim()).filter(Boolean)
}

export function parseSmsMessage(raw: string): SmsParseResult {
  const text = raw.replace(/\s+/g, ' ').trim()
  const parsed = airtel(raw, text) ?? mtn(raw, text)
  return parsed ?? { raw, recognized: false }
}

export function parseSmsBatch(value: string): SmsParseResult[] {
  return splitSmsMessages(value).map(parseSmsMessage)
}
