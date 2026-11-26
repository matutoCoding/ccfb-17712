import type { PitchProfile, Scheme } from '../core/types';
import { buildPitchGeometry } from '../core/pitchGeometry';
import { sampleMow } from '../core/patterns';
import { sampleCondition } from '../core/conditions';

export interface Transform {
  scale: number; // px per meter
  ox: number;
  oy: number;
  dpr: number;
  cw: number;
  ch: number;
}

/** 计算 world(x=长度, z=宽度) -> canvas 像素的适配变换 */
export function fitTransform(
  cw: number,
  ch: number,
  worldW: number,
  worldH: number,
  paddingPx = 28,
  dpr = 1,
): Transform {
  const scale = Math.min((cw - paddingPx * 2) / worldW, (ch - paddingPx * 2) / worldH);
  const ox = (cw - worldW * scale) / 2;
  const oy = (ch - worldH * scale) / 2;
  return { scale, ox, oy, dpr, cw, ch };
}

// 在 Transform 上附带 worldW/H 的便捷封装
export type T2 = Transform & { worldW: number; worldH: number };
export function makeT(cw: number, ch: number, worldW: number, worldH: number, pad = 28, dpr = 1): T2 {
  return { ...fitTransform(cw, ch, worldW, worldH, pad, dpr), worldW, worldH };
}
export function X(t: T2, x: number) {
  // 调用方要么在 setTransform(dpr...) 后的 CSS 坐标系（此时 ox/scale 也是 CSS 像素），
  // 要么 dpr=1 的离屏画布；两种情况下都不再额外乘 dpr。
  return t.ox + (x + t.worldW / 2) * t.scale;
}
export function Z(t: T2, z: number) {
  return t.oy + (z + t.worldH / 2) * t.scale;
}

/** 屏幕 CSS 像素 -> 世界坐标（用于 canvas 点击） */
export function screenToWorld(t: T2, cssX: number, cssY: number): { x: number; z: number } {
  return {
    x: (cssX - t.ox) / t.scale - t.worldW / 2,
    z: (cssY - t.oy) / t.scale - t.worldH / 2,
  };
}

/** 画草坪底 + 条纹（风格化 2D，不做 BRDF） */
export function drawTurf(
  ctx: CanvasRenderingContext2D,
  t: T2,
  s: Scheme,
  opts: { stripes?: boolean; wear?: boolean } = {},
) {
  const p = s.pitch;
  const r = p.runoffM;
  // 缓冲区
  ctx.fillStyle = '#16351f';
  ctx.fillRect(X(t, -p.lengthM / 2 - r), Z(t, -p.widthM / 2 - r), (p.lengthM + r * 2) * t.scale, (p.widthM + r * 2) * t.scale);

  ctx.save();
  rectPathWorld(ctx, t, -p.lengthM / 2, -p.widthM / 2, p.lengthM, p.widthM);
  ctx.clip();

  // 基础草色
  const g = ctx.createLinearGradient(0, Z(t, -p.widthM / 2), 0, Z(t, p.widthM / 2));
  g.addColorStop(0, '#2c7a43');
  g.addColorStop(0.5, '#2f8348');
  g.addColorStop(1, '#2a7540');
  ctx.fillStyle = g;
  ctx.fillRect(X(t, -p.lengthM / 2), Z(t, -p.widthM / 2), p.lengthM * t.scale, p.widthM * t.scale);

  if (opts.stripes !== false) {
    // 低分辨率逐格方向着色
    const cell = 0.5; // 米
    for (let x = -p.lengthM / 2; x < p.lengthM / 2; x += cell) {
      for (let z = -p.widthM / 2; z < p.widthM / 2; z += cell) {
        const m = sampleMow(s.pattern, x + cell / 2, z + cell / 2, p.lengthM, p.widthM);
        // 用视线近似（顶视偏一点）做风格化明暗
        const viewGrain = 0.55 * m.dz + 0.25 * m.dx;
        const light = 0.5 + 0.5 * viewGrain * (m.parity || 1);
        const shade = 0.82 + light * 0.32;
        ctx.fillStyle = `rgb(${Math.round(46 * shade)},${Math.round(132 * shade)},${Math.round(72 * shade)})`;
        ctx.fillRect(X(t, x), Z(t, z), cell * t.scale + 0.6, cell * t.scale + 0.6);
      }
    }
  }

  if (opts.wear) {
    for (const w of s.condition.wearZones) {
      const cx = X(t, w.x);
      const cz = Z(t, w.z);
      const rad = Math.max(w.radiusXM * t.scale, w.radiusZM * t.scale);
      const grad = ctx.createRadialGradient(cx, cz, 0, cx, cz, rad);
      const a = 0.5 * w.strength;
      grad.addColorStop(0, `rgba(196,170,74,${a})`);
      grad.addColorStop(0.65, `rgba(176,150,66,${a * 0.5})`);
      grad.addColorStop(1, 'rgba(176,150,66,0)');
      ctx.save();
      ctx.translate(cx, cz);
      ctx.scale(w.radiusXM / Math.max(0.1, w.radiusZM), 1);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, w.radiusZM * t.scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.restore();
}

export function rectPathWorld(ctx: CanvasRenderingContext2D, t: T2, x: number, z: number, w: number, h: number) {
  ctx.beginPath();
  ctx.rect(X(t, x), Z(t, z), w * t.scale, h * t.scale);
}

export function drawMarkings2D(ctx: CanvasRenderingContext2D, t: T2, pitch: PitchProfile, color = 'rgba(255,255,255,.92)') {
  const geo = buildPitchGeometry(pitch);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, pitch.lineWidthM * t.scale);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const line of geo.lines) {
    ctx.beginPath();
    line.pts.forEach((pt, i) => {
      if (i === 0) ctx.moveTo(X(t, pt.x), Z(t, pt.z));
      else ctx.lineTo(X(t, pt.x), Z(t, pt.z));
    });
    if (line.closed) ctx.closePath();
    ctx.stroke();
  }
  ctx.fillStyle = color;
  for (const sp of geo.spots) {
    ctx.beginPath();
    ctx.arc(X(t, sp.x), Z(t, sp.z), Math.max(1.6, sp.r * t.scale), 0, Math.PI * 2);
    ctx.fill();
  }
}

/** 画路径规划 */
export function drawPlanPaths(
  ctx: CanvasRenderingContext2D,
  t: T2,
  s: Scheme,
  opts: { arrows?: boolean; zones?: boolean; order?: boolean } = {},
) {
  const plan = s.plan;
  if (!plan) return;

  if (opts.zones !== false) {
    for (const zone of plan.turnZones) {
      ctx.beginPath();
      zone.corners.forEach((c, i) => {
        if (i === 0) ctx.moveTo(X(t, c.x), Z(t, c.z));
        else ctx.lineTo(X(t, c.x), Z(t, c.z));
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(245,181,68,.16)';
      ctx.strokeStyle = 'rgba(245,181,68,.55)';
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1.2;
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  const colorFor = (kind: string) =>
    kind === 'headland' ? '#ff9f43'
    : kind === 'turn' ? '#ff6b6b'
    : kind === 'ring' ? '#4dd6e0'
    : kind === 'connector' ? '#9fb3c8'
    : '#eaf2ff';

  // 行程线：深色描边 + 彩色主线
  for (const pass of plan.passes) {
    const col = colorFor(pass.kind);
    ctx.beginPath();
    pass.points.forEach((pt, i) => {
      if (i === 0) ctx.moveTo(X(t, pt.x), Z(t, pt.z));
      else ctx.lineTo(X(t, pt.x), Z(t, pt.z));
    });
    if (pass.points.length === 1) {
      ctx.arc(X(t, pass.points[0].x), Z(t, pass.points[0].z), 2, 0, Math.PI * 2);
    }
    ctx.strokeStyle = 'rgba(4,10,7,.72)';
    ctx.lineWidth = Math.max(2.4, pass.widthM * t.scale * 0.92);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.strokeStyle = col;
    ctx.lineWidth = pass.kind === 'turn' ? Math.max(1.2, pass.widthM * t.scale) : Math.max(1.6, pass.widthM * t.scale * 0.42);
    ctx.globalAlpha = pass.kind === 'turn' ? 0.95 : 0.9;
    ctx.stroke();
    ctx.globalAlpha = 1;

    if (opts.arrows !== false && (pass.kind === 'stripe-a' || pass.kind === 'stripe-b' || pass.kind === 'ring')) {
      // 在行程中点画方向箭头
      const mid = pass.points[Math.floor(pass.points.length / 2)];
      const ax = X(t, mid.x);
      const az = Z(t, mid.z);
      const dx = pass.dirX;
      const dz = pass.dirZ;
      const ang = Math.atan2(dz * t.scale, dx * t.scale);
      const size = Math.max(6, Math.min(13, t.scale * 0.9));
      ctx.fillStyle = '#06231a';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(ax + Math.cos(ang) * size, az + Math.sin(ang) * size);
      ctx.lineTo(ax + Math.cos(ang + 2.5) * size * 0.72, az + Math.sin(ang + 2.5) * size * 0.72);
      ctx.lineTo(ax + Math.cos(ang - 2.5) * size * 0.72, az + Math.sin(ang - 2.5) * size * 0.72);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    if (opts.order && (pass.kind === 'stripe-a' || pass.kind === 'stripe-b')) {
      const p0 = pass.points[0];
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      ctx.font = '600 10px ui-monospace, monospace';
      ctx.fillText(String(pass.order + 1), X(t, p0.x) + 4, Z(t, p0.z) - 4);
    }
  }
}

/** 完整地图（页面 canvas 用，CSS 像素尺寸） */
export function drawSchemeMap(
  canvas: HTMLCanvasElement,
  s: Scheme,
  opts: { wear?: boolean; paths?: boolean; arrows?: boolean; zones?: boolean; order?: boolean; padding?: number } = {},
): T2 {
  const parent = canvas.parentElement;
  const cssW = canvas.clientWidth || parent?.clientWidth || 800;
  const cssH = canvas.clientHeight || 520;
  const dpr = Math.min(2.5, window.devicePixelRatio || 1);
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const worldW = s.pitch.lengthM + s.pitch.runoffM * 2;
  const worldH = s.pitch.widthM + s.pitch.runoffM * 2;
  const t = makeT(cssW, cssH, worldW, worldH, opts.padding ?? 30, dpr);

  // 背景
  ctx.fillStyle = '#0c1a12';
  ctx.fillRect(0, 0, cssW, cssH);

  drawTurf(ctx, t, s, { stripes: true, wear: opts.wear ?? true });
  drawMarkings2D(ctx, t, s.pitch);
  if (opts.paths) drawPlanPaths(ctx, t, s, opts);
  return t;
}

/** 图案类型小缩略图 */
export function drawPatternThumb(canvas: HTMLCanvasElement, type: Scheme['pattern']['type'], active: boolean) {
  const w = canvas.clientWidth * 2 || 120;
  const h = canvas.clientHeight * 2 || 84;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const fakeScheme = {
    pitch: { lengthM: 105, widthM: 68 },
    pattern: { type, stripeWidthM: 9, angleDeg: 0, checkerSizeM: 16, centerX: 0, centerZ: 0, reverse: false, custom: null },
  } as unknown as Scheme;
  const t = makeT(w, h, 105, 68, 4, 1);
  ctx.fillStyle = '#1d5c36';
  ctx.fillRect(0, 0, w, h);
  const cell = 1.4;
  for (let x = -52.5; x < 52.5; x += cell) {
    for (let z = -34; z < 34; z += cell) {
      const m = sampleMow(fakeScheme.pattern, x, z, 105, 68);
      const g = 0.5 + 0.5 * (0.6 * m.dz + 0.3 * m.dx) * m.parity;
      const sh = 0.8 + g * 0.35;
      ctx.fillStyle = `rgb(${Math.round(40 * sh)},${Math.round(125 * sh)},${Math.round(68 * sh)})`;
      ctx.fillRect(X(t, x), Z(t, z), cell * t.scale + 1, cell * t.scale + 1);
    }
  }
  if (active) {
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, w - 3, h - 3);
  }
}

/** 草况磨损缩略（条件页用） */
export function drawConditionCanvas(canvas: HTMLCanvasElement, s: Scheme): T2 {
  return drawSchemeMap(canvas, s, { wear: true, paths: false });
}

export { sampleCondition };
