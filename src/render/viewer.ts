import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { GBuffer } from '../integrate/pool';
import type { SimulationConfig } from '../config/types';
import { backgroundIndex } from '../config/types';
import { STARFIELD_GLSL } from './starfield';
import { DISK_GLSL } from './disk';
import { getCompassTexture } from './compass';

function makeTex(data: Float32Array, w: number, h: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
  t.minFilter = THREE.NearestFilter;
  t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
}

/**
 * 描画ステージ。積分結果(G-buffer)を DataTexture 化し、全画面 quad のシェーダで
 * 線形 HDR 色を出力 → ブルーム → トーンマップ(OutputPass)の順で合成する。
 * これにより明るい円盤が背景へにじみ、なじむ。露出・円盤色は再積分なしで即変更可。
 */
export class Viewer {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.OrthographicCamera;
  private material: THREE.ShaderMaterial;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private tex0: THREE.DataTexture | null = null;
  private tex1: THREE.DataTexture | null = null;
  private hasData = false;

  constructor(canvas: HTMLCanvasElement) {
    // preserveDrawingBuffer: 描画後に canvas.toBlob で PNG 保存できるようにする
    // (非リアルタイムなので保持コストは無視できる)
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      preserveDrawingBuffer: true,
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uG0: { value: null },
        uG1: { value: null },
        uDiskInner: { value: 6.0 },
        uDiskOuter: { value: 20.0 },
        uDiskTemp: { value: 12000.0 },
        uDoppler: { value: 1.0 },
        uBackground: { value: 0.0 },
        uCompass: { value: getCompassTexture() },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec2 vUv;
        uniform sampler2D uG0;
        uniform sampler2D uG1;
        uniform float uDiskInner;
        uniform float uDiskOuter;
        uniform float uDiskTemp;
        uniform float uDoppler;
        ${STARFIELD_GLSL}
        ${DISK_GLSL}
        void main(){
          vec2 uv = vec2(vUv.x, 1.0 - vUv.y); // DataTexture は row0 が下 → 反転
          vec4 g0 = texture2D(uG0, uv);
          float status = g0.r;
          vec3 col;
          if(status < 0.5){
            col = vec3(0.0);                    // 捕獲(影)
          } else if(status < 1.5){
            col = starfield(normalize(g0.gba)); // 脱出 → 背景星空
          } else {
            vec4 g1 = texture2D(uG1, uv);       // 円盤
            float g = mix(1.0, g1.b, uDoppler);
            col = diskColor(g1.r, g1.g, g, uDiskInner, uDiskOuter, uDiskTemp);
          }
          // 線形 HDR を出力(トーンマップ/ガンマは OutputPass が行う)
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.scene.add(quad);

    // ポストプロセス: シーン描画 → ブルーム → 出力(トーンマップ + sRGB)
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(512, 512),
      0.5, // strength
      0.4, // radius
      1.0, // threshold(線形輝度。明るい円盤/光子リングだけ光る)
    );
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }

  /** 円盤パラメータ・背景をシェーダへ反映(再積分不要・即時) */
  setConfig(cfg: SimulationConfig): void {
    this.material.uniforms.uDiskInner.value = cfg.disk.innerRadius;
    this.material.uniforms.uDiskOuter.value = cfg.disk.outerRadius;
    this.material.uniforms.uDiskTemp.value = cfg.disk.innerTempK;
    this.material.uniforms.uBackground.value = backgroundIndex(cfg.background);
    if (this.hasData) this.render();
  }

  setExposure(e: number): void {
    this.renderer.toneMappingExposure = e;
    if (this.hasData) this.render();
  }

  /** ドップラー効果(相対論的)の ON/OFF。再積分不要で即反映 */
  setDoppler(enabled: boolean): void {
    this.material.uniforms.uDoppler.value = enabled ? 1.0 : 0.0;
    if (this.hasData) this.render();
  }

  /** 積分結果を取り込み再描画 */
  update(gb: GBuffer): void {
    this.tex0?.dispose();
    this.tex1?.dispose();
    this.tex0 = makeTex(gb.gbuf0, gb.width, gb.height);
    this.tex1 = makeTex(gb.gbuf1, gb.width, gb.height);
    this.material.uniforms.uG0.value = this.tex0;
    this.material.uniforms.uG1.value = this.tex1;
    this.renderer.setSize(gb.width, gb.height, false);
    this.composer.setSize(gb.width, gb.height);
    this.bloom.setSize(gb.width, gb.height);
    this.hasData = true;
    this.render();
  }

  render(): void {
    this.composer.render();
  }
}
