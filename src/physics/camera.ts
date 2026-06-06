import type { V3 } from './vec3';
import * as v from './vec3';
import type { SimulationConfig } from '../config/types';

/**
 * ピンホールカメラ。常に原点(BH 中心)を注視する。
 * 円盤は赤道面(法線 = +y, つまり xz 平面)に置く。
 * ワーカー内で per-pixel に光線方向を生成できるよう three 非依存。
 */
export class PinholeCamera {
  readonly position: V3;
  private readonly forward: V3;
  private readonly right: V3;
  private readonly up: V3;
  private readonly halfH: number;
  private readonly aspect: number;
  private readonly width: number;
  private readonly height: number;

  constructor(cfg: SimulationConfig) {
    const c = cfg.camera;
    const el = (c.inclinationDeg * Math.PI) / 180;
    const az = (c.azimuthDeg * Math.PI) / 180;

    this.position = [
      c.distance * Math.cos(el) * Math.cos(az),
      c.distance * Math.sin(el),
      c.distance * Math.cos(el) * Math.sin(az),
    ];

    this.forward = v.normalize(v.negate(this.position)); // 原点向き
    // ほぼ真上/真下を見るときの退化を回避
    let worldUp: V3 = [0, 1, 0];
    if (Math.abs(v.dot(this.forward, worldUp)) > 0.999) worldUp = [0, 0, 1];
    this.right = v.normalize(v.cross(this.forward, worldUp));
    this.up = v.normalize(v.cross(this.right, this.forward));

    this.halfH = Math.tan((c.fovDeg * Math.PI) / 180 / 2);
    this.aspect = cfg.width / cfg.height;
    this.width = cfg.width;
    this.height = cfg.height;
  }

  /** ピクセル中心 (px, py) の視線方向(単位ベクトル) */
  rayDir(px: number, py: number): V3 {
    const sx = ((px + 0.5) / this.width) * 2 - 1;
    const sy = 1 - ((py + 0.5) / this.height) * 2;
    const dir: V3 = v.add(
      v.add(this.forward, v.scale(this.right, sx * this.halfH * this.aspect)),
      v.scale(this.up, sy * this.halfH),
    );
    return v.normalize(dir);
  }
}
