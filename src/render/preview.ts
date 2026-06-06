import * as THREE from 'three';
import { STARFIELD_GLSL } from './starfield';
import { DISK_GLSL } from './disk';
import { getCompassTexture } from './compass';
import { horizonRadius } from '../physics/constants';
import type { SimulationConfig } from '../config/types';
import { backgroundIndex } from '../config/types';

/**
 * カメラ位置パネル用の「相対論なし」プレビュー。
 * 通常の透視投影で、
 *   - 背景星空(歪みなし、大きな内向き球)
 *   - ブラックホール(半径 r_s の黒い球 → シルエットが円に見える)
 *   - 降着円盤(赤道面の平らなリング、ドップラーなし)
 * を描く。レンズ効果・赤方偏移は一切計算しないので、カメラを動かすと即時に更新できる。
 */
/** プレビューのドラッグ/スクロールで返すカメラ変更 */
export interface PreviewCameraChange {
  distance?: number;
  inclinationDeg?: number;
  azimuthDeg?: number;
}

export class PreviewViewer {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private bh: THREE.Mesh;
  private disk: THREE.Mesh;
  private diskMat: THREE.ShaderMaterial;
  private skyMat: THREE.ShaderMaterial;
  private cfg: SimulationConfig | null = null;
  private onCameraChange?: (c: PreviewCameraChange) => void;

  constructor(
    canvas: HTMLCanvasElement,
    onCameraChange?: (c: PreviewCameraChange) => void,
  ) {
    this.canvas = canvas;
    this.onCameraChange = onCameraChange;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.05, 2e5);

    // --- 背景(大きな内向き球。種類は uBackground で切替) ---
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uBackground: { value: 0.0 },
        uCompass: { value: getCompassTexture() },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec3 vDir;
        ${STARFIELD_GLSL}
        void main(){
          vec3 c = starfield(normalize(vDir));
          c = c / (c + vec3(1.0));
          c = pow(c, vec3(1.0 / 2.2));
          gl_FragColor = vec4(c, 1.0);
        }
      `,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(40000, 48, 24), this.skyMat);
    sky.renderOrder = -1;
    this.scene.add(sky);

    // --- ブラックホール(黒球、半径 r_s) ---
    this.bh = new THREE.Mesh(
      new THREE.SphereGeometry(1, 32, 24),
      new THREE.MeshBasicMaterial({ color: 0x000000 }),
    );
    this.scene.add(this.bh);

    // --- 降着円盤(単位円を outerRadius にスケール、shader 内で内外縁を破棄) ---
    this.diskMat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: {
        uDiskInner: { value: 6 },
        uDiskOuter: { value: 20 },
        uDiskTemp: { value: 9000 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main(){
          vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec3 vWorld;
        uniform float uDiskInner;
        uniform float uDiskOuter;
        uniform float uDiskTemp;
        ${DISK_GLSL}
        void main(){
          float r = length(vWorld.xz);
          if(r < uDiskInner || r > uDiskOuter) discard;
          float phi = atan(vWorld.z, vWorld.x);
          vec3 c = diskColor(r, phi, 1.0, uDiskInner, uDiskOuter, uDiskTemp); // g=1: 相対論なし
          c = c / (c + vec3(1.0));
          c = pow(c, vec3(1.0 / 2.2));
          gl_FragColor = vec4(c, 1.0);
        }
      `,
    });
    const circle = new THREE.CircleGeometry(1, 96);
    this.disk = new THREE.Mesh(circle, this.diskMat);
    this.disk.rotation.x = -Math.PI / 2; // xy平面 → xz(赤道)平面、法線 +y
    this.scene.add(this.disk);

    this.attachControls();
  }

  /** プレビュー上のドラッグ(方位・仰角)とスクロール(距離)でカメラを動かす */
  private attachControls(): void {
    if (!this.onCameraChange) return;
    const canvas = this.canvas;
    canvas.style.cursor = 'grab';
    let dragging = false;
    let sx = 0, sy = 0, startAz = 0, startEl = 0;

    canvas.addEventListener('pointerdown', (e) => {
      if (!this.cfg) return;
      dragging = true;
      sx = e.clientX; sy = e.clientY;
      startAz = this.cfg.camera.azimuthDeg;
      startEl = this.cfg.camera.inclinationDeg;
      try { canvas.setPointerCapture(e.pointerId); } catch { /* noop */ }
      canvas.style.cursor = 'grabbing';
      e.preventDefault();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!dragging || !this.cfg) return;
      const dx = e.clientX - sx;
      const dy = e.clientY - sy;
      const azimuthDeg = startAz - dx * 0.4;
      const inclinationDeg = Math.max(-90, Math.min(90, startEl - dy * 0.4));
      this.onCameraChange?.({ azimuthDeg, inclinationDeg });
    });
    const end = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      canvas.style.cursor = 'grab';
      try { canvas.releasePointerCapture(e.pointerId); } catch { /* noop */ }
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);

    canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.cfg) return;
        e.preventDefault();
        const distance = this.cfg.camera.distance * (1 + e.deltaY * 0.0015);
        this.onCameraChange?.({ distance });
      },
      { passive: false },
    );
  }

  /** カメラ設定・天体パラメータを反映して即時レンダー */
  update(cfg: SimulationConfig): void {
    this.cfg = cfg;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);

    // 背景の種類
    this.skyMat.uniforms.uBackground.value = backgroundIndex(cfg.background);

    // カメラ(本番と同じ配置: 原点注視)
    const c = cfg.camera;
    const el = (c.inclinationDeg * Math.PI) / 180;
    const az = (c.azimuthDeg * Math.PI) / 180;
    const d = c.distance;
    this.camera.position.set(
      d * Math.cos(el) * Math.cos(az),
      d * Math.sin(el),
      d * Math.cos(el) * Math.sin(az),
    );
    // 真上/真下を見るときの退化を回避
    this.camera.up.set(0, 1, 0);
    if (Math.abs(Math.sin(el)) > 0.999) this.camera.up.set(0, 0, 1);
    this.camera.lookAt(0, 0, 0);
    this.camera.fov = c.fovDeg;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();

    // ブラックホール(地平面 r_+ = M+√(M²−a²))。M=0 なら非表示
    const rPlus = horizonRadius(cfg.mass, cfg.spin * cfg.mass);
    if (rPlus > 1e-4) {
      this.bh.visible = true;
      this.bh.scale.setScalar(rPlus);
    } else {
      this.bh.visible = false;
    }

    // 円盤
    this.disk.visible = cfg.disk.enabled;
    this.disk.scale.setScalar(cfg.disk.outerRadius);
    this.diskMat.uniforms.uDiskInner.value = cfg.disk.innerRadius;
    this.diskMat.uniforms.uDiskOuter.value = cfg.disk.outerRadius;
    this.diskMat.uniforms.uDiskTemp.value = cfg.disk.innerTempK;

    this.renderer.render(this.scene, this.camera);
  }
}
