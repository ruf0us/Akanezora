/**
 * IndexedDB（idb）のアクセス層。
 * ストア: books（書誌） / bodies（本文 HTML） / progress（読書位置） / appState（アプリ状態）
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { ParseStats } from './aozora/parse'

export interface BookRecord {
  /** 作品 ID */
  id: string
  title: string
  titleKana: string
  /** 副題。副題なしは空文字（副題対応前に保存された旧データでは未定義のことがある） */
  subtitle: string
  authors: string[]
  copyright: string
  cardUrl: string
  mirrorPath: string
  downloadedAt: number
  stats: ParseStats
}

export interface BodyRecord {
  bookId: string
  bodyHtml: string
  footerLines: string[]
}

export interface ProgressRecord {
  bookId: string
  page: number
  totalPages: number
  /** 進捗率（0〜1）。レイアウト変更後のページ復元に使う */
  ratio: number
  finished: boolean
  updatedAt: number
}

interface AppStateRecord {
  key: string
  value: unknown
}

interface AkanezoraDB extends DBSchema {
  books: {
    key: string
    value: BookRecord
  }
  bodies: {
    key: string
    value: BodyRecord
  }
  progress: {
    key: string
    value: ProgressRecord
  }
  appState: {
    key: string
    value: AppStateRecord
  }
}

const DB_NAME = 'akanezora'
const DB_VERSION = 1

let dbPromise: Promise<IDBPDatabase<AkanezoraDB>> | null = null

function getDb(): Promise<IDBPDatabase<AkanezoraDB>> {
  if (!dbPromise) {
    dbPromise = openDB<AkanezoraDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' })
        if (!db.objectStoreNames.contains('bodies'))
          db.createObjectStore('bodies', { keyPath: 'bookId' })
        if (!db.objectStoreNames.contains('progress'))
          db.createObjectStore('progress', { keyPath: 'bookId' })
        if (!db.objectStoreNames.contains('appState'))
          db.createObjectStore('appState', { keyPath: 'key' })
      },
    })
  }
  return dbPromise
}

/* ---------------- books / bodies ---------------- */

export async function listBooks(): Promise<BookRecord[]> {
  const db = await getDb()
  const books = await db.getAll('books')
  return books.sort((a, b) => b.downloadedAt - a.downloadedAt)
}

export async function getBook(bookId: string): Promise<BookRecord | undefined> {
  const db = await getDb()
  return db.get('books', bookId)
}

export async function getBody(bookId: string): Promise<BodyRecord | undefined> {
  const db = await getDb()
  return db.get('bodies', bookId)
}

/** 書誌と本文をまとめて保存する */
export async function saveDownloadedBook(book: BookRecord, body: BodyRecord): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['books', 'bodies'], 'readwrite')
  await Promise.all([tx.objectStore('books').put(book), tx.objectStore('bodies').put(body), tx.done])
}

/** 書誌・本文・進捗をまとめて削除する */
export async function deleteBookData(bookId: string): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['books', 'bodies', 'progress'], 'readwrite')
  await Promise.all([
    tx.objectStore('books').delete(bookId),
    tx.objectStore('bodies').delete(bookId),
    tx.objectStore('progress').delete(bookId),
    tx.done,
  ])
}

/* ---------------- progress ---------------- */

export async function getProgress(bookId: string): Promise<ProgressRecord | undefined> {
  const db = await getDb()
  return db.get('progress', bookId)
}

export async function listProgress(): Promise<Record<string, ProgressRecord>> {
  const db = await getDb()
  const all = await db.getAll('progress')
  return Object.fromEntries(all.map((p) => [p.bookId, p]))
}

export async function saveProgress(progress: ProgressRecord): Promise<void> {
  const db = await getDb()
  await db.put('progress', progress)
}

/* ---------------- appState ---------------- */

export async function getAppState<T>(key: string, fallback: T): Promise<T> {
  const db = await getDb()
  const record = await db.get('appState', key)
  return record === undefined ? fallback : (record.value as T)
}

export async function setAppState<T>(key: string, value: T): Promise<void> {
  const db = await getDb()
  await db.put('appState', { key, value })
}

const CURRENT_BOOK_KEY = 'currentBookId'

export async function getCurrentBookId(): Promise<string | null> {
  return getAppState<string | null>(CURRENT_BOOK_KEY, null)
}

export async function setCurrentBookId(bookId: string | null): Promise<void> {
  if (bookId === null) {
    await setAppState<string | null>(CURRENT_BOOK_KEY, null)
  } else {
    await setAppState<string>(CURRENT_BOOK_KEY, bookId)
  }
}
