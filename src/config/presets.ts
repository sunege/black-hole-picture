import type { SimulationConfig } from './types';

/** 既定の積分パラメータ */
const defaultIntegration = () => ({
  dPhi: 0.045,
  maxSteps: 40000,
  escapeRadius: 200,
});

const defaultDisk = () => ({
  enabled: true,
  innerRadius: 6, // ISCO = 6M
  outerRadius: 20,
  innerTempK: 9000,
});

export interface Preset {
  name: string;
  label: string;
  config: SimulationConfig;
}

export const PRESETS: Preset[] = [
  {
    name: 'tilted',
    label: 'やや俯瞰(標準)',
    config: {
      mass: 1,
      spin: 0,
      width: 512,
      height: 512,
      camera: { distance: 30, inclinationDeg: 12, azimuthDeg: 0, fovDeg: 35 },
      disk: defaultDisk(),
      integration: defaultIntegration(),
      backgroundSeed: 1,
      background: 'space',
    },
  },
  {
    name: 'edge-on',
    label: 'エッジオン円盤',
    config: {
      mass: 1,
      spin: 0,
      width: 512,
      height: 512,
      camera: { distance: 30, inclinationDeg: 4, azimuthDeg: 0, fovDeg: 35 },
      disk: defaultDisk(),
      integration: defaultIntegration(),
      backgroundSeed: 1,
      background: 'space',
    },
  },
  {
    name: 'kerr',
    label: 'カー(高スピン)',
    config: {
      mass: 1,
      spin: 0.9,
      width: 512,
      height: 512,
      camera: { distance: 18, inclinationDeg: 8, azimuthDeg: 0, fovDeg: 38 },
      disk: { ...defaultDisk(), innerRadius: 3, outerRadius: 18 },
      integration: { dPhi: 0.045, maxSteps: 60000, escapeRadius: 200 },
      backgroundSeed: 1,
      background: 'space',
    },
  },
  {
    name: 'photon-ring',
    label: '光子リング接写',
    config: {
      mass: 1,
      spin: 0,
      width: 512,
      height: 512,
      camera: { distance: 12, inclinationDeg: 18, azimuthDeg: 0, fovDeg: 45 },
      disk: { ...defaultDisk(), outerRadius: 16 },
      integration: { dPhi: 0.012, maxSteps: 60000, escapeRadius: 200 },
      backgroundSeed: 1,
      background: 'space',
    },
  },
  {
    name: 'no-disk',
    label: 'レンズのみ(円盤なし)',
    config: {
      mass: 1,
      spin: 0,
      width: 512,
      height: 512,
      camera: { distance: 25, inclinationDeg: 20, azimuthDeg: 0, fovDeg: 40 },
      disk: { ...defaultDisk(), enabled: false },
      integration: defaultIntegration(),
      backgroundSeed: 1,
      background: 'space',
    },
  },
];

export const defaultConfig = (): SimulationConfig =>
  structuredClone(PRESETS[0].config);
