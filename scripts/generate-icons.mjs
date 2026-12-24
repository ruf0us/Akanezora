/**
 * PWA 用アイコン（PNG）と favicon.svg を生成する。
 * 外部ライブラリを使わず、ピクセル描画 + 最小 PNG エンコーダで出力する。
 * 意匠: 茜色の夕空のグラデーションに、縦書きの文字列（3本の縦棒）と月。
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PUBLIC_DIR = join(ROOT, 'public')
const ICON_DIR = join(PUBLIC_DIR, 'icons')

const STOPS = [
  { t: 0, rgb: [30, 44, 84] },
  { t: 0.55, rgb: [122, 60, 92] },
  { t: 1, rgb: [209, 94, 63] },
]

function gradientColor(t) {
  const clamped = Math.min(1, Math.max(0, t))
  for (let i = 0; i < STOPS.length - 1; i++) {
    const a = STOPS[i]
    const b = STOPS[i + 1]
    if (clamped <= b.t) {
      const k = (clamped - a.t) / (b.t - a.t)
      return [
        Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * k),
        Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * k),
        Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * k),
      ]
    }
  }
  return STOPS[STOPS.length - 1].rgb
}

function insideRoundedBar(x, y, cx, top, bottom, radius) {
  // 縦向きのカプセル（上下端が半円）
  const cy = Math.min(Math.max(y, top + radius), bottom - radius)
  const dx = x - cx
  const dy = y - cy
  return dx * dx + dy * dy <= radius * radius
}

function insideCircle(x, y, cx, cy, r) {
  const dx = x - cx
  const dy = y - cy
  return dx * dx + dy * dy <= r * r
}

const BARS = {
  // 座標はアイコンサイズに対する比率
  x: [0.3, 0.44, 0.58],
  width: 0.085,
  top: [0.3, 0.24, 0.36],
  bottom: [0.74, 0.78, 0.68],
}
const MOON = { cx: 0.74, cy: 0.26, r: 0.1 }
const CREAM = [245, 239, 225]

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4)
  const SAMPLES = 4
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let fgCoverage = 0
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const u = (px + (sx + 0.5) / SAMPLES) / size
          const v = (py + (sy + 0.5) / SAMPLES) / size
          let fg = insideCircle(u, v, MOON.cx, MOON.cy, MOON.r)
          if (!fg) {
            for (let i = 0; i < 3; i++) {
              if (insideRoundedBar(u, v, BARS.x[i], BARS.top[i], BARS.bottom[i], BARS.width / 2)) {
                fg = true
                break
              }
            }
          }
          if (fg) fgCoverage += 1
        }
      }
      const alpha = fgCoverage / (SAMPLES * SAMPLES)
      const [r, g, b] = gradientColor((py + 0.5) / size)
      const idx = (py * size + px) * 4
      rgba[idx] = Math.round(r + (CREAM[0] - r) * alpha)
      rgba[idx + 1] = Math.round(g + (CREAM[1] - g) * alpha)
      rgba[idx + 2] = Math.round(b + (CREAM[2] - b) * alpha)
      rgba[idx + 3] = 255
    }
  }
  return rgba
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buffer) {
  let c = 0xffffffff
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])))
  return Buffer.concat([len, typeBuf, data, crc])
}

function encodePng(size, rgba) {
  const stride = size * 4
  const raw = Buffer.alloc((stride + 1) * size)
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1e2c54"/>
      <stop offset="0.55" stop-color="#7a3c5c"/>
      <stop offset="1" stop-color="#d15e3f"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#sky)"/>
  <circle cx="379" cy="133" r="51" fill="#f5efe1"/>
  <g stroke="#f5efe1" stroke-width="44" stroke-linecap="round">
    <line x1="154" y1="176" x2="154" y2="356"/>
    <line x1="225" y1="145" x2="225" y2="376"/>
    <line x1="297" y1="207" x2="297" y2="325"/>
  </g>
</svg>
`

await mkdir(ICON_DIR, { recursive: true })
for (const [size, target] of [
  [512, join(ICON_DIR, 'icon-512.png')],
  [192, join(ICON_DIR, 'icon-192.png')],
  [180, join(PUBLIC_DIR, 'apple-touch-icon.png')],
]) {
  await writeFile(target, encodePng(size, renderIcon(size)))
  console.log(`generated ${target} (${size}x${size})`)
}
await writeFile(join(PUBLIC_DIR, 'favicon.svg'), FAVICON_SVG)
console.log('generated public/favicon.svg')
