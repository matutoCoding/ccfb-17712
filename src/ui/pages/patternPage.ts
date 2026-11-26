import { h, card, button, sliderRow, toggleRow } from '../dom';
import type { PageHandle } from '../shell';
import { store } from '../../core/store';
import type { PatternType } from '../../core/types';
import { createDefaultCustomField } from '../../core/patterns';
import { drawPatternThumb, drawSchemeMap } from '../pitch2d';

const TYPES: Array<{ key: PatternType; label: string }> = [
  { key: 'straight', label: '直条' },
  { key: 'checker', label: '方格' },
  { key: 'diagonal', label: '斜格' },
  { key: 'circles', label: '同心圆' },
  { key: 'custom', label: '自己画' },
];

export function renderPatternPage(): PageHandle {
  const s = store.scheme;
  const preview = h('canvas', { style: 'width:100%;height:min(62vh,560px)' }) as HTMLCanvasElement;
  const previewFrame = h('div', { class: 'canvas-frame', style: 'padding:8px;background:#0c1a12' }, preview);

  const thumbs: HTMLCanvasElement[] = [];
  const typeGrid = h('div', { class: 'pattern-types' },
    ...TYPES.map((t) => {
      const cv = h('canvas') as HTMLCanvasElement;
      thumbs.push(cv);
      const wrap = h('div', { class: 'pattern-type' + (s.pattern.type === t.key ? ' active' : '') },
        cv, h('div', { class: 'pt-label' }, t.label),
      );
      wrap.addEventListener('click', () => {
        store.mutate((sc) => {
          sc.pattern.type = t.key;
          if (t.key === 'custom' && !sc.pattern.custom) sc.pattern.custom = createDefaultCustomField();
        });
        document.querySelectorAll('.pattern-type').forEach((el) => el.classList.remove('active'));
        wrap.classList.add('active');
        buildParams();
        buildCustomEditor();
      });
      return wrap;
    }),
  );

  // 参数区容器（随类型重建）
  const paramHost = h('div', { style: 'display:flex;flex-direction:column;gap:12px' });
  const customHost = h('div', null);

  function buildParams() {
    paramHost.replaceChildren();
    const p = store.scheme.pattern;
    paramHost.append(
      sliderRow({ label: '条带宽度', value: p.stripeWidthM, min: 1.2, max: 12, step: 0.1, unit: 'm', digits: 1,
        hint: '通常等于割草机有效幅宽；一趟一条，相邻行程方向相反。',
        onInput: (v) => store.mutate((sc) => { sc.pattern.stripeWidthM = v; }) }),
    );
    if (p.type === 'straight' || p.type === 'diagonal') {
      paramHost.append(sliderRow({ label: p.type === 'diagonal' ? '斜格角度' : '走向角度', value: p.angleDeg, min: -90, max: 90, step: 1, unit: '°', digits: 0,
        hint: '90° = 沿球场宽度作业，主机位画面中呈经典竖条；0° = 沿长度方向。角度直接影响各机位对比度。',
        onInput: (v) => store.mutate((sc) => { sc.pattern.angleDeg = v; }) }));
    }
    if (p.type === 'checker') {
      paramHost.append(sliderRow({ label: '方格边长', value: p.checkerSizeM, min: 4, max: 24, step: 0.2, unit: 'm', digits: 1,
        onInput: (v) => store.mutate((sc) => { sc.pattern.checkerSizeM = v; }) }));
    }
    if (p.type === 'circles') {
      paramHost.append(
        sliderRow({ label: '圆心 X', value: p.centerX, min: -40, max: 40, step: 0.5, unit: 'm', digits: 1,
          onInput: (v) => store.mutate((sc) => { sc.pattern.centerX = v; }) }),
        sliderRow({ label: '圆心 Z', value: p.centerZ, min: -25, max: 25, step: 0.5, unit: 'm', digits: 1,
          onInput: (v) => store.mutate((sc) => { sc.pattern.centerZ = v; }) }),
      );
    }
    paramHost.append(
      sliderRow({ label: '草叶倒伏角', value: p.leanAngleDeg, min: 15, max: 85, step: 1, unit: '°', digits: 0,
        hint: '相对竖直方向。越大草伏得越倒，顺/逆反光差越强。',
        onInput: (v) => store.mutate((sc) => { sc.pattern.leanAngleDeg = v; }) }),
      sliderRow({ label: '纵向粗糙度', value: p.roughnessAlong, min: 0.05, max: 0.8, step: 0.01, digits: 2,
        hint: '沿叶片方向（各向异性高光拉长轴）。',
        onInput: (v) => store.mutate((sc) => { sc.pattern.roughnessAlong = v; }) }),
      sliderRow({ label: '横向粗糙度', value: p.roughnessAcross, min: 0.1, max: 1, step: 0.01, digits: 2,
        onInput: (v) => store.mutate((sc) => { sc.pattern.roughnessAcross = v; }) }),
      toggleRow({ label: '全局反向', checked: p.reverse,
        hint: '把整块场地的倒伏方向取反 —— 同机位亮暗条纹严格互换，对比度数值变号。',
        onChange: (v) => store.mutate((sc) => { sc.pattern.reverse = v; }) }),
    );
  }

  // ---------- 自画编辑器 ----------
  let brushRadius = 5;
  const editCanvas = h('canvas', { class: 'brush-canvas', style: 'width:100%;aspect-ratio:105/68;background:#173d28;border:1px solid var(--line);border-radius:10px;touch-action:none' }) as HTMLCanvasElement;

  function drawEditor() {
    const cf = store.scheme.pattern.custom;
    if (!cf) return;
    const rect = editCanvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    editCanvas.width = Math.max(100, rect.width * dpr);
    editCanvas.height = editCanvas.width * (cf.rows / cf.cols);
    const ctx = editCanvas.getContext('2d')!;
    const cw = editCanvas.width;
    const ch = editCanvas.height;
    const cwCell = cw / cf.cols;
    const chCell = ch / cf.rows;
    for (let j = 0; j < cf.rows; j++) {
      for (let i = 0; i < cf.cols; i++) {
        const k = (j * cf.cols + i) * 2;
        const dx = cf.vectors[k];
        const dz = cf.vectors[k + 1];
        const ang = Math.atan2(dz, dx);
        const light = 30 + ((Math.cos(ang) * 0.5 + 0.5) * 22);
        ctx.fillStyle = `hsl(140,42%,${light}%)`;
        ctx.fillRect(i * cwCell, j * chCell, cwCell + 1, chCell + 1);
      }
    }
    // 箭头（稀疏）
    ctx.strokeStyle = 'rgba(255,255,255,.75)';
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.lineWidth = Math.max(1, dpr);
    const step = 6;
    for (let j = step / 2; j < cf.rows; j += step) {
      for (let i = step / 2; i < cf.cols; i += step) {
        const k = (Math.floor(j) * cf.cols + Math.floor(i)) * 2;
        const dx = cf.vectors[k];
        const dz = cf.vectors[k + 1];
        const cx = i * cwCell;
        const cy = j * chCell;
        const len = cwCell * 2.1;
        const ex = cx + dx * len;
        const ey = cy + dz * len;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(ex, ey);
        ctx.stroke();
        const a = Math.atan2(dz, dx);
        ctx.beginPath();
        ctx.moveTo(ex, ey);
        ctx.lineTo(ex - Math.cos(a - 0.5) * 5 * dpr, ey - Math.sin(a - 0.5) * 5 * dpr);
        ctx.lineTo(ex - Math.cos(a + 0.5) * 5 * dpr, ey - Math.sin(a + 0.5) * 5 * dpr);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  function stampAt(clientX: number, clientY: number, dx: number, dz: number) {
    const cf = store.scheme.pattern.custom;
    if (!cf) return;
    const rect = editCanvas.getBoundingClientRect();
    const gx = ((clientX - rect.left) / rect.width) * cf.cols;
    const gy = ((clientY - rect.top) / rect.height) * cf.rows;
    const r = brushRadius;
    for (let j = Math.max(0, Math.floor(gy - r)); j <= Math.min(cf.rows - 1, gy + r); j++) {
      for (let i = Math.max(0, Math.floor(gx - r)); i <= Math.min(cf.cols - 1, gx + r); i++) {
        const dd = Math.hypot(i - gx, j - gy);
        if (dd > r) continue;
        const fall = 1 - dd / r;
        const k = (j * cf.cols + i) * 2;
        // 与原方向按强度混合后归一化
        const mix = 0.35 + 0.65 * fall;
        let nx = cf.vectors[k] * (1 - mix) + dx * mix;
        let nz = cf.vectors[k + 1] * (1 - mix) + dz * mix;
        const l = Math.hypot(nx, nz) || 1;
        cf.vectors[k] = nx / l;
        cf.vectors[k + 1] = nz / l;
      }
    }
    drawEditor();
    schedulePreview();
  }

  let painting = false;
  let last: { x: number; y: number; t: number } | null = null;
  editCanvas.addEventListener('pointerdown', (e) => {
    painting = true;
    editCanvas.setPointerCapture(e.pointerId);
    last = { x: e.clientX, y: e.clientY, t: performance.now() };
  });
  editCanvas.addEventListener('pointermove', (e) => {
    if (!painting || !last) return;
    const dxPx = e.clientX - last.x;
    const dyPx = e.clientY - last.y;
    const dist = Math.hypot(dxPx, dyPx);
    if (dist > 3) {
      const l = dist || 1;
      stampAt(e.clientX, e.clientY, dxPx / l, dyPx / l);
      last = { x: e.clientX, y: e.clientY, t: performance.now() };
    } else {
      stampAt(e.clientX, e.clientY, 1, 0);
    }
  });
  window.addEventListener('pointerup', () => {
    if (painting) {
      painting = false;
      store.commit('custom-paint'); // 持久化 + 触发预览重绘
    }
  });

  function buildCustomEditor() {
    customHost.replaceChildren();
    if (store.scheme.pattern.type !== 'custom') return;
    if (!store.scheme.pattern.custom) store.scheme.pattern.custom = createDefaultCustomField();
    customHost.append(
      card('自画倒伏方向',
        h('div', { class: 'note-box' }, '在下方草地图上按住鼠标/手指沿割草机行进方向拖画：笔画方向即草尖倒伏方向，相邻笔触可以反向。箭头是方向场采样。'),
        editCanvas,
        sliderRow({ label: '笔刷半径', value: brushRadius, min: 2, max: 16, step: 1, unit: '格', digits: 0,
          onInput: (v) => { brushRadius = v; } }),
        h('div', { class: 'toolbar' },
          button('重置为直条底纹', () => {
            store.mutate((sc) => { sc.pattern.custom = createDefaultCustomField(96, 64, sc.pattern.angleDeg); });
            drawEditor();
          }, 'small'),
          button('全部反向', () => {
            store.mutate((sc) => {
              const cf = sc.pattern.custom!;
              for (let i = 0; i < cf.vectors.length; i++) cf.vectors[i] *= -1;
            });
            drawEditor();
          }, 'small'),
        ),
      ),
    );
    requestAnimationFrame(drawEditor);
  }

  let previewTimer: ReturnType<typeof setTimeout> | null = null;
  function schedulePreview() {
    if (previewTimer) clearTimeout(previewTimer);
    previewTimer = setTimeout(() => drawSchemeMap(preview, store.scheme, { wear: false }), 60);
  }

  const unsub = store.subscribe(() => {
    // 只重绘预览；参数面板由本页控件自身维护，避免拖动时重建 DOM 打断手势
    schedulePreview();
  });

  requestAnimationFrame(() => {
    thumbs.forEach((cv) => drawPatternThumb(cv, TYPES[thumbs.indexOf(cv)].key, false));
    drawSchemeMap(preview, s, { wear: false });
    buildParams();
    buildCustomEditor();
  });

  const el = h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', null,
        h('h1', { class: 'page-title' }, '剪草图案'),
        h('div', { class: 'page-desc' }, '直条、方格、斜格、同心圆或自由绘制。图案方向场是唯一数据源：2D 预览、路径规划与 WebGPU 各向异性 BRDF 都从它采样。'),
      ),
      button('去转播视角看 BRDF 效果 →', () => { location.hash = '#/camera'; }, 'primary'),
    ),
    h('div', { class: 'grid cols-2' },
      h('div', { style: 'display:flex;flex-direction:column;gap:16px;min-width:0' },
        card('图案类型', typeGrid),
        card('图案与光照参数', paramHost),
        customHost,
      ),
      h('div', { style: 'min-width:0;position:sticky;top:0' },
        card('图案平面预览（风格化）', previewFrame,
          h('div', { class: 'note-box' }, '这是平面示意图；真实亮暗互换、各向异性高光与机位差异请在「转播视角」页用 WebGPU 查看。')),
      ),
    ),
  );

  return {
    el,
    unmount: () => unsub(),
  };
}
