# 茜空 — 青空文庫リーダー

茜空は、青空文庫（https://www.aozora.gr.jp/ ）の作品を、モバイルで縦書き・ルビ付きで読める PWA です。

![読書画面とコントローラー](images/controller.png)

## 主な機能

- **本棚**: ダウンロード済み作品の一覧、読書中の進捗率・読了表示、作品の削除（確認あり）。
- **検索**: 作品名・作家名の検索、作品／作家の頭文字別リスト、作家の作品一覧からのダウンロード。
  一覧は「行」（あ・か・さ…）を選ぶと、その下に「段」（あ・い・う・え・お等）が表示され、
  選んだ文字で始まる作品・作家に絞り込めます（検索画面を開いた直後は「あ」行「あ」段）。
  検索結果や一覧から、その場で端末へダウンロードして保存。
  ダウンロード済みの作品には「読む」ボタンが表示され、タップするとそのまま読書画面を開きます。
  副題がある作品（例:「現代語訳　平家物語　01 第一巻」）は副題まで表示し、副題・副題読みも検索対象にします。
  - 2023-03-23 以降に更新された著作権なし作品やミラーに存在しない著作権なし作品は、公式サイトから同期した本文をアプリに同梱しています。
  - 著作権が存続している作品は同梱せず、取得できない場合に公式図書カードへのリンクを表示します。
- **読書画面**
  - 縦書き・ルビ付き表示（行は右から左、ページも右から左へ進む）。
  - 左25%タップ＝次ページ、右25%タップ＝前ページ、中央50%タップ＝コントローラ表示切替。
  - コントローラ: ページ位置スライダー、全体の進捗、本棚へ戻る、文字サイズ（13〜24px）、
    フォント（明朝／角ゴ／丸ゴ）、テーマ（自動／ライト／ダーク）、底本情報。
  - ページ送りは横スライド（180ms）。進むと現在ページが右へ抜け、次ページが左から入る。
  - 読書位置（ページ・進捗率・読了）を保存し、レイアウト変更後は進捗率から近いページに復元。
- **起動時の振り分け**: 読書中の本があれば読書画面、なければ本棚。
  本を開いた直後は（起動時・本棚・検索の「読む」のいずれからでも）コントローラを非表示で開き、
  本文のみを表示します（中央タップでコントローラを表示）。
  本棚に戻った時点で「読書中の本」をクリアし、進捗は保持（再度開くと続きから）。
- **テーマ**: ライト、ダーク、自動。
  「自動」はシステム設定に追従。フォント・文字サイズ・テーマは端末に保存。
- **図版・外字・注記・底本情報**: 青空文庫形式のルビ・外字画像・挿絵・底本情報に対応。
  挿絵は1ページ幅・ページ先頭揃えに固定し、画像読み込みでレイアウトが変動しないようにしています。
- **オフライン対応（PWA）**: アプリ本体（precache）、本文（IndexedDB）、
  検索 JSON・公式画像（Service Worker の runtime cache）により、
  ダウンロード済み作品はオフラインでも読めます（一度表示した挿絵・外字画像のみキャッシュ）。
- **読み込み・エラー表示**: 日本語の読み込み中メッセージ、エラー時の日本語表示と再試行ボタン。

### 初期スコープ外（未実装）

本文検索、しおり・メモ、横書き、カスタムフォント同梱、読書統計。

## 技術スタック

- Vite 8 + React 19 + TypeScript
- PWA: `vite-plugin-pwa`（Workbox `generateSW`）
- IndexedDB: `idb`
- ZIP 解凍: `fflate`
- 検索インデックス生成: Node.js スクリプト（`scripts/build-search-index.mjs`）

## セットアップ

```bash
npm install
```

検索インデックス（`public/search/`）とアイコン（`public/icons/`）は生成済みファイルをリポジトリに含めています。
再生成する場合:

```bash
npm run index:build   # 公式 CSV から public/search/ を生成（.cache に CSV を保存）
npm run texts:sync    # 公式サイトから著作権なしの不足・更新本文を public/texts/ に同期
npm run icons:generate
```

`texts:sync` は既存ファイルをスキップして不足分だけ取得します。対象をすべて取り直す場合は
`npm run texts:sync -- --refresh` を実行してください（`public/texts/manifest.json` も更新されます）。

## 開発

```bash
npm run dev
```

### iPhone から開く場合

1. PC と iPhone を同じ Wi-Fi に接続します。
2. PC で `npm run dev` を実行し、表示された `Network:` の URL（例: `http://192.168.1.167:5173/`）を
   iPhone の Safari で開きます。
3. 接続できない場合は、Windows ファイアウォールで Node.js の受信が許可されているか確認してください
   （「プライベートネットワーク」または現在のネットワーク種別で許可）。
4. 注意: `http://192.168.x.x:5173` は HTTPS ではないため、iPhone では Service Worker が動きません。
   読書・ダウンロード・設定保存は動作しますが、オフライン閲覧やホーム画面への追加（PWA）を試すには
   GitHub Pages（HTTPS）へのデプロイ、または HTTPS トンネルが必要です。

## ビルドとプレビュー

```bash
npm run build
npm run preview
```

GitHub Pages のプロジェクトページとしてビルドする場合は、`VITE_BASE` に `/<リポジトリ名>/` を指定します。

```bash
# bash
VITE_BASE=/Akanezora/ npm run build
VITE_BASE=/Akanezora/ npm run preview
```

```bat
:: cmd.exe
set "VITE_BASE=/Akanezora/" && npm run build
set "VITE_BASE=/Akanezora/" && npm run preview
```

`vite preview` は `vite.config.ts` の `base` を使うため、ビルド時と同じ `VITE_BASE` を渡してください。

## GitHub Pages へのデプロイ

`.github/workflows/deploy.yml` に GitHub Actions のワークフローを用意しています（実デプロイは未実施）。

1. GitHub にリポジトリを作成して push します（デフォルトブランチ `main`）。
2. リポジトリの Settings → Pages → Build and deployment で Source を **GitHub Actions** に設定します。
3. `main` に push するとビルドとデプロイが実行されます（手動実行は Actions タブの `workflow_dispatch`）。

ベースパスはリポジトリ名から自動で決まります（例: `Akanezora` → `/Akanezora/`、`<user>.github.io` → `/`）。

## ディレクトリ構成

```
.github/workflows/deploy.yml     GitHub Pages デプロイ
public/
  icons/                         アプリアイコン（PNG）
  search/                        検索インデックス（manifest.json + works/persons チャンク）
  texts/                         公式サイトから同期した本文（著作権なしのみ）と manifest.json
  apple-touch-icon.png, favicon.svg
scripts/
  build-search-index.mjs         公式 CSV → 検索 JSON 生成
  sync-aozora-texts.mjs          公式サイトから不足・更新本文を同期
  generate-icons.mjs             アイコン PNG/SVG 生成
src/
  App.tsx                        画面シェル（起動時の振り分け・本棚／検索／読書の切替・設定）
  App.css                        テーマ変数・共通レイアウト
  index.css
  features/bookshelf/
    BookshelfScreen.tsx          本棚画面（開く・削除）
    bookshelf.css
  features/search/
    SearchScreen.tsx             検索画面（作品／作家・頭文字・作家の作品一覧・ダウンロード）
    searchIndex.ts               検索 JSON の読み込みと絞り込み
    search.css
  features/reader/
    ReaderScreen.tsx             読書画面（縦書きページング・ページ復元・設定・底本情報）
    reader.css
  lib/
    db.ts                        IndexedDB（books / bodies / progress / appState）
    library.ts                   ダウンロード・削除・読書用データ読み込み
    settings.ts                  読書設定の型・既定値・フォント定義・永続化
    search/types.ts              検索インデックスの型
    aozora/
      mirror.ts                  本文取得（GitHub ミラー）・画像 URL 生成
      parse.ts                   青空文庫テキストのパーサー（ルビ・外字・挿絵・注記）
vite.config.ts                   Vite + PWA（precache / runtimeCaching / manifest）
```

## データについて

- 作品・作家の検索インデックスは、青空文庫公式の
  `list_person_all_extended_utf8.zip` をもとに生成しています（作品 17,626 件、人物 1,137 件）。
- 本文テキストは、公式サイトから同期して同梱した著作権なし作品（`public/texts/`）を最優先で使い、
  それ以外は `aozorahack/aozorabunko_text`（GitHub）の CDN ミラーから取得して Shift_JIS でデコードしています。
  同期対象は著作権なし作品のうち、2023-03-23 以降に更新された作品とミラーに存在しない作品です。
  - 同期済み本文は同一オリジンの `texts/` から取得します。
  - ミラー取得は GitHub raw のレート制限（HTTP 429）を避けるため、jsDelivr → raw.githack → raw.githubusercontent の順で
    フォールバックします。本文の取得は Service Worker を通さずブラウザから直接行います（iOS Safari で SW 経由の
    クロスオリジン取得が失敗する事例があるため）。オフライン読書は IndexedDB に保存した本文で動作します。
- 著作権が存続している作品（著作権フラグ「あり」）は青空文庫の取り扱い規準上再配布できないため同期対象外です。
  ミラーにも存在しない場合は、ダウンロード失敗時に公式図書カードへのリンクを表示します。
- 画像（外字・挿絵）は公式サイトの URL を `<img>` で直接表示します（CORS 不要）。
  公式 ZIP は CORS ヘッダがないためブラウザから直接取得できず、同期スクリプトで取得した本文のみを同梱しています。
- 公式サーバ外のテキスト URL を持つ外部リンク作品（87行）は検索・ダウンロード対象から除外しています。
- IndexedDB のストア: `books`（書誌） / `bodies`（本文 HTML・底本情報） / `progress`（読書位置・読了） /
  `appState`（読書中の作品 ID・読書設定）。

## 既知の注意点

- 作品名・作家名の全文検索は、初回検索時に全作品／全作家の検索チャンク（合計 約8MB／約4.3MB）を
  読み込みます。オフラインで全文検索するには、事前にオンラインで検索してキャッシュされている必要があります。
- 挿絵・外字画像は `loading="lazy"` のため、オフラインキャッシュされるのは一度表示したページの画像のみです。
  ブラウザのキャッシュ容量上限にも注意が必要です。
- Service Worker のキャッシュは初回表示時点ではまだ有効になっていない場合があります
  （2回目以降のアクセス、または PWA としてインストール後に有効）。
- 参照している外部サービス・配信元の仕様変更により動作しなくなる可能性があります。
