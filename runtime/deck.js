/* deck.js: <main class="deck"> 内の <section> を1枚ずつ表示し、キー操作で進める。
 *
 *   →  Space  Enter  PageDown   次のコマ        ←  PageUp  Backspace   前のコマ
 *   Home  End                   最初と最後      f                      全画面表示
 *
 * 1スライド内のコマ送り:
 *   <section data-steps="2">     キーを2回押すまでこのスライドに留まる (data-at がある場合はその最大値を採用)
 *   <p data-at="1">              1回目で表示。表示中は class="on"、ちょうど表示されたコマでは class="now"
 *   section[data-step="2"] ...   現在のステップ番号が section の data-step に入る。見た目は CSS で自由に記述できる
 *   document の deck:change      コマが進むたびに発火。detail は { slide, step, section }
 *
 * 現在位置は URL ハッシュ #3.2 (3枚目の2ステップ目) に保持される。
 *
 * 検査と書き出し用に、現在のコマ番号と総コマ数を <html data-frame="4" data-frames="15"> へ出力する。
 * このファイルを使わず進行制御を独自実装する場合も、→ で1コマ進めて最後で停止させ、同じ2つの属性を出力する。
 */
(() => {
  const deck = document.querySelector('.deck');
  if (!deck) return;
  const slides = [...deck.querySelectorAll(':scope > section')];
  if (!slides.length) return;

  const stepsOf = s => Math.max(+s.dataset.steps || 0, ...[...s.querySelectorAll('[data-at]')].map(e => +e.dataset.at || 0));
  const before = [0];   // before[i]: i枚目より前にあるコマの数
  for (const s of slides) before.push(before.at(-1) + stepsOf(s) + 1);
  let slide = 0, step = 0;

  const show = () => {
    slides.forEach((s, i) => s.classList.toggle('current', i === slide));
    const s = slides[slide];
    s.dataset.step = step;
    for (const e of s.querySelectorAll('[data-at]')) {
      const at = +e.dataset.at || 0;
      e.classList.toggle('on', at <= step);
      e.classList.toggle('now', at === step);
    }
    document.documentElement.dataset.frame = before[slide] + step + 1;
    document.documentElement.dataset.frames = before.at(-1);
    history.replaceState(null, '', '#' + (slide + 1) + (step ? '.' + step : ''));
    document.dispatchEvent(new CustomEvent('deck:change', { detail: { slide: slide + 1, step, section: s } }));
  };
  const go = (i, k) => {
    slide = Math.min(Math.max(i, 0), slides.length - 1);
    step = Math.min(Math.max(k, 0), stepsOf(slides[slide]));
    show();
  };
  const next = () => step < stepsOf(slides[slide]) ? go(slide, step + 1) : slide < slides.length - 1 && go(slide + 1, 0);
  const prev = () => step > 0 ? go(slide, step - 1) : slide > 0 && go(slide - 1, Infinity);

  addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    const k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'PageDown' || k === ' ' || k === 'Enter') next();
    else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp' || k === 'Backspace') prev();
    else if (k === 'Home') go(0, 0);
    else if (k === 'End') go(slides.length - 1, Infinity);
    else if (k === 'f') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    else return;
    e.preventDefault();
  });

  const fit = () => deck.style.setProperty('--deck-scale', Math.min(innerWidth / 1920, innerHeight / 1080));
  addEventListener('resize', fit);
  fit();

  const m = location.hash.match(/^#(\d+)(?:\.(\d+))?$/);
  go(m ? m[1] - 1 : 0, m ? +m[2] || 0 : 0);
})();
