/**
 * 手続き的星空(天球)。方向ベクトルから色を返す GLSL 関数群。
 *
 * 方向を等距円筒 UV に写すと、経度の継ぎ目(atan2 の ±π 不連続)と極の収束で
 * 縦線・ピンチが出る。これを避けるため、方向ベクトルを直接 3D 格子でハッシュする
 * 完全シームレスな実装にしている(星・星雲とも方向の 3D 関数)。
 */
export const STARFIELD_GLSL = /* glsl */ `
  float hash13(vec3 p3){
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }
  vec3 hash33(vec3 p3){
    p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yxz + 33.33);
    return fract((p3.xxy + p3.yxx) * p3.zyx);
  }

  float vnoise3(vec3 p){
    vec3 i = floor(p), f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float n000 = hash13(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
    return mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
               mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z);
  }
  float fbm3(vec3 p){
    float v = 0.0, a = 0.5;
    for(int i = 0; i < 5; i++){ v += a * vnoise3(p); p = p * 2.02 + 11.3; a *= 0.5; }
    return v;
  }

  // 方向ベクトルの 3D 格子セルから星を生成(継ぎ目なし)
  vec3 starLayer(vec3 dir, float scale, float density, float bright){
    vec3 p = dir * scale;
    vec3 id = floor(p);
    vec3 gv = fract(p) - 0.5;
    vec3 col = vec3(0.0);
    for(int z = -1; z <= 1; z++)
    for(int y = -1; y <= 1; y++)
    for(int x = -1; x <= 1; x++){
      vec3 offs = vec3(float(x), float(y), float(z));
      vec3 cid = id + offs;
      if(hash13(cid + 3.1) < 1.0 - density) continue;
      vec3 rnd = hash33(cid);
      float mag = 0.3 + 0.7 * hash13(cid + 1.7);
      vec3 sp = offs + (rnd - 0.5) * 0.9 - gv;
      float d2 = dot(sp, sp);
      float core = exp(-d2 * 320.0) + 0.04 * exp(-d2 * 28.0);
      float t = hash13(cid + 7.7);
      vec3 tint = mix(vec3(0.65, 0.78, 1.0), vec3(1.0, 0.82, 0.62), t);
      col += core * mag * bright * tint;
    }
    return col;
  }

  vec3 nebula(vec3 dir){
    float n = fbm3(dir * 2.2 + 8.0);
    n = pow(clamp(n, 0.0, 1.0), 3.4);
    float m = fbm3(dir * 1.1 - 4.0);
    vec3 c1 = vec3(0.32, 0.09, 0.58);
    vec3 c2 = vec3(0.03, 0.24, 0.42);
    vec3 c3 = vec3(0.50, 0.14, 0.20);
    vec3 col = mix(mix(c1, c2, m), c3, fbm3(dir * 0.8 + 20.0));
    return col * n * 0.34;
  }

  // 遠方の銀河(柔らかい楕円の輝き、まばらに散在)
  vec3 galaxies(vec3 dir){
    vec3 p = dir * 2.6;
    vec3 id = floor(p);
    vec3 gv = fract(p) - 0.5;
    vec3 col = vec3(0.0);
    for(int z = -1; z <= 1; z++)
    for(int y = -1; y <= 1; y++)
    for(int x = -1; x <= 1; x++){
      vec3 offs = vec3(float(x), float(y), float(z));
      vec3 cid = id + offs;
      if(hash13(cid + 9.3) < 0.93) continue; // まばら
      vec3 rnd = hash33(cid + 2.0);
      vec3 sp = offs + (rnd - 0.5) * 0.8 - gv;
      // 異方性(楕円・円盤状)に潰す
      float tilt = hash13(cid + 5.1) * 6.2831853;
      vec2 e = vec2(cos(tilt), sin(tilt));
      vec2 q = vec2(dot(sp.xy, e), dot(sp.xy, vec2(-e.y, e.x)));
      float d2 = q.x * q.x + (q.y * q.y) * 9.0 + sp.z * sp.z;
      float halo = exp(-d2 * 30.0) * 0.5 + exp(-d2 * 220.0);
      float t = hash13(cid + 4.4);
      vec3 tint = mix(vec3(0.7, 0.8, 1.0), vec3(1.0, 0.85, 0.7), t);
      col += halo * tint * 0.5;
    }
    return col;
  }

  // ① 宇宙(星 + 星雲 + 銀河を強化)
  vec3 bgSpace(vec3 dir){
    vec3 col = nebula(dir);
    col += galaxies(dir);
    col += starLayer(dir, 22.0, 0.22, 0.42); // 最遠の微光星(密)
    col += starLayer(dir, 14.0, 0.18, 0.6);
    col += starLayer(dir, 8.0,  0.15, 1.0);
    col += starLayer(dir, 4.5,  0.12, 1.7);  // 近い明るい星
    return col;
  }

  // ② 地上(ビル・地面・雲と太陽のある空)。上 = +y
  vec3 bgEarth(vec3 dir){
    float el = clamp(dir.y, -1.0, 1.0);
    float az = atan(dir.z, dir.x);
    // 空のグラデーション(水平線=はっきりした青、天頂=濃い青)
    vec3 horiz  = vec3(0.33, 0.58, 0.92); // 水平線方向をより青く
    vec3 zenith = vec3(0.06, 0.26, 0.70);
    vec3 sky = mix(horiz, zenith, smoothstep(0.0, 0.7, el));
    // 太陽
    vec3 sunDir = normalize(vec3(0.45, 0.5, 0.25));
    float sd = max(dot(dir, sunDir), 0.0);
    sky += vec3(1.0, 0.96, 0.82) * (pow(sd, 1500.0) * 2.0 + pow(sd, 28.0) * 0.35);
    // 雲(空のみ)
    float cl = fbm3(dir * 3.0 + 5.0);
    cl = smoothstep(0.52, 0.92, cl) * smoothstep(0.0, 0.22, el);
    sky = mix(sky, vec3(1.0), cl * 0.7);
    // 地面(はっきりした茶色。水平線付近はやや明るい土色)
    float gn = fbm3(dir * 7.0);
    vec3 ground = mix(vec3(0.34, 0.22, 0.11), vec3(0.46, 0.31, 0.16), gn);
    ground = mix(ground, vec3(0.40, 0.27, 0.15), smoothstep(-0.18, 0.0, el)); // 水平線際を明るく
    // 水平線の境目を少しはっきりさせる
    vec3 col = el >= 0.0 ? sky : ground;
    col *= 1.0 - 0.35 * exp(-el * el * 900.0); // 地平線に薄い陰影
    // ビルのスカイライン(地平線上の暗いシルエット + 窓明かり)
    float Ncol = 64.0;
    float u = (az / 6.2831853 + 0.5) * Ncol;
    float bi = floor(u);
    float fb = fract(u);
    float h = 0.05 + 0.30 * hash13(vec3(bi, 1.0, 0.0));
    float gap = step(0.10, fb) * step(fb, 0.90);
    float isB = step(0.0, el) * step(el, h) * gap;
    float winx = step(0.35, fract(fb * 5.0)) * step(fract(fb * 5.0), 0.85);
    float winy = step(0.35, fract(el * 55.0)) * step(fract(el * 55.0), 0.85);
    float lit = step(0.55, hash13(vec3(bi, floor(el * 55.0), floor(fb * 5.0))));
    vec3 building = vec3(0.07, 0.08, 0.11)
      + vec3(1.0, 0.82, 0.45) * (lit * winx * winy * 0.6);
    col = mix(col, building, isB);
    return col;
  }

  uniform float uBackground;     // 0=宇宙, 1=地上, 2=方位球
  uniform sampler2D uCompass;    // 方位判別テクスチャ(等距円筒)

  // 方向ベクトル(単位)→ 背景色
  vec3 starfield(vec3 dir){
    dir = normalize(dir);
    if(uBackground < 0.5){
      return bgSpace(dir);
    } else if(uBackground < 1.5){
      return bgEarth(dir);
    }
    // ③ 方位判別球(焼き込みテクスチャを等距円筒でサンプル)
    float lon = atan(dir.z, dir.x);
    float lat = asin(clamp(dir.y, -1.0, 1.0));
    vec2 uv = vec2(lon / 6.2831853 + 0.5, lat / 3.14159265 + 0.5);
    return texture2D(uCompass, uv).rgb;
  }
`;
