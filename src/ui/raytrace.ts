import type { SimulationConfig } from '../config/types';
import { VIEW_ASPECT } from '../config/types';
import type { GeodesicParams } from '../physics/geodesic';
import { traceGeodesicPath, RayStatus } from '../physics/geodesic';
import { horizonRadius, progradePhotonRadius } from '../physics/constants';
import type { V3 } from '../physics/vec3';

/**
 * レイトレース・アニメーション。光が BH 近傍でどう曲がるかを 2 つの平面図
 * (上面=赤道面 / 断面=回転軸を含む鉛直面)で見せる。
 *
 *  - 'parallel': 画面左端から右へ平行に約 80 本の光線を撃ち、行き先を描く
 *                (遠方からの平行光が重力レンズ・光子リング・捕獲でどう曲がるか)
 *  - 'camera'  : カメラ位置から画角を約 80 等分して光線を撃ち、どこへ向かうか
 *                (各ピクセルの視線が円盤に当たる/吸い込まれる/背景へ抜けるか)
 *
 * 物理は本番と同じ traceGeodesicPath(Kerr 測地線)。光線は座標平面内に撃つので
 * 上面図は赤道面で厳密、断面図は回転軸を含む面(スピン時はわずかに面外へずれるが
 * 図では (x,y) に投影)。
 */
export type RayMode = 'parallel' | 'camera';

interface Ray {
  pts: V3[];
  status: RayStatus;
}
interface ViewData {
  rays: Ray[];
  cam?: V3; // camera モードのカメラ位置
}

const RAY_N = 81; // 光線本数(「約 100 本」)

function norm(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
/** +y 軸まわりの回転(xz 面内で向きを振る) */
function rotateY(v: V3, a: number): V3 {
  const c = Math.cos(a), s = Math.sin(a);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}
/** +z 軸まわりの回転(xy 面内で向きを振る) */
function rotateZ(v: V3, a: number): V3 {
  const c = Math.cos(a), s = Math.sin(a);
  return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]];
}

function rayColor(status: RayStatus, alpha: number): string {
  if (status === RayStatus.Captured) return `rgba(255,96,112,${alpha})`; // 吸い込まれた(赤)
  if (status === RayStatus.Disk) return `rgba(255,196,77,${alpha})`; // 円盤ヒット(橙)
  return `rgba(120,210,255,${alpha})`; // 脱出(水色)
}

export class RayTracePanel {
  private topCanvas: HTMLCanvasElement;
  private sideCanvas: HTMLCanvasElement;
  private cfg: SimulationConfig | null = null;
  private mode: RayMode = 'parallel';
  private extent = 20;
  private topData: ViewData = { rays: [] };
  private sideData: ViewData = { rays: [] };
  private maxLen = 1;
  private dirty = true;
  private visible = false;
  private raf = 0;
  private debounce = 0;
  private curIdx = 1;
  // 各ビューのズーム変換: 画面座標 final = base·z + (ox, oy)。線幅は画面 px のまま一定。
  private topT = { z: 1, ox: 0, oy: 0 };
  private sideT = { z: 1, ox: 0, oy: 0 };

  constructor(topCanvas: HTMLCanvasElement, sideCanvas: HTMLCanvasElement) {
    this.topCanvas = topCanvas;
    this.sideCanvas = sideCanvas;
    this.attachInteract(topCanvas, true);
    this.attachInteract(sideCanvas, false);
  }

  /** スクロールで拡大縮小(カーソル中心)+ ドラッグでパン(線の太さは一定) */
  private attachInteract(canvas: HTMLCanvasElement, isTop: boolean): void {
    const tf = () => (isTop ? this.topT : this.sideT);

    // --- ズーム ---
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const t = tf();
        const rect = canvas.getBoundingClientRect();
        const fx = e.clientX - rect.left;
        const fy = e.clientY - rect.top;
        const ratio = e.deltaY < 0 ? 1.15 : 1 / 1.15;
        const newZ = Math.max(1, Math.min(80, t.z * ratio));
        if (newZ <= 1.0001) {
          t.z = 1; t.ox = 0; t.oy = 0; // 等倍に戻ったら中央へスナップ
        } else {
          const ar = newZ / t.z; // カーソル下の点を固定したままズーム
          t.ox = fx - (fx - t.ox) * ar;
          t.oy = fy - (fy - t.oy) * ar;
          t.z = newZ;
        }
        this.drawFrame(this.curIdx);
      },
      { passive: false },
    );

    // --- ドラッグでパン(offset を画面 px で平行移動するだけ) ---
    let dragging = false;
    let lx = 0, ly = 0;
    canvas.addEventListener('pointerdown', (e) => {
      dragging = true;
      lx = e.clientX; ly = e.clientY;
      try { canvas.setPointerCapture(e.pointerId); } catch { /* noop */ }
      canvas.style.cursor = 'grabbing';
      e.preventDefault();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const t = tf();
      t.ox += e.clientX - lx;
      t.oy += e.clientY - ly;
      lx = e.clientX; ly = e.clientY;
      this.drawFrame(this.curIdx);
    });
    const end = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      canvas.style.cursor = '';
      try { canvas.releasePointerCapture(e.pointerId); } catch { /* noop */ }
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }

  /** ズーム/パンを初期状態(等倍・中央)へ戻す */
  resetView(): void {
    this.topT = { z: 1, ox: 0, oy: 0 };
    this.sideT = { z: 1, ox: 0, oy: 0 };
    this.drawFrame(this.curIdx);
  }

  getMode(): RayMode {
    return this.mode;
  }

  setConfig(cfg: SimulationConfig): void {
    this.cfg = cfg;
    this.dirty = true;
    if (!this.visible) return;
    // スライダー連打中の再計算を間引く(計算は重め)
    window.clearTimeout(this.debounce);
    this.debounce = window.setTimeout(() => {
      this.recompute();
      this.drawStatic();
    }, 160);
  }

  setMode(mode: RayMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.dirty = true;
    // 図の意味が変わるのでズームは初期化
    this.topT = { z: 1, ox: 0, oy: 0 };
    this.sideT = { z: 1, ox: 0, oy: 0 };
    if (this.visible) this.play();
  }

  setVisible(v: boolean): void {
    this.visible = v;
    if (v) {
      this.play();
    } else {
      this.stop();
    }
  }

  /** ウィンドウリサイズ時などに現在状態を描き直す */
  redraw(): void {
    if (this.visible) this.drawStatic();
  }

  /** アニメーション再生(必要なら再計算してから先頭から流す) */
  play(): void {
    if (!this.cfg) return;
    this.recompute();
    this.stop();
    let idx = 0;
    const step = Math.max(2, Math.ceil(this.maxLen / 72));
    const tick = () => {
      idx += step;
      this.drawFrame(idx);
      if (idx < this.maxLen) {
        this.raf = requestAnimationFrame(tick);
      } else {
        this.raf = 0;
      }
    };
    this.raf = requestAnimationFrame(tick);
  }

  private stop(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private drawStatic(): void {
    this.drawFrame(this.maxLen);
  }

  // ---- 計算 ----
  private params(): GeodesicParams {
    const cfg = this.cfg!;
    return {
      M: cfg.mass,
      a: cfg.spin * cfg.mass,
      diskEnabled: cfg.disk.enabled,
      diskInner: cfg.disk.innerRadius,
      diskOuter: cfg.disk.outerRadius,
      stepFactor: 0.06,
      maxSteps: 4000,
      escapeRadius: this.extent * 1.85,
    };
  }

  private recompute(): void {
    if (!this.dirty || !this.cfg) return;
    const cfg = this.cfg;
    const rOut = cfg.disk.enabled ? cfg.disk.outerRadius : 0;
    this.extent =
      this.mode === 'camera'
        ? Math.max(cfg.camera.distance, rOut, 6) * 1.08
        : Math.max(rOut, 13) * 1.05;

    this.topData = this.buildView('top');
    this.sideData = this.buildView('side');
    this.maxLen = Math.max(
      1,
      ...this.topData.rays.map((r) => r.pts.length),
      ...this.sideData.rays.map((r) => r.pts.length),
    );
    this.dirty = false;
  }

  private buildView(view: 'top' | 'side'): ViewData {
    const cfg = this.cfg!;
    const params = this.params();
    const rays: Ray[] = [];

    if (this.mode === 'parallel') {
      // 左端 (x=-extent) から +x へ平行に。衝突径数 b を縦に振る
      const span = this.extent * 0.94;
      const x0 = -this.extent;
      for (let i = 0; i < RAY_N; i++) {
        const b = -span + (2 * span * i) / (RAY_N - 1);
        const origin: V3 = view === 'top' ? [x0, 0, b] : [x0, b, 0];
        const path = traceGeodesicPath(origin, [1, 0, 0], params, 2);
        rays.push({ pts: path.points, status: path.status });
      }
      return { rays };
    }

    // camera: カメラ位置から画角を等分して扇状に
    const d = cfg.camera.distance;
    let cam: V3;
    let half: number;
    let rot: (v: V3, a: number) => V3;
    if (view === 'top') {
      const az = (cfg.camera.azimuthDeg * Math.PI) / 180;
      cam = [d * Math.cos(az), 0, d * Math.sin(az)];
      // 水平画角(本番は縦 fov、横は ×アスペクト)
      half = Math.atan(Math.tan((cfg.camera.fovDeg * Math.PI) / 180 / 2) * VIEW_ASPECT);
      rot = rotateY;
    } else {
      const el = (cfg.camera.inclinationDeg * Math.PI) / 180;
      cam = [d * Math.cos(el), d * Math.sin(el), 0];
      half = (cfg.camera.fovDeg * Math.PI) / 180 / 2; // 垂直画角
      rot = rotateZ;
    }
    const fwd = norm([-cam[0], -cam[1], -cam[2]]); // 原点向き
    for (let i = 0; i < RAY_N; i++) {
      const al = -half + (2 * half * i) / (RAY_N - 1);
      const dir = rot(fwd, al);
      const path = traceGeodesicPath(cam, dir, params, 2);
      rays.push({ pts: path.points, status: path.status });
    }
    return { rays, cam };
  }

  // ---- 描画 ----
  private drawFrame(idx: number): void {
    this.curIdx = idx;
    this.drawView(this.topCanvas, this.topData, true, idx);
    this.drawView(this.sideCanvas, this.sideData, false, idx);
  }

  private setup(
    canvas: HTMLCanvasElement,
  ): { ctx: CanvasRenderingContext2D; w: number; h: number } | null {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === 0 || h === 0) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }

  private drawView(
    canvas: HTMLCanvasElement,
    data: ViewData,
    isTop: boolean,
    idx: number,
  ): void {
    const su = this.setup(canvas);
    if (!su || !this.cfg) return;
    const { ctx, w, h } = su;
    const cfg = this.cfg;
    // ズーム変換を反映(線幅は画面 px のまま一定に保つため、ctx.scale ではなく
    // 投影の scale/center に z を畳み込む)。final = base·z + offset。
    const tf = isTop ? this.topT : this.sideT;
    const baseS = Math.min(w, h) / 2 / this.extent;
    const s = baseS * tf.z;
    const cx = (w / 2) * tf.z + tf.ox; // 世界原点の画面位置
    const cy = (h / 2) * tf.z + tf.oy;
    // 世界座標 → 画面。上面=(x,z)、断面=(x,y は上向き)
    const proj = (p: V3): [number, number] =>
      isTop ? [cx + p[0] * s, cy + p[2] * s] : [cx + p[0] * s, cy - p[1] * s];

    // ガイド十字
    ctx.strokeStyle = 'rgba(120,140,220,0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, cy); ctx.lineTo(w, cy);
    ctx.moveTo(cx, 0); ctx.lineTo(cx, h);
    ctx.stroke();

    // 円盤
    if (cfg.disk.enabled && cfg.disk.outerRadius > cfg.disk.innerRadius) {
      const rIn = cfg.disk.innerRadius * s;
      const rOut = cfg.disk.outerRadius * s;
      if (isTop) {
        const g = ctx.createRadialGradient(cx, cy, rIn, cx, cy, rOut);
        g.addColorStop(0, 'rgba(255,210,140,0.5)');
        g.addColorStop(1, 'rgba(255,140,70,0.1)');
        ctx.beginPath();
        ctx.arc(cx, cy, rOut, 0, Math.PI * 2, false);
        ctx.arc(cx, cy, rIn, 0, Math.PI * 2, true);
        ctx.fillStyle = g;
        ctx.fill();
      } else {
        ctx.strokeStyle = 'rgba(255,190,120,0.6)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(cx - rOut, cy); ctx.lineTo(cx - rIn, cy);
        ctx.moveTo(cx + rIn, cy); ctx.lineTo(cx + rOut, cy);
        ctx.stroke();
      }
    }

    // 光子球(破線)+ 事象の地平面(黒)
    const M = cfg.mass, a = cfg.spin * cfg.mass;
    const rPh = progradePhotonRadius(M, a) * s;
    const rH = horizonRadius(M, a) * s;
    if (rPh > 1) {
      ctx.strokeStyle = 'rgba(255,205,120,0.5)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(cx, cy, rPh, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (rH > 0.5) {
      ctx.fillStyle = '#000';
      ctx.strokeStyle = 'rgba(150,170,255,0.7)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(cx, cy, rH, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 光線(idx までの折れ線)
    ctx.lineWidth = 1;
    for (const ray of data.rays) {
      const n = Math.min(idx, ray.pts.length);
      if (n < 2) continue;
      ctx.strokeStyle = rayColor(ray.status, 0.5);
      ctx.beginPath();
      for (let k = 0; k < n; k++) {
        const [sx, sy] = proj(ray.pts[k]);
        if (k === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.stroke();
      // 進行中の先頭(まだ伸びている光線)に明るい点
      if (idx < ray.pts.length) {
        const [hx, hy] = proj(ray.pts[n - 1]);
        ctx.fillStyle = rayColor(ray.status, 0.95);
        ctx.beginPath();
        ctx.arc(hx, hy, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // カメラ位置(camera モード)
    if (data.cam) {
      const [px, py] = proj(data.cam);
      ctx.fillStyle = '#6fd2ff';
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(px, py, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // ラベル
    ctx.fillStyle = 'rgba(170,185,235,0.85)';
    ctx.font = '10px -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(isTop ? '上面図(赤道面)' : '断面図(鉛直)', 8, 13);
  }
}
