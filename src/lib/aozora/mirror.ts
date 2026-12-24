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

export function mirrorTextUrl(mirrorPath: string, base: string = MIRROR_TEXT_BASES[0]): string {
  return (
    base +
    mirrorPath
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/')
  )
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

  for (const base of MIRROR_TEXT_BASES) {
    const host = mirrorTextHost(base)
    try {
      const res = await fetch(mirrorTextUrl(mirrorPath, base), { signal })
      if (!res.ok) {
        console.warn('[akanezora] text fetch http error', host, res.status)
        failures.push(`${host}: HTTP ${res.status}`)
        continue
      }
      const buffer = await res.arrayBuffer()
      return new TextDecoder('shift_jis').decode(buffer)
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
