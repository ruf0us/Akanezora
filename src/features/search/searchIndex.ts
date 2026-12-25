/**
 * 検索インデックス（public/search/）の読み込みと検索処理。
 * 行別 JSON は一度読み込んだらモジュール内に保持する。
 */
import type {
  PersonSummary,
  PersonWork,
  SearchManifest,
  WorkSummary,
} from '../../lib/search/types'

const SEARCH_BASE = `${import.meta.env.BASE_URL}search/`

export class SearchDataError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SearchDataError'
  }
}

async function fetchJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${SEARCH_BASE}${path}`, { signal })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    console.warn('[akanezora] search data fetch failed', path, error)
    throw new SearchDataError('検索データの読み込みに失敗しました。通信状況を確認して、再試行してください。')
  }
  if (!res.ok) {
    console.warn('[akanezora] search data http error', path, res.status)
    throw new SearchDataError(`検索データの読み込みに失敗しました (HTTP ${res.status})`)
  }
  try {
    return (await res.json()) as T
  } catch {
    throw new SearchDataError('検索データの形式が正しくありません。')
  }
}

function cached<T>(map: Map<string, Promise<T>>, key: string, loader: () => Promise<T>): Promise<T> {
  const existing = map.get(key)
  if (existing) return existing
  const promise = loader().catch((error) => {
    map.delete(key)
    throw error
  })
  map.set(key, promise)
  return promise
}

const manifestCache = new Map<string, Promise<SearchManifest>>()
const workRowCache = new Map<string, Promise<WorkSummary[]>>()
const personRowCache = new Map<string, Promise<PersonSummary[]>>()
const allWorksCache = new Map<string, Promise<WorkSummary[]>>()
const allPersonsCache = new Map<string, Promise<PersonSummary[]>>()

export function loadManifest(): Promise<SearchManifest> {
  return cached(manifestCache, 'manifest', () => fetchJson<SearchManifest>('manifest.json'))
}

export async function loadWorkRow(rowId: string): Promise<WorkSummary[]> {
  const manifest = await loadManifest()
  const row = manifest.rows.find((r) => r.id === rowId)
  if (!row || row.works === 0) return []
  return cached(workRowCache, rowId, () => fetchJson<WorkSummary[]>(`works/${rowId}.json`))
}

export async function loadPersonRow(rowId: string): Promise<PersonSummary[]> {
  const manifest = await loadManifest()
  const row = manifest.rows.find((r) => r.id === rowId)
  if (!row || row.persons === 0) return []
  return cached(personRowCache, rowId, () => fetchJson<PersonSummary[]>(`persons/${rowId}.json`))
}

/** 全文検索用に全作品を読み込む（初回のみ通信） */
export function loadAllWorks(): Promise<WorkSummary[]> {
  return cached(allWorksCache, 'all', async () => {
    const manifest = await loadManifest()
    const rows = manifest.rows.filter((row) => row.works > 0)
    const chunks = await Promise.all(rows.map((row) => loadWorkRow(row.id)))
    return chunks.flat()
  })
}

/** 全文検索用に全作家を読み込む（初回のみ通信） */
export function loadAllPersons(): Promise<PersonSummary[]> {
  return cached(allPersonsCache, 'all', async () => {
    const manifest = await loadManifest()
    const rows = manifest.rows.filter((row) => row.persons > 0)
    const chunks = await Promise.all(rows.map((row) => loadPersonRow(row.id)))
    return chunks.flat()
  })
}

/** 検索用の正規化（NFKC・小文字化・カタカナ→ひらがな・空白除去） */
export function normalizeSearchText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
    .replace(/\s+/g, '')
}

export interface DanDef {
  id: string
  label: string
  /** この段に含まれる先頭文字（濁音・半濁音・小書き文字も同じ段に含める）。null は絞り込みなし */
  chars: string[] | null
}

const ALL_DAN: DanDef[] = [{ id: 'all', label: 'すべて', chars: null }]

/** 行（あ行・か行…）ごとの段の定義 */
const ROW_DANS: Record<string, DanDef[]> = {
  a: [
    { id: 'a', label: 'あ', chars: ['あ', 'ぁ'] },
    { id: 'i', label: 'い', chars: ['い', 'ぃ'] },
    { id: 'u', label: 'う', chars: ['う', 'ぅ'] },
    { id: 'e', label: 'え', chars: ['え', 'ぇ'] },
    { id: 'o', label: 'お', chars: ['お', 'ぉ'] },
  ],
  ka: [
    { id: 'ka', label: 'か', chars: ['か', 'が'] },
    { id: 'ki', label: 'き', chars: ['き', 'ぎ'] },
    { id: 'ku', label: 'く', chars: ['く', 'ぐ'] },
    { id: 'ke', label: 'け', chars: ['け', 'げ'] },
    { id: 'ko', label: 'こ', chars: ['こ', 'ご'] },
  ],
  sa: [
    { id: 'sa', label: 'さ', chars: ['さ', 'ざ'] },
    { id: 'shi', label: 'し', chars: ['し', 'じ'] },
    { id: 'su', label: 'す', chars: ['す', 'ず'] },
    { id: 'se', label: 'せ', chars: ['せ', 'ぜ'] },
    { id: 'so', label: 'そ', chars: ['そ', 'ぞ'] },
  ],
  ta: [
    { id: 'ta', label: 'た', chars: ['た', 'だ'] },
    { id: 'chi', label: 'ち', chars: ['ち', 'ぢ'] },
    { id: 'tsu', label: 'つ', chars: ['つ', 'づ', 'っ'] },
    { id: 'te', label: 'て', chars: ['て', 'で'] },
    { id: 'to', label: 'と', chars: ['と', 'ど'] },
  ],
  na: [
    { id: 'na', label: 'な', chars: ['な'] },
    { id: 'ni', label: 'に', chars: ['に'] },
    { id: 'nu', label: 'ぬ', chars: ['ぬ'] },
    { id: 'ne', label: 'ね', chars: ['ね'] },
    { id: 'no', label: 'の', chars: ['の'] },
  ],
  ha: [
    { id: 'ha', label: 'は', chars: ['は', 'ば', 'ぱ'] },
    { id: 'hi', label: 'ひ', chars: ['ひ', 'び', 'ぴ'] },
    { id: 'fu', label: 'ふ', chars: ['ふ', 'ぶ', 'ぷ'] },
    { id: 'he', label: 'へ', chars: ['へ', 'べ', 'ぺ'] },
    { id: 'ho', label: 'ほ', chars: ['ほ', 'ぼ', 'ぽ'] },
  ],
  ma: [
    { id: 'ma', label: 'ま', chars: ['ま'] },
    { id: 'mi', label: 'み', chars: ['み'] },
    { id: 'mu', label: 'む', chars: ['む'] },
    { id: 'me', label: 'め', chars: ['め'] },
    { id: 'mo', label: 'も', chars: ['も'] },
  ],
  ya: [
    { id: 'ya', label: 'や', chars: ['や', 'ゃ'] },
    { id: 'yu', label: 'ゆ', chars: ['ゆ', 'ゅ'] },
    { id: 'yo', label: 'よ', chars: ['よ', 'ょ'] },
  ],
  ra: [
    { id: 'ra', label: 'ら', chars: ['ら'] },
    { id: 'ri', label: 'り', chars: ['り'] },
    { id: 'ru', label: 'る', chars: ['る'] },
    { id: 're', label: 'れ', chars: ['れ'] },
    { id: 'ro', label: 'ろ', chars: ['ろ'] },
  ],
  wa: [
    { id: 'wa', label: 'わ', chars: ['わ', 'ゎ', 'ゐ'] },
    { id: 'wo', label: 'を', chars: ['を', 'ゑ'] },
    { id: 'n', label: 'ん', chars: ['ん'] },
  ],
}

export function getRowDans(rowId: string): DanDef[] {
  return ROW_DANS[rowId] ?? ALL_DAN
}

export function findRowDan(rowId: string, danId: string): DanDef {
  const dans = getRowDans(rowId)
  return dans.find((dan) => dan.id === danId) ?? dans[0]
}

/** ソート用読みの先頭1文字（小文字化・トリム済み） */
export function firstSortChar(sortKey: string): string {
  return Array.from((sortKey ?? '').trim().toLowerCase())[0] ?? ''
}

/** 行の全件から、指定した段の先頭文字で始まる項目だけを絞り込む */
export function filterByDan<T extends { sortKey: string }>(items: T[], dan: DanDef): T[] {
  if (!dan.chars) return items
  const chars = new Set(dan.chars)
  return items.filter((item) => chars.has(firstSortChar(item.sortKey)))
}

export function searchWorks(works: WorkSummary[], query: string): WorkSummary[] {
  const q = normalizeSearchText(query)
  if (!q) return []
  const scored: { work: WorkSummary; score: number }[] = []
  for (const work of works) {
    const title = normalizeSearchText(work.title)
    const kana = normalizeSearchText(work.titleKana || work.sortKey)
    const subtitle = normalizeSearchText(work.subtitle ?? '')
    const subtitleKana = normalizeSearchText(work.subtitleKana ?? '')
    const fullTitle = title + subtitle
    let score = -1
    if (title === q || kana === q) score = 4
    else if (
      title.startsWith(q) ||
      kana.startsWith(q) ||
      (subtitle !== '' && (subtitle.startsWith(q) || subtitleKana.startsWith(q)))
    )
      score = 3
    else if (
      title.includes(q) ||
      kana.includes(q) ||
      fullTitle.includes(q) ||
      (subtitleKana !== '' && subtitleKana.includes(q))
    )
      score = 2
    else if (work.authors.some((author) => normalizeSearchText(author.name).includes(q))) score = 1
    if (score >= 0) scored.push({ work, score })
  }
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.work.sortKey.localeCompare(b.work.sortKey, 'ja') ||
      (a.work.subtitle ?? '').localeCompare(b.work.subtitle ?? '', 'ja') ||
      a.work.id.localeCompare(b.work.id),
  )
  return scored.map((item) => item.work)
}

export function searchPersons(persons: PersonSummary[], query: string): PersonSummary[] {
  const q = normalizeSearchText(query)
  if (!q) return []
  const scored: { person: PersonSummary; score: number }[] = []
  for (const person of persons) {
    const name = normalizeSearchText(person.name)
    const kana = normalizeSearchText(person.kana || person.sortKey)
    let score = -1
    if (name === q || kana === q) score = 3
    else if (name.startsWith(q) || kana.startsWith(q)) score = 2
    else if (name.includes(q) || kana.includes(q)) score = 1
    if (score >= 0) scored.push({ person, score })
  }
  scored.sort((a, b) => b.score - a.score || a.person.sortKey.localeCompare(b.person.sortKey, 'ja'))
  return scored.map((item) => item.person)
}

/** 作家の作品一覧（PersonWork）をダウンロード用の WorkSummary に変換する */
export function workFromPerson(person: PersonSummary, personWork: PersonWork): WorkSummary {
  return {
    id: personWork.id,
    title: personWork.title,
    titleKana: personWork.titleKana,
    subtitle: personWork.subtitle ?? '',
    subtitleKana: personWork.subtitleKana ?? '',
    sortKey: personWork.sortKey,
    cardUrl: personWork.cardUrl,
    textUrl: '',
    mirrorPath: personWork.mirrorPath,
    copyright: personWork.copyright,
    updatedAt: '',
    authors: [{ id: person.id, name: person.name, role: person.roles[0] ?? '著者' }],
  }
}
