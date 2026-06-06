/**
 * SimulationConfig — 全段(設定→積分→描画)で共有する契約。
 * すべての距離は幾何単位系で M を単位とする(質量 M=1 のとき rs=2)。
 */

/**
 * レンダリング画像・位置関係プレビューの共通アスペクト比(横/縦)。
 * 積分の width:height、表示 canvas の CSS aspect-ratio、プレビューカメラの
 * aspect すべてこの値に揃える(画像が歪まないように)。
 */
export const VIEW_ASPECT = 3 / 2;

/** 背景の種類。'space'=宇宙, 'earth'=地上, 'compass'=方位判別球 */
export type BackgroundKind = 'space' | 'earth' | 'compass';
export const BACKGROUNDS: readonly BackgroundKind[] = ['space', 'earth', 'compass'];
/** シェーダ uniform 用のインデックス(0/1/2) */
export const backgroundIndex = (k: BackgroundKind): number =>
  Math.max(0, BACKGROUNDS.indexOf(k));

export interface CameraConfig {
  /** BH 中心からのカメラ距離 (M 単位) */
  distance: number;
  /** 赤道面(円盤面)からの仰角 [deg]。0=エッジオン, 90=真上から */
  inclinationDeg: number;
  /** y 軸まわりの方位角 [deg] */
  azimuthDeg: number;
  /** 垂直方向の画角 [deg] */
  fovDeg: number;
}

export interface DiskConfig {
  enabled: boolean;
  /** 内縁半径 (M 単位)。既定は ISCO = 6M */
  innerRadius: number;
  /** 外縁半径 (M 単位) */
  outerRadius: number;
  /** 内縁の代表温度 [K](黒体色プロファイル用) */
  innerTempK: number;
}

export interface IntegrationConfig {
  /** 軌道角 φ のステップ刻み [rad] */
  dPhi: number;
  /** ステップ数上限(超えたら捕獲=黒とみなす) */
  maxSteps: number;
  /** これ以上の半径に達したら「脱出」とみなす (M 単位) */
  escapeRadius: number;
}

export interface SimulationConfig {
  /** 質量 M(幾何単位、通常 1) */
  mass: number;
  /** スピン a/M(無次元、0=Schwarzschild 〜 0.99=ほぼ極限 Kerr)。順行のみ */
  spin: number;
  width: number;
  height: number;
  camera: CameraConfig;
  disk: DiskConfig;
  integration: IntegrationConfig;
  /** 背景星空のシード */
  backgroundSeed: number;
  /** 背景の種類(描画段で即切替、再積分不要) */
  background: BackgroundKind;
}
