// Tiền xử lý ảnh công tơ bằng canvas

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export type Variant = 'gray' | 'adaptive' | 'inverted' | 'thick'

const createCanvas = (width: number, height: number) => {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas is not supported')
  return { canvas, ctx }
}

/** Đọc file, tự xoay theo EXIF và thu về kích thước vừa phải */
export const loadImage = async (file: File, maxSide = 1800): Promise<HTMLCanvasElement> => {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const { canvas, ctx } = createCanvas(bitmap.width * scale, bitmap.height * scale)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas
}

export const rotate = (source: HTMLCanvasElement, degrees: number): HTMLCanvasElement => {
  const rad = (degrees * Math.PI) / 180
  const sin = Math.abs(Math.sin(rad))
  const cos = Math.abs(Math.cos(rad))
  const { canvas, ctx } = createCanvas(
    source.width * cos + source.height * sin,
    source.width * sin + source.height * cos,
  )
  ctx.fillStyle = '#808080'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.translate(canvas.width / 2, canvas.height / 2)
  ctx.rotate(rad)
  ctx.drawImage(source, -source.width / 2, -source.height / 2)
  return canvas
}

export const crop = (source: HTMLCanvasElement, box: Box, targetHeight?: number) => {
  const x = Math.max(0, box.x)
  const y = Math.max(0, box.y)
  const w = Math.min(source.width - x, box.w)
  const h = Math.min(source.height - y, box.h)
  const scale = targetHeight ? Math.min(targetHeight / h, 2000 / w) : 1
  const { canvas, ctx } = createCanvas(w * scale, h * scale)
  ctx.drawImage(source, x, y, w, h, 0, 0, canvas.width, canvas.height)
  return canvas
}

/** Xám hoá + kéo giãn tương phản (bỏ 2% điểm tối nhất / sáng nhất để chịu được lóa, tối) */
const toGray = (data: Uint8ClampedArray): Uint8ClampedArray => {
  const gray = new Uint8ClampedArray(data.length / 4)
  const histogram = new Array<number>(256).fill(0)
  for (let i = 0; i < gray.length; i++) {
    gray[i] = data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114
    histogram[gray[i]]++
  }
  const percentile = (ratio: number) => {
    let sum = 0
    for (let v = 0; v < 256; v++) {
      sum += histogram[v]
      if (sum >= gray.length * ratio) return v
    }
    return 255
  }
  const low = percentile(0.02)
  const range = Math.max(1, percentile(0.98) - low)
  for (let i = 0; i < gray.length; i++) gray[i] = ((gray[i] - low) * 255) / range
  return gray
}

/** Nhị phân hoá theo vùng lân cận: chịu được bóng đổ và ánh sáng không đều */
const adaptiveThreshold = (
  gray: Uint8ClampedArray,
  width: number,
  height: number,
  radius = Math.max(8, Math.round(height / 4)),
  offset = 8,
) => {
  const integral = new Float64Array((width + 1) * (height + 1))
  for (let y = 0; y < height; y++) {
    let row = 0
    for (let x = 0; x < width; x++) {
      row += gray[y * width + x]
      integral[(y + 1) * (width + 1) + x + 1] = integral[y * (width + 1) + x + 1] + row
    }
  }
  const out = new Uint8ClampedArray(gray.length)
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius)
    const y1 = Math.min(height, y + radius + 1)
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius)
      const x1 = Math.min(width, x + radius + 1)
      const sum =
        integral[y1 * (width + 1) + x1] -
        integral[y0 * (width + 1) + x1] -
        integral[y1 * (width + 1) + x0] +
        integral[y0 * (width + 1) + x0]
      const mean = sum / ((x1 - x0) * (y1 - y0))
      out[y * width + x] = gray[y * width + x] < mean - offset ? 0 : 255
    }
  }
  return out
}

/** Làm đậm nét tối để nối các đoạn rời của số LCD 7 đoạn */
const thicken = (binary: Uint8ClampedArray, width: number, height: number, radius: number) => {
  const pass = (input: Uint8ClampedArray, stepX: number, stepY: number) => {
    const out = new Uint8ClampedArray(input)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (input[y * width + x] !== 0) continue
        for (let d = -radius; d <= radius; d++) {
          const nx = x + d * stepX
          const ny = y + d * stepY
          if (nx >= 0 && nx < width && ny >= 0 && ny < height) out[ny * width + nx] = 0
        }
      }
    }
    return out
  }
  return pass(pass(binary, 1, 0), 0, 1)
}

export const preprocess = (source: HTMLCanvasElement, variant: Variant): HTMLCanvasElement => {
  const { width, height } = source
  const input = source.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, width, height)
  let pixels = toGray(input.data)

  if (variant !== 'gray') {
    // Số trắng trên nền đen (công tơ cơ) cần đảo màu trước khi nhị phân hoá
    if (variant === 'inverted') pixels = pixels.map((v) => 255 - v)
    pixels = adaptiveThreshold(pixels, width, height)
    if (variant === 'thick') {
      pixels = thicken(pixels, width, height, Math.max(1, Math.round(height / 60)))
    }
  }

  // Thêm viền trắng giúp Tesseract không bỏ sót chữ số sát mép
  const padding = 20
  const { canvas, ctx } = createCanvas(width + padding * 2, height + padding * 2)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const output = ctx.createImageData(width, height)
  for (let i = 0; i < pixels.length; i++) {
    output.data[i * 4] = output.data[i * 4 + 1] = output.data[i * 4 + 2] = pixels[i]
    output.data[i * 4 + 3] = 255
  }
  ctx.putImageData(output, padding, padding)
  return canvas
}

const redRatio = (source: HTMLCanvasElement, box: Box): number => {
  const area = crop(source, box)
  const { data } = area.getContext('2d')!.getImageData(0, 0, area.width, area.height)
  let red = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > 90 && data[i] > data[i + 1] * 1.5 && data[i] > data[i + 2] * 1.4) red++
  }
  return red / (data.length / 4)
}

/** Ô số cuối màu đỏ trên công tơ cơ là hàng thập phân, không tính tiền */
export const hasRedLastDigit = (source: HTMLCanvasElement, box: Box, digits: number): boolean => {
  const digitWidth = box.w / digits
  const last = redRatio(source, { ...box, x: box.x + box.w - digitWidth, w: digitWidth })
  const rest = redRatio(source, { ...box, w: box.w - digitWidth })
  return last > 0.2 && last > rest * 3
}

interface Blob2D {
  x: number
  y: number
  w: number
  h: number
  pixels: number[]
}

/** Tìm các đốm sáng trên nền tối có dáng một chữ số */
const findBrightBlobs = (gray: Uint8ClampedArray, width: number, height: number, offset: number) => {
  // Điểm "sáng" = sáng hơn hẳn vùng xung quanh
  const inverted = gray.map((v) => 255 - v)
  const mask = adaptiveThreshold(inverted, width, height, Math.round(width / 40), offset)
  const seen = new Uint8Array(mask.length)
  const blobs: Blob2D[] = []

  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== 0 || seen[start]) continue
    const pixels = [start]
    seen[start] = 1
    let minX = width, maxX = 0, minY = height, maxY = 0
    for (let i = 0; i < pixels.length; i++) {
      const x = pixels[i] % width
      const y = (pixels[i] - x) / width
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        const n = ny * width + nx
        if (nx >= 0 && nx < width && ny >= 0 && ny < height && mask[n] === 0 && !seen[n]) {
          seen[n] = 1
          pixels.push(n)
        }
      }
    }
    const w = maxX - minX + 1
    const h = maxY - minY + 1
    const fill = pixels.length / (w * h)
    if (h < height * 0.025 || h > height * 0.2 || w < h * 0.15 || w > h || fill < 0.15 || fill > 0.9) continue
    blobs.push({ x: minX, y: minY, w, h, pixels })
  }
  return blobs
}

/** Nối các đốm cùng cỡ, thẳng hàng (cho phép nghiêng), cách đều vừa phải thành hàng số */
const chainBlobs = (blobs: Blob2D[]) => {
  const sorted = [...blobs].sort((a, b) => a.x - b.x)
  const chains: Blob2D[][] = []
  const used = new Set<Blob2D>()

  for (const first of sorted) {
    if (used.has(first)) continue
    const chain = [first]
    for (const next of sorted) {
      const last = chain[chain.length - 1]
      const dx = next.x + next.w / 2 - (last.x + last.w / 2)
      const dy = Math.abs(next.y + next.h / 2 - (last.y + last.h / 2))
      const ratio = next.h / last.h
      if (dx > last.h * 0.45 && dx < last.h * 1.9 && dy < last.h * 0.3 && ratio > 0.78 && ratio < 1.28) {
        chain.push(next)
      }
    }
    if (chain.length >= 4 && chain.length <= 8) {
      chain.forEach((b) => used.add(b))
      chains.push(chain)
    }
  }
  const size = (c: Blob2D[]) => c.length * c.reduce((sum, b) => sum + b.h, 0) / c.length
  return chains.sort((a, b) => size(b) - size(a))
}

const drawGlyphs = (blobs: Blob2D[], imageWidth: number, glyphHeight: number) => {
  const gap = Math.round(glyphHeight * 0.2)
  const widths = blobs.map((b) => Math.round((b.w * glyphHeight) / b.h))
  const { canvas, ctx } = createCanvas(
    widths.reduce((sum, w) => sum + w + gap, gap * 3),
    glyphHeight * 1.8,
  )
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  let x = gap * 2
  blobs.forEach((blob, i) => {
    const glyph = createCanvas(blob.w, blob.h)
    const data = glyph.ctx.createImageData(blob.w, blob.h)
    for (const p of blob.pixels) {
      const index = ((Math.floor(p / imageWidth) - blob.y) * blob.w + ((p % imageWidth) - blob.x)) * 4
      data.data[index + 3] = 255
    }
    glyph.ctx.putImageData(data, 0, 0)
    ctx.drawImage(glyph.canvas, x, glyphHeight * 0.4, widths[i], glyphHeight)
    x += widths[i] + gap
  })
  return canvas
}

export interface DigitRow {
  length: number
  images: HTMLCanvasElement[]
}

/** Hàng số trắng trên nền đen của công tơ cơ, đã ghép lại thành chữ đen trên nền trắng */
export const findDigitRows = (source: HTMLCanvasElement): DigitRow[] => {
  const { width, height } = source
  const gray = toGray(source.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, width, height).data)

  return [20, 35, 50].flatMap((offset) =>
    chainBlobs(findBrightBlobs(gray, width, height, offset))
      .slice(0, 2)
      .map((chain) => ({
        length: chain.length,
        images: [50, 80].map((size) => drawGlyphs(chain, width, size)),
      })),
  )
}