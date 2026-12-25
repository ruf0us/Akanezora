/**
 * 青空文庫テキストの取得層。
 * 本文は CORS 対応の GitHub ミラー（aozorahack/aozorabunko_text）から取得する。
 * GitHub raw はレート制限（HTTP 429）になることがあるため、CDN を優先して順にフォールバックする。
 * 画像は公式サイトの URL を組み立てて <img> で表示する（CORS 不要）。
 */
export const AOZORA_OFFICIAL_BASE = 'https://www.aozora.gr.jp/'

/** 本文テキストの取得元（上から順に試す） */
export const MIRROR_TEXT_BASES = [
  // jsDelivr（GitHub リポジトリの CDN 配信、CORS 対応）
  'https://cdn.jsdelivr.net/gh/aozorahack/aozorabunko_text@master/',
  // raw.githack（GitHub raw の CDN プロキシ、CORS 対応）
  'https://raw.githack.com/aozorahack/aozorabunko_text/master/',
  // GitHub raw（直取得）
  'https://raw.githubusercontent.com/aozorahack/aozorabunko_text/master/',
]

export function mirrorTextHost(base: string): string {
  try {
    return new URL(base).host
  } catch {
    return base
  }
}

function encodeMirrorPath(mirrorPath: string): string {
  return mirrorPath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

export function mirrorTextUrl(mirrorPath: string, base: string = MIRROR_TEXT_BASES[0]): string {
  return base + encodeMirrorPath(mirrorPath)
}

const SYNCED_MANIFEST_URL = `${import.meta.env.BASE_URL}texts/manifest.json`
const SYNCED_TEXT_BASE = `${import.meta.env.BASE_URL}texts/`

let syncedPathsPromise: Promise<Set<string> | null> | null = null

/** 公式サイトから同期して同梱した本文の一覧を読み込む（初回のみ通信） */
function loadSyncedTextPaths(): Promise<Set<string> | null> {
  if (syncedPathsPromise) return syncedPathsPromise
  syncedPathsPromise = (async () => {
    try {
      const res = await fetch(SYNCED_MANIFEST_URL)
      if (!res.ok) return null
      const data = (await res.json()) as { paths?: unknown }
      if (!Array.isArray(data.paths)) return null
      return new Set(data.paths.filter((path): path is string => typeof path === 'string'))
    } catch (error) {
      console.warn('[akanezora] synced text manifest fetch failed', error)
      syncedPathsPromise = null
      return null
    }
  })()
  return syncedPathsPromise
}

export function syncedTextUrl(mirrorPath: string): string {
  return SYNCED_TEXT_BASE + encodeMirrorPath(mirrorPath)
}

function decodeShiftJis(buffer: ArrayBuffer): string {
  return new TextDecoder('shift_jis').decode(buffer)
}

/**
 * 本文テキストを取得して Shift_JIS でデコードする。
 * 取得元がレート制限や障害で失敗した場合は、次の取得元へフォールバックする。
 */
export async function fetchAozoraText(
  mirrorPath: string,
  signal?: AbortSignal,
): Promise<string> {
  const failures: string[] = []

  // 公式サイトから同期して同梱した本文があれば最優先で使う（同一オリジン）
  const syncedPaths = await loadSyncedTextPaths()
  if (syncedPaths?.has(mirrorPath)) {
    try {
      const res = await fetch(syncedTextUrl(mirrorPath), { signal })
      if (res.ok) return decodeShiftJis(await res.arrayBuffer())
      console.warn('[akanezora] synced text http error', res.status)
      failures.push(`同梱テキスト: HTTP ${res.status}`)
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error
      console.warn('[akanezora] synced text fetch error', error)
      failures.push(`同梱テキスト: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  for (const base of MIRROR_TEXT_BASES) {
    const host = mirrorTextHost(base)
    try {
      const res = await fetch(mirrorTextUrl(mirrorPath, base), { signal })
      if (!res.ok) {
        console.warn('[akanezora] text fetch http error', host, res.status)
        failures.push(`${host}: HTTP ${res.status}`)
        continue
      }
      return decodeShiftJis(await res.arrayBuffer())
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error
      console.warn('[akanezora] text fetch error', host, error)
      failures.push(`${host}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  throw new Error(`本文の取得に失敗しました (${failures.join(' / ')})`)
}

/** `cards/000009/files/8_ruby_31219/8_ruby_31219.txt` → `000009` */
export function personIdFromMirrorPath(mirrorPath: string): string | null {
  return mirrorPath.match(/^cards\/(\d+)\//)?.[1] ?? null
}

export function illustrationUrl(personId: string, fileName: string): string {
  return `${AOZORA_OFFICIAL_BASE}cards/${personId}/files/${encodeURIComponent(fileName)}`
}

export function gaijiUrl(men: string, ku: string, ten: string): string {
  return `${AOZORA_OFFICIAL_BASE}gaiji/${men}-${ku}/${men}-${ku}-${ten}.png`
}
