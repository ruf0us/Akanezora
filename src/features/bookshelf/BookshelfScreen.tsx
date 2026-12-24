import { useState } from 'react'
import type { BookRecord, ProgressRecord } from '../../lib/db'
import { authorLabel, bookTitleWithSubtitle } from '../../lib/library'
import './bookshelf.css'

interface BookshelfScreenProps {
  books: BookRecord[]
  progress: Record<string, ProgressRecord>
  onOpen: (bookId: string) => Promise<void> | void
  onDelete: (bookId: string) => Promise<void>
  onSearch: () => void
}

function formatPercent(progress: ProgressRecord | undefined): number {
  if (!progress) return 0
  if (progress.finished) return 100
  return Math.min(100, Math.max(0, Math.round(progress.ratio * 100)))
}

export function BookshelfScreen({
  books,
  progress,
  onOpen,
  onDelete,
  onSearch,
}: BookshelfScreenProps) {
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<{ bookId: string; message: string } | null>(null)

  const finishedCount = books.filter((book) => progress[book.id]?.finished).length

  const handleDelete = async (bookId: string) => {
    setDeletingId(bookId)
    setDeleteError(null)
    try {
      await onDelete(bookId)
      setConfirmId(null)
    } catch (error: unknown) {
      console.warn('[akanezora] delete failed', error)
      setDeleteError({ bookId, message: '削除に失敗しました。もう一度お試しください。' })
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div className="screen shelf-screen">
      {books.length === 0 ? (
        <div className="screen-message shelf-empty">
          <strong>本棚はまだ空です</strong>
          <span>
            検索から作品をダウンロードすると、
            <br />
            ここに並びます。
          </span>
          <div className="btn-row">
            <button type="button" className="btn btn-primary" onClick={onSearch}>
              作品を探す
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="shelf-head">
            <p className="shelf-summary">
              {books.length} 冊
              {finishedCount > 0 && <span>・読了 {finishedCount} 冊</span>}
            </p>
            <button type="button" className="btn" onClick={onSearch}>
              作品を探す
            </button>
          </div>

          <ul className="shelf-list">
            {books.map((book) => {
              const record = progress[book.id]
              const percent = formatPercent(record)
              const finished = record?.finished ?? false
              const unread = !record || (!finished && percent === 0)
              const confirming = confirmId === book.id
              const deleting = deletingId === book.id
              const error = deleteError?.bookId === book.id ? deleteError.message : ''
              const displayTitle = bookTitleWithSubtitle(book)

              return (
                <li className="shelf-item" key={book.id}>
                  <div className="shelf-item-row">
                    <button
                      type="button"
                      className="shelf-open"
                      onClick={() => void onOpen(book.id)}
                      aria-label={`${displayTitle}を開く`}
                    >
                      <span className="shelf-title">{displayTitle}</span>
                      <span className="shelf-author">{authorLabel(book) || '著者不明'}</span>
                      <span className="shelf-progress">
                        {finished ? (
                          <span className="badge badge-done">読了</span>
                        ) : unread ? (
                          <span className="badge badge-muted">未読</span>
                        ) : (
                          <span className="shelf-percent">{percent}%</span>
                        )}
                        {finished && <span className="shelf-percent">100%</span>}
                        {!finished && !unread && <span className="shelf-state">読書中</span>}
                      </span>
                      <span className="progress-bar" aria-hidden="true">
                        <span className="progress-bar-fill" style={{ width: `${percent}%` }} />
                      </span>
                    </button>

                    <button
                      type="button"
                      className="btn btn-remove"
                      onClick={() => {
                        setConfirmId(confirming ? null : book.id)
                        setDeleteError(null)
                      }}
                      aria-label={`${displayTitle}を削除`}
                      disabled={deleting}
                    >
                      削除
                    </button>
                  </div>

                  {confirming && (
                    <div className="shelf-confirm" role="alertdialog" aria-label="削除の確認">
                      <p>この作品を端末から削除します。読書位置も消去されます。</p>
                      <div className="shelf-confirm-actions">
                        <button
                          type="button"
                          className="btn btn-danger"
                          disabled={deleting}
                          onClick={() => void handleDelete(book.id)}
                        >
                          {deleting ? '削除中…' : '削除する'}
                        </button>
                        <button
                          type="button"
                          className="btn"
                          disabled={deleting}
                          onClick={() => setConfirmId(null)}
                        >
                          キャンセル
                        </button>
                      </div>
                    </div>
                  )}

                  {error && (
                    <p className="shelf-error" role="alert">
                      {error}
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}
    </div>
  )
}
