import * as THREE from 'three';

/**
 * 方位判別用の背景テクスチャ(等距円筒 2:1)。
 *  - 方位(経度)で色相が一周する虹色グラデーション → どの方位を向いているか一目で分かる
 *  - 上(天=+y)へ向かうほど白く、下(地=−y)へ向かうほど暗い土色にフェード
 *  - 天 / 地 / 東 / 西 / 南 / 北 の文字を該当方向に描画
 *
 * シェーダ側は dir → (lon, lat) → uv = (lon/2π+0.5, lat/π+0.5) でサンプルする。
 * 経度の継ぎ目(u=0=1)は色が連続(hue 0=1)かつラベルを置かないため目立たない。
 * 西(−x)はちょうど継ぎ目に来るので両端に二重描画して繋ぐ。
 */

let cached: THREE.CanvasTexture | null = null;

function hsv2rgb(h: number, s: number, v: number): [number, number, number] {
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  let r = 0, g = 0, b = 0;
  switch (((i % 6) + 6) % 6) {
    case 0: r = v; g = t; b = p; break;
    case 1: r = q; g = v; b = p; break;
    case 2: r = p; g = v; b = t; break;
    case 3: r = p; g = q; b = v; break;
    case 4: r = t; g = p; b = v; break;
    case 5: r = v; g = p; b = q; break;
  }
  return [r * 255, g * 255, b * 255];
}

export function getCompassTexture(): THREE.CanvasTexture {
  if (cached) return cached;

  const W = 1536, H = 768;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // --- 方向ごとの色(虹の輪 + 上下フェード)をピクセルごとに焼き込む ---
  const img = ctx.createImageData(W, H);
  const data = img.data;
  for (let y = 0; y < H; y++) {
    // v = 1 - y/H, lat = (v-0.5)π  → y=0(上)で lat=+π/2(天)
    const lat = (0.5 - (y + 0.5) / H) * Math.PI;
    const f = lat / (Math.PI / 2); // −1(地)..+1(天)
    for (let x = 0; x < W; x++) {
      const hue = (x + 0.5) / W; // u と一致(経度一周)
      let [r, g, b] = hsv2rgb(hue, 0.55, 1.0);
      if (f > 0) {
        const t = f * 0.85;
        r += (235 - r) * t; g += (243 - g) * t; b += (255 - b) * t;
      } else {
        const t = -f * 0.85;
        r += (40 - r) * t; g += (28 - g) * t; b += (18 - b) * t;
      }
      const o = (y * W + x) * 4;
      data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // --- 緯度・方位のガイド線 ---
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, H * 0.5); ctx.lineTo(W, H * 0.5); ctx.stroke(); // 地平線
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 1.5;
  for (const u of [0.25, 0.5, 0.75]) {
    ctx.beginPath(); ctx.moveTo(W * u, 0); ctx.lineTo(W * u, H); ctx.stroke();
  }
  ctx.beginPath(); ctx.moveTo(0.5, 0); ctx.lineTo(0.5, H); ctx.stroke(); // 継ぎ目(西)

  // --- 文字描画ヘルパ(縁取り付き、継ぎ目をまたぐ場合は両端へ) ---
  const label = (text: string, u: number, v: number, size: number, color: string) => {
    ctx.font = `bold ${size}px "Hiragino Sans", "Yu Gothic", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const draw = (x: number) => {
      ctx.lineWidth = size * 0.16;
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.strokeText(text, x, v * H);
      ctx.fillStyle = color;
      ctx.fillText(text, x, v * H);
    };
    const x = u * W;
    draw(x);
    if (x < size) draw(x + W); // 左端 → 右へ複製
    if (x > W - size) draw(x - W); // 右端 → 左へ複製
  };

  // 水平の四方位(地平線上)。標準マッピング u=lon/2π+0.5:
  //   東(+x)=0.5, 北(+z)=0.75, 西(−x)=0.0/1.0(継ぎ目), 南(−z)=0.25
  label('東', 0.5, 0.5, 130, '#fff');
  label('北', 0.75, 0.5, 130, '#fff');
  label('南', 0.25, 0.5, 130, '#fff');
  label('西', 0.0, 0.5, 130, '#fff'); // 継ぎ目をまたいで両端に描かれる

  // 天(上)・地(下)は極へ収束するので帯状に複数描く
  for (let k = 0; k < 6; k++) {
    const u = (k + 0.5) / 6;
    label('天', u, 0.16, 96, '#eaf3ff');
    label('地', u, 0.84, 96, '#d8c2a8');
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  cached = tex;
  return tex;
}
