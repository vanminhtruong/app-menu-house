import { ref } from 'vue'
import type { Worker, PSM } from 'tesseract.js'
import { crop, findDigitRows, hasRedLastDigit, loadImage, preprocess, rotate, type Box, type Variant } from '@/utils/meterImage'
import { normalizeDigits, pickReading, type Candidate, type MeterHint, type Reading } from '@/utils/meterReading'

interface Word {
  text: string
  confidence: number
  box: Box
}

const SPARSE_TEXT = '11' as PSM
const SINGLE_LINE = '7' as PSM
const SINGLE_WORD = '8' as PSM
const RAW_LINE = '13' as PSM
const PADDING = 20 // trùng với viền trắng trong preprocess()

const recognizeWords = async (worker: Worker, image: HTMLCanvasElement, mode: PSM): Promise<Word[]> => {
  await worker.setParameters({ tessedit_pageseg_mode: mode })
  const { data } = await worker.recognize(image, {}, { blocks: true })

  return (data.blocks ?? []).flatMap((block) =>
    block.paragraphs.flatMap((paragraph) =>
      paragraph.lines.flatMap((line) => {
        const toWord = (text: string, confidence: number, bbox: typeof line.bbox): Word => ({
          text,
          confidence,
          box: {
            x: bbox.x0 - PADDING,
            y: bbox.y0 - PADDING,
            w: bbox.x1 - bbox.x0,
            h: bbox.y1 - bbox.y0,
          },
        })
        const words = line.words.map((w) => toWord(w.text, w.confidence, w.bbox))
        // Các ô số công tơ cơ cách xa nhau nên hay bị tách chữ: thử thêm cả dòng
        if (line.words.length > 1) words.push(toWord(line.text, line.confidence, line.bbox))
        return words
      }),
    ),
  )
}

const padBox = (box: Box): Box => ({
  x: box.x - box.h * 0.6,
  y: box.y - box.h * 0.25,
  w: box.w + box.h * 1.2,
  h: box.h * 1.5,
})

/** Chọn vài vùng có khả năng là dãy số chỉ điện nhất: chữ to, 3-7 chữ số */
const findRegions = (words: Word[]): Box[] => {
  const scored = words
    .map((word) => ({ ...word, digits: word.text.replace(/[^0-9]/g, '').length }))
    .filter((word) => word.digits >= 3 && word.digits <= 8 && word.box.w > word.box.h)
    .map((word) => ({
      box: word.box,
      score: word.box.h * (word.digits >= 4 && word.digits <= 6 ? 1.5 : 1) * (0.5 + word.confidence / 100),
    }))
    .sort((a, b) => b.score - a.score)

  const regions: Box[] = []
  for (const { box } of scored) {
    const overlaps = regions.some(
      (r) => Math.abs(r.y + r.h / 2 - (box.y + box.h / 2)) < r.h / 2 && box.x < r.x + r.w && r.x < box.x + box.w,
    )
    if (!overlaps) regions.push(box)
    if (regions.length === 3) break
  }
  return regions
}

export function useImageOCR() {
  const isProcessing = ref(false)
  const progress = ref(0)

  const processImage = async (imageFile: File, hint: MeterHint): Promise<Reading | null> => {
    isProcessing.value = true
    progress.value = 0
    let worker: Worker | undefined

    try {
      // Sử dụng dynamic import để tránh lỗi DataCloneError
      const { createWorker } = await import('tesseract.js')
      const image = await loadImage(imageFile)
      progress.value = 10

      worker = await createWorker('eng')
      await worker.setParameters({
        tessedit_char_whitelist: '0123456789',
        user_defined_dpi: '300',
      })
      progress.value = 25

      const candidates: Candidate[] = []

      const readRegion = async (source: HTMLCanvasElement, region: Box, id: string, variant: Variant) => {
        const area = crop(source, padBox(region), 160)
        const prepared = preprocess(area, variant)
        for (const word of await recognizeWords(worker!, prepared, SINGLE_LINE)) {
          let value = normalizeDigits(word.text)
          const digits = word.text.replace(/[^0-9]/g, '').length
          if (value.length > 3 && hasRedLastDigit(area, word.box, digits)) value = value.slice(0, -1)
          candidates.push({
            value,
            confidence: word.confidence,
            heightRatio: word.box.h / prepared.height,
            pass: `${id}-${variant}`,
          })
        }
      }

      // Ưu tiên hàng số trắng trên nền đen: bỏ được tem, số serial và vạch ngăn giữa các ô
      const rowCandidates: Candidate[] = []
      const rows = findDigitRows(image)
      for (let r = 0; r < rows.length; r++) {
        for (let s = 0; s < rows[r].images.length; s++) {
          for (const mode of [SINGLE_WORD, RAW_LINE])
          for (const word of await recognizeWords(worker, rows[r].images[s], mode)) {
            // Chỉ nhận khi đọc đủ số ô đã tìm thấy
            if (word.text.replace(/[^0-9]/g, '').length !== rows[r].length) continue
            rowCandidates.push({
              value: normalizeDigits(word.text),
              confidence: word.confidence,
              heightRatio: 0.5,
              pass: `row-${r}-${s}-${mode}`,
            })
          }
        }
      }
      const fromRow = pickReading(rowCandidates, hint)
      if (fromRow) {
        progress.value = 100
        return fromRow
      }

      // Ảnh thẳng trước; nếu chưa chắc mới thử bù nghiêng / chụp ngang
      const angles = [0, -7, 7, 90, -90]
      for (let i = 0; i < angles.length; i++) {
        const source = angles[i] === 0 ? image : rotate(image, angles[i])
        const overview = preprocess(source, 'gray')
        const words = await recognizeWords(worker, overview, SPARSE_TEXT)
        let regions = findRegions(words)

        // Không thấy vùng số nào: đoán dãy số nằm giữa khung hình
        if (regions.length === 0 && i === 0) {
          regions = [
            { x: source.width * 0.15, y: source.height * 0.35, w: source.width * 0.7, h: source.height * 0.2 },
          ]
        }

        for (let r = 0; r < regions.length; r++) {
          for (const variant of ['gray', 'adaptive', 'inverted', 'thick'] as Variant[]) {
            await readRegion(source, regions[r], `${angles[i]}-${r}`, variant)
          }
        }

        progress.value = 25 + Math.round(((i + 1) / angles.length) * 70)
        if (pickReading(candidates, hint)?.sure) break
      }

      const reading = pickReading(candidates, hint)
      progress.value = 100
      if (!reading) console.error('❌ Không thể nhận dạng số từ ảnh này!')
      return reading
    } catch (error) {
      console.error('OCR Error:', error)
      return null
    } finally {
      await worker?.terminate()
      isProcessing.value = false
    }
  }

  return {
    isProcessing,
    progress,
    processImage,
  }
}
