# slide-maker

AI エージェントで発表スライドを HTML として作成し、PDF と PPTX に書き出すためのスキルとツール。

[slide-craft](https://github.com/cp-20/slide-craft) をベースにしている。制作手順と規範は slide-craft から引き継ぎ、テーマ、アイコン、書き出し機能を追加した。仕様の詳細は [spec.md](spec.md) に記載している。

- スライドは HTML で直接記述する。固定テンプレートはなく、1枚ごとに表現を選ぶ。
- 見た目はテーマで定義する。テーマはいくつでも追加でき、追加したテーマは Git の管理対象外となる。
- アイコンは Lucide（2,055種）を名前で指定できる。
- キー操作で1コマずつ進む。書き出すと、1コマが1ページになる。

## 動作要件

- Node.js 22 以上
- Chrome または Chromium

npm パッケージへの依存はない。

## 使い方

このリポジトリをクローンし、ディレクトリ内でエージェントに「スライドを作って」と依頼する。

エージェントは [.agents/skills/slide-maker/SKILL.md](.agents/skills/slide-maker/SKILL.md) に従い、構成案を提示したうえで `decks/<名前>/deck.html` を作成し、検査と書き出しを行う。`.claude/skills` は `.agents/skills` へのシンボリックリンクである。

### 別のプロジェクトで使う

`.agents/skills/slide-maker/` を、使いたいプロジェクトのスキルディレクトリにコピーする。

```sh
mkdir -p <プロジェクト>/.claude/skills && cp -R .agents/skills/slide-maker <プロジェクト>/.claude/skills/
```

そのプロジェクトでエージェントに「スライドを作って」と依頼すると、`slides/` にスライドの置き場が作られ、その中の `decks/<名前>/deck.html` にスライドができる。スキルを新しくしたときは、コピーし直してから、プロジェクトのルートで次のコマンドを実行する。

```sh
node .claude/skills/slide-maker/scripts/setup.mjs slides
```

`slides/runtime/` が置き換わる。`slides/themes/` のテーマは上書きされない。

手動で実行する場合は次のコマンドを使う。

```sh
node .agents/skills/slide-maker/scripts/deck-check.mjs examples/tour/deck.html
```

```sh
node .agents/skills/slide-maker/scripts/export.mjs examples/tour/deck.html
```

`examples/tour/deck.html` をブラウザで開けば、そのまま発表に使える。`→` で進み、`←` で戻る。`f` で全画面表示に切り替わる。

## ディレクトリ構成

| パス | 役割 |
| --- | --- |
| `.agents/skills/slide-maker/` | スキル本体。規範と手順の `SKILL.md`、検査、書き出し、テーマ作成スクリプト |
| `.agents/skills/slide-maker/runtime/deck.js`、`deck.css` | スライド進行用ランタイム。`<section>` を1枚ずつ表示し、キー操作で1コマ進める |
| `.agents/skills/slide-maker/runtime/icons.js` | アイコン一覧データ。`build-icons.mjs` の生成物 |
| `.agents/skills/slide-maker/themes/default/` | デフォルトテーマ |
| `runtime`、`themes/default` | スキル内の同名ディレクトリへのシンボリックリンク。このリポジトリのデッキが読み込む |
| `examples/tour/` | 動作サンプル |
| `decks/` | 作成したスライドの保存先（Git 管理対象外） |

## テーマ

```sh
node .agents/skills/slide-maker/scripts/theme.mjs new <名前>
```

デフォルトテーマが `themes/<名前>/` にコピーされる。`theme.css` 冒頭の CSS 変数を変更し、変数で表せないルールは `STYLE.md` に記述する。スライド側では `<link>` 1行でテーマを指定する。

```html
<link rel="stylesheet" href="../../themes/<名前>/theme.css">
```

## 検査

全コマを順に進めてスクリーンショットを撮影し、自動検出できる不備を一覧出力する。16コマ単位のコンタクトシートも生成する。

| 項目 | デフォルト | 検出内容 |
| --- | --- | --- |
| `frame-count` | エラー | デッキがコマ番号と総数を出力していない、または実際に進めたコマ数と総数が一致しない |
| `text-overlap` | エラー | 異なる要素のテキストどうしが重なっている |
| `off-screen` | エラー | 画面外にはみ出したテキストがある |
| `broken-image` | エラー | 読み込めない画像がある |
| `unknown-icon` | エラー | アイコン一覧にない名前が指定されている |
| `external-url` | エラー | 外部 URL からリソースを読み込んでいる |
| `theme-var` | エラー | テーマを読み込んでいない、またはデフォルトテーマの必須 CSS 変数が欠けている |
| `page-number` | エラー | 表紙以外のスライドにページ番号が出ていない、または `<main class="deck">` 内に `<section>` がない |
| `raw-color` | 警告 | テーマ変数を使わずデッキに直接色を指定している |
| `small-text` | 警告 | `--min-font`（デフォルト 24px、1920px 幅換算）未満の文字サイズ |
| `thin-weight` | 警告 | `font-weight` 400 未満の細字 |
| `mono-outside-code` | 警告 | コード領域以外の日本語に等幅フォントが当たっている |
| `space-jp-digit` | 警告 | 数字と日本語の間に空白がある |
| `fullwidth-paren` | 警告 | コード領域以外に全角括弧が使われている |

`--ignore` で検査を除外でき、`--error` で警告をエラー扱いに変更できる。意図的な重なりには要素へ `data-check-ignore` 属性を付ける。全オプションは `--help` で確認できる。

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

npm から `lucide-static` 1.73.0 を取得し、バージョン一致とアイコン数を検証したうえで、スキル内の `runtime/icons.js` と `licenses/lucide.txt` を生成する。ネットワーク接続が必要なのはこの実行時のみ。

## ライセンス

| 対象 | ライセンス | 参照先 |
| --- | --- | --- |
| slide-maker | MIT | [LICENSE](LICENSE) |
| slide-craft | MIT（`Copyright (c) 2026 cp-20`） | [LICENSE](LICENSE) |
| Lucide | ISC（Feather 由来のアイコンは MIT） | [.agents/skills/slide-maker/licenses/lucide.txt](.agents/skills/slide-maker/licenses/lucide.txt) |
