import { describe, expect, it } from 'vitest'
import { normalizeDigits, pickReading, type Candidate } from '../meterReading'

const c = (value: string, confidence: number, pass: string, heightRatio = 0.4): Candidate => ({
  value,
  confidence,
  pass,
  heightRatio,
})

describe('meterReading', () => {
  it('bỏ số 0 đứng đầu và loại chuỗi quá dài', () => {
    expect(normalizeDigits('0 1 3 8 2 0')).toBe('13820')
    expect(normalizeDigits('2023123456789')).toBe('')
  })

  it('ưu tiên số được nhiều lượt đọc đồng ý', () => {
    const result = pickReading(
      [c('13820', 75, 'a'), c('13820', 80, 'b'), c('13820', 72, 'c'), c('220', 90, 'd', 0.1)],
      { type: 'electricity', isOld: false },
    )
    expect(result).toMatchObject({ value: '13820', sure: true })
  })

  it('dùng số cũ để loại kết quả vô lý', () => {
    const result = pickReading([c('18820', 80, 'a'), c('13820', 70, 'b')], {
      type: 'electricity',
      isOld: false,
      other: 13626,
    })
    expect(result?.value).toBe('13820')
  })

  it('trả null khi tín hiệu quá yếu', () => {
    expect(pickReading([c('4711', 20, 'a')], { type: 'water', isOld: true })).toBeNull()
  })
})
