import { useCallback, useEffect, useState } from 'react'
import {
  getBook,
  getCurrentBookId,
  listBooks,
  listProgress,
  setCurrentBookId,
  type BookRecord,
  type ProgressRecord,
} from './lib/db'
import { removeBook } from './lib/library'
import {
  DEFAULT_SETTINGS,
  loadSettings,
  resolveTheme,
  saveSettings,
  type ReaderSettings,
} from './lib/settings'
import { BookshelfScreen } from './features/bookshelf/BookshelfScreen'
import { ReaderScreen } from './features/reader/ReaderScreen'
import { SearchScreen } from './features/search/SearchScreen'
import './App.css'

type View = 'search' | 'bookshelf' | 'reader'

function systemPrefersDark(): boolean {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
}

function App() {
  const [ready, setReady] = useState(false)
  const [view, setView] = useState<View>('bookshelf')
  const [currentBookId, setCurrentBookIdState] = useState<string | null>(null)
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_SETTINGS)
  const [books, setBooks] = useState<BookRecord[]>([])
  const [progressMap, setProgressMap] = useState<Record<string, ProgressRecord>>({})
  const [systemDark, setSystemDark] = useState(systemPrefersDark)

  const refreshLibrary = useCallback(async () => {
    const [list, progress] = await Promise.all([listBooks(), listProgress()])
    setBooks(list)
    setProgressMap(progress)
  }, [])

  // 起動時の振り分け: 読書中の本があれば読書画面、なければ本棚
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      let loadedSettings = DEFAULT_SETTINGS
      let savedCurrentId: string | null = null
      try {
        ;[loadedSettings, savedCurrentId] = await Promise.all([loadSettings(), getCurrentBookId()])
      } catch (error) {
        console.warn('[akanezora] failed to load app state', error)
      }
      if (cancelled) return
      setSettings(loadedSettings)
      try {
        await refreshLibrary()
      } catch (error) {
        console.warn('[akanezora] failed to load library', error)
      }
      if (cancelled) return

      let openId: string | null = null
      if (savedCurrentId) {
        try {
          const book = await getBook(savedCurrentId)
          if (book) openId = savedCurrentId
          else await setCurrentBookId(null)
        } catch (error) {
          console.warn('[akanezora] failed to check current book', error)
        }
      }
      if (cancelled) return
      setCurrentBookIdState(openId)
      setView(openId ? 'reader' : 'bookshelf')
      setReady(true)
    })()
    return () => {
      cancelled = true
    }
  }, [refreshLibrary])

  // システムのライト／ダーク切替に追従
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)')
    if (!media) return
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  const updateSettings = useCallback((next: ReaderSettings) => {
    setSettings(next)
    void saveSettings(next).catch((error) => {
      console.warn('[akanezora] failed to save settings', error)
    })
  }, [])

  const openBook = useCallback(async (bookId: string) => {
    try {
      await setCurrentBookId(bookId)
    } catch (error) {
      console.warn('[akanezora] failed to save current book', error)
    }
    setCurrentBookIdState(bookId)
    setView('reader')
  }, [])

  const backToShelf = useCallback(async () => {
    try {
      await setCurrentBookId(null)
    } catch (error) {
      console.warn('[akanezora] failed to clear current book', error)
    }
    setCurrentBookIdState(null)
    await refreshLibrary()
    setView('bookshelf')
  }, [refreshLibrary])

  const deleteBook = useCallback(
    async (bookId: string) => {
      await removeBook(bookId)
      await refreshLibrary()
    },
    [refreshLibrary],
  )

  const theme = resolveTheme(settings.theme, systemDark)

  if (!ready) {
    return (
      <div className="app-root" data-theme={theme}>
        <div className="app-boot" role="status">
          読み込み中…
        </div>
      </div>
    )
  }

  return (
    <div className="app-root" data-theme={theme}>
      {view === 'reader' && currentBookId ? (
        <ReaderScreen
          key={currentBookId}
          bookId={currentBookId}
          settings={settings}
          onChangeSettings={updateSettings}
          onBackToShelf={backToShelf}
        />
      ) : (
        <>
          <header className="app-header">
            <h1 className="app-brand">茜空</h1>
            <nav className="app-nav" aria-label="画面切り替え">
              <button
                type="button"
                className="nav-btn"
                aria-current={view === 'bookshelf' ? 'page' : undefined}
                onClick={() => setView('bookshelf')}
              >
                本棚
              </button>
              <button
                type="button"
                className="nav-btn"
                aria-current={view === 'search' ? 'page' : undefined}
                onClick={() => setView('search')}
              >
                検索
              </button>
            </nav>
          </header>
          {view === 'search' ? (
            <SearchScreen
              books={books}
              onDownloaded={refreshLibrary}
              onOpenBook={openBook}
              onOpenBookshelf={() => setView('bookshelf')}
            />
          ) : (
            <BookshelfScreen
              books={books}
              progress={progressMap}
              onOpen={openBook}
              onDelete={deleteBook}
              onSearch={() => setView('search')}
            />
          )}
        </>
      )}
    </div>
  )
}

export default App
