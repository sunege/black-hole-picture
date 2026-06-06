import { PinholeCamera } from '../physics/camera';
import { traceGeodesic } from '../physics/geodesic';
import type { GeodesicParams } from '../physics/geodesic';
import type { SimulationConfig } from '../config/types';

export interface Tile {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface TileResult {
  tile: Tile;
  /** (status, dir.x, dir.y, dir.z) を並べた Float32(長さ = 画素数×4) */
  gbuf0: Float32Array;
  /** (diskR, diskPhi, redshift, _) を並べた Float32 */
  gbuf1: Float32Array;
}

/** config から、レイに依らない積分パラメータを構築する */
export function buildParams(cfg: SimulationConfig): GeodesicParams {
  const M = cfg.mass;
  return {
    M,
    a: cfg.spin * M, // 無次元 a/M → 絶対スピン a
    diskEnabled: cfg.disk.enabled,
    diskInner: cfg.disk.innerRadius,
    diskOuter: cfg.disk.outerRadius,
    stepFactor: cfg.integration.dPhi,
    maxSteps: cfg.integration.maxSteps,
    escapeRadius: cfg.integration.escapeRadius,
  };
}

/** 1 タイル分の測地線を積分して G-buffer 断片を返す(純粋関数、Worker から呼ぶ) */
export function traceTile(cfg: SimulationConfig, tile: Tile): TileResult {
  const cam = new PinholeCamera(cfg);
  const params = buildParams(cfg);
  const origin = cam.position;

  const w = tile.x1 - tile.x0;
  const h = tile.y1 - tile.y0;
  const gbuf0 = new Float32Array(w * h * 4);
  const gbuf1 = new Float32Array(w * h * 4);

  let i = 0;
  for (let py = tile.y0; py < tile.y1; py++) {
    for (let px = tile.x0; px < tile.x1; px++) {
      const dir = cam.rayDir(px, py);
      const res = traceGeodesic(origin, dir, params);
      gbuf0[i] = res.status;
      gbuf0[i + 1] = res.dir[0];
      gbuf0[i + 2] = res.dir[1];
      gbuf0[i + 3] = res.dir[2];
      gbuf1[i] = res.diskR;
      gbuf1[i + 1] = res.diskPhi;
      gbuf1[i + 2] = res.redshift;
      gbuf1[i + 3] = 0;
      i += 4;
    }
  }
  return { tile, gbuf0, gbuf1 };
}
