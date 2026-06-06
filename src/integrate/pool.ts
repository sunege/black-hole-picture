import type { SimulationConfig } from '../config/types';
import type { Tile } from './tracer';
import type { WorkerRequest, WorkerResponse } from './worker';

/** 積分結果の全画面 G-buffer */
export interface GBuffer {
  width: number;
  height: number;
  gbuf0: Float32Array; // (status, dir.xyz)
  gbuf1: Float32Array; // (diskR, diskPhi, redshift, _)
}

export interface IntegrateOptions {
  onProgress?: (done: number, total: number) => void;
  /** ワーカー数(既定: 論理コア数) */
  workers?: number;
  /** 1 タイルの行数 */
  tileRows?: number;
}

/**
 * Worker プールで測地線積分を実行する。
 * 画像を横ストリップ(全幅×数行)に分割し、各ワーカーに動的に割り当てる。
 */
export function integrate(
  cfg: SimulationConfig,
  opts: IntegrateOptions = {},
): Promise<GBuffer> {
  const { width, height } = cfg;
  const gbuf0 = new Float32Array(width * height * 4);
  const gbuf1 = new Float32Array(width * height * 4);

  const numWorkers = Math.max(
    1,
    opts.workers ?? navigator.hardwareConcurrency ?? 4,
  );
  const tileRows = opts.tileRows ?? 8;

  const tiles: Tile[] = [];
  for (let y = 0; y < height; y += tileRows) {
    tiles.push({ x0: 0, y0: y, x1: width, y1: Math.min(y + tileRows, height) });
  }

  return new Promise<GBuffer>((resolve, reject) => {
    const workers: Worker[] = [];
    let nextTile = 0;
    let doneTiles = 0;

    // 全幅ストリップなので連続領域へそのままコピーできる
    const writeBack = (resp: WorkerResponse) => {
      const offset = resp.tile.y0 * width * 4;
      gbuf0.set(new Float32Array(resp.gbuf0), offset);
      gbuf1.set(new Float32Array(resp.gbuf1), offset);
    };

    const dispatch = (worker: Worker) => {
      if (nextTile >= tiles.length) return;
      const req: WorkerRequest = { cfg, tile: tiles[nextTile++] };
      worker.postMessage(req);
    };

    const cleanup = () => workers.forEach((w) => w.terminate());

    const spawn = Math.min(numWorkers, tiles.length);
    for (let i = 0; i < spawn; i++) {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
        writeBack(e.data);
        doneTiles++;
        opts.onProgress?.(doneTiles, tiles.length);
        if (doneTiles >= tiles.length) {
          cleanup();
          resolve({ width, height, gbuf0, gbuf1 });
        } else {
          dispatch(worker);
        }
      };
      worker.onerror = (err) => {
        cleanup();
        reject(err);
      };
      workers.push(worker);
    }

    for (let i = 0; i < spawn; i++) dispatch(workers[i]);
  });
}
