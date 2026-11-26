import type { ConditionConfig } from './types';
import { clamp } from './math';

export interface ConditionSample {
  wear: number;
  yellow: number;
  density: number;
  /** 颜色倍率（linear-ish，着色时再转） */
  tint: [number, number, number];
}

/** 采样某点草况：椭圆磨损区叠加，球门区黄化最重 */
export function sampleCondition(c: ConditionConfig, x: number, z: number): ConditionSample {
  let wear = 0;
  let yellow = 0;
  for (const zone of c.wearZones) {
    const rx = Math.max(0.5, zone.radiusXM);
    const rz = Math.max(0.5, zone.radiusZM);
    const q = ((x - zone.x) / rx) ** 2 + ((z - zone.z) / rz) ** 2;
    if (q < 1) {
      // 中心强、边缘平滑衰减
      const f = (1 - q) ** 1.6;
      wear = Math.max(wear, zone.strength * f);
      yellow = Math.max(yellow, zone.yellowing * f);
    }
  }
  wear = clamp(wear, 0, 1);
  yellow = clamp(yellow, 0, 1);
  const density = clamp(c.density * (1 - wear * 0.55), 0.1, 1);

  // 与 WGSL grassShade 一致的艺术化倍率（避免线性小通道除法偏橙）
  const wr = wear;
  const k = yellow * 0.72;
  const base: [number, number, number] = [1 + 0.16 * wr, 1 + 0.05 * wr, 1 - 0.32 * wr];
  const yellowVec: [number, number, number] = [1.32, 1.1, 0.6];
  const tint: [number, number, number] = [
    base[0] * (1 - k) + yellowVec[0] * k,
    base[1] * (1 - k) + yellowVec[1] * k,
    base[2] * (1 - k) + yellowVec[2] * k,
  ];
  return { wear, yellow, density, tint };
}

/**
 * 烘焙草况数据纹理 RGBA8：
 * R=wear G=yellow B=density A=height/60mm
 */
export function bakeConditionField(
  c: ConditionConfig,
  pitchL: number,
  pitchW: number,
  cols = 512,
  rows = Math.max(64, Math.round((512 * pitchW) / pitchL)),
): { rgba: Uint8Array; cols: number; rows: number } {
  const rgba = new Uint8Array(cols * rows * 4);
  for (let j = 0; j < rows; j++) {
    const z = (j / (rows - 1) - 0.5) * pitchW;
    for (let i = 0; i < cols; i++) {
      const x = (i / (cols - 1) - 0.5) * pitchL;
      const s = sampleCondition(c, x, z);
      const o = (j * cols + i) * 4;
      rgba[o] = Math.round(s.wear * 255);
      rgba[o + 1] = Math.round(s.yellow * 255);
      rgba[o + 2] = Math.round(s.density * 255);
      rgba[o + 3] = Math.round(clamp(c.grassHeightMm / 60, 0, 1) * 255);
    }
  }
  return { rgba, cols, rows };
}
