import type { SimulationConfig } from '../config/types';
import { horizonRadius, progradePhotonRadius } from '../physics/constants';

/**
 * カメラとブラックホールの位置関係を 2 つの図で表示する。
 *   - 上面図(top) : 赤道面を真上から。方位角(azimuth)が分かる。円盤は環として描画。
 *   - 断面図(side): 回転軸とカメラを含む鉛直断面。仰角(inclination)が分かる。
 * いずれもカメラマーカーをドラッグして位置を変更できる。
 */

type Mode = 'side' | 'top';

interface ViewGeom {
  cx: number;
  cy: number;
  s: number; // px / M
  camScreenX: number;
  camScreenY: number;
}

export interface CameraChange {
  distance?: number;
  inclinationDeg?: number;
  azimuthDeg?: number;
}

export class Overview {
  private topCanvas: HTMLCanvasElement;
  private sideCanvas: HTMLCanvasElement;
  private onCameraChange: (c: CameraChange) => void;
  private cfg: SimulationConfig | null = null;
  private topGeom: ViewGeom | null = null;
  private sideGeom: ViewGeom | null = null;
  private dragging: Mode | null = null;

  constructor(
    topCanvas: HTMLCanvasElement,
    sideCanvas: HTMLCanvasElement,
    onCameraChange: (c: CameraChange) => void,
  ) {
    this.topCanvas = topCanvas;
    this.sideCanvas = sideCanvas;
    this.onCameraChange = onCameraChange;
    this.attach(this.topCanvas, 'top');
    this.attach(this.sideCanvas, 'side');
  }

  draw(cfg: SimulationConfig): void {
    this.cfg = cfg;
    this.topGeom = this.drawTop(cfg);
    this.sideGeom = this.drawSide(cfg);
  }

  // ---- 共通: キャンバス準備 ----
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

  private worldExtent(cfg: SimulationConfig): number {
    const rOut = cfg.disk.enabled ? cfg.disk.outerRadius : 0;
    return Math.max(cfg.camera.distance, rOut, 3) * 1.18;
  }

  // 中心の BH(地平面 r_+)と光子球を描く
  private drawCore(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    s: number,
    M: number,
    a: number,
  ): void {
    const rs = horizonRadius(M, a);
    const rPh = progradePhotonRadius(M, a);
    // 光子球(破線)
    ctx.strokeStyle = 'rgba(255,205,120,0.55)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.arc(cx, cy, rPh * s, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    // 事象の地平面(黒塗り)
    ctx.fillStyle = '#000';
    ctx.strokeStyle = 'rgba(150,170,255,0.7)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, rs * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 質量が小さく円が描けないとき(M≈0)は中心マーカーを出す
    if (rs * s < 1.5) {
      ctx.strokeStyle = 'rgba(150,170,255,0.45)';
      ctx.lineWidth = 1;
      const m = 4;
      ctx.beginPath();
      ctx.moveTo(cx - m, cy); ctx.lineTo(cx + m, cy);
      ctx.moveTo(cx, cy - m); ctx.lineTo(cx, cy + m);
      ctx.stroke();
    }
  }

  /** 上面図に円盤の回転方向(順行 = 画面上で反時計回り)を矢印で描く */
  private drawRotationArrow(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    R: number,
  ): void {
    const color = 'rgba(150,225,255,0.92)';
    const aTop = -Math.PI / 2;
    const span = Math.PI * 0.5;
    const aStart = aTop + span; // 右寄りから
    const aEnd = aTop - span; // 左寄り(進行方向)へ = 反時計回り
    const N = 22;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    let px = 0, py = 0, ppx = 0, ppy = 0;
    for (let i = 0; i <= N; i++) {
      const a = aStart + ((aEnd - aStart) * i) / N;
      const x = cx + R * Math.cos(a);
      const y = cy + R * Math.sin(a);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      ppx = px; ppy = py; px = x; py = y;
    }
    ctx.stroke();
    // 先端の矢じり
    const dx = px - ppx, dy = py - ppy;
    const l = Math.hypot(dx, dy) || 1;
    const ux = dx / l, uy = dy / l;
    const hs = 6;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px - ux * hs - uy * hs * 0.55, py - uy * hs + ux * hs * 0.55);
    ctx.lineTo(px - ux * hs + uy * hs * 0.55, py - uy * hs - ux * hs * 0.55);
    ctx.closePath();
    ctx.fill();
  }

  private drawCameraMarker(
    ctx: CanvasRenderingContext2D,
    px: number,
    py: number,
    cx: number,
    cy: number,
    fov: number,
    coneLen: number,
  ): void {
    const viewAng = Math.atan2(cy - py, cx - px);
    ctx.fillStyle = 'rgba(111,210,255,0.12)';
    ctx.strokeStyle = 'rgba(111,210,255,0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px + Math.cos(viewAng - fov / 2) * coneLen, py + Math.sin(viewAng - fov / 2) * coneLen);
    ctx.lineTo(px + Math.cos(viewAng + fov / 2) * coneLen, py + Math.sin(viewAng + fov / 2) * coneLen);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // 本体(つかめることを示す白縁つき)
    ctx.fillStyle = '#6fd2ff';
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(px, py, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  private drawScaleBar(
    ctx: CanvasRenderingContext2D,
    s: number,
    extent: number,
    h: number,
  ): void {
    const targetM = niceNumber(extent / 3);
    const barPx = targetM * s;
    const bx = 10;
    const by = h - 10;
    ctx.strokeStyle = 'rgba(200,210,255,0.7)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + barPx, by);
    ctx.moveTo(bx, by - 3);
    ctx.lineTo(bx, by + 3);
    ctx.moveTo(bx + barPx, by - 3);
    ctx.lineTo(bx + barPx, by + 3);
    ctx.stroke();
    ctx.fillStyle = 'rgba(200,210,255,0.85)';
    ctx.font = '10px -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${targetM} M`, bx + barPx + 5, by + 3.5);
  }

  // ---- 上面図(赤道面を真上から) ----
  private drawTop(cfg: SimulationConfig): ViewGeom | null {
    const setup = this.setup(this.topCanvas);
    if (!setup) return null;
    const { ctx, w, h } = setup;
    const extent = this.worldExtent(cfg);
    const cx = w / 2;
    const cy = h / 2;
    const s = Math.min(w, h) / 2 / extent;

    // ガイド十字
    ctx.strokeStyle = 'rgba(120,140,220,0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, cy); ctx.lineTo(w, cy);
    ctx.moveTo(cx, 0); ctx.lineTo(cx, h);
    ctx.stroke();

    // 円盤(環)
    if (cfg.disk.enabled && cfg.disk.outerRadius > cfg.disk.innerRadius) {
      const rIn = cfg.disk.innerRadius;
      const rOut = cfg.disk.outerRadius;
      const grad = ctx.createRadialGradient(cx, cy, rIn * s, cx, cy, rOut * s);
      grad.addColorStop(0, 'rgba(255,220,150,0.85)');
      grad.addColorStop(1, 'rgba(255,140,70,0.18)');
      ctx.beginPath();
      ctx.arc(cx, cy, rOut * s, 0, Math.PI * 2, false);
      ctx.arc(cx, cy, rIn * s, 0, Math.PI * 2, true); // 逆回りで穴
      ctx.fillStyle = grad;
      ctx.fill();
    }

    this.drawCore(ctx, cx, cy, s, cfg.mass, cfg.spin * cfg.mass);

    // 円盤の回転方向(順行 = 反時計回り)
    if (cfg.disk.enabled && cfg.disk.outerRadius > cfg.disk.innerRadius) {
      const rMid = (cfg.disk.innerRadius + cfg.disk.outerRadius) / 2;
      const R = Math.min(rMid * s, Math.min(w, h) * 0.42);
      this.drawRotationArrow(ctx, cx, cy, R);
      ctx.fillStyle = 'rgba(150,225,255,0.9)';
      ctx.textAlign = 'left';
      ctx.font = '10px -apple-system, sans-serif';
      ctx.fillText('円盤回転 ↺', 8, 13);
    }

    // カメラ(赤道面への投影: 半径 = dist·cos(el))
    const el = (cfg.camera.inclinationDeg * Math.PI) / 180;
    const az = (cfg.camera.azimuthDeg * Math.PI) / 180;
    const radial = cfg.camera.distance * Math.cos(el);
    const camX = radial * Math.cos(az);
    const camZ = radial * Math.sin(az);
    const px = cx + camX * s;
    const py = cy + camZ * s; // z は下向き
    const fov = (cfg.camera.fovDeg * Math.PI) / 180;
    this.drawCameraMarker(ctx, px, py, cx, cy, fov, radial * s * 1.04);

    ctx.fillStyle = '#9fe0ff';
    ctx.textAlign = 'left';
    ctx.font = '10px -apple-system, sans-serif';
    ctx.fillText(`az = ${Math.round(cfg.camera.azimuthDeg)}°`, px + 8, py - 6);

    this.drawScaleBar(ctx, s, extent, h);
    return { cx, cy, s, camScreenX: px, camScreenY: py };
  }

  // ---- 断面図(鉛直断面) ----
  private drawSide(cfg: SimulationConfig): ViewGeom | null {
    const setup = this.setup(this.sideCanvas);
    if (!setup) return null;
    const { ctx, w, h } = setup;
    const extent = this.worldExtent(cfg);
    const cx = w / 2;
    const cy = h / 2;
    const s = Math.min(w, h) / 2 / extent;

    // 赤道面 & 回転軸
    ctx.strokeStyle = 'rgba(120,140,220,0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, cy); ctx.lineTo(w, cy);
    ctx.moveTo(cx, 0); ctx.lineTo(cx, h);
    ctx.stroke();

    // 円盤(赤道面上の線分、内縁ギャップ)
    if (cfg.disk.enabled && cfg.disk.outerRadius > cfg.disk.innerRadius) {
      const rIn = cfg.disk.innerRadius;
      const rOut = cfg.disk.outerRadius;
      const grad = ctx.createLinearGradient(cx - rOut * s, 0, cx + rOut * s, 0);
      grad.addColorStop(0.0, 'rgba(255,150,80,0.25)');
      grad.addColorStop(0.5, 'rgba(255,210,140,0.9)');
      grad.addColorStop(1.0, 'rgba(255,150,80,0.25)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx - rOut * s, cy); ctx.lineTo(cx - rIn * s, cy);
      ctx.moveTo(cx + rIn * s, cy); ctx.lineTo(cx + rOut * s, cy);
      ctx.stroke();
    }

    this.drawCore(ctx, cx, cy, s, cfg.mass, cfg.spin * cfg.mass);

    // カメラ(水平 = dist·cos el, 鉛直 = dist·sin el)
    const el = (cfg.camera.inclinationDeg * Math.PI) / 180;
    const dist = cfg.camera.distance;
    const camWX = dist * Math.cos(el);
    const camWY = dist * Math.sin(el);
    const px = cx + camWX * s;
    const py = cy - camWY * s;
    const fov = (cfg.camera.fovDeg * Math.PI) / 180;
    this.drawCameraMarker(ctx, px, py, cx, cy, fov, dist * s * 1.04);

    ctx.fillStyle = '#9fe0ff';
    ctx.textAlign = 'left';
    ctx.font = '10px -apple-system, sans-serif';
    ctx.fillText(`d = ${dist.toFixed(0)} M`, px + 8, py - 6);

    this.drawScaleBar(ctx, s, extent, h);
    return { cx, cy, s, camScreenX: px, camScreenY: py };
  }

  // ---- ドラッグ操作 ----
  private attach(canvas: HTMLCanvasElement, mode: Mode): void {
    const geomOf = () => (mode === 'top' ? this.topGeom : this.sideGeom);

    const local = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    canvas.addEventListener('pointerdown', (e) => {
      const g = geomOf();
      if (!g || !this.cfg) return;
      const { x, y } = local(e);
      if (Math.hypot(x - g.camScreenX, y - g.camScreenY) <= 16) {
        this.dragging = mode;
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          /* noop */
        }
        canvas.style.cursor = 'grabbing';
        e.preventDefault();
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      const g = geomOf();
      if (!g || !this.cfg) return;
      const { x, y } = local(e);
      if (this.dragging === mode) {
        this.applyDrag(mode, g, x, y);
      } else {
        canvas.style.cursor =
          Math.hypot(x - g.camScreenX, y - g.camScreenY) <= 16 ? 'grab' : 'default';
      }
    });

    const end = (e: PointerEvent) => {
      if (this.dragging === mode) {
        this.dragging = null;
        canvas.style.cursor = 'grab';
        try {
          canvas.releasePointerCapture(e.pointerId);
        } catch {
          /* noop */
        }
      }
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }

  private applyDrag(mode: Mode, g: ViewGeom, x: number, y: number): void {
    if (!this.cfg) return;
    const el = (this.cfg.camera.inclinationDeg * Math.PI) / 180;

    if (mode === 'side') {
      const radial = Math.max((x - g.cx) / g.s, 0.001); // 右半分=動径方向
      const height = (g.cy - y) / g.s;
      const distance = Math.hypot(radial, height);
      const inclinationDeg = (Math.atan2(height, radial) * 180) / Math.PI;
      this.onCameraChange({ distance, inclinationDeg });
    } else {
      const xw = (x - g.cx) / g.s;
      const zw = (y - g.cy) / g.s;
      const radial = Math.hypot(xw, zw);
      const azimuthDeg = (Math.atan2(zw, xw) * 180) / Math.PI;
      const distance = radial / Math.max(Math.cos(el), 0.08);
      this.onCameraChange({ distance, azimuthDeg });
    }
  }
}

/** 1, 2, 5 × 10^n に丸めた「きりのよい」値を返す */
function niceNumber(x: number): number {
  if (x <= 0) return 1;
  const exp = Math.floor(Math.log10(x));
  const base = Math.pow(10, exp);
  const f = x / base;
  const nf = f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10;
  return Math.max(1, Math.round(nf * base));
}
