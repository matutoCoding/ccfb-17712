import type { PitchProfile } from './types';

export interface Pt {
  x: number;
  z: number;
}
export interface PolylineMark {
  pts: Pt[];
  closed?: boolean;
  width?: number;
}
export interface SpotMark {
  x: number;
  z: number;
  r: number;
}
export interface PitchGeometry {
  lines: PolylineMark[];
  spots: SpotMark[];
  /** 大禁区矩形（磨损/定位用） */
  penaltyBoxes: Array<{ x: number; z: number; w: number; h: number }>;
  goalBoxes: Array<{ x: number; z: number; w: number; h: number }>;
}

function arc(cx: number, cz: number, r: number, a0: number, a1: number, seg = 48): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i <= seg; i++) {
    const a = a0 + ((a1 - a0) * i) / seg;
    pts.push({ x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r });
  }
  return pts;
}

/** 生成 IFAB 标准标线（世界米坐标；x=长度方向，z=宽度方向） */
export function buildPitchGeometry(p: PitchProfile): PitchGeometry {
  const L = p.lengthM;
  const W = p.widthM;
  const hx = L / 2;
  const hz = W / 2;
  const lines: PolylineMark[] = [];
  const spots: SpotMark[] = [];
  const penaltyBoxes: PitchGeometry['penaltyBoxes'] = [];
  const goalBoxes: PitchGeometry['goalBoxes'] = [];

  // 外边线
  lines.push({
    closed: true,
    pts: [
      { x: -hx, z: -hz },
      { x: hx, z: -hz },
      { x: hx, z: hz },
      { x: -hx, z: hz },
    ],
  });
  // 中线
  lines.push({ pts: [{ x: 0, z: -hz }, { x: 0, z: hz }] });
  // 中圈
  lines.push({ pts: arc(0, 0, 9.15, 0, Math.PI * 2, 96), closed: true });
  spots.push({ x: 0, z: 0, r: 0.16 });

  for (const side of [-1, 1]) {
    const goalX = side * hx;
    const inward = -side; // 指向场内
    // 大禁区：深 16.5，宽 40.32
    const paD = 16.5;
    const paW = 40.32;
    const paInnerX = goalX + inward * paD;
    const x0 = Math.min(goalX, paInnerX);
    penaltyBoxes.push({ x: x0, z: -paW / 2, w: paD, h: paW });
    lines.push({
      pts: [
        { x: goalX, z: -paW / 2 },
        { x: paInnerX, z: -paW / 2 },
        { x: paInnerX, z: paW / 2 },
        { x: goalX, z: paW / 2 },
      ],
    });
    // 小禁区：深 5.5，宽 18.32
    const gaD = 5.5;
    const gaW = 18.32;
    const gaInnerX = goalX + inward * gaD;
    const gx0 = Math.min(goalX, gaInnerX);
    goalBoxes.push({ x: gx0, z: -gaW / 2, w: gaD, h: gaW });
    lines.push({
      pts: [
        { x: goalX, z: -gaW / 2 },
        { x: gaInnerX, z: -gaW / 2 },
        { x: gaInnerX, z: gaW / 2 },
        { x: goalX, z: gaW / 2 },
      ],
    });
    // 点球点 11m
    const spotX = goalX + inward * 11;
    spots.push({ x: spotX, z: 0, r: 0.14 });
    // 禁区弧：在大禁区外
    const delta = 11 - paD; // spot 到禁区线沿 inward 的距离 = -5.5
    // 以 spot 为心，朝 inward 方向为轴，弧位于禁区外（更远的 inward）
    const axis = inward > 0 ? 0 : Math.PI;
    const half = Math.acos(Math.min(1, Math.abs(paD - 11) / 9.15));
    lines.push({ pts: arc(spotX, 0, 9.15, axis - half, axis + half, 40) });

    // 球门（宽 7.32，深 ~2.2）
    const gw = 7.32;
    const gd = 2.2;
    const backX = goalX - inward * gd;
    lines.push({
      pts: [
        { x: goalX, z: -gw / 2 },
        { x: backX, z: -gw / 2 },
        { x: backX, z: gw / 2 },
        { x: goalX, z: gw / 2 },
      ],
    });

    // 角球弧 r=1
    for (const zSide of [-1, 1]) {
      const cx = side * hx;
      const cz = zSide * hz;
      // 朝向场内的 1/4 圆
      let a0 = 0;
      let a1 = Math.PI / 2;
      if (side > 0 && zSide < 0) {
        a0 = Math.PI / 2;
        a1 = Math.PI;
      } else if (side > 0 && zSide > 0) {
        a0 = Math.PI;
        a1 = Math.PI * 1.5;
      } else if (side < 0 && zSide < 0) {
        a0 = -Math.PI / 2;
        a1 = 0;
      } else {
        a0 = -Math.PI;
        a1 = -Math.PI / 2;
      }
      lines.push({ pts: arc(cx, cz, 1, a0, a1, 12) });
    }
  }

  return { lines, spots, penaltyBoxes, goalBoxes };
}
