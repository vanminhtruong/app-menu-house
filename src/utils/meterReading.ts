// Logic chấm điểm kết quả OCR công tơ (hàm thuần, không phụ thuộc DOM)

export interface MeterHint {
  type: 'electricity' | 'water'
  isOld: boolean
  /** Số của kỳ còn lại (đang đọc số mới thì đây là số cũ, và ngược lại) */
  other?: number
}

export interface Candidate {
  value: string
  confidence: number // 0..100
  heightRatio: number // chiều cao chữ / chiều cao vùng ảnh được đọc
  pass: string // lượt đọc, mỗi lượt chỉ được bỏ 1 phiếu cho một giá trị
}

export interface Reading {
  value: string
  score: number
  votes: number
  sure: boolean
}

export const normalizeDigits = (text: string): string => {
  const digits = text.replace(/[^0-9]/g, '')
  if (digits.length < 2 || digits.length > 8) return ''
  const trimmed = digits.replace(/^0+/, '')
  return trimmed || '0'
}

const plausibility = (value: number, hint: MeterHint): number => {
  if (hint.other === undefined || !Number.isFinite(hint.other)) return 0
  const used = hint.isOld ? hint.other - value : value - hint.other
  if (used < 0) return -35
  const normalMax = hint.type === 'electricity' ? 2000 : 300
  if (used <= normalMax) return 30
  return used <= normalMax * 5 ? 0 : -25
}

const lengthScore = (length: number): number => {
  if (length >= 4 && length <= 6) return 15
  if (length === 3) return 3
  return -15
}

export const pickReading = (candidates: Candidate[], hint: MeterHint): Reading | null => {
  const groups = new Map<string, Map<string, Candidate>>()

  for (const c of candidates) {
    if (!c.value) continue
    const passes = groups.get(c.value) ?? new Map<string, Candidate>()
    const previous = passes.get(c.pass)
    if (!previous || previous.confidence < c.confidence) passes.set(c.pass, c)
    groups.set(c.value, passes)
  }

  const ranked = [...groups.entries()]
    .map(([value, passes]) => {
      const list = [...passes.values()]
      const confidence = Math.max(...list.map((c) => c.confidence))
      const height = Math.max(...list.map((c) => c.heightRatio))
      const votes = list.length
      const fit = plausibility(Number(value), hint)
      const score =
        confidence * 0.5 +
        Math.min(votes, 5) * 12 +
        Math.min(height, 0.5) * 40 +
        lengthScore(value.length) +
        fit
      return { value, score, votes, confidence, fit }
    })
    .sort((a, b) => b.score - a.score)

  const best = ranked[0]
  // Quá yếu: thà để người dùng nhập tay còn hơn điền số sai
  if (!best || (best.confidence < 65 && best.votes < 2)) return null

  const lead = best.score - (ranked[1]?.score ?? 0)
  const sure = best.votes >= 3 && best.confidence >= 70 && best.fit >= 0 && lead >= 15

  return { value: best.value, score: best.score, votes: best.votes, sure }
}
