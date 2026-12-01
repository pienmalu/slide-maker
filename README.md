# slide-maker

AI エージェントに発表スライドを HTML で作らせ、PDF と PPTX に書き出すためのスキルと道具。

[slide-craft](https://github.com/cp-20/slide-craft) を土台にしている。進め方と規範は slide-craft のものを引き継ぎ、テーマ、アイコン、書き出しを足した。仕様は [spec.md](spec.md) にある。

- スライドは HTML で直接書く。決まった型は無く、1枚ごとに表現を選ぶ。
- 見た目はテーマから取る。テーマは何個でも足せて、足したものは git に入らない。
- アイコンは Lucide の2,055個を名前で引く。
- キーを押すたびに1コマ進む。書き出すと、1コマが1ページになる。

## 必要なもの

- Node.js 22 以上
- Chrome か Chromium

npm の依存は無い。

## 使い方

このリポジトリを取ってきて、その中でエージェントに「スライドを作って」と頼む。

エージェントは [.agents/skills/slide-maker/SKILL.md](.agents/skills/slide-maker/SKILL.md) に従い、構成案を出してから `decks/<名前>/deck.html` を書き、検査して、書き出す。`.claude/skills` は `.agents/skills` へのリンク。

手で動かすとき。

```sh
node .agents/skills/slide-maker/scripts/deck-check.mjs examples/tour/deck.html
```

```sh
node .agents/skills/slide-maker/scripts/export.mjs examples/tour/deck.html
```

`examples/tour/deck.html` をブラウザで開くと、そのまま映せる。`→` で進み、`←` で戻る。`f` で全画面。

## 置き場

| 場所 | 中身 |
| --- | --- |
| `.agents/skills/slide-maker/` | スキル。規範と手順の `SKILL.md`、検査、書き出し、テーマを足すコマンド |
| `runtime/deck.js`、`deck.css` | 進行。`<section>` を1枚ずつ映し、キーで1コマ進める |
| `runtime/icons.js` | アイコンの表。`build-icons.mjs` が作る生成物 |
| `themes/default/` | 既定のテーマ |
| `examples/tour/` | 動く見本 |
| `decks/` | 作ったスライド。git に入らない |

## テーマ

```sh
node .agents/skills/slide-maker/scripts/theme.mjs new <名前>
```

`themes/default/` が `themes/<名前>/` に写る。`theme.css` の上にある変数の値を変え、好みは `STYLE.md` に書く。スライドは `<link>` の1行でテーマを選ぶ。

```html
<link rel="stylesheet" href="../../themes/<名前>/theme.css">
```

## 検査

全コマを進めて撮り、機械で分かる不備を出す。16コマずつのコンタクトシートも出す。

| 検査 | 既定 | 見つけるもの |
| --- | --- | --- |
| `frame-count` | エラー | デッキがコマの番号と総数を出していない。進めて数えた数と総数が合わない |
| `text-overlap` | エラー | 別々の要素の文字の重なり |
| `off-screen` | エラー | 画面の外に出た文字 |
| `broken-image` | エラー | 読み込めない画像 |
| `unknown-icon` | エラー | 表に無いアイコンの名前 |
| `external-url` | エラー | 外部の URL からの読み込み |
| `theme-var` | エラー | テーマを読んでいない。テーマに変数が欠けている |
| `page-number` | エラー | 表紙のほかに、ページ番号が出ていないスライドがある。`<main class="deck">` の中に `<section>` が無い |
| `raw-color` | 警告 | デッキに直接書いた色の値 |
| `small-text` | 警告 | `--min-font` (既定 24px、1920 幅換算) 未満の文字 |
| `thin-weight` | 警告 | font-weight 400 未満 |
| `mono-outside-code` | 警告 | コード以外の日本語に等幅フォント |
| `space-jp-digit` | 警告 | 数字と日本語の間の空白 |
| `fullwidth-paren` | 警告 | コード以外の全角括弧 |

`--ignore` で検査を外し、`--error` で警告をエラーに上げる。意図的な重ねは要素に `data-check-ignore` を付ける。オプションは `--help` にある。

## 書き出し

`decks/<名前>/out/` に `<名前>.pdf` と `<名前>.pptx` が出る。

- コマごとに、PDF は1ページ、PPTX は1枚。
- どのページも、止まった状態の1コマを撮った画像。文字は選べず、PowerPoint で編集できない。アニメーションは付かない。
- 進め方は検査と同じなので、検査で見たコマがそのままページになる。

## テスト

```sh
node --test .agents/skills/slide-maker/tests/*.test.mjs
```

Chrome が無ければ、ブラウザを使うテストは飛ばす。

## アイコンの表を作り直す

```sh
node .agents/skills/slide-maker/scripts/build-icons.mjs
```

npm から `lucide-static` 1.73.0 を取り、中身がその版と一致することと個数を確かめて、`runtime/icons.js` と `licenses/lucide.txt` を書く。ネットワークが要るのは、このときだけ。

## 利用条件

| もの | 利用条件 | 置き場 |
| --- | --- | --- |
| slide-maker | MIT | [LICENSE](LICENSE) |
| slide-craft | MIT。`Copyright (c) 2026 cp-20` | [.agents/skills/slide-maker/LICENSE](.agents/skills/slide-maker/LICENSE) |
| Lucide | ISC。Feather 由来のアイコンは MIT | [licenses/lucide.txt](licenses/lucide.txt) |
