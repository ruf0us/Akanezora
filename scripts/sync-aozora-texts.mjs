/**
 * 青空文庫公式サイトから、ミラーにない・古い本文テキストを同期する。
 *
 * 対象: 著作権フラグが「あり」ではない作品のうち、次のいずれか
 *   - 2023-03-23 以降に更新された作品（ミラーが古い場合も公式の最新版に揃える）
 *   - GitHub ミラー（aozorahack/aozorabunko_text）に存在しない作品
 *
 * 公式の作品 ZIP を取得して中の .txt を取り出し、Shift_JIS のまま
 * public/texts/<mirrorPath> に保存する。public/texts/manifest.json に一覧を書く。
 *
 * 使い方:
 *   node scripts/sync-aozora-texts.mjs             # 既存ファイルはスキップ
 *   node scripts/sync-aozora-texts.mjs --refresh   # 対象をすべて再取得
 *
 * 環境変数 GITHUB_TOKEN があればミラー一覧取得に使う（任意）。
 */
import { access, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { unzipSync } from 'fflate'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SEARCH_WORKS_DIR = join(ROOT, 'public', 'search', 'works')
const OUT_DIR = join(ROOT, 'public', 'texts')
const MANIFEST_PATH = join(OUT_DIR, 'manifest.json')
const MIRROR_TREE_URL =
  'https://api.github.com/repos/aozorahack/aozorabunko_text/git/trees/master?recursive=1'
const CUTOFF = '2023-03-23'
const CONCURRENCY = 4
const DELAY_MS = 150
const MAX_ATTEMPTS = 3
const USER_AGENT = 'akanezora-text-sync'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function exists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

/** `cards/000009/files/8_ruby_31219/8_ruby_31219.txt` 形式のみ許可 */
function isSafeMirrorPath(mirrorPath) {
  return typeof mirrorPath === 'string' && /^cards\/\d+\/files\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\.txt$/.test(mirrorPath)
}

function textPath(mirrorPath) {
  return join(OUT_DIR, ...mirrorPath.split('/'))
}

async function loadWorks() {
  const files = (await readdir(SEARCH_WORKS_DIR)).filter((name) => name.endsWith('.json'))
  const works = []
  for (const file of files) {
    const rows = JSON.parse(await readFile(join(SEARCH_WORKS_DIR, file), 'utf8'))
    works.push(...rows)
  }
  return works
}

async function loadMirrorPaths() {
  const headers = { 'User-Agent': USER_AGENT, Accept: 'application/vnd.github+json' }
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
  const res = await fetch(MIRROR_TREE_URL, { headers })
  if (!res.ok) throw new Error(`ミラー一覧の取得に失敗しました (HTTP ${res.status})`)
  const data = await res.json()
  if (data.truncated) throw new Error('ミラー一覧が切り捨てられたため、欠落作品を判定できません')
  return new Set(data.tree.filter((entry) => entry.type === 'blob').map((entry) => entry.path))
}

async function fetchZip(url) {
  let lastError
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } })
      if (res.ok) return new Uint8Array(await res.arrayBuffer())
      lastError = new Error(`HTTP ${res.status}`)
      if (res.status !== 429 && res.status < 500) break
    } catch (error) {
      lastError = error
    }
    if (attempt < MAX_ATTEMPTS) await sleep(800 * attempt)
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

function extractText(zip, mirrorPath) {
  const files = unzipSync(zip)
  const txtNames = Object.keys(files).filter((name) => name.toLowerCase().endsWith('.txt'))
  if (txtNames.length === 0) throw new Error('ZIP 内に .txt が見つかりません')
  const baseName = mirrorPath.split('/').pop().toLowerCase()
  const chosen =
    txtNames.find((name) => name.split('/').pop().toLowerCase() === baseName) ??
    (txtNames.length === 1 ? txtNames[0] : null)
  if (!chosen) throw new Error(`ZIP 内の .txt を特定できません (${txtNames.join(', ')})`)
  const bytes = files[chosen]
  if (!bytes || bytes.length === 0) throw new Error('本文テキストが空です')
  return bytes
}

async function readPreviousManifest() {
  try {
    const data = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'))
    return Array.isArray(data.paths) ? data.paths : []
  } catch {
    return []
  }
}

async function main() {
  const refresh = process.argv.includes('--refresh')
  const works = await loadWorks()
  const mirrorPaths = await loadMirrorPaths()

  const targets = works
    .filter((work) => work.copyright !== 'あり')
    .filter((work) => work.updatedAt >= CUTOFF || !mirrorPaths.has(work.mirrorPath))
    .filter((work) => {
      if (!work.textUrl?.startsWith('https://www.aozora.gr.jp/') || !isSafeMirrorPath(work.mirrorPath)) {
        console.warn(`[skip] 不正な取得先のため対象外: ${work.id} ${work.title}`)
        return false
      }
      return true
    })
    .sort((a, b) => a.id.localeCompare(b.id))

  const recentCount = targets.filter((work) => work.updatedAt >= CUTOFF).length
  console.log(
    `同期対象: ${targets.length} 件（2023-03-23 以降の更新: ${recentCount} 件 / ミラー欠落分を含む）`,
  )
  await mkdir(OUT_DIR, { recursive: true })

  const available = new Set()
  const queue = []
  let skipped = 0
  for (const work of targets) {
    const dest = textPath(work.mirrorPath)
    if (!refresh && (await exists(dest))) {
      available.add(work.mirrorPath)
      skipped++
    } else {
      queue.push(work)
    }
  }
  const totalToFetch = queue.length
  console.log(`取得が必要: ${totalToFetch} 件（既存スキップ: ${skipped} 件）`)

  let downloaded = 0
  let downloadedBytes = 0
  let completed = 0
  const failures = []

  async function worker() {
    while (queue.length > 0) {
      const work = queue.shift()
      const dest = textPath(work.mirrorPath)
      try {
        const zip = await fetchZip(work.textUrl)
        const bytes = extractText(zip, work.mirrorPath)
        await mkdir(dirname(dest), { recursive: true })
        await writeFile(dest, bytes)
        available.add(work.mirrorPath)
        downloaded++
        downloadedBytes += bytes.length
      } catch (error) {
        if (await exists(dest)) available.add(work.mirrorPath)
        const message = error instanceof Error ? error.message : String(error)
        failures.push({ work, message })
        console.warn(`[error] ${work.id} ${work.title}: ${message}`)
      }
      completed++
      if (completed % 25 === 0 || completed === totalToFetch) {
        console.log(`  進捗: ${completed}/${totalToFetch} 件（成功 ${downloaded} / 失敗 ${failures.length}）`)
      }
      await sleep(DELAY_MS)
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, () => worker()))

  const finalPaths = targets
    .filter((work) => available.has(work.mirrorPath))
    .map((work) => work.mirrorPath)
    .sort()
  const finalSet = new Set(finalPaths)

  let pruned = 0
  const previousPaths = await readPreviousManifest()
  for (const oldPath of previousPaths) {
    if (!finalSet.has(oldPath) && isSafeMirrorPath(oldPath)) {
      await rm(textPath(oldPath), { force: true })
      pruned++
    }
  }

  const manifest = {
    generatedAt: new Date().toISOString(),
    source: 'https://www.aozora.gr.jp/',
    cutoff: CUTOFF,
    count: finalPaths.length,
    paths: finalPaths,
  }
  await writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`)

  console.log(
    `同期完了: ダウンロード ${downloaded} 件 (${(downloadedBytes / 1024 / 1024).toFixed(1)}MB) / スキップ ${skipped} 件 / 失敗 ${failures.length} 件 / 整理 ${pruned} 件`,
  )
  console.log(`マニフェスト: ${manifest.count} 件 -> ${MANIFEST_PATH}`)
  if (failures.length > 0) {
    console.log('失敗した作品:')
    for (const { work, message } of failures) console.log(`  - ${work.id} ${work.title} (${message})`)
    process.exitCode = 1
  }
}

await main()
