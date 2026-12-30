export function parseMoneyToNgwee(value: string): number | null {
  const clean = value.trim().replaceAll(',', '')
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(clean)
  if (!match) return null
  const whole = BigInt(match[1])
  const cents = BigInt((match[2] ?? '').padEnd(2, '0'))
  const ngwee = whole * 100n + cents
  return ngwee <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(ngwee) : null
}

export function formatNgwee(amount: number): string {
  const value = BigInt(Math.abs(amount))
  const whole = value / 100n
  const ngwee = value % 100n
  return `${amount < 0 ? '−' : ''}K ${whole.toLocaleString('en-ZM')}.${ngwee.toString().padStart(2, '0')}`
}

export function ngweeToInputString(amount: number): string {
  const value = BigInt(amount)
  const whole = value / 100n
  const ngwee = value % 100n
  return `${whole}.${ngwee.toString().padStart(2, '0')}`
}
