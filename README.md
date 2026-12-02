# slide-maker

![slide-maker の紹介スライド（examples/intro/deck.html）](examples/intro/preview.gif)

**スライド作りは超シンプルに終わらせて、話す練習に時間を使おう！！**

いかにも AI っぽいスライドは嫌われがちです。

でも、**いまの AI Slop も昔は良いデザインとされていたはず！**

凝ったデザインを頑張らせても、**今は良く見える見た目がすぐ次の AI Slop になるだけ。**

好みやセンスが要るデザインは、そもそも LLM がいちばん苦手なところです。

だから `slide-maker` は装飾を思い切って削ぎ落とした AI エージェント向けスキルにしました！

白と黒をベースに超シンプルに組んで、伝わる文章と図、崩れを防ぐ自動検査に集中させています。

「スライドを作って」と頼めば PDF と PPTX まで一気に仕上がるので、あとは話す練習に時間を使ってください！！

![サンプルスライド（examples/tour/deck.html）](examples/tour/preview.png)

<details>
<summary>全17コマの一覧画像を見る（examples/tour/sheet.png）</summary>

![全17コマの一覧画像](examples/tour/sheet.png)

</details>

`examples/tour/deck.html` をブラウザで開くと、そのままスライドとして動かせます（`→` で進む、`←` で戻る、`f` で全画面）。

## 使い方は2ステップだけ！

### 1. スキルを入れる

使いたいプロジェクトで次のコマンドを1行実行します。

```sh
npx skills add pienmalu/slide-maker
```

すべてのプロジェクトで使いたいときは `-g` を付けてください。エージェントに「`https://github.com/pienmalu/slide-maker` を導入して」と伝えるだけでも OK です！

### 2. あとは頼むだけ

エージェントに「スライドを作って」と話しかけてください。

まず構成案を出してくれるので、内容を確認して返事をするだけです！あとは [.agents/skills/slide-maker/SKILL.md](.agents/skills/slide-maker/SKILL.md) に沿って、作業ディレクトリ（`slides/`）の用意から `slides/decks/<名前>/deck.html` の作成、自動検査、PDF と PPTX の書き出しまで全部進めてくれます。

- 必要なのは Node.js 22 以上と Chrome（または Chromium）だけ！本体の実行に外部の npm パッケージは要りません。
- `npx skills update` で更新したあとも、次回の作成や修正時に `slides/runtime/` が自動で最新に同期されます。`slides/themes/` に作った独自テーマは上書きされません。

## できること

| 特徴 | 内容 |
| --- | --- |
| 1枚ごとに合うレイアウト | 固定テンプレートを使わず、内容に合う図や配置を HTML で直接組みます |
| 渡す前の自動チェック | ヘッドレス Chrome で全コマを撮影し、文字の重なりやはみ出しなど14項目を検査します |
| テーマで着せ替え | 色やフォントをテーマに分けて管理でき、`<link>` 1行で切り替えられます |
| 見た目のまま書き出し | キー操作で進む1コマごとに、PDF は1ページ、PPTX は1スライドとして書き出します |
| 2,055種のアイコン | Lucide アイコンを `<sm-icon name="server">` の1行で配置できます |

[slide-craft](https://github.com/cp-20/slide-craft) の制作手順とルールをベースに、テーマ切り替え、Lucide アイコン、PDF と PPTX の書き出し機能を追加しています。

## くわしい使い方と仕様

### テーマを作る

```sh
node .agents/skills/slide-maker/scripts/theme.mjs new <名前>
```

実行すると、デフォルトテーマが `themes/<名前>/` にコピーされます。`theme.css` 冒頭の CSS 変数を書き換え、CSS 変数で表せないルールは `STYLE.md` に書いてください。追加した独自テーマは Git の管理対象外になります。

スライド側では `<link>` 1行でテーマを切り替えます。

```html
<link rel="stylesheet" href="../../themes/<名前>/theme.css">
```

### 自動検査と書き出しを単体で実行する

検査スクリプトと書き出しスクリプトはコマンド単体でも動かせます。

```sh
# 全コマの自動検査と一覧画像の生成
node .agents/skills/slide-maker/scripts/deck-check.mjs examples/tour/deck.html

# PDF と PPTX の書き出し
node .agents/skills/slide-maker/scripts/export.mjs examples/tour/deck.html
```

- 書き出し先: `decks/<名前>/out/` に `<名前>.pdf` と `<名前>.pptx` を出力します。
- 書き出しの仕組み: 検査と同じコマ送りで静止状態を撮影して1ページずつ画像化します。見た目は崩れませんが、テキストの選択や PowerPoint 上での編集はできず、アニメーションも付きません。
- 検査のオプション: `--ignore` で項目の除外、`--error` で警告のエラー化ができます。意図的に重ねている要素には `data-check-ignore` 属性を付けてください。全オプションは `--help` で確認できます。

<details>
<summary>自動検査の14項目を見る（16コマごとの一覧画像も生成されます）</summary>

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

</details>

<details>
<summary>ディレクトリ構成を見る</summary>

| パス | 役割 |
| --- | --- |
| `.agents/skills/slide-maker/` | スキル本体。ルールと手順をまとめた `SKILL.md` と、検査、書き出し、テーマ作成の各スクリプト |
| `.agents/skills/slide-maker/runtime/deck.js`、`deck.css` | スライド進行用のランタイム。`<section>` を1枚ずつ表示し、キー操作で1コマ進めます |
| `.agents/skills/slide-maker/runtime/icons.js` | アイコン一覧のデータ。`build-icons.mjs` で生成します |
| `.agents/skills/slide-maker/themes/default/` | デフォルトテーマ（白背景と黒文字のモノクロテーマ） |
| `runtime`、`themes/default` | スキル内の同名ディレクトリへのシンボリックリンク。このリポジトリ内のスライドから参照します |
| `examples/tour/` | サンプルスライドとプレビュー画像 |
| `decks/` | 作成したスライドの保存先（Git 管理対象外） |

</details>

### テストとアイコン一覧の再生成

```sh
# テスト（Chrome がない環境ではブラウザを使うテストをスキップ）
node --test .agents/skills/slide-maker/tests/*.test.mjs

# アイコン一覧の再生成（lucide-static 1.73.0 を取得し、runtime/icons.js と licenses/lucide.txt を生成）
node .agents/skills/slide-maker/scripts/build-icons.mjs
```

ネットワーク接続が必要なのは `build-icons.mjs` の実行時だけです。

## ライセンス

| 対象 | ライセンス | 参照先 |
| --- | --- | --- |
| slide-maker | MIT | [LICENSE](LICENSE) |
| slide-craft | MIT（`Copyright (c) 2026 cp-20`） | [LICENSE](LICENSE) |
| Lucide | ISC（Feather 由来のアイコンは MIT） | [.agents/skills/slide-maker/licenses/lucide.txt](.agents/skills/slide-maker/licenses/lucide.txt) |
