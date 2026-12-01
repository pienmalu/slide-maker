# slide-craft

AI エージェントに発表スライドを作らせると、「AI っぽい」「アニメーションが雑」「説明が分からない」「余白が変」といった指摘を何十回も往復することになりがちです。slide-craft は、その指摘を最初の版から満たすためのエージェントスキルです。

- **規範**: ストーリー、見せて分からせる説明、文言、タイポグラフィ、レイアウト、アニメーションと視線誘導 ([SKILL.md](SKILL.md))
- **よくある指摘の一覧**: 悪い例と直し方 ([references/anti-patterns.md](references/anti-patterns.md))
- **自己レビューの道具**: HTML デッキを全フレーム撮影し、重なりや小さい文字を検出する `deck-check` ([scripts/deck-check.mjs](scripts/deck-check.mjs))

HTML のインタラクティブスライドのほか、Slidev / Marp / reveal.js、PDF / PowerPoint にも使えます。本文は日本語です。

## インストール

[skills](https://github.com/vercel-labs/skills) CLI を使うと、エージェントを選んでまとめて入れられます。

```sh
npx skills add cp-20/slide-craft
```

手で入れる場合は、このリポジトリを clone して、使っているエージェントのスキル置き場にシンボリックリンクを張ります。`git pull` で更新できます。

```sh
git clone https://github.com/cp-20/slide-craft ~/.agents/skills/slide-craft
ln -s ~/.agents/skills/slide-craft ~/.claude/skills/slide-craft
```

| エージェント | 置き場 |
| --- | --- |
| Claude Code | `~/.claude/skills/slide-craft` (プロジェクト単位なら `.claude/skills/slide-craft`) |
| Codex CLI | `~/.codex/skills/slide-craft` |
| opencode | `~/.config/opencode/skills/slide-craft` |

「スライドを作って」「LT の資料を直して」のような依頼で自動的に読み込まれます。

## ハウススタイル

フォント・配色・表記などの好みはスキルに書かず、別のファイルに置きます。エージェントは次の順に探し、上にあるものを優先します。

1. 会話での指示
2. プロジェクトの `SLIDES.md` または `.slide-craft.md`
3. `~/.config/slide-craft/style.md`
4. SKILL.md の既定値

例:

```md
# ハウススタイル
- ダークモード。アクセントは #e05a00 の1色だけ。
- フォント: 和文 Noto Sans JP、コード JetBrains Mono。
- 表記: 括弧は半角。deck-check は `--error fullwidth-paren` で回す。
- 社名ロゴを毎ページ右下に置く。
```

レビューで同じ指摘を受けたら、エージェントがここに追記していく運用を想定しています。

## deck-check

```sh
node scripts/deck-check.mjs path/to/deck.html --out deck-check-out
node scripts/deck-check.mjs http://localhost:3030 --size 390x844   # Slidev の開発サーバーをスマホ幅で
node scripts/deck-check.mjs --help
```

`→` キーでデッキを最後まで進め、各フレームが落ち着くのを待ってから撮影と計測をします。

- `deck-check-out/sheet-N.png`: 16フレームずつのコンタクトシート (エージェントが画像として読んで目視レビューする)
- `deck-check-out/frame-NNN.png`: 各フレーム。`--mid 150` で遷移途中も撮れる
- `deck-check-out/report.txt` / `report.json`: 検出結果

| 検査 | 既定 | 内容 |
| --- | --- | --- |
| `text-overlap` | エラー | 別々の要素の文字が重なっている |
| `off-screen` | エラー | 文字が画面外にはみ出している |
| `broken-image` | エラー | 読み込めない画像 |
| `small-text` | 警告 | `--min-font` (既定 24px、1920 幅換算) 未満の文字 |
| `thin-weight` | 警告 | font-weight 400 未満 |
| `mono-outside-code` | 警告 | コード以外の日本語に等幅フォント |
| `space-jp-digit` | 警告 | 数字と日本語の間の空白 (「5 件」) |
| `fullwidth-paren` | 警告 | コード以外の全角括弧 |

`--ignore` で検査を外し、`--error` で警告をエラーに上げられます。意図的な重ねは要素に `data-check-ignore` を付けます。エラーがあれば終了コード 1、使い方の誤りや実行時の失敗は 2 です。

必要なもの: Node.js 22 以上、Chrome または Chromium (`CHROME=/path/to/chrome` で指定可)。npm の依存はありません。

## テスト

```sh
node --test tests/
```

既知の問題を仕込んだ [tests/fixture-deck.html](tests/fixture-deck.html) で検出結果を確かめます。Chrome がなければブラウザを使うテストはスキップします。

## ライセンス

MIT ([LICENSE](LICENSE))
