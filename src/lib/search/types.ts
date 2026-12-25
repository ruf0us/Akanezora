/** 検索インデックス（public/search/*.json）の型定義 */

export interface WorkAuthor {
  id: string
  name: string
  role: string
}

export interface WorkSummary {
  id: string
  title: string
  titleKana: string
  /** 副題（例: 「01 第一巻」）。ない作品は空文字 */
  subtitle: string
  subtitleKana: string
  sortKey: string
  cardUrl: string
  textUrl: string
  mirrorPath: string
  copyright: string
  updatedAt: string
  authors: WorkAuthor[]
}

export interface PersonWork {
  id: string
  title: string
  titleKana: string
  subtitle: string
  subtitleKana: string
  sortKey: string
  cardUrl: string
  copyright: string
  mirrorPath: string
}

export interface PersonSummary {
  id: string
  name: string
  kana: string
  sortKey: string
  roles: string[]
  works: PersonWork[]
}

export interface SearchRow {
  id: string
  label: string
  works: number
  persons: number
}

export interface SearchManifest {
  generatedAt: string
  source: string
  works: number
  persons: number
  rows: SearchRow[]
}
