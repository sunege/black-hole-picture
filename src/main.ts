import './styles.css';
import 'katex/dist/katex.min.css';
import katex from 'katex';
import { Viewer } from './render/viewer';
import { PreviewViewer } from './render/preview';
import { integrate } from './integrate/pool';
import { Controls } from './ui/controls';
import { Overview } from './ui/overview';
import { RayTracePanel } from './ui/raytrace';
import type { RayMode } from './ui/raytrace';
import type { SimulationConfig } from './config/types';

/**
 * 3 段パイプラインの統合。
 *   ① Setup    : Controls が保持する SimulationConfig
 *   ② Integrate: integrate()(Worker プールで測地線積分 → G-buffer)
 *   ③ Render   : Viewer(G-buffer をシェーダで色付け表示)
 */

const canvas = document.getElementById('view') as HTMLCanvasElement;
const viewer = new Viewer(canvas);
const saveBtn = document.getElementById('saveImage') as HTMLButtonElement;
const overview = new Overview(
  document.getElementById('ovTop') as HTMLCanvasElement,
  document.getElementById('ovSide') as HTMLCanvasElement,
  (change) => controls.setCamera(change),
);
const preview = new PreviewViewer(
  document.getElementById('ovPreview') as HTMLCanvasElement,
  (change) => controls.setCamera(change),
);
const raytrace = new RayTracePanel(
  document.getElementById('rtTop') as HTMLCanvasElement,
  document.getElementById('rtSide') as HTMLCanvasElement,
);

/** 位置関係パネル(断面図 2 枚 + プレビュー)+ レイトレースをまとめて更新 */
function redrawDiagram(cfg: SimulationConfig): void {
  overview.draw(cfg);
  preview.update(cfg);
  raytrace.setConfig(cfg);
}

let busy = false;

async function runIntegration(cfg: SimulationConfig): Promise<void> {
  if (busy) return;
  busy = true;
  controls.setBusy(true);
  viewer.setConfig(cfg);

  const t0 = performance.now();
  controls.setStatus(`積分中… (${cfg.width}×${cfg.height})`);

  try {
    const gbuffer = await integrate(cfg, {
      onProgress: (done, total) => controls.setProgress(done, total),
    });
    viewer.update(gbuffer);
    saveBtn.disabled = false; // 描画されたので保存可能に
    const ms = Math.round(performance.now() - t0);
    controls.setStatus(`完了:${cfg.width}×${cfg.height} を ${ms} ms で積分`);
  } catch (err) {
    console.error(err);
    controls.setStatus(`エラー: ${(err as Error).message ?? String(err)}`);
  } finally {
    busy = false;
    controls.setBusy(false);
  }
}

const controls = new Controls({
  onRender: (cfg) => void runIntegration(cfg),
  onExposure: (v) => viewer.setExposure(v),
  onDiskShade: (cfg) => viewer.setConfig(cfg),
  onChange: (cfg) => redrawDiagram(cfg),
  onDoppler: (enabled) => viewer.setDoppler(enabled),
});

// 初期露出と位置関係図を反映
viewer.setExposure(1.0);
redrawDiagram(controls.getConfig());

// ウィンドウサイズ変更時に再描画
window.addEventListener('resize', () => {
  redrawDiagram(controls.getConfig());
  raytrace.redraw();
});

// ---- レイトレース・アニメーションパネル ----
const rtPanel = document.getElementById('raytrace') as HTMLElement;
const rtToggle = document.getElementById('rtToggle') as HTMLInputElement;
const rtParallel = document.getElementById('rtParallel') as HTMLButtonElement;
const rtCamera = document.getElementById('rtCamera') as HTMLButtonElement;
const rtPlay = document.getElementById('rtPlay') as HTMLButtonElement;
const rtReset = document.getElementById('rtReset') as HTMLButtonElement;

rtToggle.addEventListener('change', () => {
  const open = rtToggle.checked;
  rtPanel.classList.toggle('open', open);
  raytrace.setVisible(open); // 表示時に計算 + アニメーション開始
});

function setRayMode(mode: RayMode): void {
  rtParallel.classList.toggle('active', mode === 'parallel');
  rtCamera.classList.toggle('active', mode === 'camera');
  raytrace.setMode(mode);
}
rtParallel.addEventListener('click', () => setRayMode('parallel'));
rtCamera.addEventListener('click', () => setRayMode('camera'));
rtPlay.addEventListener('click', () => raytrace.play());
rtReset.addEventListener('click', () => raytrace.resetView());

// ---- 画像を保存(オリジナル解像度の PNG)----
saveBtn.addEventListener('click', () => {
  if (saveBtn.disabled) return;
  // canvas の描画バッファ(= 積分解像度、CSS 拡大に依らない)をそのまま PNG 化
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `black-hole_${canvas.width}x${canvas.height}.png`;
    a.click();
    URL.revokeObjectURL(url);
  }, 'image/png');
});

// ---- レンダリング画像のズーム(スクロール)/ パン(ドラッグ)----
setupViewZoom(canvas);

function setupViewZoom(view: HTMLCanvasElement): void {
  const reset = document.getElementById('viewReset') as HTMLButtonElement;
  let z = 1, ox = 0, oy = 0; // 画面 px。表示 = translate(ox,oy) scale(z)、原点 = 左上

  const apply = () => {
    const identity = z === 1 && ox === 0 && oy === 0;
    view.style.transformOrigin = '0 0';
    view.style.transform = identity ? '' : `translate(${ox}px, ${oy}px) scale(${z})`;
    reset.classList.toggle('show', !identity);
  };

  view.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const ratio = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const newZ = Math.max(1, Math.min(40, z * ratio));
      if (newZ <= 1.0001) {
        z = 1; ox = 0; oy = 0; // 等倍に戻ったら中央へスナップ
      } else {
        const ar = newZ / z; // カーソル下の点を固定したままズーム
        const r = view.getBoundingClientRect();
        ox += (e.clientX - r.left) * (1 - ar);
        oy += (e.clientY - r.top) * (1 - ar);
        z = newZ;
      }
      apply();
    },
    { passive: false },
  );

  let dragging = false;
  let lx = 0, ly = 0;
  view.addEventListener('pointerdown', (e) => {
    dragging = true;
    lx = e.clientX; ly = e.clientY;
    try { view.setPointerCapture(e.pointerId); } catch { /* noop */ }
    view.classList.add('grabbing');
    e.preventDefault();
  });
  view.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    ox += e.clientX - lx;
    oy += e.clientY - ly;
    lx = e.clientX; ly = e.clientY;
    apply();
  });
  const end = (e: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    view.classList.remove('grabbing');
    try { view.releasePointerCapture(e.pointerId); } catch { /* noop */ }
  };
  view.addEventListener('pointerup', end);
  view.addEventListener('pointercancel', end);

  reset.addEventListener('click', () => {
    z = 1; ox = 0; oy = 0;
    apply();
  });
}

// ---- 左右パネルの表示 / 非表示トグル ----
const leftPanel = document.getElementById('panel') as HTMLElement;
const rightPanel = document.getElementById('overview') as HTMLElement;
const leftToggle = document.getElementById('leftToggle') as HTMLButtonElement;
const rightToggle = document.getElementById('rightToggle') as HTMLButtonElement;

leftToggle.classList.add('active');
rightToggle.classList.add('active');

leftToggle.addEventListener('click', () => {
  const hidden = leftPanel.classList.toggle('hidden');
  leftToggle.classList.toggle('active', !hidden);
});
rightToggle.addEventListener('click', () => {
  const hidden = rightPanel.classList.toggle('hidden');
  rightToggle.classList.toggle('active', !hidden);
  // 再表示時、非表示中は canvas 幅が 0 だったので作図し直す
  if (!hidden) redrawDiagram(controls.getConfig());
});

// ---- 解説ドキュメント(モーダル) ----
const docModal = document.getElementById('docModal') as HTMLElement;
const openDoc = () => docModal.classList.add('open');
const closeDoc = () => docModal.classList.remove('open');
const docEasy = document.getElementById('docEasy') as HTMLElement;
const docTech = document.getElementById('docTech') as HTMLElement;
const tabEasy = document.getElementById('tabEasy') as HTMLButtonElement;
const tabTech = document.getElementById('tabTech') as HTMLButtonElement;

function showDoc(tab: 'easy' | 'tech'): void {
  const easy = tab === 'easy';
  docEasy.classList.toggle('shown', easy);
  docTech.classList.toggle('shown', !easy);
  tabEasy.classList.toggle('active', easy);
  tabTech.classList.toggle('active', !easy);
  const dlg = docModal.querySelector('.doc-dialog');
  if (dlg) dlg.scrollTop = 0;
}

document.getElementById('docBtnEasy')?.addEventListener('click', () => { openDoc(); showDoc('easy'); });
document.getElementById('docBtn')?.addEventListener('click', () => { openDoc(); showDoc('tech'); });
tabEasy.addEventListener('click', () => showDoc('easy'));
tabTech.addEventListener('click', () => showDoc('tech'));

// data-tex を持つ要素を KaTeX で組版(.doc-eq は別行立て、それ以外はインライン)
for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-tex]'))) {
  katex.render(el.dataset.tex ?? '', el, {
    displayMode: el.classList.contains('doc-eq'),
    throwOnError: false,
  });
}

document.getElementById('docClose')?.addEventListener('click', closeDoc);
docModal.querySelector('.doc-backdrop')?.addEventListener('click', closeDoc);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && docModal.classList.contains('open')) closeDoc();
});

// ---- スライダーの「?」ヒント(浮遊ポップアップ) ----
setupHints();

function setupHints(): void {
  const pop = document.createElement('div');
  pop.id = 'hintPop';
  document.body.appendChild(pop);
  let current: HTMLElement | null = null;

  const close = () => {
    pop.classList.remove('show');
    current?.classList.remove('active');
    current = null;
  };

  for (const btn of Array.from(document.querySelectorAll<HTMLElement>('.help'))) {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (current === btn) { close(); return; }
      close();
      current = btn;
      btn.classList.add('active');
      pop.textContent = btn.dataset.hint ?? '';
      pop.classList.add('show');
      // ボタンの右下あたりに配置し、画面外へはみ出さないよう調整
      const r = btn.getBoundingClientRect();
      const pw = Math.min(260, pop.offsetWidth || 260);
      let x = r.right + 8;
      if (x + pw > window.innerWidth - 8) x = Math.max(8, r.left - pw - 8);
      let y = r.top - 4;
      const ph = pop.offsetHeight || 80;
      if (y + ph > window.innerHeight - 8) y = Math.max(8, window.innerHeight - 8 - ph);
      pop.style.left = `${x}px`;
      pop.style.top = `${y}px`;
    });
  }

  // 外側クリック / Esc / スクロールで閉じる
  document.addEventListener('click', () => close());
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  leftPanel.addEventListener('scroll', () => close());
}
