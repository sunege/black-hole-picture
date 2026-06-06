import { describe, it, expect } from 'vitest';
import { traceGeodesic, RayStatus } from './geodesic';
import type { GeodesicParams } from './geodesic';
import type { V3 } from './vec3';
import * as v from './vec3';

/**
 * 弱場での光の偏角は α ≈ 4M/b(b = 衝突径数)。
 * 遠方から衝突径数 b の光線を撃ち、入射方向と脱出方向のなす角が
 * 4M/b に一致することを確認する。
 */
function makeParams(escapeRadius: number, stepFactor: number): GeodesicParams {
  return {
    M: 1,
    a: 0,
    diskEnabled: false,
    diskInner: 6,
    diskOuter: 20,
    stepFactor,
    maxSteps: 400000,
    escapeRadius,
  };
}

describe('traceGeodesic 弱場偏角', () => {
  const cases = [100, 200, 400];

  for (const b of cases) {
    it(`b=${b}M で偏角 ≈ 4M/b`, () => {
      const D = 1e5; // 十分遠方
      const psi = b / D; // 小角近似で b = D·sinψ ≈ D·ψ
      const origin: V3 = [D, 0, 0];
      const dir: V3 = v.normalize([-Math.cos(psi), Math.sin(psi), 0]);

      const res = traceGeodesic(origin, dir, makeParams(1e7, 0.0005));
      expect(res.status).toBe(RayStatus.Escaped);

      const cosAlpha = Math.max(-1, Math.min(1, v.dot(dir, res.dir)));
      const alpha = Math.acos(cosAlpha);
      // 2 次まで含む偏角:  α = 4M/b + (15π/4)(M/b)²   (M = 1)
      const expected = 4 / b + ((15 * Math.PI) / 4) / (b * b);

      // 高次補正まで含めれば 1.5% 以内で一致するはず
      expect(Math.abs(alpha - expected) / expected).toBeLessThan(0.015);
    });
  }
});

describe('traceGeodesic 質量ゼロ(平坦時空)', () => {
  it('M=0 では光は曲がらず直進し、捕獲も起きない', () => {
    const params: GeodesicParams = { ...makeParams(1e6, 0.01), M: 0, a: 0 };
    const D = 1e4;
    const b = 5; // 小さい衝突径数でも M=0 なら捕獲されない
    const psi = b / D;
    const origin: V3 = [D, 0, 0];
    const dir: V3 = v.normalize([-Math.cos(psi), Math.sin(psi), 0]);
    const res = traceGeodesic(origin, dir, params);
    expect(res.status).toBe(RayStatus.Escaped);
    // 偏角ほぼゼロ(直進)
    const alpha = Math.acos(Math.max(-1, Math.min(1, v.dot(dir, res.dir))));
    expect(alpha).toBeLessThan(1e-3);
  });
});

describe('traceGeodesic Kerr フレームドラッギング', () => {
  it('スピン a=0.9M では、同じ衝突径数でも順行側と逆行側で運命が変わる', () => {
    const params: GeodesicParams = {
      ...makeParams(1e6, 0.01),
      a: 0.9, // M=1 なので a/M=0.9
    };
    const D = 1e4;
    const b = 5; // 順行臨界(~2.5M)と逆行臨界(~6.7M)の間
    const psi = b / D;
    const origin: V3 = [D, 0, 0]; // 赤道面上
    // 赤道面内の光線(y 成分なし)。z 成分の符号で順行/逆行が決まる
    const dirA = v.normalize([-Math.cos(psi), 0, Math.sin(psi)]);
    const dirB = v.normalize([-Math.cos(psi), 0, -Math.sin(psi)]);
    const resA = traceGeodesic(origin, dirA, params);
    const resB = traceGeodesic(origin, dirB, params);
    // 片方は捕獲、もう片方は脱出(回転による非対称性)
    expect(resA.status).not.toBe(resB.status);
  });
});

describe('traceGeodesic 捕獲', () => {
  it('衝突径数が臨界(√27 M ≈ 5.196)より小さい光線は捕獲される', () => {
    const D = 1e4;
    const b = 3; // < √27 ≈ 5.196 → 捕獲
    const psi = b / D;
    const origin: V3 = [D, 0, 0];
    const dir: V3 = v.normalize([-Math.cos(psi), Math.sin(psi), 0]);
    const res = traceGeodesic(origin, dir, makeParams(1e6, 0.01));
    expect(res.status).toBe(RayStatus.Captured);
  });
});
