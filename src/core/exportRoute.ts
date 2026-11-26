import type { Scheme } from './types';
import { downloadBlob, downloadText } from '../ui/dom';
import { drawMarkings2D, drawPlanPaths, drawTurf, makeT, X, Z, type T2 } from '../ui/pitch2d';
import { buildPitchGeometry } from './pitchGeometry';

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

/** 导出给场务的高清 PNG 路线图 */
export function exportRoutePNG(s: Scheme) {
  if (!s.plan) return;
  const W = 2200;
  const H = 1620;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0e151d';
  ctx.fillRect(0, 0, W, H);

  // 标题栏
  ctx.fillStyle = '#123a28';
  ctx.fillRect(0, 0, W, 118);
  ctx.fillStyle = '#eafff6';
  ctx.font = '700 46px "Microsoft YaHei", sans-serif';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(`${s.pitch.name} · 剪草路线图`, 56, 62);
  ctx.font = '400 24px "Microsoft YaHei", sans-serif';
  ctx.fillStyle = '#9fd8bd';
  ctx.fillText(
    `幅宽 ${s.plan.mowerWidthM.toFixed(2)}m（有效 ${s.plan.effectiveWidthM.toFixed(2)}m） · 重叠 ${s.plan.overlapPct}% · 掉头半径 ${s.plan.turnRadiusM}m · 导出 ${new Date().toLocaleString('zh-CN')}`,
    58,
    100,
  );

  // 地图区域
  const worldW = s.pitch.lengthM + s.pitch.runoffM * 2;
  const worldH = s.pitch.widthM + s.pitch.runoffM * 2;
  const t0 = makeT(W - 120, 1080, worldW, worldH, 30, 1);
  const t: T2 = { ...t0, ox: t0.ox + 60, oy: t0.oy + 140 };

  // 地图底板
  ctx.save();
  roundRect(ctx, 40, 140, W - 80, 1100, 18);
  ctx.fillStyle = '#0c1a12';
  ctx.fill();
  ctx.clip();
  ctx.translate(0, 0);
  drawTurfWithT(ctx, t, s);
  drawMarkings2D(ctx, t, s.pitch);
  drawPlanPaths(ctx, t, s, { arrows: true, zones: true });
  ctx.restore();
  ctx.strokeStyle = '#2b3543';
  ctx.lineWidth = 2;
  roundRect(ctx, 40, 140, W - 80, 1100, 18);
  ctx.stroke();

  // 北向标
  drawNorth(ctx, W - 150, 220);
  // 比例尺
  drawScale(ctx, t, 90, 1180);

  // 底部统计 + 图例
  const y0 = 1290;
  const stats: Array<[string, string]> = [
    ['行程数', `${s.plan.passes.length} 段`],
    ['总里程', `${(s.plan.totalLengthM / 1000).toFixed(2)} km`],
    ['预计工时', `${Math.round(s.plan.mowingMinutes)} 分钟`],
    ['掉头次数', `${s.plan.turnCount} 次`],
    ['掉头区', `${s.plan.turnZones.length} 处`],
    ['条带方向', `${s.plan.angleDeg.toFixed(0)}°${s.pattern.reverse ? ' · 全局反向' : ''}`],
  ];
  let x = 56;
  for (const [k, v] of stats) {
    ctx.fillStyle = '#161e29';
    roundRect(ctx, x, y0, 300, 120, 14);
    ctx.fill();
    ctx.strokeStyle = '#28323f';
    ctx.stroke();
    ctx.fillStyle = '#7e8ca0';
    ctx.font = '400 22px "Microsoft YaHei"';
    ctx.fillText(k, x + 24, y0 + 42);
    ctx.fillStyle = '#eafff6';
    ctx.font = '700 40px ui-monospace, Consolas, monospace';
    ctx.fillText(v, x + 24, y0 + 92);
    x += 318;
  }

  // 图例
  const ly = 1470;
  const legends: Array<[string, string, boolean]> = [
    ['往返行程 A', '#eaf2ff', false],
    ['往返行程 B', '#9fc4ff', false],
    ['外围 headland', '#ff9f43', false],
    ['掉头弧', '#ff6b6b', false],
    ['掉头区', 'rgba(245,181,68,.5)', true],
  ];
  let lx = 60;
  ctx.font = '400 24px "Microsoft YaHei"';
  for (const [label, color, box] of legends) {
    if (box) {
      ctx.fillStyle = 'rgba(245,181,68,.25)';
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.fillRect(lx, ly - 18, 40, 26);
      ctx.strokeRect(lx, ly - 18, 40, 26);
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = 8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(lx, ly - 5);
      ctx.lineTo(lx + 42, ly - 5);
      ctx.stroke();
    }
    ctx.fillStyle = '#cdd8e6';
    ctx.fillText(label, lx + 54, ly + 2);
    lx += 54 + ctx.measureText(label).width + 46;
  }
  ctx.fillStyle = '#76849a';
  ctx.font = '400 20px "Microsoft YaHei"';
  ctx.fillText('草纹演播室 Turf Stripe Studio · 本图按规划幅宽生成，实际作业请以现场安全巡查为准', 58, H - 28);

  canvas.toBlob((blob) => {
    if (blob) downloadBlob(`剪草路线图_${s.pitch.name}_${stamp()}.png`, blob);
  }, 'image/png');
}

function drawTurfWithT(ctx: CanvasRenderingContext2D, t: T2, s: Scheme) {
  // pitch2d.drawTurf 接受 T2，直接复用
  drawTurf(ctx, t, s, { stripes: true, wear: false });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawNorth(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = 'rgba(10,16,22,.72)';
  ctx.beginPath();
  ctx.arc(0, 0, 46, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#3a4759';
  ctx.stroke();
  ctx.fillStyle = '#f0616d';
  ctx.beginPath();
  ctx.moveTo(0, -30);
  ctx.lineTo(12, 12);
  ctx.lineTo(0, 4);
  ctx.lineTo(-12, 12);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#e7edf5';
  ctx.font = '700 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('N', 0, -52);
  ctx.restore();
  ctx.textAlign = 'start';
}

function drawScale(ctx: CanvasRenderingContext2D, t: T2, x: number, y: number) {
  const meters = 10;
  const len = meters * t.scale;
  ctx.strokeStyle = '#e7edf5';
  ctx.fillStyle = '#e7edf5';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + len, y);
  ctx.moveTo(x, y - 8);
  ctx.lineTo(x, y + 8);
  ctx.moveTo(x + len, y - 8);
  ctx.lineTo(x + len, y + 8);
  ctx.stroke();
  ctx.font = '600 20px ui-monospace, monospace';
  ctx.fillText(`${meters} m`, x + len / 2 - 22, y + 34);
}

/** 导出 SVG 矢量路线图 */
export function exportRouteSVG(s: Scheme) {
  if (!s.plan) return;
  const margin = 60;
  const worldW = s.pitch.lengthM + s.pitch.runoffM * 2;
  const worldH = s.pitch.widthM + s.pitch.runoffM * 2;
  const pxPerM = 14;
  const mapW = worldW * pxPerM;
  const mapH = worldH * pxPerM;
  const W = mapW + margin * 2;
  const H = mapH + margin * 2 + 150;
  const mx = (x: number) => margin + (x + worldW / 2) * pxPerM;
  const mz = (z: number) => margin + 90 + (z + worldH / 2) * pxPerM;

  const passEls = s.plan.passes
    .map((p) => {
      const d = p.points.map((pt, i) => `${i === 0 ? 'M' : 'L'}${mx(pt.x).toFixed(1)},${mz(pt.z).toFixed(1)}`).join(' ');
      const color =
        p.kind === 'headland' ? '#ff9f43'
        : p.kind === 'turn' ? '#ff6b6b'
        : p.kind === 'ring' ? '#4dd6e0'
        : p.kind === 'connector' ? '#9fb3c8'
        : '#2b5cff';
      const w = p.kind === 'turn' ? 1.5 : Math.max(2, p.widthM * pxPerM * 0.32);
      return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w.toFixed(1)}" stroke-linecap="round" stroke-linejoin="round" opacity="0.92"/>`;
    })
    .join('\n  ');

  const zoneEls = s.plan.turnZones
    .map((z) => {
      const pts = z.corners.map((c) => `${mx(c.x).toFixed(1)},${mz(c.z).toFixed(1)}`).join(' ');
      return `<polygon points="${pts}" fill="rgba(245,181,68,0.18)" stroke="#f5b544" stroke-dasharray="7 5" stroke-width="1.5"/>`;
    })
    .join('\n  ');

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Microsoft YaHei, sans-serif">
  <rect width="${W}" height="${H}" fill="#0e151d"/>
  <text x="${margin}" y="48" fill="#eafff6" font-size="34" font-weight="700">${escapeXml(s.pitch.name)} · 剪草路线图</text>
  <text x="${margin}" y="78" fill="#9fd8bd" font-size="18">幅宽 ${s.plan.mowerWidthM}m / 有效 ${s.plan.effectiveWidthM.toFixed(2)}m / 总里程 ${(s.plan.totalLengthM / 1000).toFixed(2)}km / 掉头 ${s.plan.turnCount} 次</text>
  <rect x="${margin - 10}" y="${90}" width="${mapW + 20}" height="${mapH + 20}" rx="14" fill="#0c1a12" stroke="#2b3543"/>
  <rect x="${mx(-s.pitch.lengthM / 2 - s.pitch.runoffM)}" y="${mz(-s.pitch.widthM / 2 - s.pitch.runoffM)}" width="${worldW * pxPerM}" height="${worldH * pxPerM}" fill="#16351f"/>
  <rect x="${mx(-s.pitch.lengthM / 2)}" y="${mz(-s.pitch.widthM / 2)}" width="${s.pitch.lengthM * pxPerM}" height="${s.pitch.widthM * pxPerM}" fill="#2c7a43"/>
  ${zoneEls}
  ${buildSvgMarkings(s, mx, mz)}
  ${passEls}
  <text x="${margin}" y="${H - 40}" fill="#76849a" font-size="16">草纹演播室 Turf Stripe Studio · 导出时间 ${new Date().toLocaleString('zh-CN')}</text>
</svg>`;
  downloadText(`剪草路线图_${stamp()}.svg`, svg, 'image/svg+xml');
}

function buildSvgMarkings(s: Scheme, mx: (x: number) => number, mz: (z: number) => number): string {
  const geo = buildPitchGeometry(s.pitch);
  return geo.lines
    .map((l) => {
      const d = l.pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${mx(p.x).toFixed(1)},${mz(p.z).toFixed(1)}`).join(' ') + (l.closed ? ' Z' : '');
      return `<path d="${d}" fill="none" stroke="white" stroke-width="${Math.max(1.5, s.pitch.lineWidthM * 14)}" opacity="0.9"/>`;
    })
    .join('\n  ');
}

function escapeXml(str: string): string {
  return str.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c] as string);
}
