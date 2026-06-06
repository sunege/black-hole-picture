import type { SimulationConfig, BackgroundKind } from '../config/types';
import { VIEW_ASPECT } from '../config/types';
import { PRESETS, defaultConfig } from '../config/presets';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} not found`);
  return el as T;
};

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export interface ControlHandlers {
  /** 「積分して描画」押下時。現在の config を渡す */
  onRender: (cfg: SimulationConfig) => void;
  /** 露出スライダ変更時(再積分不要・即時) */
  onExposure: (value: number) => void;
  /** 円盤温度変更時(再積分不要・即時で色だけ更新) */
  onDiskShade: (cfg: SimulationConfig) => void;
  /** 位置関係に影響する設定が変わるたび(断面図の更新用) */
  onChange: (cfg: SimulationConfig) => void;
  /** ドップラー効果トグル(再積分不要・即時) */
  onDoppler: (enabled: boolean) => void;
}

/** 設定パネルの配線。内部に可変な SimulationConfig を保持する。 */
export class Controls {
  private cfg: SimulationConfig = defaultConfig();
  private readonly handlers: ControlHandlers;

  constructor(handlers: ControlHandlers) {
    this.handlers = handlers;
    this.normalizeAspect();
    // プリセット一覧を構築
    const preset = $<HTMLSelectElement>('preset');
    for (const p of PRESETS) {
      const opt = document.createElement('option');
      opt.value = p.name;
      opt.textContent = p.label;
      preset.appendChild(opt);
    }
    preset.addEventListener('change', () => {
      const found = PRESETS.find((p) => p.name === preset.value);
      if (found) {
        this.cfg = structuredClone(found.config);
        this.normalizeAspect();
        this.refresh();
        this.handlers.onChange(this.cfg);
      }
    });

    // 解像度
    const resolution = $<HTMLSelectElement>('resolution');
    resolution.addEventListener('change', () => {
      const n = parseInt(resolution.value, 10);
      this.cfg.width = n;
      this.normalizeAspect();
      this.handlers.onChange(this.cfg);
    });

    // ブラックホール質量(r_s = 2M を併記)
    $<HTMLInputElement>('mass').addEventListener('input', () => {
      const v = parseFloat($<HTMLInputElement>('mass').value);
      this.cfg.mass = v;
      this.updateMassLabels();
      this.handlers.onChange(this.cfg);
    });

    // スピン a/M(順行)
    $<HTMLInputElement>('spin').addEventListener('input', () => {
      const v = parseFloat($<HTMLInputElement>('spin').value);
      this.cfg.spin = v;
      this.updateMassLabels();
      this.handlers.onChange(this.cfg);
    });

    // カメラ
    this.bindRange('distance', 'distanceVal', (v) => (this.cfg.camera.distance = v));
    this.bindRange('inclination', 'inclinationVal', (v) => (this.cfg.camera.inclinationDeg = v), 0);
    this.bindRange('fov', 'fovVal', (v) => (this.cfg.camera.fovDeg = v), 0);

    // 円盤
    $<HTMLInputElement>('diskEnabled').addEventListener('change', (e) => {
      this.cfg.disk.enabled = (e.target as HTMLInputElement).checked;
      this.handlers.onChange(this.cfg);
    });
    this.bindRange('diskInner', 'diskInnerVal', (v) => (this.cfg.disk.innerRadius = v));
    this.bindRange('diskOuter', 'diskOuterVal', (v) => (this.cfg.disk.outerRadius = v));
    this.bindRange('diskTemp', 'diskTempVal', (v) => {
      this.cfg.disk.innerTempK = v;
      handlers.onDiskShade(this.cfg); // 即時に色だけ更新
    });

    // 積分品質
    this.bindRange('dPhi', 'dPhiVal', (v) => (this.cfg.integration.dPhi = v), 3);

    // 背景の種類(再積分不要・即時。viewer 再シェード + プレビュー更新)
    const background = $<HTMLSelectElement>('background');
    background.addEventListener('change', () => {
      this.cfg.background = background.value as BackgroundKind;
      handlers.onDiskShade(this.cfg); // viewer のシェーダ uniform を更新し再描画
      handlers.onChange(this.cfg); // プレビュー(下絵)も更新
    });

    // ドップラー効果(即時)
    $<HTMLInputElement>('doppler').addEventListener('change', (e) => {
      handlers.onDoppler((e.target as HTMLInputElement).checked);
    });

    // 露出(即時)
    this.bindRange('exposure', 'exposureVal', (v) => handlers.onExposure(v));

    // 解像度を現在 cfg に合わせる
    resolution.value = String(this.cfg.width);

    // 描画ボタン
    $<HTMLButtonElement>('render').addEventListener('click', () => {
      handlers.onRender(this.cfg);
    });

    this.refresh();
  }

  getConfig(): SimulationConfig {
    return this.cfg;
  }

  /** 断面図のドラッグなどからカメラ位置を更新し、スライダーへ反映する */
  setCamera(p: {
    distance?: number;
    inclinationDeg?: number;
    azimuthDeg?: number;
  }): void {
    const c = this.cfg.camera;
    if (p.distance !== undefined) c.distance = clamp(p.distance, 8, 60);
    if (p.inclinationDeg !== undefined) c.inclinationDeg = clamp(p.inclinationDeg, -90, 90);
    if (p.azimuthDeg !== undefined) {
      // -180..180 に正規化
      c.azimuthDeg = ((((p.azimuthDeg + 180) % 360) + 360) % 360) - 180;
    }
    // スライダー DOM を同期
    const set = (id: string, value: number, labelId: string, digits: number) => {
      $<HTMLInputElement>(id).value = String(value);
      const l = document.getElementById(labelId);
      if (l) l.textContent = value.toFixed(digits);
    };
    set('distance', c.distance, 'distanceVal', 1);
    set('inclination', c.inclinationDeg, 'inclinationVal', 0);
    this.handlers.onChange(this.cfg);
  }

  /** スライダと値ラベルを結びつける */
  private bindRange(
    id: string,
    labelId: string,
    apply: (v: number) => void,
    digits = 1,
  ): void {
    const input = $<HTMLInputElement>(id);
    const label = document.getElementById(labelId);
    const handler = () => {
      const v = parseFloat(input.value);
      if (label) label.textContent = v.toFixed(digits);
      apply(v);
      this.handlers.onChange(this.cfg);
    };
    input.addEventListener('input', handler);
  }

  /** width を基準に height を 3:2(VIEW_ASPECT)へ揃える。表示と積分の比率一致用 */
  private normalizeAspect(): void {
    this.cfg.height = Math.round(this.cfg.width / VIEW_ASPECT);
  }

  private updateMassLabels(): void {
    const M = this.cfg.mass;
    const a = this.cfg.spin * M;
    const mv = document.getElementById('massVal');
    if (mv) mv.textContent = M.toFixed(2);
    const rv = document.getElementById('massRsVal');
    if (rv) rv.textContent = (2 * M).toFixed(1);
    const sv = document.getElementById('spinVal');
    if (sv) sv.textContent = this.cfg.spin.toFixed(2);
    const hv = document.getElementById('spinHorVal');
    if (hv) hv.textContent = (M + Math.sqrt(Math.max(M * M - a * a, 0))).toFixed(1);
  }

  /** cfg の現在値を全入力へ反映 */
  private refresh(): void {
    const set = (id: string, value: number, labelId?: string, digits = 1) => {
      const input = $<HTMLInputElement>(id);
      input.value = String(value);
      if (labelId) {
        const l = document.getElementById(labelId);
        if (l) l.textContent = value.toFixed(digits);
      }
    };
    $<HTMLInputElement>('mass').value = String(this.cfg.mass);
    $<HTMLInputElement>('spin').value = String(this.cfg.spin);
    this.updateMassLabels();
    set('distance', this.cfg.camera.distance, 'distanceVal');
    set('inclination', this.cfg.camera.inclinationDeg, 'inclinationVal', 0);
    set('fov', this.cfg.camera.fovDeg, 'fovVal', 0);
    set('diskInner', this.cfg.disk.innerRadius, 'diskInnerVal');
    set('diskOuter', this.cfg.disk.outerRadius, 'diskOuterVal');
    set('diskTemp', this.cfg.disk.innerTempK, 'diskTempVal', 0);
    set('dPhi', this.cfg.integration.dPhi, 'dPhiVal', 3);
    $<HTMLInputElement>('diskEnabled').checked = this.cfg.disk.enabled;
    $<HTMLSelectElement>('resolution').value = String(this.cfg.width);
    $<HTMLSelectElement>('background').value = this.cfg.background;
  }

  // --- 進捗・状態表示 ---
  setBusy(busy: boolean): void {
    $<HTMLButtonElement>('render').disabled = busy;
    $('progress').classList.toggle('active', busy);
  }

  setProgress(done: number, total: number): void {
    const pct = total > 0 ? (done / total) * 100 : 0;
    ($('progressBar') as HTMLElement).style.width = `${pct}%`;
    $('progressLabel').textContent = `${Math.round(pct)}%`;
  }

  setStatus(text: string): void {
    $('status').textContent = text;
  }
}
