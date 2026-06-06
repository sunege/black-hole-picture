import { traceTile } from './tracer';
import type { Tile } from './tracer';
import type { SimulationConfig } from '../config/types';

export interface WorkerRequest {
  cfg: SimulationConfig;
  tile: Tile;
}

export interface WorkerResponse {
  tile: Tile;
  gbuf0: ArrayBuffer;
  gbuf1: ArrayBuffer;
}

// DedicatedWorkerGlobalScope の postMessage(transfer 付き)を型安全に呼ぶ
const post = (
  self as unknown as {
    postMessage(message: WorkerResponse, transfer: Transferable[]): void;
  }
).postMessage.bind(self);

self.addEventListener('message', (e: MessageEvent<WorkerRequest>) => {
  const { cfg, tile } = e.data;
  const r = traceTile(cfg, tile);
  const buf0 = r.gbuf0.buffer as ArrayBuffer;
  const buf1 = r.gbuf1.buffer as ArrayBuffer;
  post({ tile, gbuf0: buf0, gbuf1: buf1 }, [buf0, buf1]);
});
