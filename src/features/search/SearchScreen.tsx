import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BookRecord } from '../../lib/db'
import { DownloadError, downloadWork } from '../../lib/library'
import type {
  PersonSummary,
  PersonWork,
  SearchManifest,
  WorkSummary,
} from '../../lib/search/types'
import {
  filterByDan,
  findRowDan,
  getRowDans,
  loadAllPersons,
  loadAllWorks,
  loadManifest,
  loadPersonRow,
  loadWorkRow,
  searchPersons,
  searchWorks,
  workFromPerson,
} from './searchIndex'
import './search.css'

interface SearchScreenProps {
  books: BookRecord[]
  onDownloaded: () => Promise<void> | void
  onOpenBook: (bookId: string) => Promise<void> | void
  onOpenBookshelf: () => void
}

type Mode = 'works' | 'persons'

interface DownloadErrorState {
  message: string
  officialUrl?: string
}

interface ListState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  works: WorkSummary[]
  persons: PersonSummary[]
  error: string
  searching: boolean
}

const EMPTY_LIST: ListState = {
  status: 'idle',
  works: [],
  persons: [],
  error: '',
  searching: false,
}

const PAGE_SIZE = 100
const QUERY_DEBOUNCE_MS = 200

export function SearchScreen({
  books,
  onDownloaded,
  onOpenBook,
  onOpenBookshelf,
}: SearchScreenProps) {
  const [mode, setMode] = useState<Mode>('works')
  const [query, setQuery] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [rowId, setRowId] = useState('a')
  const [danId, setDanId] = useState('a')
  const [selectedPerson, setSelectedPerson] = useState<PersonSummary | null>(null)

  const [manifest, setManifest] = useState<SearchManifest | null>(null)
  const [manifestStatus, setManifestStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [manifestError, setManifestError] = useState('')
  const [manifestRetry, setManifestRetry] = useState(0)

  const [list, setList] = useState<ListState>(EMPTY_LIST)
  const [listRetry, setListRetry] = useState(0)
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)

  const [downloads, setDownloads] = useState<Record<string, 'downloading'>>({})
  const [downloadErrors, setDownloadErrors] = useState<Record<string, DownloadErrorState>>({})

  const screenRef = useRef<HTMLDivElement>(null)

  const downloadedIds = useMemo(() => new Set(books.map((book) => book.id)), [books])
  const dans = useMemo(() => getRowDans(rowId), [rowId])

  const scrollToTop = useCallback(() => {
    screenRef.current?.scrollTo({ top: 0 })
  }, [])

  // 検索語のデバウンス
  useEffect(() => {
    const trimmed = query.trim()
    if (trimmed === appliedQuery) return
    const timer = window.setTimeout(() => setAppliedQuery(trimmed), QUERY_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [query, appliedQuery])

  // マニフェスト読み込み
  useEffect(() => {
    let cancelled = false
    setManifestStatus('loading')
    setManifestError('')
    loadManifest()
      .then((loaded) => {
        if (cancelled) return
        setManifest(loaded)
        setManifestStatus('ready')
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setManifestError(error instanceof Error ? error.message : '検索データの読み込みに失敗しました。')
        setManifestStatus('error')
      })
    return () => {
      cancelled = true
    }
  }, [manifestRetry])

  // 行リスト／全文検索の読み込み
  useEffect(() => {
    if (manifestStatus !== 'ready' || !manifest || selectedPerson) return
    let cancelled = false
    const useQuery = appliedQuery !== ''
    setList({ ...EMPTY_LIST, status: 'loading', searching: useQuery })
    setVisibleCount(PAGE_SIZE)

    const run = async () => {
      try {
        const dan = findRowDan(rowId, danId)
        if (mode === 'works') {
          const items = useQuery
            ? searchWorks(await loadAllWorks(), appliedQuery)
            : filterByDan(await loadWorkRow(rowId), dan)
          if (cancelled) return
          setList({ ...EMPTY_LIST, status: 'ready', works: items, searching: useQuery })
        } else {
          const items = useQuery
            ? searchPersons(await loadAllPersons(), appliedQuery)
            : filterByDan(await loadPersonRow(rowId), dan)
          if (cancelled) return
          setList({ ...EMPTY_LIST, status: 'ready', persons: items, searching: useQuery })
        }
      } catch (error: unknown) {
        if (cancelled || (error instanceof DOMException && error.name === 'AbortError')) return
        setList({
          ...EMPTY_LIST,
          status: 'error',
          searching: useQuery,
          error: error instanceof Error ? error.message : '検索データの読み込みに失敗しました。',
        })
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [manifestStatus, manifest, mode, appliedQuery, rowId, danId, listRetry, selectedPerson])

  const handleDownload = useCallback(
    async (work: WorkSummary) => {
      setDownloadErrors((prev) => {
        if (!(work.id in prev)) return prev
        const next = { ...prev }
        delete next[work.id]
        return next
      })
      setDownloads((prev) => ({ ...prev, [work.id]: 'downloading' }))
      try {
        await downloadWork(work)
        await onDownloaded()
        setDownloads((prev) => {
          const next = { ...prev }
          delete next[work.id]
          return next
        })
      } catch (error: unknown) {
        setDownloads((prev) => {
          const next = { ...prev }
          delete next[work.id]
          return next
        })
        console.warn('[akanezora] download error', error)
        setDownloadErrors((prev) => ({
          ...prev,
          [work.id]: {
            message: error instanceof Error ? error.message : 'ダウンロードに失敗しました。',
            officialUrl: error instanceof DownloadError ? error.officialUrl : undefined,
          },
        }))
      }
    },
    [onDownloaded],
  )

  const changeMode = (next: Mode) => {
    if (next === mode && !selectedPerson) return
    setMode(next)
    setSelectedPerson(null)
    scrollToTop()
  }

  // 行を選ぶと検索語をクリアし、その行の最初の段（あ行なら「あ」段）に切り替える
  const selectRow = (nextRowId: string) => {
    setQuery('')
    setAppliedQuery('')
    setRowId(nextRowId)
    setDanId(getRowDans(nextRowId)[0]?.id ?? 'all')
    setSelectedPerson(null)
    scrollToTop()
  }

  const selectDan = (nextDanId: string) => {
    setQuery('')
    setAppliedQuery('')
    setDanId(nextDanId)
    setSelectedPerson(null)
    scrollToTop()
  }

  const selectPerson = (person: PersonSummary) => {
    setSelectedPerson(person)
    scrollToTop()
  }

  const rowLabel = manifest?.rows.find((row) => row.id === rowId)?.label ?? ''
  const currentDan = findRowDan(rowId, danId)
  // かな行は「あ行 あ段」のように行と段を示す（英数・他は行全体）
  const browseLabel = currentDan.chars
    ? `「${rowLabel}行 ${currentDan.label}段」`
    : `「${rowLabel}」`

  const personWorks = useMemo(() => {
    if (!selectedPerson) return []
    return [...selectedPerson.works].sort(
      (a, b) =>
        a.sortKey.localeCompare(b.sortKey, 'ja') ||
        (a.subtitle ?? '').localeCompare(b.subtitle ?? '', 'ja') ||
        a.id.localeCompare(b.id),
    )
  }, [selectedPerson])

  const renderDownloadAction = (work: WorkSummary) => {
    if (downloadedIds.has(work.id)) {
      const displayTitle = work.subtitle ? `${work.title}　${work.subtitle}` : work.title
      return (
        <button
          type="button"
          className="btn btn-dl btn-primary"
          aria-label={`${displayTitle}を読む`}
          onClick={() => void onOpenBook(work.id)}
        >
          読む
        </button>
      )
    }
    if (downloads[work.id] === 'downloading') {
      return (
        <button type="button" className="btn btn-dl" disabled>
          取得中…
        </button>
      )
    }
    const hasError = Boolean(downloadErrors[work.id])
    return (
      <button
        type="button"
        className={hasError ? 'btn btn-dl btn-danger' : 'btn btn-dl'}
        onClick={() => void handleDownload(work)}
      >
        {hasError ? '再試行' : 'ダウンロード'}
      </button>
    )
  }

  const renderWorkItem = (work: WorkSummary) => (
    <li className="result-item" key={work.id}>
      <div className="result-main">
        <div className="result-title">
          {work.title}
          {work.subtitle && (
            <>
              {' '}
              <span className="result-subtitle">{work.subtitle}</span>
            </>
          )}
        </div>
        <div className="result-meta">
          <span>{work.authors.map((author) => author.name).join('／') || '著者不明'}</span>
          {(work.titleKana || work.subtitleKana) && (
            <span className="result-kana">
              {work.titleKana}
              {work.subtitleKana && `${work.titleKana ? '\u3000' : ''}${work.subtitleKana}`}
            </span>
          )}
        </div>
        {downloadErrors[work.id] && (
          <div className="dl-error" role="alert">
            <p>{downloadErrors[work.id].message}</p>
            {downloadErrors[work.id].officialUrl && (
              <a
                className="dl-official"
                href={downloadErrors[work.id].officialUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                青空文庫の公式ページで読む
              </a>
            )}
          </div>
        )}
      </div>
      <div className="result-action">{renderDownloadAction(work)}</div>
    </li>
  )

  const renderPersonWorkItem = (person: PersonSummary, personWork: PersonWork) => {
    const work = workFromPerson(person, personWork)
    return renderWorkItem(work)
  }

  const totalCount = mode === 'works' ? list.works.length : list.persons.length
  const visibleWorks = list.works.slice(0, visibleCount)
  const visiblePersons = list.persons.slice(0, visibleCount)

  return (
    <div className="screen search-screen" ref={screenRef}>
      <div className="search-controls">
        <div className="segmented" role="group" aria-label="検索対象">
          <button
            type="button"
            className="segmented-btn"
            aria-pressed={mode === 'works'}
            onClick={() => changeMode('works')}
          >
            作品
          </button>
          <button
            type="button"
            className="segmented-btn"
            aria-pressed={mode === 'persons'}
            onClick={() => changeMode('persons')}
          >
            作家
          </button>
        </div>

        <div className="search-box">
          <input
            className="search-input"
            type="search"
            enterKeyHint="search"
            value={query}
            placeholder={mode === 'works' ? '作品名・作家名で検索' : '作家名で検索'}
            aria-label={mode === 'works' ? '作品名・作家名で検索' : '作家名で検索'}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query !== '' && (
            <button
              type="button"
              className="search-clear"
              aria-label="検索語を消去"
              onClick={() => {
                setQuery('')
                setAppliedQuery('')
              }}
            >
              ×
            </button>
          )}
        </div>

        {manifestStatus === 'ready' && manifest && (
          <div className="chips-stack">
            <div className="row-chips" role="group" aria-label="行から探す">
              {manifest.rows.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  className="row-chip"
                  aria-pressed={appliedQuery === '' && row.id === rowId}
                  onClick={() => selectRow(row.id)}
                >
                  {row.label}
                </button>
              ))}
            </div>
            <div className="row-chips dan-chips" role="group" aria-label="段から探す">
              {dans.map((dan) => (
                <button
                  key={dan.id}
                  type="button"
                  className="row-chip dan-chip"
                  aria-pressed={appliedQuery === '' && dan.id === danId}
                  onClick={() => selectDan(dan.id)}
                >
                  {dan.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="search-body">
        {manifestStatus === 'loading' && (
          <div className="screen-message" role="status">
            検索データを読み込み中…
          </div>
        )}

        {manifestStatus === 'error' && (
          <div className="screen-message" role="alert">
            <strong>検索データを読み込めませんでした</strong>
            <span>{manifestError}</span>
            <div className="btn-row">
              <button type="button" className="btn btn-primary" onClick={() => setManifestRetry((n) => n + 1)}>
                再試行
              </button>
            </div>
          </div>
        )}

        {manifestStatus === 'ready' && selectedPerson && (
          <section className="person-detail" aria-label="作家の作品一覧">
            <div className="person-head">
              <button
                type="button"
                className="btn btn-back"
                onClick={() => {
                  setSelectedPerson(null)
                  scrollToTop()
                }}
              >
                ← 作家一覧
              </button>
              <div className="person-title">
                <h2>{selectedPerson.name}</h2>
                <p>
                  {selectedPerson.kana && <span>{selectedPerson.kana}・</span>}
                  作品 {selectedPerson.works.length} 件
                </p>
              </div>
            </div>
            {personWorks.length === 0 ? (
              <div className="screen-message">作品が登録されていません。</div>
            ) : (
              <ul className="result-list">
                {personWorks.map((personWork) => renderPersonWorkItem(selectedPerson, personWork))}
              </ul>
            )}
          </section>
        )}

        {manifestStatus === 'ready' && !selectedPerson && (
          <>
            {list.status === 'loading' && (
              <div className="screen-message" role="status">
                {list.searching ? '作品を検索中…' : '読み込み中…'}
              </div>
            )}

            {list.status === 'error' && (
              <div className="screen-message" role="alert">
                <strong>読み込めませんでした</strong>
                <span>{list.error}</span>
                <div className="btn-row">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setListRetry((n) => n + 1)}
                  >
                    再試行
                  </button>
                </div>
              </div>
            )}

            {list.status === 'ready' && (
              <>
                <div className="result-head" aria-live="polite">
                  <span>
                    {list.searching
                      ? `「${appliedQuery}」の検索結果`
                      : `${browseLabel}の${mode === 'works' ? '作品' : '作家'}`}
                  </span>
                  <strong>{totalCount} 件</strong>
                </div>

                {totalCount === 0 && (
                  <div className="screen-message">
                    <strong>
                      {mode === 'works' ? '該当する作品がありません' : '該当する作家がいません'}
                    </strong>
                    <span>別の言葉や頭文字で探してみてください。</span>
                  </div>
                )}

                {mode === 'works' && visibleWorks.length > 0 && (
                  <ul className="result-list">{visibleWorks.map(renderWorkItem)}</ul>
                )}

                {mode === 'persons' && visiblePersons.length > 0 && (
                  <ul className="result-list">
                    {visiblePersons.map((person) => (
                      <li className="result-item person-item" key={person.id}>
                        <button
                          type="button"
                          className="person-open"
                          onClick={() => selectPerson(person)}
                        >
                          <span className="result-title">{person.name}</span>
                          <span className="result-meta">
                            {person.kana && <span>{person.kana}・</span>}
                            作品 {person.works.length} 件
                          </span>
                        </button>
                        <span className="result-chevron" aria-hidden="true">
                          ›
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                {totalCount > visibleCount && (
                  <button
                    type="button"
                    className="btn btn-block more-btn"
                    onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
                  >
                    さらに表示（残り {totalCount - visibleCount} 件）
                  </button>
                )}
              </>
            )}
          </>
        )}

        {manifestStatus === 'ready' && !selectedPerson && list.status === 'ready' && books.length > 0 && (
          <div className="shelf-hint">
            <button type="button" className="btn" onClick={onOpenBookshelf}>
              本棚を見る（{books.length} 冊）
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
