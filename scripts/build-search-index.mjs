/**
 * 青空文庫公式の「作家別作品リスト（拡張・UTF-8）」CSV から、
 * 作品名検索・作家名検索・頭文字別リスト用の JSON を生成する。
 *
 * 使い方:
 *   node scripts/build-search-index.mjs            # キャッシュがあれば再利用
 *   node scripts/build-search-index.mjs --refresh  # CSV を再取得
 */
import { mkdir, readFile, writeFile, access } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { unzipSync } from 'fflate'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CACHE_DIR = join(ROOT, '.cache')
const OUT_DIR = join(ROOT, 'public', 'search')
const SOURCE_URL = 'https://www.aozora.gr.jp/index_pages/list_person_all_extended_utf8.zip'
const ZIP_PATH = join(CACHE_DIR, 'list_person_all_extended_utf8.zip')

const ROW_DEFS = [
  ['a', 'あ', /^[ぁ-お]/],
  ['ka', 'か', /^[か-ご]/],
  ['sa', 'さ', /^[さ-ぞ]/],
  ['ta', 'た', /^[た-ど]/],
  ['na', 'な', /^[な-の]/],
  ['ha', 'は', /^[は-ぽ]/],
  ['ma', 'ま', /^[ま-も]/],
  ['ya', 'や', /^[ゃ-よ]/],
  ['ra', 'ら', /^[ら-ろ]/],
  ['wa', 'わ', /^[ゎ-ん]/],
  ['alnum', '英数', /^[a-z0-9]/],
  ['other', '他', null],
]

export function rowOf(sortKey) {
  const first = [...sortKey.trim().toLowerCase()][0] ?? ''
  for (const [id, , re] of ROW_DEFS) {
    if (re && re.test(first)) return id
  }
  return 'other'
}

function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\n') {
      row.push(field)
      field = ''
      rows.push(row)
      row = []
    } else if (c !== '\r') field += c
  }
  row.push(field)
  if (row.length > 1 || row[0] !== '') rows.push(row)
  return rows
}

async function exists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function loadCsv(refresh) {
  if (refresh || !(await exists(ZIP_PATH))) {
    console.log(`CSV を取得中: ${SOURCE_URL}`)
    const res = await fetch(SOURCE_URL, { headers: { 'user-agent': 'akanezora-build' } })
    if (!res.ok) throw new Error(`CSV 取得失敗: HTTP ${res.status}`)
    await mkdir(CACHE_DIR, { recursive: true })
    await writeFile(ZIP_PATH, new Uint8Array(await res.arrayBuffer()))
  }
  const zip = await readFile(ZIP_PATH)
  const files = unzipSync(new Uint8Array(zip))
  const csvName = Object.keys(files).find((n) => n.toLowerCase().endsWith('.csv'))
  if (!csvName) throw new Error('CSV が ZIP 内に見つかりません')
  return new TextDecoder('utf-8').decode(files[csvName]).replace(/^\uFEFF/, '')
}

function deriveMirrorPath(textFileUrl) {
  // https://www.aozora.gr.jp/cards/000009/files/8_ruby_31219.zip
  //   -> cards/000009/files/8_ruby_31219/8_ruby_31219.txt
  const m = textFileUrl.match(/\/cards\/(\d+)\/files\/([^/]+?)\.zip$/i)
  if (!m) return null
  const [, personId, base] = m
  return `cards/${personId}/files/${base}/${base}.txt`
}

function cleanText(value) {
  return value.replace(/\r?\n/g, ' ').trim()
}

async function main() {
  const refresh = process.argv.includes('--refresh')
  const csv = await loadCsv(refresh)
  const table = parseCsv(csv)
  const header = table[0].map((h) => h.trim())
  const col = Object.fromEntries(header.map((h, i) => [h, i]))
  const rows = table.slice(1).filter((r) => r.length === header.length)

  const works = new Map()
  const persons = new Map()
  let skippedNotHosted = 0

  for (const r of rows) {
    const textUrl = cleanText(r[col['テキストファイルURL']] ?? '')
    const mirrorPath = deriveMirrorPath(textUrl)
    // 青空文庫公式サーバ（cards/.../files/...zip）に置かれていない外部リンク作品は
    // テキストミラーに存在しないため、現段階では検索・ダウンロード対象から除外する。
    if (!textUrl || !mirrorPath) {
      if (textUrl) skippedNotHosted++
      continue
    }
    const workId = cleanText(r[col['作品ID']])
    const title = cleanText(r[col['作品名']])
    const titleKana = cleanText(r[col['作品名読み']])
    const titleSort = cleanText(r[col['ソート用読み']]) || titleKana
    const personId = cleanText(r[col['人物ID']])
    const familyName = cleanText(r[col['姓']])
    const givenName = cleanText(r[col['名']])
    // 外国語名（姓がカタカナ・ラテン文字）は姓と名の間に空白を入れる
    const foreignName =
      Boolean(givenName) &&
      /[ァ-ヶーA-Za-z]/.test(familyName) &&
      !/[一-龯々〆ヵヶ]/.test(familyName)
    const personName = foreignName ? `${familyName} ${givenName}` : `${familyName}${givenName}`
    const personKana = `${cleanText(r[col['姓読み']])}${cleanText(r[col['名読み']])}`
    const personSort =
      `${cleanText(r[col['姓読みソート用']])}${cleanText(r[col['名読みソート用']])}` || personKana
    const role = cleanText(r[col['役割フラグ']])

    if (!works.has(workId)) {
      works.set(workId, {
        id: workId,
        title,
        titleKana,
        subtitle: cleanText(r[col['副題']]),
        subtitleKana: cleanText(r[col['副題読み']]),
        sortKey: titleSort,
        cardUrl: cleanText(r[col['図書カードURL']]),
        textUrl,
        mirrorPath,
        copyright: cleanText(r[col['作品著作権フラグ']]),
        updatedAt: cleanText(r[col['テキストファイル最終更新日']]),
        authors: [],
      })
    }
    const work = works.get(workId)
    if (personId && !work.authors.some((a) => a.id === personId)) {
      work.authors.push({ id: personId, name: personName, role })
    }

    if (personId) {
      if (!persons.has(personId)) {
        persons.set(personId, {
          id: personId,
          name: personName,
          kana: personKana,
          sortKey: personSort,
          roles: new Set(),
          workIds: new Set(),
        })
      }
      const p = persons.get(personId)
      if (role) p.roles.add(role)
      p.workIds.add(workId)
    }
  }

  const workRows = new Map()
  const personRows = new Map()
  for (const w of works.values()) {
    // 著者を先頭に並べる
    w.authors.sort((a, b) => Number(b.role === '著者') - Number(a.role === '著者'))
    const row = rowOf(w.sortKey)
    if (!workRows.has(row)) workRows.set(row, [])
    workRows.get(row).push(w)
  }
  for (const p of persons.values()) {
    const row = rowOf(p.sortKey)
    if (!personRows.has(row)) personRows.set(row, [])
    personRows.get(row).push(p)
  }

  await mkdir(join(OUT_DIR, 'works'), { recursive: true })
  await mkdir(join(OUT_DIR, 'persons'), { recursive: true })

  const manifest = {
    generatedAt: new Date().toISOString(),
    source: SOURCE_URL,
    works: works.size,
    persons: persons.size,
    rows: [],
  }

  for (const [id, label] of ROW_DEFS) {
    const ws = (workRows.get(id) ?? []).sort(
      (a, b) =>
        a.sortKey.localeCompare(b.sortKey, 'ja') ||
        a.subtitle.localeCompare(b.subtitle, 'ja') ||
        a.id.localeCompare(b.id),
    )
    const ps = (personRows.get(id) ?? []).sort((a, b) => a.sortKey.localeCompare(b.sortKey, 'ja'))
    if (ws.length) {
      await writeFile(join(OUT_DIR, 'works', `${id}.json`), JSON.stringify(ws))
    }
    if (ps.length) {
      const enriched = ps.map((p) => ({
        id: p.id,
        name: p.name,
        kana: p.kana,
        sortKey: p.sortKey,
        roles: [...p.roles],
        works: [...p.workIds]
          .map((id) => works.get(id))
          .sort(
            (a, b) =>
              a.sortKey.localeCompare(b.sortKey, 'ja') ||
              a.subtitle.localeCompare(b.subtitle, 'ja') ||
              a.id.localeCompare(b.id),
          )
          .map((w) => ({
            id: w.id,
            title: w.title,
            titleKana: w.titleKana,
            subtitle: w.subtitle,
            subtitleKana: w.subtitleKana,
            sortKey: w.sortKey,
            cardUrl: w.cardUrl,
            copyright: w.copyright,
            mirrorPath: w.mirrorPath,
          })),
      }))
      await writeFile(join(OUT_DIR, 'persons', `${id}.json`), JSON.stringify(enriched))
    }
    manifest.rows.push({ id, label, works: ws.length, persons: ps.length })
  }

  await writeFile(join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2))
  console.log(`生成完了: 作品 ${works.size} 件 / 人物 ${persons.size} 件（外部リンクのため除外: ${skippedNotHosted} 行）`)
  console.log(manifest.rows.map((r) => `${r.label}: 作品${r.works} 人物${r.persons}`).join(' / '))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main()
}
