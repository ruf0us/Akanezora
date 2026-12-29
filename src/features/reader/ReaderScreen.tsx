import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from 'react'
import { saveProgress } from '../../lib/db'
import { authorLabel, loadReaderBook, type ReaderBook } from '../../lib/library'
import {
  FONT_OPTIONS,
  LINE_HEIGHT,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  fontStack,
  type FontKey,
  type ReaderSettings,
  type ThemePreference,
} from '../../lib/settings'
import './reader.css'

interface ReaderScreenProps {
  bookId: string
  settings: ReaderSettings
  onChangeSettings: (settings: ReaderSettings) => void
  onBackToShelf: () => void
}

type ReaderStyle = CSSProperties & {
  '--font-size': string
  '--line-height': string
  '--mask-left': string
  '--mask-right': string
  '--tx': string
  '--reader-font': string
}

/** 1ページ分の表示窓。トラック右端からの左向き距離 t で表す */
interface PageLayout {
  start: number
  end: number
}

interface Layout {
  width: number
  height: number
  pages: PageLayout[]
}

interface InkItem {
  kind: 'line' | 'illustration'
  /** インクの右端（トラック右端からの左向き距離。小さいほど右） */
  tR: number
  /** インクの左端 */
  tL: number
}

interface PendingProgress {
  page: number
  totalPages: number
  ratio: number
  finished: boolean
}

/** 画面左右の基本余白（reader.css の --pad-x と同値） */
const PAD_X = 20
/** 同じ行に属するテキスト断片とみなす右端位置の許容差（px） */
const LINE_GROUP_TOLERANCE = 0.8

const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'auto', label: '自動' },
  { value: 'light', label: 'ライト' },
  { value: 'dark', label: 'ダーク' },
]

/**
 * 挿絵を利用可能な幅（innerWidth）に合わせて表示サイズを決める。
 * 画像の読み込み完了を待たずに寸法が確定するため、レイアウトが画像ロードで動かない。
 */
function layoutIllustrations(track: HTMLElement, pageWidth: number, lineStep: number) {
  const illustrations = Array.from(
    track.querySelectorAll<HTMLElement>('.illustration-line > .illustration'),
  )
  if (illustrations.length === 0) return

  const trackHeight = track.getBoundingClientRect().height
  const maxImageHeight = Math.max(lineStep * 4, trackHeight - lineStep)

  for (const span of illustrations) {
    const w = Number(span.dataset.w) || 0
    const h = Number(span.dataset.h) || 0
    span.style.width = `${pageWidth}px`
    span.style.height = `${
      w > 0 && h > 0
        ? Math.min((pageWidth * h) / w, maxImageHeight)
        : Math.min(pageWidth, maxImageHeight)
    }px`
  }
}

/**
 * 実際に描画された行・ルビ・空行・挿絵のインク範囲を集める。
 * 縦書きではルビを含む行だけ行幅が広がる（フォントサイズやブラウザによる）ため、
 * 行送りの計算値ではなく実測位置からページ境界を決める。
 * originRight は計測時と同じ画面座標系でのトラック右端（transform 適用後）。
 */
function collectInkItems(track: HTMLElement, originRight: number): InkItem[] {
  const items: InkItem[] = []
  const toT = (rect: DOMRect) => ({
    tR: originRight - rect.right,
    tL: originRight - rect.left,
  })

  for (const child of Array.from(track.children)) {
    if (!(child instanceof HTMLElement)) continue
    const p = child

    if (p.classList.contains('illustration-line')) {
      const span = p.querySelector<HTMLElement>('.illustration') ?? p
      const rect = span.getBoundingClientRect()
      if (rect.width > 0) items.push({ kind: 'illustration', ...toT(rect) })
      continue
    }

    if (p.classList.contains('empty-line')) {
      const rect = p.getBoundingClientRect()
      items.push({ kind: 'line', ...toT(rect) })
      continue
    }

    interface LineInk extends InkItem {
      baseTR: number
    }
    const lines: LineInk[] = []
    let current: LineInk | null = null

    // 本文テキストの断片（1行ごとに矩形が返る）を行にまとめる
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
    let node: Node | null
    while ((node = walker.nextNode())) {
      const text = node.nodeValue
      if (!text || !text.trim()) continue
      const parent = node.parentElement
      if (parent && parent.closest('rt')) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const rect of Array.from(range.getClientRects())) {
        if (rect.width === 0 || rect.height === 0) continue
        const { tR, tL } = toT(rect)
        if (current && Math.abs(tR - current.baseTR) < LINE_GROUP_TOLERANCE) {
          current.tR = Math.min(current.tR, tR)
          current.tL = Math.max(current.tL, tL)
        } else {
          current = { kind: 'line', baseTR: tR, tR, tL }
          lines.push(current)
        }
      }
    }

    // ルビ注記（rt）の領域を行のインク範囲に含める
    for (const rt of Array.from(p.querySelectorAll('rt'))) {
      const rect = rt.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) continue
      const { tR, tL } = toT(rect)
      const ruby = rt.closest('ruby')
      let baseTR: number | null = null
      if (ruby) {
        const baseNode = Array.from(ruby.childNodes).find(
          (child) =>
            !(child.nodeType === Node.ELEMENT_NODE && (child as Element).tagName === 'RT'),
        )
        if (baseNode) {
          const baseRange = document.createRange()
          baseRange.selectNodeContents(baseNode)
          const baseRects = Array.from(baseRange.getClientRects()).filter(
            (r) => r.width > 0 && r.height > 0,
          )
          if (baseRects.length > 0) {
            baseTR = originRight - Math.max(...baseRects.map((r) => r.right))
          }
        }
      }
      let best: LineInk | null = null
      let bestDistance = Number.POSITIVE_INFINITY
      for (const line of lines) {
        const distance = Math.abs(line.baseTR - (baseTR ?? tR))
        if (distance < bestDistance) {
          best = line
          bestDistance = distance
        }
      }
      if (best) {
        best.tR = Math.min(best.tR, tR)
        best.tL = Math.max(best.tL, tL)
      } else {
        items.push({ kind: 'line', tR, tL })
      }
    }

    for (const line of lines) items.push({ kind: 'line', tR: line.tR, tL: line.tL })
  }

  return items
}

/**
 * インク範囲のすき間を境界にしてページを割り当てる。
 * - 境界は隣り合う行のインクの中間（すき間の中央）に置くため、文字やルビが途中で切れない
 * - インクが重なっている行（すき間が負）は境界を作らず同じページにまとめる
 * - 挿絵は1ページ全体を使う
 */
function buildPages(items: InkItem[], innerWidth: number): PageLayout[] {
  interface Unit {
    kind: 'text' | 'illustration'
    tR: number
    tL: number
  }
  const units: Unit[] = []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (item.kind === 'illustration') {
      units.push({ kind: 'illustration', tR: item.tR, tL: item.tL })
      continue
    }
    let tR = item.tR
    let tL = item.tL
    while (i + 1 < items.length && items[i + 1].kind === 'line' && items[i + 1].tR - tL < 0) {
      i++
      tR = Math.min(tR, items[i].tR)
      tL = Math.max(tL, items[i].tL)
    }
    units.push({ kind: 'text', tR, tL })
  }

  if (units.length === 0) return [{ start: 0, end: innerWidth }]

  const boundaryAfter = (index: number): number => {
    if (index === units.length - 1) {
      if (units.length < 2) return units[index].tL
      const gap = units[index].tR - units[index - 1].tL
      return units[index].tL + (gap > 0 ? gap / 2 : 0)
    }
    const gap = units[index + 1].tR - units[index].tL
    return gap >= 0 ? units[index].tL + gap / 2 : units[index].tL
  }

  const pages: PageLayout[] = []
  let i = 0
  while (i < units.length) {
    const unit = units[i]
    if (unit.kind === 'illustration') {
      const pad = Math.max(0, (innerWidth - (unit.tL - unit.tR)) / 2)
      pages.push({ start: unit.tR - pad, end: unit.tL + pad })
      i++
      continue
    }
    const start = i === 0 ? 0 : boundaryAfter(i - 1)
    let j = i
    while (
      j + 1 < units.length &&
      units[j + 1].kind !== 'illustration' &&
      boundaryAfter(j + 1) - start <= innerWidth + 0.01
    ) {
      j++
    }
    pages.push({ start, end: boundaryAfter(j) })
    i = j + 1
  }

  // 最終ページは左側に続きのページがないため、表示幅いっぱいまで広げる。
  // これにより最終ページだけ幅が狭くなって中央に寄ったり、左端の行が
  // マスクに接して文字が欠けたりするのを防ぐ。
  const lastPage = pages[pages.length - 1]
  if (lastPage && lastPage.end - lastPage.start < innerWidth) {
    lastPage.end = lastPage.start + innerWidth
  }
  return pages
}

/**
 * 読書画面。
 * - writing-mode: vertical-rl の連続した帯を translateX でページ送りする
 * - 左25%タップ: 次ページ / 右25%タップ: 前ページ / 中央50%: コントローラ表示切替
 * - 進捗（ページ・進捗率・読了）を IndexedDB に保存し、レイアウト変更後は進捗率から復元
 */
export function ReaderScreen({
  bookId,
  settings,
  onChangeSettings,
  onBackToShelf,
}: ReaderScreenProps) {
  const [data, setData] = useState<ReaderBook | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [errorMessage, setErrorMessage] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  // 本を開いた直後はコントローラを隠し、本文を画面いっぱいに表示する
  const [showChrome, setShowChrome] = useState(false)
  const [showNotes, setShowNotes] = useState(false)
  const [page, setPage] = useState(0)
  const [totalPages, setTotalPages] = useState(1)
  const [layout, setLayout] = useState<Layout>(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    pages: [],
  }))

  const rootRef = useRef<HTMLDivElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const ratioRef = useRef(0)
  const savedProgressRef = useRef<ReaderBook['progress'] | null>(null)
  const saveTimerRef = useRef<number | null>(null)
  const latestProgressRef = useRef<PendingProgress | null>(null)

  // 書籍データの読み込み
  useEffect(() => {
    let cancelled = false
    setData(null)
    setStatus('loading')
    setErrorMessage('')
    setPage(0)
    setTotalPages(1)
    setShowChrome(false)
    setShowNotes(false)
    savedProgressRef.current = null
    latestProgressRef.current = null
    ratioRef.current = 0

    loadReaderBook(bookId)
      .then((loaded) => {
        if (cancelled) return
        if (!loaded) {
          throw new Error('この作品のデータが見つかりませんでした。')
        }
        savedProgressRef.current = loaded.progress ?? null
        ratioRef.current = loaded.progress?.ratio ?? 0
        setData(loaded)
        setStatus('ready')
      })
      .catch((error: unknown) => {
        if (cancelled) return
        console.warn('[akanezora] failed to load book', error)
        setErrorMessage(
          error instanceof Error ? error.message : '作品の読み込みに失敗しました。',
        )
        setStatus('error')
      })

    return () => {
      cancelled = true
    }
  }, [bookId, reloadKey])

  // 現在の進捗率を保持（文字サイズ変更・画面回転時の復元に使う）
  useEffect(() => {
    ratioRef.current = totalPages > 1 ? page / (totalPages - 1) : 0
  }, [page, totalPages])

  // レイアウト計測（実際の行・ルビの位置からページを割り当て、保存位置から復元）
  const measure = useCallback(() => {
    const root = rootRef.current
    const viewportEl = viewportRef.current
    const track = trackRef.current
    if (!root || !viewportEl || !track) return
    const width = viewportEl.clientWidth
    const height = viewportEl.clientHeight
    if (width === 0 || height === 0) return

    const rootStyle = getComputedStyle(root)
    const padX = Number.parseFloat(rootStyle.getPropertyValue('--pad-x')) || PAD_X
    const trackStyle = getComputedStyle(track)
    const fontSize = Number.parseFloat(trackStyle.fontSize) || 16
    const lineStep = Number.parseFloat(trackStyle.lineHeight) || fontSize * LINE_HEIGHT
    const innerWidth = width - 2 * padX

    // 挿絵の表示サイズを確定してから、実際の描画位置を測る。
    // 現在の transform（ページ位置）が掛かったままだと、サブピクセルの丸め誤差で
    // 行のすき間の判定が変わり、計測のたびにページ割りがずれることがある。
    // 計測中だけ transform を外して、常に同じ未変形の座標で測る。
    layoutIllustrations(track, innerWidth, lineStep)
    const prevTransition = track.style.transition
    const prevTransform = track.style.transform
    track.style.transition = 'none'
    track.style.transform = 'none'
    let items: InkItem[] = []
    let pages: PageLayout[] = [{ start: 0, end: innerWidth }]
    try {
      const originRight = track.getBoundingClientRect().right
      items = collectInkItems(track, originRight)
      pages = buildPages(items, innerWidth)
    } finally {
      track.style.transition = prevTransition
      track.style.transform = prevTransform
    }
    // 表紙（1ページ目）を含めた表示上の総ページ数
    const total = Math.max(1, pages.length) + 1

    // 同じレイアウト（総ページ数が一致）なら保存ページを優先し、そうでなければ進捗率から復元する
    const saved = savedProgressRef.current
    let restored: number
    if (saved && saved.totalPages === total) {
      restored = Math.min(total - 1, Math.max(0, saved.page))
    } else {
      const byRatio = Math.round(ratioRef.current * (total - 1))
      // 進捗率が 0 のときだけ表紙（0ページ目）。少しでも読んでいる場合は表紙に戻さない
      restored = ratioRef.current > 0 ? Math.max(1, byRatio) : 0
      restored = Math.min(total - 1, Math.max(0, restored))
    }
    savedProgressRef.current = null
    ratioRef.current = total > 1 ? restored / (total - 1) : 1

    setLayout({ width, height, pages })
    setTotalPages(total)
    setPage(restored)
  }, [])

  // 本文描画・文字サイズ・フォント変更後にレイアウト計測
  useLayoutEffect(() => {
    if (!data) return
    measure()
  }, [data, settings.fontSize, settings.font, measure])

  // ビューポートサイズ変更（画面回転・ウィンドウリサイズ）
  useEffect(() => {
    const viewportEl = viewportRef.current
    if (!viewportEl || !data) return
    const observer = new ResizeObserver(() => measure())
    observer.observe(viewportEl)
    return () => observer.disconnect()
  }, [measure, data])

  // フォントの読み込み完了・切り替え後に再計測する。
  // 起動直後はフォント確定前のレイアウトで計測してしまうことがあるため、
  // フォントが揃った時点でもう一度ページ割りを計算し直す。
  useEffect(() => {
    if (!data) return
    let cancelled = false
    const remeasure = () => {
      if (!cancelled) measure()
    }
    const fontSet = document.fonts
    if (fontSet) {
      fontSet.ready.then(remeasure).catch(() => {})
      fontSet.addEventListener?.('loadingdone', remeasure)
    }
    const frame = window.requestAnimationFrame(remeasure)
    return () => {
      cancelled = true
      window.cancelAnimationFrame(frame)
      fontSet?.removeEventListener?.('loadingdone', remeasure)
    }
  }, [data, measure])

  // 読書位置の保存（デバウンス）
  useEffect(() => {
    if (status !== 'ready' || !data || layout.pages.length === 0) return
    const ratio = totalPages > 1 ? page / (totalPages - 1) : 1
    const pending: PendingProgress = {
      page,
      totalPages,
      ratio,
      finished: page >= totalPages - 1,
    }
    latestProgressRef.current = pending
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null
      const latest = latestProgressRef.current
      if (!latest) return
      void saveProgress({
        bookId,
        ...latest,
        updatedAt: Date.now(),
      }).catch((error: unknown) => {
        console.warn('[akanezora] failed to save progress', error)
      })
    }, 300)
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
    }
  }, [status, data, layout, page, totalPages, bookId])

  // 画面を離れるときに未保存の進捗を書き出す
  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
        const latest = latestProgressRef.current
        if (latest) {
          void saveProgress({
            bookId,
            ...latest,
            updatedAt: Date.now(),
          }).catch((error: unknown) => {
            console.warn('[akanezora] failed to flush progress', error)
          })
        }
      }
    }
  }, [bookId])

  // keepChrome が true のときはコントロールを閉じない（コントローラ内のボタン用）
  const goNext = useCallback(
    (keepChrome = false) => {
      if (status !== 'ready') return
      if (!keepChrome) setShowChrome(false)
      setPage((prev) => Math.min(totalPages - 1, prev + 1))
    },
    [status, totalPages],
  )

  const goPrev = useCallback(
    (keepChrome = false) => {
      if (status !== 'ready') return
      if (!keepChrome) setShowChrome(false)
      setPage((prev) => Math.max(0, prev - 1))
    },
    [status],
  )

  // キーボード（デスクトップ検証・補助）: ← 次ページ / → 前ページ
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft') goNext()
      else if (event.key === 'ArrowRight') goPrev()
      else if (event.key === 'Escape') {
        setShowNotes(false)
        setShowChrome(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [goNext, goPrev])

  // タップゾーン: 左25% 次ページ / 右25% 前ページ / 中央50% コントローラ
  const handleTap = (event: MouseEvent<HTMLDivElement>) => {
    if (status !== 'ready') return
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = (event.clientX - rect.left) / rect.width
    if (ratio < 0.25) goNext()
    else if (ratio > 0.75) goPrev()
    else setShowChrome((prev) => !prev)
  }

  const changeFontSize = (delta: number) => {
    const nextSize = Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, settings.fontSize + delta))
    if (nextSize === settings.fontSize) return
    onChangeSettings({ ...settings, fontSize: nextSize })
  }

  const changeFont = (font: FontKey) => {
    if (font === settings.font) return
    onChangeSettings({ ...settings, font })
  }

  const changeTheme = (theme: ThemePreference) => {
    if (theme === settings.theme) return
    onChangeSettings({ ...settings, theme })
  }

  const handleBack = async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    const latest = latestProgressRef.current
    if (latest) {
      try {
        await saveProgress({ bookId, ...latest, updatedAt: Date.now() })
      } catch (error: unknown) {
        console.warn('[akanezora] failed to save progress before leaving', error)
      }
    }
    await onBackToShelf()
  }

  const progressPercent =
    totalPages > 1
      ? Math.round((page / (totalPages - 1)) * 100)
      : status === 'ready'
        ? 100
        : 0

  // 現在ページの表示窓に合わせて、左右マスクと横方向の移動量を決める。
  // page 0 は表紙のため、本文トラックは最初の本文ページ（page 1 以降は page - 1）を表示する。
  // 表紙表示中は本文の1ページ目を画面の左外に置き、次ページへ進むと左からスライドしてくるようにする。
  const textPage = Math.max(0, page - 1)
  const safePage = layout.pages.length > 0 ? Math.min(textPage, layout.pages.length - 1) : -1
  const currentPageLayout = safePage >= 0 ? layout.pages[safePage] : null
  const pageWidth = currentPageLayout
    ? currentPageLayout.end - currentPageLayout.start
    : Math.max(0, layout.width - 2 * PAD_X)
  const mask = Math.max(0, (layout.width - pageWidth) / 2)
  const coverOffset = page === 0 && layout.pages.length > 0 ? -layout.width : 0
  const tx = (currentPageLayout ? currentPageLayout.start - mask : 0) + coverOffset

  const rootStyle: ReaderStyle = {
    '--font-size': `${settings.fontSize}px`,
    '--line-height': String(LINE_HEIGHT),
    '--mask-left': `${mask}px`,
    '--mask-right': `${mask}px`,
    '--tx': `${tx}px`,
    '--reader-font': fontStack(settings.font),
  }

  const footerLines = data?.body.footerLines ?? []

  return (
    <div ref={rootRef} className="reader-root" style={rootStyle}>
      <div className="reader-viewport" ref={viewportRef}>
        {data && (
          <div
            ref={trackRef}
            className="reader-track"
            // 青空文庫テキストから生成した HTML（エスケープ済み）
            dangerouslySetInnerHTML={{ __html: data.body.bodyHtml }}
          />
        )}
        {data && (
          <div
            className={page === 0 ? 'reader-cover' : 'reader-cover reader-cover--turned'}
            aria-hidden={page !== 0}
          >
            <div className="reader-cover-inner">
              <h1 className="reader-cover-title">
                {data.book.title}
                {data.book.subtitle && (
                  <span className="reader-cover-subtitle">{data.book.subtitle}</span>
                )}
              </h1>
              <span className="reader-cover-rule" aria-hidden="true" />
              <p className="reader-cover-author">{authorLabel(data.book) || '著者不明'}</p>
            </div>
          </div>
        )}
      </div>

      <div className="reader-tap-layer" onClick={handleTap} aria-hidden="true" />

      {status !== 'ready' && (
        <div className="reader-status" role="status">
          {status === 'loading' ? (
            <>
              <strong>茜空</strong>
              <span>読み込み中…</span>
            </>
          ) : (
            <>
              <strong>読み込みに失敗しました</strong>
              <span>{errorMessage}</span>
              <div className="reader-status-actions">
                <button
                  type="button"
                  className="chrome-btn"
                  onClick={() => setReloadKey((key) => key + 1)}
                >
                  再試行
                </button>
                <button type="button" className="chrome-btn" onClick={() => void onBackToShelf()}>
                  本棚に戻る
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {showChrome && status === 'ready' && data && (
        <div className="reader-chrome">
          <header className="chrome-top">
            <div className="chrome-title">
              <strong>
                {data.book.title}
                {data.book.subtitle && (
                  <>
                    {' '}
                    <span className="chrome-subtitle">{data.book.subtitle}</span>
                  </>
                )}
              </strong>
              <span className="chrome-pages">
                {page + 1} / {totalPages} ページ（{progressPercent}%）
              </span>
            </div>
            <div className="chrome-meta">
              {authorLabel(data.book)}・ルビ {data.book.stats.ruby}・外字{' '}
              {data.book.stats.gaiji}・挿絵 {data.book.stats.illustrations}・注記省略{' '}
              {data.book.stats.ignoredNotes}・底本情報 {footerLines.length} 行
            </div>
          </header>

          <footer className="chrome-bottom">
            <div className="chrome-row">
              <button
                type="button"
                className="chrome-btn chrome-btn-primary"
                onClick={() => void handleBack()}
              >
                本棚へ戻る
              </button>
              <span className="spacer" />
              {/* 縦書きは右から左へ進むため、次ページを左、前ページを右に置く */}
              <button
                type="button"
                className="chrome-btn"
                onClick={() => goNext(true)}
                disabled={page >= totalPages - 1}
              >
                ◀ 次ページ
              </button>
              <button
                type="button"
                className="chrome-btn"
                onClick={() => goPrev(true)}
                disabled={page === 0}
              >
                前ページ ▶
              </button>
            </div>

            <input
              className="chrome-slider"
              type="range"
              min={0}
              max={Math.max(0, totalPages - 1)}
              step={1}
              value={page}
              aria-label="ページ位置"
              onChange={(event) => setPage(Number(event.target.value))}
            />

            <div className="chrome-row">
              <span className="chrome-label">文字</span>
              <button
                type="button"
                className="chrome-btn"
                aria-label="文字を小さく"
                onClick={() => changeFontSize(-1)}
                disabled={settings.fontSize <= MIN_FONT_SIZE}
              >
                −
              </button>
              <span className="chrome-label chrome-num">{settings.fontSize}px</span>
              <button
                type="button"
                className="chrome-btn"
                aria-label="文字を大きく"
                onClick={() => changeFontSize(1)}
                disabled={settings.fontSize >= MAX_FONT_SIZE}
              >
                ＋
              </button>
              <span className="spacer" />
              <button
                type="button"
                className="chrome-btn"
                onClick={() => setShowNotes(true)}
                disabled={footerLines.length === 0}
              >
                底本情報
              </button>
            </div>

            <div className="chrome-row">
              <span className="chrome-label">フォント</span>
              {FONT_OPTIONS.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  className="chrome-btn"
                  aria-pressed={settings.font === option.key}
                  onClick={() => changeFont(option.key)}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <div className="chrome-row">
              <span className="chrome-label">テーマ</span>
              {THEME_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className="chrome-btn"
                  aria-pressed={settings.theme === option.value}
                  onClick={() => changeTheme(option.value)}
                >
                  {option.label}
                </button>
              ))}
              <span className="spacer" />
              <span className="chrome-label">中央タップで閉じる</span>
            </div>
          </footer>
        </div>
      )}

      {showNotes && data && (
        <div
          className="reader-sheet-backdrop"
          onClick={() => setShowNotes(false)}
          role="presentation"
        >
          <div
            className="reader-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="底本情報"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="reader-sheet-head">
              <strong>底本情報</strong>
              <button type="button" className="chrome-btn" onClick={() => setShowNotes(false)}>
                閉じる
              </button>
            </header>
            <div className="reader-sheet-body">
              {footerLines.length > 0 ? (
                footerLines.map((line, index) => <p key={index}>{line}</p>)
              ) : (
                <p>底本情報はありません。</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
