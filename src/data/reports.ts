import type { TransactionRecord } from './database'

export interface SpendGroup { label: string; amountNgwee: number }
export interface SpendMonth { month: string; amountNgwee: number }

export function sixMonthKeys(currentMonth: string): string[] {
  const match = /^(\d{4})-(\d{2})$/.exec(currentMonth)
  if (!match) return []
  const year = Number(match[1]), month = Number(match[2])
  if (month < 1 || month > 12) return []
  return Array.from({ length: 6 }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 1 - (5 - index), 1))
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
  })
}

export function spendingByCategory(transactions: TransactionRecord[], month: string): SpendGroup[] {
  const totals = new Map<string, number>()
  for (const transaction of transactions) {
    if (!transaction.occurredAt.startsWith(month)) continue
    if (transaction.kind === 'expense') totals.set(transaction.category, (totals.get(transaction.category) ?? 0) + transaction.amountNgwee + transaction.feeNgwee)
    else if (transaction.feeNgwee > 0) totals.set('Transaction fees', (totals.get('Transaction fees') ?? 0) + transaction.feeNgwee)
  }
  return [...totals].map(([label, amountNgwee]) => ({ label, amountNgwee })).sort((a, b) => b.amountNgwee - a.amountNgwee)
}

export function spendingTrend(transactions: TransactionRecord[], months: string[]): SpendMonth[] {
  return months.map((month) => ({
    month,
    amountNgwee: transactions.reduce((total, transaction) => total + (transaction.occurredAt.startsWith(month) ? transaction.feeNgwee + (transaction.kind === 'expense' ? transaction.amountNgwee : 0) : 0), 0),
  }))
}

export function feesByProvider(transactions: TransactionRecord[], providerName: (accountId: number) => string): SpendGroup[] {
  const totals = new Map<string, number>()
  for (const transaction of transactions) if (transaction.feeNgwee > 0) {
    const provider = providerName(transaction.accountId)
    totals.set(provider, (totals.get(provider) ?? 0) + transaction.feeNgwee)
  }
  return [...totals].map(([label, amountNgwee]) => ({ label, amountNgwee })).sort((a, b) => b.amountNgwee - a.amountNgwee)
}

export function feesByTransactionType(transactions: TransactionRecord[]): SpendGroup[] {
  const labels = { income: 'Income', expense: 'Expense', transfer: 'Transfer' } as const
  const totals = new Map<string, number>()
  for (const transaction of transactions) if (transaction.feeNgwee > 0) {
    const label = labels[transaction.kind]
    totals.set(label, (totals.get(label) ?? 0) + transaction.feeNgwee)
  }
  return [...totals].map(([label, amountNgwee]) => ({ label, amountNgwee })).sort((a, b) => b.amountNgwee - a.amountNgwee)
}

function addMonthsClamped(dateString: string, months: number): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateString)) return null
  const [year, month, day] = dateString.split('-').map(Number)
  const monthStart = new Date(Date.UTC(year, month - 1 + months, 1))
  const lastDay = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 0)).getUTCDate()
  const result = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth(), Math.min(day, lastDay)))
  return `${result.getUTCFullYear()}-${String(result.getUTCMonth() + 1).padStart(2, '0')}-${String(result.getUTCDate()).padStart(2, '0')}`
}

export function projectGoalDate(input: { targetNgwee: number; savedNgwee: number; monthlySetAsideNgwee: number; categoryMonthlySpendNgwee: number; cutPercent: number; today: string }): { date: string; months: number } | null {
  const remaining = Math.max(0, input.targetNgwee - input.savedNgwee)
  if (remaining === 0) return { date: input.today, months: 0 }
  const cutPercent = Math.max(0, Math.min(100, Math.trunc(input.cutPercent)))
  const categoryCut = Number(BigInt(Math.max(0, input.categoryMonthlySpendNgwee)) * BigInt(cutPercent) / 100n)
  const monthlyContribution = input.monthlySetAsideNgwee + categoryCut
  if (monthlyContribution <= 0) return null
  const months = Number((BigInt(remaining) + BigInt(monthlyContribution) - 1n) / BigInt(monthlyContribution))
  const date = addMonthsClamped(input.today, months)
  return date ? { date, months } : null
}
