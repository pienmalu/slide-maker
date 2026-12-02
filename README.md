# slide-maker

AI エージェントに「スライドを作って」と頼むだけで、HTML の発表資料を作成し、全コマを自動で検査してから PDF と PPTX に書き出す。

固定テンプレートは使わない。スライド1枚ごとに合う表現を選んで HTML で記述し、ヘッドレス Chrome で全コマを撮影して文字の重なりやはみ出しがないか確認してから書き出す。必要なのは Node.js 22 以上と Chrome だけで、外部の npm パッケージは必要ない。

![サンプルスライド（examples/tour/deck.html）](examples/tour/preview.png)

[slide-craft](https://github.com/cp-20/slide-craft) をベースに制作手順とルールを引き継ぎ、テーマの切り替え、Lucide アイコン、PDF と PPTX の書き出し機能を追加した。

- 固定テンプレートを使わず、スライド1枚ごとに HTML で直接記述する。
- 見た目はテーマとして分けており、`<link>` 1行で配色とフォントを切り替えられる。追加した独自テーマは Git の管理対象外になる。
- Lucide アイコン 2,055種を `<sm-icon name="server">` の1行で配置できる。
- ヘッドレス Chrome で全コマを撮影し、文字の重なりやはみ出しなど14項目を自動検査する。
- キー操作で進む1コマごとに、PDF は1ページ、PPTX は1スライドとして書き出す。

## サンプルスライド

`examples/tour/deck.html` をブラウザで開くと、そのまま発表に使える。`→` で1コマ進み、`←` で戻る。`f` で全画面表示に切り替わる。

<details>
<summary>全17コマの一覧画像を見る（examples/tour/sheet.png）</summary>

![全17コマの一覧画像](examples/tour/sheet.png)

</details>

## 動作要件

- Node.js 22 以上
- Chrome または Chromium

本体の実行に外部の npm パッケージは不要である。

## 使い方

使いたいプロジェクトでスキルをインストールする。

```sh
npx skills add pienmalu/slide-maker
```

すべてのプロジェクトで使う場合は `-g` を付ける。エージェントに「`https://github.com/pienmalu/slide-maker` を導入して」と伝えてもよい。

導入後、エージェントに「スライドを作って」と依頼する。エージェントは [.agents/skills/slide-maker/SKILL.md](.agents/skills/slide-maker/SKILL.md) に従い、作業ディレクトリ（`slides/`）の初期化から構成案の確認、`slides/decks/<名前>/deck.html` の作成、自動検査、書き出しまで進める。

スキルを `npx skills update` で更新したあとも、次回のスライド作成や修正時にエージェントが `slides/runtime/` を最新版へ自動で同期する。`slides/themes/` 内のテーマは上書きされない。

### 手動実行

検査スクリプトと書き出しスクリプトは単体でも実行できる。

```sh
# 全コマの自動検査と一覧画像の生成
node .agents/skills/slide-maker/scripts/deck-check.mjs examples/tour/deck.html

# PDF と PPTX の書き出し
node .agents/skills/slide-maker/scripts/export.mjs examples/tour/deck.html
```

## ディレクトリ構成

| パス | 役割 |
| --- | --- |
| `.agents/skills/slide-maker/` | スキル本体。ルールと手順をまとめた `SKILL.md` と、検査、書き出し、テーマ作成の各スクリプト |
| `.agents/skills/slide-maker/runtime/deck.js`、`deck.css` | スライド進行用のランタイム。`<section>` を1枚ずつ表示し、キー操作で1コマ進める |
| `.agents/skills/slide-maker/runtime/icons.js` | アイコン一覧のデータ。`build-icons.mjs` で生成する |
| `.agents/skills/slide-maker/themes/default/` | デフォルトテーマ（白背景と黒文字のモノクロテーマ） |
| `runtime`、`themes/default` | スキル内の同名ディレクトリへのシンボリックリンク。このリポジトリ内のスライドから参照する |
| `examples/tour/` | サンプルスライドとプレビュー画像 |
| `decks/` | 作成したスライドの保存先（Git 管理対象外） |

## テーマ

```sh
node .agents/skills/slide-maker/scripts/theme.mjs new <名前>
```

実行すると、デフォルトテーマが `themes/<名前>/` にコピーされる。`theme.css` 冒頭の CSS 変数を変更し、CSS 変数で表せないルールは `STYLE.md` に記述する。スライド側では `<link>` 1行でテーマを切り替える。

```html
<link rel="stylesheet" href="../../themes/<名前>/theme.css">
```

## 検査

全コマを順に進めてスクリーンショットを撮影し、自動検出できる問題を一覧で出力する。あわせて16コマごとにまとめた一覧画像（コンタクトシート）も生成する。

| 項目 | デフォルト | 検出内容 |
| --- | --- | --- |
| `frame-count` | エラー | デッキがコマ番号と総数を出力していない、または実際に進めたコマ数と総数が一致しない |
| `text-overlap` | エラー | 異なる要素のテキストどうしが重なっている |
| `off-screen` | エラー | 画面外にはみ出したテキストがある |
| `broken-image` | エラー | 読み込めない画像がある |
| `unknown-icon` | エラー | アイコン一覧にない名前が指定されている |
| `external-url` | エラー | 外部 URL からリソースを読み込んでいる |
| `theme-var` | エラー | テーマを読み込んでいない、またはデフォルトテーマの必須 CSS 変数が欠けている |
| `page-number` | エラー | 表紙以外のスライドにページ番号が表示されていない、または `<main class="deck">` 内に `<section>` がない |
| `raw-color` | 警告 | テーマ変数を使わずデッキに直接色を指定している |
| `small-text` | 警告 | 文字サイズが `--min-font`（デフォルト 24px、1920px 幅換算）未満になっている |
| `thin-weight` | 警告 | `font-weight` が 400 未満の細字になっている |
| `mono-outside-code` | 警告 | コード領域以外の日本語に等幅フォントが使われている |
| `space-jp-digit` | 警告 | 数字と日本語の間に空白がある |
| `fullwidth-paren` | 警告 | コード領域以外に全角括弧が使われている |

`--ignore` で検査を除外でき、`--error` で警告をエラー扱いに変更できる。意図的に重ねている要素には `data-check-ignore` 属性を付ける。全オプションは `--help` で確認できる。

## 書き出し

`decks/<名前>/out/` に `<名前>.pdf` と `<名前>.pptx` を出力する。

- 1コマにつき PDF は1ページ、PPTX は1スライドとして書き出す。
- 各ページは静止状態の1コマを撮影した画像で構成される。テキストの選択や PowerPoint 上での編集はできず、アニメーションも付かない。
- コマの進め方は検査スクリプトと共通のため、検査で確認したコマがそのままページになる。

## テスト

```sh
node --test .agents/skills/slide-maker/tests/*.test.mjs
```

Chrome がインストールされていない環境では、ブラウザを使うテストをスキップする。

## アイコン一覧の再生成

```sh
node .agents/skills/slide-maker/scripts/build-icons.mjs
```

npm から `lucide-static` 1.73.0 を取得し、バージョンの一致とアイコン数を確認したうえで、スキル内の `runtime/icons.js` と `licenses/lucide.txt` を生成する。ネットワーク接続が必要なのはこの実行時のみである。

## ライセンス

| 対象 | ライセンス | 参照先 |
| --- | --- | --- |
| slide-maker | MIT | [LICENSE](LICENSE) |
| slide-craft | MIT（`Copyright (c) 2026 cp-20`） | [LICENSE](LICENSE) |
| Lucide | ISC（Feather 由来のアイコンは MIT） | [.agents/skills/slide-maker/licenses/lucide.txt](.agents/skills/slide-maker/licenses/lucide.txt) |
