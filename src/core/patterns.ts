import type { CustomField, PatternConfig } from './types';

export interface MowSample {
  /** 倒伏/行进方向（单位向量，x/z 平面） */
  dx: number;
  dz: number;
  /** 条带奇偶（相邻条带相反） */
  parity: 1 | -1;
  /** 是否在有效修剪区域 */
  inside: boolean;
}

/** 角度（度，相对 +X）-> 单位方向 */
export function angleDir(angleDeg: number): { dx: number; dz: number } {
  const a = (angleDeg * Math.PI) / 180;
  return { dx: Math.cos(a), dz: Math.sin(a) };
}

function sampleCustom(cf: CustomField, u: number, v: number) {
  // u,v: 0..1（沿 x / z）
  const fx = Math.min(cf.cols - 1.001, Math.max(0, u * (cf.cols - 1)));
  const fz = Math.min(cf.rows - 1.001, Math.max(0, v * (cf.rows - 1)));
  const x0 = Math.floor(fx);
  const z0 = Math.floor(fz);
  const tx = fx - x0;
  const tz = fz - z0;
  const at = (x: number, z: number) => {
    const i = (z * cf.cols + x) * 2;
    return { x: cf.vectors[i] ?? 0, z: cf.vectors[i + 1] ?? 1 };
  };
  const a = at(x0, z0);
  const b = at(x0 + 1, z0);
  const c = at(x0, z0 + 1);
  const d = at(x0 + 1, z0 + 1);
  const x = a.x * (1 - tx) * (1 - tz) + b.x * tx * (1 - tz) + c.x * (1 - tx) * tz + d.x * tx * tz;
  const z = a.z * (1 - tx) * (1 - tz) + b.z * tx * (1 - tz) + c.z * (1 - tx) * tz + d.z * tx * tz;
  const l = Math.hypot(x, z) || 1;
  return { dx: x / l, dz: z / l };
}

/**
 * 返回该点条带的"无向轴" a（不会因奇偶条带而翻转）。
 * 渲染中的两个行程方向就是 +a / -a，度量时对这一对求值。
 */
export function stripeAxis(
  p: PatternConfig,
  x: number,
  z: number,
  pitchL = 105,
  pitchW = 68,
): { dx: number; dz: number } {
  const w = Math.max(0.2, p.stripeWidthM);
  switch (p.type) {
    case 'straight':
    case 'diagonal': {
      const ang = p.type === 'diagonal' ? ((p.angleDeg + 45) * Math.PI) / 180 : (p.angleDeg * Math.PI) / 180;
      return { dx: Math.cos(ang), dz: Math.sin(ang) };
    }
    case 'checker': {
      const s = Math.max(0.5, p.checkerSizeM);
      const cx = Math.floor((x + 10000) / s);
      const cz = Math.floor((z + 10000) / s);
      return (cx + cz) & 1 ? { dx: 0, dz: 1 } : { dx: 1, dz: 0 };
    }
    case 'circles': {
      const rx = x - p.centerX;
      const rz = z - p.centerZ;
      const r = Math.hypot(rx, rz);
      if (r < 1e-4) return { dx: 1, dz: 0 };
      // 统一取逆时针切向作为无向轴
      return { dx: -rz / r, dz: rx / r };
    }
    case 'custom': {
      if (!p.custom) return { dx: 1, dz: 0 };
      const cols = p.custom.cols;
      const rows = p.custom.rows;
      const fx = Math.max(0, Math.min(cols - 1, Math.round(((x + pitchL / 2) / pitchL) * (cols - 1))));
      const fz = Math.max(0, Math.min(rows - 1, Math.round(((z + pitchW / 2) / pitchW) * (rows - 1))));
      const i = (fz * cols + fx) * 2;
      const dx = p.custom.vectors[i] ?? 1;
      const dz = p.custom.vectors[i + 1] ?? 0;
      const l = Math.hypot(dx, dz) || 1;
      return { dx: dx / l, dz: dz / l };
    }
  }
}

/**
 * 采样某点的修剪方向。
 * 约定：dx/dz 为割草机行进方向，也是草尖倒伏方向；
 * 相邻行程方向严格相反 —— 这是条纹亮暗互换的根因。
 */
export function sampleMow(
  p: PatternConfig,
  x: number,
  z: number,
  pitchL: number,
  pitchW: number,
): MowSample {
  const hx = pitchL / 2;
  const hz = pitchW / 2;
  const inside = Math.abs(x) <= hx && Math.abs(z) <= hz;
  let dx = 1;
  let dz = 0;
  let parity: 1 | -1 = 1;

  const flip = p.reverse ? -1 : 1;
  const w = Math.max(0.2, p.stripeWidthM);

  switch (p.type) {
    case 'straight':
    case 'diagonal': {
      const ang = p.type === 'diagonal' ? ((p.angleDeg + 45) * Math.PI) / 180 : (p.angleDeg * Math.PI) / 180;
      dx = Math.cos(ang);
      dz = Math.sin(ang);
      // 条带法向
      const nx = -dz;
      const nz = dx;
      const coord = x * nx + z * nz;
      const band = Math.floor((coord + 10000) / w);
      parity = band % 2 === 0 ? 1 : -1;
      if (parity < 0) {
        dx = -dx;
        dz = -dz;
      }
      break;
    }
    case 'checker': {
      const s = Math.max(0.5, p.checkerSizeM);
      const cx = Math.floor((x + 10000) / s);
      const cz = Math.floor((z + 10000) / s);
      const cellParity = (cx + cz) & 1;
      // 相邻格子分别沿 X / Z 两个垂直方向修剪
      if (cellParity === 0) {
        dx = 1;
        dz = 0;
        parity = cx % 2 === 0 ? 1 : -1;
      } else {
        dx = 0;
        dz = 1;
        parity = cz % 2 === 0 ? 1 : -1;
      }
      if (parity < 0) {
        dx = -dx;
        dz = -dz;
      }
      break;
    }
    case 'circles': {
      const rx = x - p.centerX;
      const rz = z - p.centerZ;
      const r = Math.hypot(rx, rz);
      const ring = Math.floor(r / w);
      parity = ring % 2 === 0 ? 1 : -1;
      // 切向
      if (r > 1e-4) {
        dx = -rz / r;
        dz = rx / r;
      }
      if (parity < 0) {
        dx = -dx;
        dz = -dz;
      }
      break;
    }
    case 'custom': {
      const u = (x + hx) / pitchL;
      const v = (z + hz) / pitchW;
      if (p.custom && u >= 0 && u <= 1 && v >= 0 && v <= 1) {
        const d = sampleCustom(p.custom, u, v);
        dx = d.dx;
        dz = d.dz;
        // 自画向量本身已经携带正反方向；用与全局参考的点积给 parity
        parity = dx >= 0 ? 1 : -1;
      }
      break;
    }
  }

  dx *= flip;
  dz *= flip;
  return { dx, dz, parity, inside };
}

/**
 * 烘焙方向场到 RGBA8：
 * R,G = 方向*0.5+0.5；B = parity(0/1)；A = inside。
 * 这是 CPU 与 WGSL 共享的同一份数据。
 */
export function bakeDirectionField(
  p: PatternConfig,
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
      const s = sampleMow(p, x, z, pitchL, pitchW);
      const o = (j * cols + i) * 4;
      rgba[o] = Math.round((s.dx * 0.5 + 0.5) * 255);
      rgba[o + 1] = Math.round((s.dz * 0.5 + 0.5) * 255);
      rgba[o + 2] = s.parity > 0 ? 255 : 0;
      rgba[o + 3] = s.inside ? 255 : 0;
    }
  }
  return { rgba, cols, rows };
}

/** 生成默认自画方向场：直线条（用户可在此基础上涂抹） */
export function createDefaultCustomField(cols = 96, rows = 64, angleDeg = 0): CustomField {
  const { dx, dz } = angleDir(angleDeg);
  // 与 straight 相同的交替带
  const vectors: number[] = new Array(cols * rows * 2);
  const nx = -dz;
  const nz = dx;
  const wCells = 6; // 每条带 6 格
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const coord = (i - cols / 2) * nx + (j - rows / 2) * nz;
      const band = Math.floor((coord + 1e5) / wCells);
      const s = band % 2 === 0 ? 1 : -1;
      const o = (j * cols + i) * 2;
      vectors[o] = dx * s;
      vectors[o + 1] = dz * s;
    }
  }
  return { cols, rows, vectors };
}
