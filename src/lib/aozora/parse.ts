/**
 * 青空文庫テキスト（Shift_JIS でデコード済みの文字列）を HTML に変換する。
 * フェーズ0ではルビ・外字画像・挿絵・改行を対象に検証する。
 */
import { gaijiUrl, illustrationUrl, personIdFromMirrorPath } from './mirror'

export interface ParseStats {
  paragraphs: number
  ruby: number
  gaiji: number
  illustrations: number
  ignoredNotes: number
}

export interface ParsedBook {
  title: string
  headerLines: string[]
  bodyHtml: string
  footerLines: string[]
  stats: ParseStats
}

interface ParseContext {
  personId: string | null
  stats: ParseStats
}

const SEPARATOR_RE = /^-{20,}\s*$/
const KANJI_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF々〆ヵヶ]/
const ASCII_ESCAPE: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ASCII_ESCAPE[ch] ?? ch)
}

function rubyHtml(base: string, reading: string): string {
  return `<ruby>${escapeHtml(base)}<rt>${escapeHtml(reading)}</rt></ruby>`
}

function findRubyEnd(text: string, openIndex: number): number {
  return text.indexOf('》', openIndex + 1)
}

/** 注記 `［＃...］` の中身を HTML に変換する。未知の注記は破棄する。 */
function noteToHtml(inner: string, ctx: ParseContext): string {
  // 挿絵: 挿絵１（fig8_01.png、横588×縦592）入る
  const illustration = inner.match(
    /^挿絵[^（]*（([^、）]+)(?:、横(\d+)×縦(\d+))?[^）]*）入る$/,
  )
  if (illustration) {
    const [, fileName, width, height] = illustration
    if (ctx.personId) {
      ctx.stats.illustrations++
      const w = Number(width) || 0
      const h = Number(height) || 0
      // 実寸は data-w / data-h で渡し、表示サイズはレイアウト側でページ幅に合わせて決める
      return `<span class="illustration" data-w="${w}" data-h="${h}"><img src="${illustrationUrl(ctx.personId, fileName)}" alt="挿絵" width="${w || 300}" height="${h || 300}" loading="lazy" decoding="async"></span>`
    }
    ctx.stats.ignoredNotes++
    return ''
  }

  // 外字: 「...」、第4水準2-88-74 / 小書き片仮名ヒ、1-6-84 など
  if (!inner.includes('底本では') && !inner.includes('ルビの')) {
    const code =
      inner.match(/第[34]水準(\d)-(\d+)-(\d+)/) ?? inner.match(/(\d)-(\d+)-(\d+)/)
    if (code) {
      const [, men, ku, ten] = code
      ctx.stats.gaiji++
      return `<img class="gaiji" src="${gaijiUrl(men, ku, ten)}" alt="外字" width="16" height="16" loading="lazy" decoding="async">`
    }
  }

  ctx.stats.ignoredNotes++
  return ''
}

/** 1 行分のインライン要素（ルビ・外字・挿絵・注記）を変換する。 */
function convertInline(line: string, ctx: ParseContext): string {
  let out = ''
  let plain = ''
  let i = 0

  const flushPlain = () => {
    if (plain) {
      out += escapeHtml(plain)
      plain = ''
    }
  }

  while (i < line.length) {
    const ch = line[i]

    // 注記
    if (ch === '［' && line[i + 1] === '＃') {
      const close = line.indexOf('］', i + 2)
      if (close !== -1) {
        const inner = line.slice(i + 2, close)
        const html = noteToHtml(inner, ctx)
        if (html) {
          // 外字の直前の「※」は表示しない
          if (html.includes('class="gaiji"') && plain.endsWith('※')) plain = plain.slice(0, -1)
          flushPlain()
          out += html
        }
        i = close + 1
        continue
      }
    }

    // 明示的なルビ開始（｜ または |）
    if (ch === '｜' || ch === '|') {
      const open = line.indexOf('《', i + 1)
      if (open > i + 1) {
        const end = findRubyEnd(line, open)
        if (end !== -1) {
          flushPlain()
          out += rubyHtml(line.slice(i + 1, open), line.slice(open + 1, end))
          ctx.stats.ruby++
          i = end + 1
          continue
        }
      }
    }

    // 漢字列に直接続くルビ
    if (KANJI_RE.test(ch)) {
      let j = i + 1
      while (j < line.length && KANJI_RE.test(line[j])) j++
      if (line[j] === '《') {
        const end = findRubyEnd(line, j)
        if (end !== -1) {
          flushPlain()
          out += rubyHtml(line.slice(i, j), line.slice(j + 1, end))
          ctx.stats.ruby++
          i = end + 1
          continue
        }
      }
      plain += line.slice(i, j)
      i = j
      continue
    }

    plain += ch
    i++
  }

  flushPlain()
  return out
}

/** 1 行をブロック要素に変換する。空行は余白用の空段落にする。 */
function convertLine(line: string, ctx: ParseContext): string {
  if (line === '') return '<p class="empty-line"><br></p>'

  // 行全体が挿絵の注記のみ
  const illustration = line.match(/^［＃(挿絵[^］]*)］$/)
  if (illustration) {
    const html = noteToHtml(illustration[1], ctx)
    if (html) return `<p class="illustration-line">${html}</p>`
  }

  const inner = convertInline(line, ctx)
  if (inner === '') return ''
  ctx.stats.paragraphs++
  return `<p>${inner}</p>`
}

export function parseAozoraText(raw: string, mirrorPath: string): ParsedBook {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n')
  const separatorIndexes: number[] = []
  lines.forEach((line, index) => {
    if (SEPARATOR_RE.test(line)) separatorIndexes.push(index)
  })

  const bodyStart =
    separatorIndexes.length >= 2
      ? separatorIndexes[1] + 1
      : separatorIndexes.length === 1
        ? separatorIndexes[0] + 1
        : 0

  let bodyEnd = lines.length
  for (let i = bodyStart; i < lines.length; i++) {
    const trimmed = lines[i].trimStart()
    if (trimmed.startsWith('底本：') || trimmed.startsWith('底本:') || trimmed === '［＃本文終わり］') {
      bodyEnd = i
      break
    }
  }

  const headerLines = lines
    .slice(0, separatorIndexes[0] ?? 0)
    .map((l) => l.trim())
    .filter(Boolean)

  const bodyLines = lines.slice(bodyStart, bodyEnd)
  while (bodyLines.length && bodyLines[0].trim() === '') bodyLines.shift()
  while (bodyLines.length && bodyLines[bodyLines.length - 1].trim() === '') bodyLines.pop()

  const ctx: ParseContext = {
    personId: personIdFromMirrorPath(mirrorPath),
    stats: { paragraphs: 0, ruby: 0, gaiji: 0, illustrations: 0, ignoredNotes: 0 },
  }

  const htmlParts = bodyLines
    .map((line) => convertLine(line, ctx))
    .filter((part) => part !== '')

  const footerLines = lines
    .slice(bodyEnd)
    .map((l) => l.trim())
    .filter((l) => l !== '' && l !== '［＃本文終わり］')

  return {
    title: headerLines[0] ?? '',
    headerLines,
    bodyHtml: htmlParts.join('\n'),
    footerLines,
    stats: ctx.stats,
  }
}
