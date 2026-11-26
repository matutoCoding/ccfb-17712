import { h, card, button, sliderRow, numberRow, selectRow, toggleRow, badge, toast } from '../dom';
import type { PageHandle } from '../shell';
import { store } from '../../core/store';
import { planPath } from '../../core/pathplan';
import { drawSchemeMap } from '../pitch2d';
import { exportRoutePNG, exportRouteSVG } from '../../core/exportRoute';

export function replan() {
  const s = store.scheme;
  const plan = planPath(s.pathConfig, s.pattern, s.pitch.lengthM, s.pitch.widthM);
  store.mutate((sc) => { sc.plan = plan; });
  return plan;
}

export function renderPathPage(): PageHandle {
  if (!store.scheme.plan) replan();

  const canvas = h('canvas', { style: 'width:100%;height:min(66vh,680px)' }) as HTMLCanvasElement;
  const frame = h('div', { class: 'canvas-frame', style: 'padding:8px;background:#0c1a12' }, canvas);

  const redraw = () => requestAnimationFrame(() => {
    drawSchemeMap(canvas, store.scheme, { wear: false, paths: true, arrows: true, zones: true });
  });
  const unsub = store.subscribe(redraw);
  const onResize = () => redraw();
  window.addEventListener('resize', onResize);
  redraw();

  const s = store.scheme;
  const statsHost = h('div');
  const warnHost = h('div');
  const tableHost = h('div');

  function refreshMeta() {
    const plan = store.scheme.plan;
    if (!plan) return;
    statsHost.replaceChildren(
      h('div', { class: 'stat-grid' },
        stat('有效幅宽', plan.effectiveWidthM.toFixed(2), 'm', 'accent'),
        stat('行程段数', String(plan.passes.length), '段'),
        stat('总里程', (plan.totalLengthM / 1000).toFixed(2), 'km', 'accent'),
        stat('预计工时', Math.round(plan.mowingMinutes), 'min'),
        stat('掉头次数', String(plan.turnCount), '次', 'amber'),
        stat('掉头区', String(plan.turnZones.length), '处'),
      ),
    );
    warnHost.replaceChildren(
      ...plan.warnings.map((w) => h('div', { class: 'note-box warn', style: 'margin-top:10px' }, '⚠ ' + w)),
    );
    const rows = plan.passes
      .filter((p) => p.kind === 'stripe-a' || p.kind === 'stripe-b' || p.kind === 'ring')
      .map((p, i) => h('tr', null,
        h('td', { class: 'mono' }, String(i + 1).padStart(2, '0')),
        h('td', null, kindLabel(p.kind)),
        h('td', { class: 'mono' }, `${p.dirX >= 0 ? '+' : ''}${p.dirX.toFixed(2)}, ${p.dirZ >= 0 ? '+' : ''}${p.dirZ.toFixed(2)}`),
        h('td', { class: 'mono' }, p.lengthM.toFixed(1)),
        h('td', null, p.dirX >= 0.5 ? '→ +X' : p.dirX <= -0.5 ? '← -X' : p.dirZ >= 0.5 ? '↓ +Z' : '↑ -Z'),
      ));
    tableHost.replaceChildren(
      h('div', { class: 'table-wrap', style: 'max-height:300px;overflow-y:auto' },
        h('table', { class: 'data' },
          h('thead', null, h('tr', null,
            h('th', null, '#'), h('th', null, '类型'), h('th', null, '方向向量'), h('th', null, '长度 m'), h('th', null, '朝向'),
          )),
          h('tbody', null, ...rows),
        ),
      ),
    );
  }
  refreshMeta();
  const unsub2 = store.subscribe(refreshMeta);

  const cfg = s.pathConfig;
  const el = h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', null,
        h('h1', { class: 'page-title' }, '剪草路径规划'),
        h('div', { class: 'page-desc' }, '按割草机幅宽自动排布往返行程，相邻行程方向严格相反 —— 行进方向决定草叶倒伏方向；两端 U 形/钥匙孔掉头弧与掉头区单独处理，外围 headland 环道供机组转弯。'),
      ),
      h('div', { class: 'toolbar' },
        button('重新规划', () => { replan(); redraw(); }, 'primary'),
        button('导出 PNG 路线图', () => { if (store.scheme.plan) exportRoutePNG(store.scheme); }),
        button('导出 SVG', () => { if (store.scheme.plan) exportRouteSVG(store.scheme); }),
      ),
    ),
    h('div', { class: 'grid cols-2' },
      h('div', { style: 'display:flex;flex-direction:column;gap:16px;min-width:0' },
        card('机组与幅宽',
          sliderRow({ label: '割幅', value: cfg.mowerWidthM, min: 0.8, max: 5, step: 0.1, unit: 'm', digits: 1,
            onInput: (v) => store.mutate((sc) => { sc.pathConfig.mowerWidthM = v; }) }),
          sliderRow({ label: '重叠率', value: cfg.overlapPct, min: 0, max: 30, step: 1, unit: '%', digits: 0,
            onInput: (v) => store.mutate((sc) => { sc.pathConfig.overlapPct = v; }) }),
          h('div', { class: 'toolbar' },
            badge(`有效幅宽 ${(cfg.mowerWidthM * (1 - cfg.overlapPct / 100)).toFixed(2)} m`, 'info'),
            button('把图案条宽同步为有效幅宽', () => {
              const eff = +(cfg.mowerWidthM * (1 - cfg.overlapPct / 100)).toFixed(2);
              store.mutate((sc) => { sc.pattern.stripeWidthM = eff; });
              replan();
            }, 'small'),
          ),
          numberRow({ label: '作业速度', value: cfg.mowSpeedKmh, min: 2, max: 25, step: 0.5, unit: 'km/h',
            onInput: (v) => store.mutate((sc) => { sc.pathConfig.mowSpeedKmh = v; }) }),
        ),
        card('掉头与环道',
          sliderRow({ label: 'headland 环数', value: cfg.headlandPasses, min: 0, max: 5, step: 1, unit: '圈', digits: 0,
            hint: '外围矩形环道数量，环道总宽 = 环数 × 有效幅宽。',
            onInput: (v) => store.mutate((sc) => { sc.pathConfig.headlandPasses = v; }) }),
          sliderRow({ label: '转弯半径', value: cfg.turnRadiusM, min: 0, max: 4, step: 0.1, unit: 'm', digits: 1,
            onInput: (v) => store.mutate((sc) => { sc.pathConfig.turnRadiusM = v; }) }),
          selectRow({ label: '掉头方式', value: cfg.turnStyle,
            options: [{ value: 'u', label: 'U 形弧' }, { value: 'keyhole', label: '钥匙孔/梨形（大半径机组）' }],
            onChange: (v) => store.mutate((sc) => { sc.pathConfig.turnStyle = v; }) }),
          toggleRow({ label: '角度跟随图案', checked: cfg.followPatternAngle,
            onChange: (v) => store.mutate((sc) => { sc.pathConfig.followPatternAngle = v; }) }),
          cfg.followPatternAngle
            ? h('div', { class: 'ctrl-hint', style: 'grid-column:auto' }, `当前跟随图案角度：${s.pattern.angleDeg}°（斜格自动 +45°）`)
            : sliderRow({ label: '路径角度', value: cfg.angleDeg, min: -90, max: 90, step: 1, unit: '°', digits: 0,
                onInput: (v) => store.mutate((sc) => { sc.pathConfig.angleDeg = v; }) }),
          button('应用参数并重新规划', () => { replan(); refreshMeta(); toast('路径已重新规划', 'ok'); }, 'primary'),
        ),
        card('规划统计', statsHost, warnHost),
        card('行程清单', tableHost),
      ),
      h('div', { style: 'min-width:0;position:sticky;top:0;display:flex;flex-direction:column;gap:10px' },
        frame,
        h('div', { class: 'legend' },
          h('span', null, h('i', { style: 'background:#eaf2ff' }), '往返行程'),
          h('span', null, h('i', { style: 'background:#ff9f43' }), 'headland 环道'),
          h('span', null, h('i', { style: 'background:#ff6b6b' }), '掉头弧'),
          h('span', null, h('span', { class: 'swatch-box', style: 'background:rgba(245,181,68,.25);border-color:#f5b544' }), '掉头区'),
        ),
      ),
    ),
  );

  // 参数变化后自动重规划（仅当规划输入签名变化，避免自我触发循环）
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastSig = planSig();
  const autoUnsub = store.subscribe(() => {
    const sig = planSig();
    if (sig === lastSig) return;
    lastSig = sig;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { replan(); }, 220);
  });

  return {
    el,
    unmount: () => { unsub(); unsub2(); autoUnsub(); window.removeEventListener('resize', onResize); },
  };
}

function stat(k: string, v: string | number, u: string, cls = '') {
  return h('div', { class: 'stat' },
    h('div', { class: 'k' }, k),
    h('div', { class: `v ${cls}` }, String(v), u ? h('span', { class: 'u' }, u) : null),
  );
}

function kindLabel(k: string): string {
  return ({ 'stripe-a': '行程 A', 'stripe-b': '行程 B', headland: '环道', turn: '掉头', ring: '环行', connector: '连接' } as Record<string, string>)[k] ?? k;
}

function planSig(): string {
  const s = store.scheme;
  return JSON.stringify({
    pc: s.pathConfig,
    t: s.pattern.type,
    a: s.pattern.angleDeg,
    c: [s.pattern.centerX, s.pattern.centerZ],
    L: s.pitch.lengthM,
    W: s.pitch.widthM,
  });
}
