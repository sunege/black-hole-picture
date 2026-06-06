import type { V3 } from './vec3';

/** 光線の最終的な運命 */
export const RayStatus = {
  Captured: 0, // 地平面に落ちた / 周回して捕捉(黒)
  Escaped: 1, // 無限遠へ脱出(背景星空をサンプル)
  Disk: 2, // 降着円盤にヒット
} as const;
export type RayStatus = (typeof RayStatus)[keyof typeof RayStatus];

export interface GeodesicResult {
  status: RayStatus;
  /** Escaped のときの漸近方向(単位ベクトル) */
  dir: V3;
  /** Disk のときのヒット半径 (M 単位、Boyer-Lindquist の r) */
  diskR: number;
  /** Disk のときのヒット方位角 [rad] */
  diskPhi: number;
  /** 赤方偏移/ドップラー係数 g = ν_obs/ν_em */
  redshift: number;
}

/** ワーカーへ一度だけ渡す、レイに依らない積分パラメータ */
export interface GeodesicParams {
  M: number;
  /** スピン(絶対値、a = (a/M)·M)。0 で Schwarzschild。スピン軸 = +y、順行 */
  a: number;
  diskEnabled: boolean;
  diskInner: number;
  diskOuter: number;
  /** 適応ステップの基準量(小さいほど高精度) */
  stepFactor: number;
  maxSteps: number;
  escapeRadius: number;
}

const ESCAPED = (dir: V3): GeodesicResult => ({
  status: RayStatus.Escaped,
  dir,
  diskR: 0,
  diskPhi: 0,
  redshift: 1,
});
const CAPTURED: GeodesicResult = {
  status: RayStatus.Captured,
  dir: [0, 0, 0],
  diskR: 0,
  diskPhi: 0,
  redshift: 1,
};

const HALF_PI = Math.PI / 2;

/** 1/sinθ 系の項が極で発散しないよう sinθ を下限で抑える */
function safeSin(th: number): number {
  const s = Math.sin(th);
  const m = Math.abs(s);
  if (m < 1e-4) return s < 0 ? -1e-4 : 1e-4;
  return s;
}

/** 積分ループの初期状態と保存量(ZAMO テトラッドから構成) */
interface GeoState {
  M: number; a: number; a2: number; rHor: number;
  L: number; qLma: number;
  r: number; R_: number; th: number; T_: number; phi: number;
}

/**
 * カメラ位置・視線方向から測地線の初期状態(r, dr/dτ, θ, dθ/dτ, φ)と
 * 保存量(L, q+(L−a)²)を ZAMO テトラッド経由で構成する。
 * traceGeodesic / traceGeodesicPath で共有。
 */
function initGeodesic(origin: V3, dir: V3, p: GeodesicParams): GeoState {
  const M = p.M;
  const a = p.a;
  const a2 = a * a;
  const rHor = M + Math.sqrt(Math.max(M * M - a2, 0));

  // --- カメラの Boyer-Lindquist 座標 ---
  const ox = origin[0], oy = origin[1], oz = origin[2];
  const rho2 = ox * ox + oy * oy + oz * oz;
  const r0 = Math.sqrt(
    0.5 * (rho2 - a2) + Math.sqrt(0.25 * (rho2 - a2) * (rho2 - a2) + a2 * oy * oy),
  );
  const cth0 = Math.max(-1, Math.min(1, oy / r0));
  const th0 = Math.acos(cth0);
  const ph0 = Math.atan2(oz, ox);

  // --- カメラでの直交座標基底 ê_r, ê_θ, ê_φ(BL 座標の正規化接ベクトル) ---
  const S0 = Math.sqrt(r0 * r0 + a2);
  const sθ0 = Math.sin(th0), cθ0 = Math.cos(th0);
  const sφ0 = Math.sin(ph0), cφ0 = Math.cos(ph0);
  // ê_r ∝ ∂x/∂r 等
  let erx = (r0 / S0) * sθ0 * cφ0, ery = cθ0, erz = (r0 / S0) * sθ0 * sφ0;
  let eθx = S0 * cθ0 * cφ0, eθy = -r0 * sθ0, eθz = S0 * cθ0 * sφ0;
  let eφx = -S0 * sθ0 * sφ0, eφy = 0, eφz = S0 * sθ0 * cφ0;
  const lr = Math.hypot(erx, ery, erz) || 1;
  const lθ = Math.hypot(eθx, eθy, eθz) || 1;
  const lφ = Math.hypot(eφx, eφy, eφz) || 1;
  erx /= lr; ery /= lr; erz /= lr;
  eθx /= lθ; eθy /= lθ; eθz /= lθ;
  eφx /= lφ; eφy /= lφ; eφz /= lφ;

  // 視線方向の局所成分(光子の進行方向)
  const nr = dir[0] * erx + dir[1] * ery + dir[2] * erz;
  const nθ = dir[0] * eθx + dir[1] * eθy + dir[2] * eθz;
  const nφ = dir[0] * eφx + dir[1] * eφy + dir[2] * eφz;

  // --- カメラでの計量と ZAMO 量 ---
  const Sig0 = r0 * r0 + a2 * cθ0 * cθ0;
  const Del0 = r0 * r0 - 2 * M * r0 + a2;
  const Amaj0 = (r0 * r0 + a2) * (r0 * r0 + a2) - a2 * Del0 * sθ0 * sθ0;
  const alpha = Math.sqrt(Math.max((Sig0 * Del0) / Amaj0, 1e-12));
  const omega = (2 * M * a * r0) / Amaj0;
  const gtt = -(1 - (2 * M * r0) / Sig0);
  const gtphi = (-2 * M * a * r0 * sθ0 * sθ0) / Sig0;
  const gphiphi = (Amaj0 / Sig0) * sθ0 * sθ0;

  // 反変成分 → 共変量 → 保存量(E_loc = 1 とする)
  const ptUp = 1 / alpha;
  const pphiUp = omega / alpha + (Math.sqrt(Sig0 / Amaj0) / safeSin(th0)) * nφ;
  let E = -(gtt * ptUp + gtphi * pphiUp);
  let L = gtphi * ptUp + gphiphi * pphiUp;
  let pr = Math.sqrt(Sig0 / Del0) * nr;
  let pθ = Math.sqrt(Sig0) * nθ;

  // E = 1 に規格化
  L /= E;
  pr /= E;
  pθ /= E;
  const sin0 = safeSin(th0);
  const q = pθ * pθ + cθ0 * cθ0 * ((L * L) / (sin0 * sin0) - a2);
  const Lma2 = (L - a) * (L - a);
  const qLma = q + Lma2;

  return {
    M, a, a2, rHor, L, qLma,
    r: r0,
    R_: Del0 * pr, // dr/dτ
    th: th0,
    T_: pθ, // dθ/dτ
    phi: ph0,
  };
}

/** Boyer-Lindquist (r, θ, φ) → ワールド直交座標(スピン軸 = +y) */
function blToWorld(r: number, th: number, phi: number, a: number): V3 {
  const S = Math.sqrt(r * r + a * a);
  const sθ = Math.sin(th);
  return [S * sθ * Math.cos(phi), r * Math.cos(th), S * sθ * Math.sin(phi)];
}

/**
 * Kerr 時空のヌル測地線を後退積分する(Schwarzschild は a=0 の特別な場合)。
 *
 * Boyer-Lindquist 座標(極軸 = +y、赤道面 = 円盤面)。スピン軸対称性より
 * E=-p_t, L=p_φ は保存。さらに Carter 定数 Q を用い、Mino 時間 τ(dτ=dλ/Σ)で
 *   d²r/dτ² = ½R'(r),  d²θ/dτ² = ½Θ'(θ)
 * を RK4 で解く。転回点を符号付き運動量なしで滑らかに通過できる。
 *
 * 初期条件はカメラ位置の ZAMO(局所非回転)テトラッドから (E,L,Q) を構成する。
 *
 * @param origin カメラ位置(ワールド直交座標、原点 = BH 中心)
 * @param dir    視線方向(単位、ワールド直交)。光子はこの向きに進む
 */
export function traceGeodesic(
  origin: V3,
  dir: V3,
  p: GeodesicParams,
): GeodesicResult {
  const st = initGeodesic(origin, dir, p);
  const { M, a, a2, rHor, L, qLma } = st;
  let { r, R_, th, T_, phi } = st;

  let prevR = r, prevTh = th, prevPhi = phi;
  const rEsc = p.escapeRadius;

  for (let i = 0; i < p.maxSteps; i++) {
    // --- 適応ステップ幅 ---
    // 極(sinθ→0)付近では θ 方程式の角加速度 ½Θ'=cosθ(L²/sin³θ − a²sinθ) が非常に
    // 硬くなる。その大きさでステップを制限して軸付近の鋭い転回を解像する。これを
    // 怠ると L_z≈0 の光線(BH の真上・真下を回り込む光)に縦の継ぎ目が出る。
    const charR = Math.min(r * 0.5, Math.max(r - rHor, 0.02)) + 0.02;
    const sc = safeSin(th);
    const sc2 = sc * sc;
    const thAcc = Math.abs(Math.cos(th) * ((L * L) / (sc2 * sc) - a2 * sc));
    // 軸付近で急増する dφ/dτ も制限し、φ の半回転(極の継ぎ目)を細かく解像する
    const Pc = r * r + a2 - a * L;
    const Dc = r * r - 2 * M * r + a2;
    const dphiRate = Math.abs(L / sc2 - a + (a * Pc) / Dc);
    const dtau = Math.min(
      (p.stepFactor * charR) / (Math.abs(R_) + 1e-9),
      (p.stepFactor * 0.5) / (Math.abs(T_) + 1e-6),
      (p.stepFactor * (Math.abs(T_) + 0.05)) / (thAcc + 1e-6),
      (p.stepFactor * 0.6) / (dphiRate + 1e-6),
      5,
    );
    const h = dtau;

    // --- RK4(r, R_, θ, T_, φ)。dr,dR,dθ,dT は φ に依らない ---
    // stage 1
    const P1 = r * r + a2 - a * L, D1 = r * r - 2 * M * r + a2;
    const d1r = R_, d1R = 2 * r * P1 - (r - M) * qLma;
    const s1 = safeSin(th), d1th = T_;
    const d1T = Math.cos(th) * ((L * L) / (s1 * s1 * s1) - a2 * s1);
    const d1phi = L / (s1 * s1) - a + (a * P1) / D1;
    // stage 2
    const r2 = r + 0.5 * h * d1r, R2 = R_ + 0.5 * h * d1R;
    const th2 = th + 0.5 * h * d1th, T2 = T_ + 0.5 * h * d1T;
    const P2 = r2 * r2 + a2 - a * L, D2 = r2 * r2 - 2 * M * r2 + a2;
    const d2r = R2, d2R = 2 * r2 * P2 - (r2 - M) * qLma;
    const s2 = safeSin(th2), d2th = T2;
    const d2T = Math.cos(th2) * ((L * L) / (s2 * s2 * s2) - a2 * s2);
    const d2phi = L / (s2 * s2) - a + (a * P2) / D2;
    // stage 3
    const r3 = r + 0.5 * h * d2r, R3 = R_ + 0.5 * h * d2R;
    const th3 = th + 0.5 * h * d2th, T3 = T_ + 0.5 * h * d2T;
    const P3 = r3 * r3 + a2 - a * L, D3 = r3 * r3 - 2 * M * r3 + a2;
    const d3r = R3, d3R = 2 * r3 * P3 - (r3 - M) * qLma;
    const s3 = safeSin(th3), d3th = T3;
    const d3T = Math.cos(th3) * ((L * L) / (s3 * s3 * s3) - a2 * s3);
    const d3phi = L / (s3 * s3) - a + (a * P3) / D3;
    // stage 4
    const r4 = r + h * d3r, R4 = R_ + h * d3R;
    const th4 = th + h * d3th, T4 = T_ + h * d3T;
    const P4 = r4 * r4 + a2 - a * L, D4 = r4 * r4 - 2 * M * r4 + a2;
    const d4r = R4, d4R = 2 * r4 * P4 - (r4 - M) * qLma;
    const s4 = safeSin(th4), d4th = T4;
    const d4T = Math.cos(th4) * ((L * L) / (s4 * s4 * s4) - a2 * s4);
    const d4phi = L / (s4 * s4) - a + (a * P4) / D4;

    prevR = r; prevTh = th; prevPhi = phi;
    r += (h / 6) * (d1r + 2 * d2r + 2 * d3r + d4r);
    R_ += (h / 6) * (d1R + 2 * d2R + 2 * d3R + d4R);
    th += (h / 6) * (d1th + 2 * d2th + 2 * d3th + d4th);
    T_ += (h / 6) * (d1T + 2 * d2T + 2 * d3T + d4T);
    phi += (h / 6) * (d1phi + 2 * d2phi + 2 * d3phi + d4phi);

    // 拘束 (dr/dτ)²=R(r), (dθ/dτ)²=Θ(θ) へ毎ステップ再投影(符号は維持)。
    // 2 階形式の数値ドリフトによる「偽の転回点」を防ぐ。
    {
      const Pc = r * r + a2 - a * L;
      const Dc = r * r - 2 * M * r + a2;
      const Rc = Pc * Pc - Dc * qLma;
      if (Rc > 1e-12) R_ = (R_ >= 0 ? 1 : -1) * Math.sqrt(Rc);
      const sc = safeSin(th), cc = Math.cos(th);
      const q = qLma - (L - a) * (L - a);
      const Tc = q + cc * cc * (a2 - (L * L) / (sc * sc));
      if (Tc > 1e-12) T_ = (T_ >= 0 ? 1 : -1) * Math.sqrt(Tc);
    }

    // --- 捕獲(地平面の内側) ---
    if (rHor > 0 && r <= rHor * 1.0001) return CAPTURED;

    // --- 円盤との交差(赤道面 θ=π/2 の符号反転) ---
    if (p.diskEnabled) {
      const a0 = prevTh - HALF_PI;
      const a1 = th - HALF_PI;
      if (a0 * a1 < 0) {
        const s = a0 / (a0 - a1);
        const rC = prevR + s * (r - prevR);
        if (rC >= p.diskInner && rC <= p.diskOuter) {
          const phiC = prevPhi + s * (phi - prevPhi);
          return {
            status: RayStatus.Disk,
            dir: [0, 0, 0],
            diskR: rC,
            diskPhi: phiC,
            redshift: kerrDoppler(rC, M, a, L),
          };
        }
      }
    }

    // --- 脱出 ---
    if (r >= rEsc) {
      return ESCAPED(asymptoticDir(r, th, phi, R_, T_, M, a, L));
    }
  }

  // 周回し続けた → 黒
  return CAPTURED;
}

/** レイの軌跡(可視化用)。最終運命と、ワールド座標の折れ線を返す */
export interface GeodesicPath {
  status: RayStatus;
  /** ワールド直交座標の通過点列(始点を含む) */
  points: V3[];
}

/**
 * traceGeodesic と同じ積分を行い、光線の通過点列(ワールド座標)を記録して返す。
 * レイトレースの「光がどう曲がるか」アニメーション(2 つの平面図)用。
 *
 * @param sampleStride 何ステップごとに点を記録するか(描画の折れ線密度)
 */
export function traceGeodesicPath(
  origin: V3,
  dir: V3,
  p: GeodesicParams,
  sampleStride = 2,
): GeodesicPath {
  const st = initGeodesic(origin, dir, p);
  const { M, a, a2, rHor, L, qLma } = st;
  let { r, R_, th, T_, phi } = st;

  let prevR = r, prevTh = th, prevPhi = phi;
  const rEsc = p.escapeRadius;
  const points: V3[] = [blToWorld(r, th, phi, a)];

  for (let i = 0; i < p.maxSteps; i++) {
    // --- 適応ステップ幅(traceGeodesic と同一) ---
    const charR = Math.min(r * 0.5, Math.max(r - rHor, 0.02)) + 0.02;
    const sc = safeSin(th);
    const sc2 = sc * sc;
    const thAcc = Math.abs(Math.cos(th) * ((L * L) / (sc2 * sc) - a2 * sc));
    const Pc0 = r * r + a2 - a * L;
    const Dc0 = r * r - 2 * M * r + a2;
    const dphiRate = Math.abs(L / sc2 - a + (a * Pc0) / Dc0);
    const dtau = Math.min(
      (p.stepFactor * charR) / (Math.abs(R_) + 1e-9),
      (p.stepFactor * 0.5) / (Math.abs(T_) + 1e-6),
      (p.stepFactor * (Math.abs(T_) + 0.05)) / (thAcc + 1e-6),
      (p.stepFactor * 0.6) / (dphiRate + 1e-6),
      5,
    );
    const h = dtau;

    // --- RK4 ---
    const P1 = r * r + a2 - a * L, D1 = r * r - 2 * M * r + a2;
    const d1r = R_, d1R = 2 * r * P1 - (r - M) * qLma;
    const s1 = safeSin(th), d1th = T_;
    const d1T = Math.cos(th) * ((L * L) / (s1 * s1 * s1) - a2 * s1);
    const d1phi = L / (s1 * s1) - a + (a * P1) / D1;
    const r2 = r + 0.5 * h * d1r, R2 = R_ + 0.5 * h * d1R;
    const th2 = th + 0.5 * h * d1th, T2 = T_ + 0.5 * h * d1T;
    const P2 = r2 * r2 + a2 - a * L, D2 = r2 * r2 - 2 * M * r2 + a2;
    const d2r = R2, d2R = 2 * r2 * P2 - (r2 - M) * qLma;
    const s2 = safeSin(th2), d2th = T2;
    const d2T = Math.cos(th2) * ((L * L) / (s2 * s2 * s2) - a2 * s2);
    const d2phi = L / (s2 * s2) - a + (a * P2) / D2;
    const r3 = r + 0.5 * h * d2r, R3 = R_ + 0.5 * h * d2R;
    const th3 = th + 0.5 * h * d2th, T3 = T_ + 0.5 * h * d2T;
    const P3 = r3 * r3 + a2 - a * L, D3 = r3 * r3 - 2 * M * r3 + a2;
    const d3r = R3, d3R = 2 * r3 * P3 - (r3 - M) * qLma;
    const s3 = safeSin(th3), d3th = T3;
    const d3T = Math.cos(th3) * ((L * L) / (s3 * s3 * s3) - a2 * s3);
    const d3phi = L / (s3 * s3) - a + (a * P3) / D3;
    const r4 = r + h * d3r, R4 = R_ + h * d3R;
    const th4 = th + h * d3th, T4 = T_ + h * d3T;
    const P4 = r4 * r4 + a2 - a * L, D4 = r4 * r4 - 2 * M * r4 + a2;
    const d4r = R4, d4R = 2 * r4 * P4 - (r4 - M) * qLma;
    const s4 = safeSin(th4), d4th = T4;
    const d4T = Math.cos(th4) * ((L * L) / (s4 * s4 * s4) - a2 * s4);
    const d4phi = L / (s4 * s4) - a + (a * P4) / D4;

    prevR = r; prevTh = th; prevPhi = phi;
    r += (h / 6) * (d1r + 2 * d2r + 2 * d3r + d4r);
    R_ += (h / 6) * (d1R + 2 * d2R + 2 * d3R + d4R);
    th += (h / 6) * (d1th + 2 * d2th + 2 * d3th + d4th);
    T_ += (h / 6) * (d1T + 2 * d2T + 2 * d3T + d4T);
    phi += (h / 6) * (d1phi + 2 * d2phi + 2 * d3phi + d4phi);

    // 拘束への再投影
    {
      const Pc = r * r + a2 - a * L;
      const Dc = r * r - 2 * M * r + a2;
      const Rc = Pc * Pc - Dc * qLma;
      if (Rc > 1e-12) R_ = (R_ >= 0 ? 1 : -1) * Math.sqrt(Rc);
      const sc2b = safeSin(th), cc = Math.cos(th);
      const q = qLma - (L - a) * (L - a);
      const Tc = q + cc * cc * (a2 - (L * L) / (sc2b * sc2b));
      if (Tc > 1e-12) T_ = (T_ >= 0 ? 1 : -1) * Math.sqrt(Tc);
    }

    if (i % sampleStride === 0) points.push(blToWorld(r, th, phi, a));

    // 捕獲
    if (rHor > 0 && r <= rHor * 1.0001) {
      points.push(blToWorld(rHor, th, phi, a));
      return { status: RayStatus.Captured, points };
    }

    // 円盤ヒット(赤道面の符号反転)
    if (p.diskEnabled) {
      const a0 = prevTh - HALF_PI;
      const a1 = th - HALF_PI;
      if (a0 * a1 < 0) {
        const s = a0 / (a0 - a1);
        const rC = prevR + s * (r - prevR);
        if (rC >= p.diskInner && rC <= p.diskOuter) {
          const phiC = prevPhi + s * (phi - prevPhi);
          points.push(blToWorld(rC, HALF_PI, phiC, a));
          return { status: RayStatus.Disk, points };
        }
      }
    }

    // 脱出(フレーム外)
    if (r >= rEsc) {
      points.push(blToWorld(r, th, phi, a));
      return { status: RayStatus.Escaped, points };
    }
  }

  points.push(blToWorld(r, th, phi, a));
  return { status: RayStatus.Captured, points };
}

/** 脱出した光子の漸近進行方向(球近似、r が十分大きいので a の効果は無視) */
function asymptoticDir(
  r: number,
  th: number,
  phi: number,
  R_: number,
  T_: number,
  M: number,
  a: number,
  L: number,
): V3 {
  const sθ = safeSin(th), cθ = Math.cos(th);
  const sφ = Math.sin(phi), cφ = Math.cos(phi);
  const Del = r * r - 2 * M * r + a * a;
  const P = r * r + a * a - a * L;
  const F_ = L / (sθ * sθ) - a + (a * P) / Del; // dφ/dτ
  // x=r sinθ cosφ, y=r cosθ, z=r sinθ sinφ の速度(共通因子 1/Σ は正規化で消える)
  const vx = sθ * cφ * R_ + r * cθ * cφ * T_ - r * sθ * sφ * F_;
  const vy = cθ * R_ - r * sθ * T_;
  const vz = sθ * sφ * R_ + r * cθ * sφ * T_ + r * sθ * cφ * F_;
  const l = Math.hypot(vx, vy, vz) || 1;
  return [vx / l, vy / l, vz / l];
}

/**
 * Kerr 赤道面のケプラー円軌道(順行)上の放射点での赤方偏移係数 g = ν_obs/ν_em。
 *   g = √(−(g_tt + 2Ω g_tφ + Ω² g_φφ)) / (1 − Ω b),   b = L/E
 *   Ω = √M / (r^{3/2} + a√M)   (順行ケプラー角速度)
 * a=0 で √(1−3M/r)/(1−Ωb) に一致する。
 */
function kerrDoppler(r: number, M: number, a: number, L: number): number {
  const sqrtM = Math.sqrt(Math.max(M, 0));
  const Om = sqrtM / (Math.pow(r, 1.5) + a * sqrtM);
  const gtt = -(1 - (2 * M) / r);
  const gtphi = (-2 * M * a) / r;
  const gphiphi = r * r + a * a + (2 * M * a * a) / r;
  const inside = -(gtt + 2 * Om * gtphi + Om * Om * gphiphi);
  const denom = 1 - Om * L;
  let g = Math.sqrt(Math.max(inside, 1e-6)) / denom;
  if (!Number.isFinite(g) || g <= 0) g = 1;
  return Math.min(Math.max(g, 0.05), 8);
}
