import type { LightRig } from './sun';
import { v3, type Vec3 } from './math';

export type RGB = [number, number, number];

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
export function hexToRgb01(hex: string): RGB {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
export function rgbToHex(c: RGB): string {
  const f = (v: number) =>
    Math.round(Math.max(0, Math.min(1, v)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${f(c[0])}${f(c[1])}${f(c[2])}`;
}
export function linearAlbedo(c: RGB): RGB {
  return [srgbToLinear(c[0]), srgbToLinear(c[1]), srgbToLinear(c[2])];
}

export interface ShadeParams {
  /** 倒伏方向 xz 单位 */
  dx: number;
  dz: number;
  /** 宏观法线倾角（弧度） */
  leanTiltRad: number;
  roughAlong: number;
  roughAcross: number;
  frontAlbedo: RGB; // linear
  backAlbedo: RGB; // linear
  /** 草况最终颜色倍率（linear） */
  conditionTint: RGB;
  /** 草高 mm，影响漫反射柔软度等 */
  heightMm: number;
  exposure: number;
}

export interface ShadePoint {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

function acesFilm(x: number): number {
  const a = 2.51;
  const b = 0.03;
  const c = 2.43;
  const d = 0.59;
  const e = 0.14;
  return Math.max(0, Math.min(1, (x * (a * x + b)) / (x * (c * x + d) + e)));
}

/** 显示空间感知亮度（0..1），与 shader 末端 ACES+sRGB 对应 */
export function displayLuminance(rad: RGB, exposure: number): number {
  const r = acesFilm(rad[0] * exposure);
  const g = acesFilm(rad[1] * exposure);
  const b = acesFilm(rad[2] * exposure);
  const lin = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lin <= 0.0031308 ? lin * 12.92 : 1.055 * Math.pow(lin, 1 / 2.4) - 0.055;
}

export interface ShadeResult {
  radiance: RGB;
  lum: number;
  /** 纯方向响应指数 [-1,1]，关于 d 严格奇函数 */
  grainIndex: number;
  gView: number;
  gLight: number;
}

/**
 * 各向异性 GGX + 倾斜叶面法线 + 双面反射率的草坪 BRDF（CPU 参考实现，
 * 与 shaders.ts 中的 WGSL 逐式对应）。
 *
 * 条纹亮暗互换的来源：
 *  1) 草尖倒伏方向 d 与视线水平投影 Vh 的有符号点积 gView —— 顺茬看到深色叶面，
 *     逆茬看到偏亮叶背，front/back 反射率按 gView 严格互换；
 *  2) 倾斜宏观法线 N(d) 与光照的点积 —— d 反向时光照项的奇部反号；
 *  3) 各向异性 GGX 高光（沿叶片切向 d 拉长）。
 */
export function shadeGrass(p: ShadePoint, sp: ShadeParams, rig: LightRig): ShadeResult {
  const V = v3.norm([p.vx - p.x, p.vy - p.y, p.vz - p.z]);
  const dlen = Math.hypot(sp.dx, sp.dz) || 1;
  const dx = sp.dx / dlen;
  const dz = sp.dz / dlen;

  const sinB = Math.sin(sp.leanTiltRad * 0.55);
  const cosB = Math.cos(sp.leanTiltRad * 0.55);
  // 倒伏 +d：叶片弧面的宏观法线向 -d 倾斜
  const N: Vec3 = [-dx * sinB, cosB, -dz * sinB];

  const gView = dx * V[0] + dz * V[2];
  // >0：草尖朝向观察者 -> 更多看到发亮叶背。
  // smoothstep 关于原点奇对称：backMix(-g)=1-backMix(g)，顺/逆两个总体严格互换。
  const tView = Math.max(0, Math.min(1, (gView + 0.32) / 0.64));
  const backMix = tView * tView * (3 - 2 * tView);
  const rhoBase: RGB = [
    sp.frontAlbedo[0] * (1 - backMix) + sp.backAlbedo[0] * backMix,
    sp.frontAlbedo[1] * (1 - backMix) + sp.backAlbedo[1] * backMix,
    sp.frontAlbedo[2] * (1 - backMix) + sp.backAlbedo[2] * backMix,
  ];
  const rho: RGB = [
    rhoBase[0] * sp.conditionTint[0],
    rhoBase[1] * sp.conditionTint[1],
    rhoBase[2] * sp.conditionTint[2],
  ];

  let out: RGB = [
    rho[0] * rig.ambient[0] * 2.2,
    rho[1] * rig.ambient[1] * 2.2,
    rho[2] * rig.ambient[2] * 2.2,
  ];

  const lightContribution = (lx: number, ly: number, lz: number, radiance: RGB) => {
    const L = v3.norm([lx - p.x, ly - p.y, lz - p.z]);
    if (L[1] <= -0.05 && ly < p.y + 1) {
      // 低于地平线的方向光跳过（夜场点光除外，其位置很高不会进此分支）
    }
    const H = v3.norm(v3.add(V, L));
    const NoL = N[0] * L[0] + N[1] * L[1] + N[2] * L[2];
    const NoV = Math.max(1e-4, N[0] * V[0] + N[1] * V[1] + N[2] * V[2]);
    const NoH = Math.max(0, N[0] * H[0] + N[1] * H[1] + N[2] * H[2]);
    const VoH = Math.max(0, V[0] * H[0] + V[1] * H[1] + V[2] * H[2]);

    // 半兰伯特包裹漫反射（倾斜法线驱动，含关于 d 的奇部）
    const wrap = Math.max(0, Math.min(1, (NoL + 0.45) / 1.45));
    const diff = wrap * wrap;

    // 各向异性 GGX：把水平切向 d 关于 N 正交化
    const dN = dx * N[0] + dz * N[2];
    let Tx = dx - N[0] * dN;
    let Ty = -N[1] * dN;
    let Tz = dz - N[2] * dN;
    const tl = Math.hypot(Tx, Ty, Tz) || 1;
    Tx /= tl;
    Ty /= tl;
    Tz /= tl;
    // B = cross(N, T)
    const Bx = N[1] * Tz - N[2] * Ty;
    const By = N[2] * Tx - N[0] * Tz;
    const Bz = N[0] * Ty - N[1] * Tx;
    const ToH = Tx * H[0] + Ty * H[1] + Tz * H[2];
    const BoH = Bx * H[0] + By * H[1] + Bz * H[2];

    const ax = Math.max(0.02, sp.roughAlong * sp.roughAlong);
    const ay = Math.max(0.02, sp.roughAcross * sp.roughAcross);
    const denom = (ToH * ToH) / (ax * ax) + (BoH * BoH) / (ay * ay) + NoH * NoH;
    const D = 1 / Math.max(1e-5, Math.PI * ax * ay * denom * denom);

    const rAvg = (sp.roughAlong + sp.roughAcross) * 0.5;
    const a2 = Math.max(0.02, rAvg * rAvg);
    const g1 = (NoX: number) => {
      const t = (2 * NoX) / (NoX + Math.sqrt(a2 + (1 - a2) * NoX * NoX));
      return Number.isFinite(t) ? t : 0;
    };
    const G = g1(NoV) * g1(Math.max(0, NoL));
    const F0 = 0.035;
    const F = F0 + (1 - F0) * Math.pow(1 - VoH, 5);
    const spec = (D * G * F) / Math.max(1e-4, 4 * NoV * Math.max(0, NoL));

    // 顺/逆光向增益（关于 d 严格奇）
    const gLight = dx * L[0] + dz * L[2];
    const grainLight = 1 + 0.12 * gLight;
    const wrapFactor = Math.max(0.15, wrap + 0.25);

    // 与 WGSL directGrass 对应：漫反射逐通道，spec 已含 Fresnel
    for (let ch = 0; ch < 3; ch++) {
      const direct = ((rho[ch] / Math.PI) * diff + spec) * grainLight;
      out[ch] += direct * radiance[ch] * wrapFactor;
    }
  };

  // 太阳光（平行光：把光源点放很远）
  lightContribution(
    p.x + rig.sunDir[0] * 1000,
    p.y + rig.sunDir[1] * 1000,
    p.z + rig.sunDir[2] * 1000,
    [
      rig.sunColor[0] * rig.sunIntensity,
      rig.sunColor[1] * rig.sunIntensity,
      rig.sunColor[2] * rig.sunIntensity,
    ],
  );

  // 夜场灯塔（平方衰减）
  if (rig.floodIntensity > 0) {
    for (const fp of rig.floodPositions) {
      const ddx = fp[0] - p.x;
      const ddy = fp[1] - p.y;
      const ddz = fp[2] - p.z;
      const dist2 = ddx * ddx + ddy * ddy + ddz * ddz;
      // 柔和二次衰减（任意辐射度单位，与 WGSL 一致）
      const atten = rig.floodIntensity / (1 + dist2 * 0.02);
      if (atten < 0.02) continue;
      lightContribution(fp[0], fp[1], fp[2], [
        rig.floodColor[0] * atten,
        rig.floodColor[1] * atten,
        rig.floodColor[2] * atten,
      ]);
    }
  }

  const lum = displayLuminance(out, sp.exposure);
  const gLight = dx * rig.sunDir[0] + dz * rig.sunDir[2];
  const grainIndex = Math.max(-1, Math.min(1, 0.62 * gView + 0.38 * gLight));
  return { radiance: out, lum, grainIndex, gView, gLight };
}
