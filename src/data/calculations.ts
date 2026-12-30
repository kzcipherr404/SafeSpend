import type { AccountRecord, TransactionRecord } from './database'

export function transactionFeeNgwee(transaction: Pick<TransactionRecord, 'feeNgwee'>): number {
  return transaction.feeNgwee
}

export function accountBalanceNgwee(account: AccountRecord, transactions: TransactionRecord[]): number {
  return transactions.reduce((balance, transaction) => {
    const amount = transaction.amountNgwee
    const fee = transactionFeeNgwee(transaction)
    if (transaction.kind === 'income' && transaction.accountId === account.id) return balance + amount - fee
    if (transaction.kind === 'expense' && transaction.accountId === account.id) return balance - amount - fee
    if (transaction.kind === 'transfer') {
      if (transaction.accountId === account.id) return balance - amount - fee
      if (transaction.toAccountId === account.id) return balance + amount
    }
    return balance
  }, account.openingBalanceNgwee)
}

export function spendingNgwee(transactions: TransactionRecord[]): number {
  return transactions.reduce((total, transaction) => {
    return total + transaction.feeNgwee + (transaction.kind === 'expense' ? transaction.amountNgwee : 0)
  }, 0)
}
