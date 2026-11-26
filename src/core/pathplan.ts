import type { MowPass, PathConfig, PathPlan, PathPoint, PatternConfig, TurnZone } from './types';
import { angleDir } from './patterns';
import { uid } from './math';

interface Rect {
  xmin: number;
  xmax: number;
  zmin: number;
  zmax: number;
}

/** 直线 p = t*n + s*u 与轴对齐矩形求交，返回 s 区间 */
function clipLineRect(t: number, ux: number, uz: number, nx: number, nz: number, r: Rect): [number, number] | null {
  // x = t*nx + s*ux ∈ [xmin,xmax]
  let lo = -1e9;
  let hi = 1e9;
  const tx = t * nx;
  const tz = t * nz;
  const axes: Array<[number, number, number, number]> = [
    // origin component c0, direction d, min, max
    [tx, ux, r.xmin, r.xmax],
    [tz, uz, r.zmin, r.zmax],
  ];
  for (const [c0, d, mn, mx] of axes) {
    if (Math.abs(d) < 1e-9) {
      if (c0 < mn || c0 > mx) return null;
      continue;
    }
    let a = (mn - c0) / d;
    let b = (mx - c0) / d;
    if (a > b) [a, b] = [b, a];
    lo = Math.max(lo, a);
    hi = Math.min(hi, b);
  }
  if (lo > hi) return null;
  return [lo, hi];
}

function passLength(pts: PathPoint[]): number {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  return L;
}

/** 二次贝塞尔采样（U 形掉头弧） */
function quadArc(p0: PathPoint, c: PathPoint, p1: PathPoint, seg = 14): PathPoint[] {
  const pts: PathPoint[] = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    const a = (1 - t) * (1 - t);
    const b = 2 * (1 - t) * t;
    const d = t * t;
    pts.push({ x: a * p0.x + b * c.x + d * p1.x, z: a * p0.z + b * c.z + d * p1.z });
  }
  return pts;
}

function rectCorners(cx: number, cz: number, ux: number, uz: number, halfS: number, halfT: number): PathPoint[] {
  const nx = -uz;
  const nz = ux;
  return [
    { x: cx - ux * halfS - nx * halfT, z: cz - uz * halfS - nz * halfT },
    { x: cx + ux * halfS - nx * halfT, z: cz + uz * halfS - nz * halfT },
    { x: cx + ux * halfS + nx * halfT, z: cz + uz * halfS + nz * halfT },
    { x: cx - ux * halfS + nx * halfT, z: cz - uz * halfS + nz * halfT },
  ];
}

/**
 * 按割草机幅宽规划来回路径。
 * 行程方向严格交替 —— 直接决定草叶倒伏方向；
 * 两端掉头弧与掉头区单独成类，外围 headland 环道供机组转弯。
 */
export function planPath(
  cfg: PathConfig,
  pattern: PatternConfig,
  pitchL: number,
  pitchW: number,
): PathPlan {
  const warnings: string[] = [];
  const effW = cfg.mowerWidthM * (1 - cfg.overlapPct / 100);
  if (effW < 0.3) warnings.push('重叠率过大导致有效幅宽过小，请检查。');

  let angleDeg = cfg.followPatternAngle ? pattern.angleDeg : cfg.angleDeg;
  if (cfg.followPatternAngle && pattern.type === 'diagonal') angleDeg = pattern.angleDeg + 45;
  if (pattern.type === 'circles' && cfg.followPatternAngle) angleDeg = 0;
  const { dx: ux, dz: uz } = angleDir(angleDeg);
  const nx = -uz;
  const nz = ux;

  const passes: MowPass[] = [];
  const turnZones: TurnZone[] = [];
  let order = 0;
  const pushPass = (
    kind: MowPass['kind'],
    pts: PathPoint[],
    dirX: number,
    dirZ: number,
    widthM: number,
  ): MowPass => {
    const pass: MowPass = {
      id: uid('pass'),
      kind,
      points: pts,
      dirX,
      dirZ,
      widthM,
      lengthM: passLength(pts),
      order: order++,
    };
    passes.push(pass);
    return pass;
  };

  const hx = pitchL / 2;
  const hz = pitchW / 2;

  // ---- 同心圆图案：环形行程 ----
  if (pattern.type === 'circles') {
    const maxR = Math.min(hx, hz) - effW * 0.5;
    let r = effW * 0.5;
    let ringIdx = 0;
    let prevEnd: PathPoint | null = null;
    while (r <= maxR + 1e-6) {
      const seg = Math.max(48, Math.round((2 * Math.PI * r) / 1.2));
      const pts: PathPoint[] = [];
      const cw = ringIdx % 2 === 0 ? 1 : -1;
      for (let i = 0; i <= seg; i++) {
        const a = (cw * i / seg) * Math.PI * 2;
        pts.push({ x: pattern.centerX + Math.cos(a) * r, z: pattern.centerZ + Math.sin(a) * r });
      }
      const dirAt = cw > 0 ? 1 : -1;
      pushPass('ring', pts, -Math.sin(0) * dirAt, Math.cos(0) * dirAt, effW);
      if (prevEnd) {
        pushPass('connector', [prevEnd, pts[0]], pts[0].x - prevEnd.x, pts[0].z - prevEnd.z, effW);
      }
      prevEnd = pts[pts.length - 1];
      r += effW;
      ringIdx++;
    }
    turnZones.push({
      id: uid('zone'),
      side: 'ring',
      corners: rectCorners(pattern.centerX, pattern.centerZ, 1, 0, cfg.turnRadiusM + effW, cfg.turnRadiusM + effW),
    });
  } else {
    // ---- 外围 headland 环道（矩形环，单独处理转弯带） ----
    const headlandW = cfg.headlandPasses * effW;
    for (let k = 0; k < cfg.headlandPasses; k++) {
      const inset = effW * (k + 0.5);
      if (inset >= Math.min(hx, hz) - effW) break;
      const x0 = -hx + inset;
      const x1 = hx - inset;
      const z0 = -hz + inset;
      const z1 = hz - inset;
      const ring: PathPoint[] = [
        { x: x0, z: z0 },
        { x: x1, z: z0 },
        { x: x1, z: z1 },
        { x: x0, z: z1 },
        { x: x0, z: z0 },
      ];
      pushPass('headland', ring, 1, 0, effW);
    }

    // ---- 内部平行来回区域 ----
    const inner: Rect = {
      xmin: -hx + headlandW,
      xmax: hx - headlandW,
      zmin: -hz + headlandW,
      zmax: hz - headlandW,
    };
    if (inner.xmax - inner.xmin < effW || inner.zmax - inner.zmin < effW) {
      warnings.push('headland 宽度过大，内部平行作业区不足，请减少环道数。');
    }

    // 矩形四角在 n 方向的投影范围
    const corners = [
      [inner.xmin, inner.zmin],
      [inner.xmax, inner.zmin],
      [inner.xmax, inner.zmax],
      [inner.xmin, inner.zmax],
    ];
    let tmin = Infinity;
    let tmax = -Infinity;
    for (const [x, z] of corners) {
      const t = x * nx + z * nz;
      tmin = Math.min(tmin, t);
      tmax = Math.max(tmax, t);
    }

    const lineTs: number[] = [];
    for (let t = tmin + effW / 2; t <= tmax - effW / 2 + 1e-6; t += effW) lineTs.push(t);
    if (lineTs.length === 0) lineTs.push((tmin + tmax) / 2);

    let prevEnd: PathPoint | null = null;
    let prevT = 0;
    let prevSEnd = 0;

    lineTs.forEach((t, i) => {
      const range = clipLineRect(t, ux, uz, nx, nz, inner);
      if (!range) return;
      const [slo, shi] = range;
      const pLo: PathPoint = { x: t * nx + slo * ux, z: t * nz + slo * uz };
      const pHi: PathPoint = { x: t * nx + shi * ux, z: t * nz + shi * uz };
      const goPositive = i % 2 === 0;
      const pts = goPositive ? [pLo, pHi] : [pHi, pLo];
      const dir = goPositive ? { x: ux, z: uz } : { x: -ux, z: -uz };
      const pass = pushPass('stripe-a', pts, dir.x, dir.z, effW);
      pass.kind = i % 2 === 0 ? 'stripe-a' : 'stripe-b';

      const end = pts[pts.length - 1];
      const sEnd = goPositive ? shi : slo;

      if (prevEnd) {
        // 掉头弧：从 prevEnd 到当前 pass 起点（=pts[0]）
        const start = pts[0];
        const bulge = Math.max(cfg.turnRadiusM * 1.15, effW * 0.85);
        // 上一行程末端方向
        const prevDir = i - 1 >= 0 && (i - 1) % 2 === 0 ? 1 : -1;
        const outU = prevDir >= 0 ? 1 : -1;
        let ctrl: PathPoint;
        if (cfg.turnStyle === 'u') {
          ctrl = {
            x: (prevEnd.x + start.x) / 2 + ux * outU * bulge,
            z: (prevEnd.z + start.z) / 2 + uz * outU * bulge,
          };
        } else {
          // 钥匙孔/梨形：外撇更大
          ctrl = {
            x: (prevEnd.x + start.x) / 2 + ux * outU * bulge * 1.9 + nx * 0.4,
            z: (prevEnd.z + start.z) / 2 + uz * outU * bulge * 1.9 + nz * 0.4,
          };
        }
        const arcPts = quadArc(prevEnd, ctrl, start);
        pushPass('turn', arcPts, ux * outU, uz * outU, 0.15);

        // 掉头区（旋转矩形），覆盖两条相邻行程端点与弧
        const midT = (prevT + t) / 2;
        const midS = (prevSEnd + sEnd) / 2;
        const center = { x: midT * nx + midS * ux + ux * outU * bulge * 0.55, z: midT * nz + midS * uz + uz * outU * bulge * 0.55 };
        turnZones.push({
          id: uid('zone'),
          side: outU > 0 ? 'end' : 'start',
          corners: rectCorners(center.x, center.z, ux, uz, bulge * 1.05 + 0.4, effW * 0.9),
        });
      }
      prevEnd = end;
      prevT = t;
      prevSEnd = sEnd;
    });

    if (cfg.turnRadiusM < effW / 2) {
      warnings.push(`最小转弯半径 ${cfg.turnRadiusM}m 小于半幅宽 ${(effW / 2).toFixed(2)}m，建议使用零转弯半径机组或钥匙孔掉头。`);
    }
  }

  const totalLengthM = passes.reduce((a, p) => a + p.lengthM, 0);
  const turnCount = passes.filter((p) => p.kind === 'turn').length;
  const mowingMinutes = (totalLengthM / 1000 / Math.max(1, cfg.mowSpeedKmh)) * 60;

  return {
    generatedAt: Date.now(),
    mowerWidthM: cfg.mowerWidthM,
    effectiveWidthM: effW,
    overlapPct: cfg.overlapPct,
    headlandWidthM: cfg.headlandPasses * effW,
    turnRadiusM: cfg.turnRadiusM,
    angleDeg,
    passes,
    turnZones,
    totalLengthM,
    mowingMinutes,
    turnCount,
    warnings,
  };
}
