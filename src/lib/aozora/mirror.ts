/**
 * 青空文庫テキストの取得層（フェーズ0検証用）。
 * 本文は CORS 対応の GitHub ミラー（aozorahack/aozorabunko_text）から取得する。
 * 画像は公式サイトの URL を組み立てて <img> で表示する（CORS 不要）。
 */
export const MIRROR_RAW_BASE =
  'https://raw.githubusercontent.com/aozorahack/aozorabunko_text/master/'

export const AOZORA_OFFICIAL_BASE = 'https://www.aozora.gr.jp/'

export function mirrorTextUrl(mirrorPath: string): string {
  return (
    MIRROR_RAW_BASE +
    mirrorPath
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/')
  )
}

export async function fetchAozoraText(
  mirrorPath: string,
  signal?: AbortSignal,
): Promise<string> {
  const res = await fetch(mirrorTextUrl(mirrorPath), { signal })
  if (!res.ok) throw new Error(`本文の取得に失敗しました (HTTP ${res.status})`)
  const buffer = await res.arrayBuffer()
  return new TextDecoder('shift_jis').decode(buffer)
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
