/**
 * 降着円盤のシェーディング。GLSL 関数群。
 * 黒体放射の色温度近似(Tanner Helland 近似のコンパクト版)に加え、
 * Shakura–Sunyaev 風の温度プロファイル T(r) ∝ r^(−3/4)、
 * および「無数の粒子」を思わせる手続きテクスチャ(フィラメント+粒状+輝点)を用いる。
 *
 * テクスチャは φ 方向に周期的(継ぎ目が出ない)で、差動回転に沿ってシアーさせ、
 * 回転方向に流れる渦として見せる。
 */
export const DISK_GLSL = /* glsl */ `
  // 色温度 [K] → 線形 RGB(おおよそ 1000–40000K)
  vec3 blackbody(float kelvin){
    float t = clamp(kelvin, 1000.0, 40000.0) / 100.0;
    float r, g, b;
    if(t <= 66.0){ r = 1.0; }
    else { r = 1.292936 * pow(t - 60.0, -0.1332047); }
    if(t <= 66.0){ g = 0.3900816 * log(t) - 0.6318414; }
    else { g = 1.129891 * pow(t - 60.0, -0.0755148); }
    if(t >= 66.0){ b = 1.0; }
    else if(t <= 19.0){ b = 0.0; }
    else { b = 0.5432068 * log(t - 10.0) - 1.196254; }
    return clamp(vec3(r, g, b), 0.0, 1.0);
  }

  float dHash(vec2 p){
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  // x 方向に period セルで周期的な値ノイズ(円盤の方位角は 2π で繋がるため)
  float dNoiseP(vec2 p, float period){
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float px0 = mod(i.x, period);
    float px1 = mod(i.x + 1.0, period);
    float a = dHash(vec2(px0, i.y));
    float b = dHash(vec2(px1, i.y));
    float c = dHash(vec2(px0, i.y + 1.0));
    float d = dHash(vec2(px1, i.y + 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }
  float dFbmP(vec2 p, float period){
    float v = 0.0, amp = 0.5;
    for(int k = 0; k < 5; k++){
      v += amp * dNoiseP(p, period);
      p.x *= 2.0; p.y = p.y * 2.0 + 7.1; period *= 2.0; amp *= 0.5;
    }
    return v;
  }

  // 円盤ヒット情報 → 色
  //   diskR : ヒット半径,  diskPhi : 方位角 [rad],  g : 赤方偏移係数
  //   rIn, rOut : 内外縁,  tIn : 内縁温度 [K]
  vec3 diskColor(float diskR, float diskPhi, float g, float rIn, float rOut, float tIn){
    float x = rIn / max(diskR, rIn);
    float temp = tIn * pow(x, 0.75) * g;     // ドップラー+重力で温度シフト
    vec3 col = blackbody(temp);
    float emiss = pow(x, 2.2);               // 内側ほど明るい
    float beaming = pow(clamp(g, 0.05, 8.0), 4.0); // 相対論的ビーミング

    const float TWO_PI = 6.2831853;
    // 差動回転シアー(内側ほど速く回る → 大きく巻く)。符号で巻き方向を反転できる。
    float shear = -11.0 * pow(x, 0.6);

    // 渦の流れ(回転方向に伸びるスパイラルのフィラメント)
    float Nf = 22.0;
    float flow = dFbmP(vec2(diskPhi / TWO_PI * Nf + shear, diskR * 2.4), Nf);
    float streak = 0.45 + 0.9 * flow;
    // 流れの中の濃淡(ざらつき)
    float Ng = 80.0;
    float grain = dFbmP(vec2(diskPhi / TWO_PI * Ng + shear * 3.0, diskR * 7.0), Ng);
    // 無数の輝点(粒子)
    float Ns = 170.0;
    float sparkle = pow(dFbmP(vec2(diskPhi / TWO_PI * Ns + shear * 7.0, diskR * 13.0), Ns), 4.0);

    float tex = streak * (0.7 + 0.55 * grain) + 2.2 * sparkle;

    // 内外縁のソフトフェード(背景となじませる)
    float fadeIn = smoothstep(0.0, 1.2, diskR - rIn);
    float fadeOut = 1.0 - smoothstep(rOut - 2.5, rOut, diskR);
    float edge = fadeIn * fadeOut;

    return col * emiss * tex * edge * beaming * 0.85;
  }
`;
