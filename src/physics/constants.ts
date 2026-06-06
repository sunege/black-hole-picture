/** ブラックホールの特徴的半径(幾何単位)。a は絶対スピン(= (a/M)·M)。 */

/** 事象の地平面 r_s = 2M(Schwarzschild) */
export const schwarzschildRadius = (M: number): number => 2 * M;

/** 光子球 r = 3M(Schwarzschild、不安定円軌道) */
export const photonSphere = (M: number): number => 3 * M;

/** 最内安定円軌道 ISCO r = 6M(Schwarzschild、円盤内縁の目安) */
export const isco = (M: number): number => 6 * M;

/** Kerr 外部地平面 r_+ = M + √(M² − a²)。a=0 で 2M に一致 */
export const horizonRadius = (M: number, a: number): number =>
  M + Math.sqrt(Math.max(M * M - a * a, 0));

/** Kerr 赤道面の順行光子円軌道半径 r_ph = 2M[1 + cos((2/3)·arccos(−a/M))]。a=0 で 3M */
export const progradePhotonRadius = (M: number, a: number): number => {
  if (M <= 0) return 0;
  const x = Math.max(-1, Math.min(1, -a / M));
  return 2 * M * (1 + Math.cos((2 / 3) * Math.acos(x)));
};
