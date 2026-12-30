import type { RecurringBillRecord, SavingsGoalRecord } from './database'

export interface SafeToSpendResult {
  safeToSpendNgwee: number
  totalBalanceNgwee: number
  billsDueNgwee: number
  savingsSetAsideNgwee: number
  remainderNgwee: number
  daysUntilIncome: number | null
  isPastIncomeDate: boolean
  hasNextIncomeDate: boolean
}

function utcDay(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const [year, month, day] = value.split('-').map(Number)
  const timestamp = Date.UTC(year, month - 1, day)
  const parsed = new Date(timestamp)
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null
  return timestamp
}

function dailyNgwee(remainder: number, days: number): number {
  const numerator = BigInt(remainder)
  const denominator = BigInt(days)
  let quotient = numerator / denominator
  if (numerator < 0n && numerator % denominator !== 0n) quotient -= 1n
  return Number(quotient)
}

export function calculateSafeToSpendToday(input: {
  totalBalanceNgwee: number
  bills: RecurringBillRecord[]
  goals: SavingsGoalRecord[]
  nextIncomeDate: string
  today: string
}): SafeToSpendResult {
  const todayDay = utcDay(input.today)
  const incomeDay = utcDay(input.nextIncomeDate)
  const hasNextIncomeDate = todayDay !== null && incomeDay !== null
  const daysUntilIncome = hasNextIncomeDate ? Math.trunc((incomeDay - todayDay) / 86_400_000) : null
  const billsDueNgwee = input.nextIncomeDate
    ? input.bills.reduce((sum, bill) => sum + (!bill.paid && bill.dueDate < input.nextIncomeDate ? bill.amountNgwee : 0), 0)
    : 0
  const savingsSetAsideNgwee = input.goals.reduce((sum, goal) => sum + goal.setAsideNgwee, 0)
  const remainderNgwee = input.totalBalanceNgwee - billsDueNgwee - savingsSetAsideNgwee
  const isPastIncomeDate = daysUntilIncome !== null && daysUntilIncome < 0
  const divisor = daysUntilIncome === null || daysUntilIncome < 0 ? null : Math.max(1, daysUntilIncome)
  return {
    safeToSpendNgwee: divisor === null ? 0 : dailyNgwee(remainderNgwee, divisor),
    totalBalanceNgwee: input.totalBalanceNgwee,
    billsDueNgwee,
    savingsSetAsideNgwee,
    remainderNgwee,
    daysUntilIncome,
    isPastIncomeDate,
    hasNextIncomeDate,
  }
}
