/**
 * 本棚（ダウンロード済み書籍）の操作。
 * 検索結果の作品情報を受け取り、ミラーから本文を取得・パースして IndexedDB に保存する。
 */
import { fetchAozoraText } from './aozora/mirror'
import { parseAozoraText } from './aozora/parse'
import {
  deleteBookData,
  getBody,
  getBook,
  getCurrentBookId,
  getProgress,
  saveDownloadedBook,
  setCurrentBookId,
  type BodyRecord,
  type BookRecord,
  type ProgressRecord,
} from './db'
import type { WorkSummary } from './search/types'

export class DownloadError extends Error {
  readonly officialUrl?: string

  constructor(message: string, officialUrl?: string) {
    super(message)
    this.name = 'DownloadError'
    this.officialUrl = officialUrl
  }
}

function errorSummary(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`
  return String(error)
}

/** 失敗時の切り分け用に、例外・Service Worker の状態・表示中の画面ビルドをまとめる */
async function describeFailure(error: unknown): Promise<string> {
  const asset =
    Array.from(document.querySelectorAll<HTMLScriptElement>('script[src]'))
      .map((script) => script.src.split('/').pop() ?? '')
      .find((name) => name.startsWith('index-')) ?? '不明'
  let swState = '非対応'
  if ('serviceWorker' in navigator) {
    if (navigator.serviceWorker.controller) {
      const hasOldCache =
        typeof caches !== 'undefined' ? await caches.has('aozora-text-v1').catch(() => false) : false
      swState = `あり${hasOldCache ? '（旧本文キャッシュあり）' : ''}`
    } else {
      swState = 'なし'
    }
  }
  return `詳細: ${errorSummary(error)} / SW: ${swState} / 画面: ${asset}`
}

/** 作品をダウンロードして保存する。すでに保存済みならそのまま返す。 */
export async function downloadWork(work: WorkSummary): Promise<BookRecord> {
  const existing = await getBook(work.id)
  if (existing) return existing

  let raw: string
  try {
    raw = await fetchAozoraText(work.mirrorPath)
  } catch (error) {
    console.warn('[akanezora] download failed', error)
    if (work.copyright === 'あり') {
      throw new DownloadError(
        'この作品は著作権が存続しているため、アプリに同梱していません。青空文庫の公式ページでお読みください。',
        work.cardUrl || undefined,
      )
    }
    throw new DownloadError(
      `本文の取得に失敗しました。通信状況を確認して、再試行してください。（${await describeFailure(error)}）`,
    )
  }

  let parsed: ReturnType<typeof parseAozoraText>
  try {
    parsed = parseAozoraText(raw, work.mirrorPath)
  } catch (error) {
    console.warn('[akanezora] parse failed', error)
    throw new DownloadError(`本文の解析に失敗しました。（${await describeFailure(error)}）`)
  }

  const book: BookRecord = {
    id: work.id,
    title: work.title || parsed.title,
    titleKana: work.titleKana,
    subtitle: work.subtitle ?? '',
    authors: work.authors.map((author) => author.name),
    copyright: work.copyright,
    cardUrl: work.cardUrl,
    mirrorPath: work.mirrorPath,
    downloadedAt: Date.now(),
    stats: parsed.stats,
  }
  const body: BodyRecord = {
    bookId: work.id,
    bodyHtml: parsed.bodyHtml,
    footerLines: parsed.footerLines,
  }
  try {
    await saveDownloadedBook(book, body)
  } catch (error) {
    console.warn('[akanezora] save failed', error)
    throw new DownloadError(
      `端末への保存に失敗しました。空き容量を確認してください。（${await describeFailure(error)}）`,
    )
  }
  return book
}

export async function removeBook(bookId: string): Promise<void> {
  await deleteBookData(bookId)
  const current = await getCurrentBookId()
  if (current === bookId) await setCurrentBookId(null)
}

export interface ReaderBook {
  book: BookRecord
  body: BodyRecord
  progress: ProgressRecord | undefined
}

export async function loadReaderBook(bookId: string): Promise<ReaderBook | null> {
  const [book, body, progress] = await Promise.all([getBook(bookId), getBody(bookId), getProgress(bookId)])
  if (!book || !body) return null
  return { book, body, progress }
}

export function authorLabel(book: Pick<BookRecord, 'authors'>): string {
  return book.authors.join('／')
}

/** 画面表示用のタイトル。副題があれば作品名に続けて全角スペース区切りで副題を付ける */
export function bookTitleWithSubtitle(book: Pick<BookRecord, 'title' | 'subtitle'>): string {
  return book.subtitle ? `${book.title}\u3000${book.subtitle}` : book.title
}
