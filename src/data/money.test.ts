import { describe, expect, it } from 'vitest'
import { formatNgwee, ngweeToInputString, parseMoneyToNgwee } from './money'

describe('ZMW input and display', () => {
  it('parses decimal text directly into integer ngwee', () => {
    expect(parseMoneyToNgwee('1,234.5')).toBe(123_450)
    expect(parseMoneyToNgwee('0.01')).toBe(1)
    expect(parseMoneyToNgwee('12.345')).toBeNull()
  })

  it('formats ngwee without converting money calculations to floating point', () => {
    expect(formatNgwee(123_450)).toBe('K 1,234.50')
    expect(ngweeToInputString(1)).toBe('0.01')
  })
})
