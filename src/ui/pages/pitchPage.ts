import { h, card, button, numberRow, selectRow } from '../dom';
import type { PageHandle } from '../shell';
import { store } from '../../core/store';
import { PITCH_PRESETS } from '../../core/defaults';
import { drawSchemeMap } from '../pitch2d';

export function renderPitchPage(): PageHandle {
  const s = store.scheme;
  const canvas = h('canvas', { style: 'width:100%;height:min(68vh,640px)' }) as HTMLCanvasElement;
  const frame = h('div', { class: 'canvas-frame', style: 'padding:8px;background:#0c1a12' }, canvas);

  const redraw = () => requestAnimationFrame(() => drawSchemeMap(canvas, s, { wear: false, paths: false }));
  const unsub = store.subscribe(redraw);
  requestAnimationFrame(redraw);

  const presetSelect = selectRow({
    label: '尺寸预设',
    value: 'custom',
    options: [
      ...PITCH_PRESETS.map((p) => ({ value: p.name, label: `${p.name}（${p.lengthM}×${p.widthM}）` })),
      { value: 'custom', label: '自定义' },
    ],
    onChange: (name) => {
      const p = PITCH_PRESETS.find((x) => x.name === name);
      if (p) store.mutate((sc) => { sc.pitch.lengthM = p.lengthM; sc.pitch.widthM = p.widthM; });
    },
  });

  const info = h('div', { class: 'stat-grid' },
    stat('场地面积', (s.pitch.lengthM * s.pitch.widthM).toLocaleString(), 'm²'),
    stat('含缓冲区', ((s.pitch.lengthM + s.pitch.runoffM * 2) * (s.pitch.widthM + s.pitch.runoffM * 2)).toFixed(0), 'm²'),
    stat('标线总长', estimateLineLength(s).toFixed(0), 'm'),
  );

  const el = h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', null,
        h('h1', { class: 'page-title' }, '球场档案'),
        h('div', { class: 'page-desc' }, '按标准尺寸建场：外边线、中线、中圈、大小禁区、点球点、禁区弧、角球弧与球门。所有页面与 WebGPU 场景共用同一份尺寸数据。'),
      ),
    ),
    h('div', { class: 'grid cols-2' },
      h('div', { style: 'display:flex;flex-direction:column;gap:16px;min-width:0' },
        card('场地参数',
          h('div', { class: 'ctrl-row inline' },
            h('span', { class: 'ctrl-label' }, '档案名称'),
            h('input', { type: 'text', value: s.pitch.name, onChange: (e: Event) => store.mutate((sc) => { sc.pitch.name = (e.target as HTMLInputElement).value; }) }),
          ),
          presetSelect,
          numberRow({ label: '长度 L', value: s.pitch.lengthM, min: 20, max: 130, step: 0.5, unit: 'm', onInput: (v) => store.mutate((sc) => { sc.pitch.lengthM = v; }) }),
          numberRow({ label: '宽度 W', value: s.pitch.widthM, min: 15, max: 100, step: 0.5, unit: 'm', onInput: (v) => store.mutate((sc) => { sc.pitch.widthM = v; }) }),
          numberRow({ label: '缓冲区', value: s.pitch.runoffM, min: 0, max: 12, step: 0.5, unit: 'm', onInput: (v) => store.mutate((sc) => { sc.pitch.runoffM = v; }) }),
          numberRow({ label: '线宽', value: s.pitch.lineWidthM, min: 0.05, max: 0.3, step: 0.01, unit: 'm', onInput: (v) => store.mutate((sc) => { sc.pitch.lineWidthM = v; }) }),
          h('div', { class: 'note-box' }, '标准 11 人制：105×68m；禁区 40.32×16.5m，小禁区 18.32×5.5m，点球距门线 11m，中圈/禁区弧半径 9.15m。'),
        ),
        card('地理与太阳',
          numberRow({ label: '纬度', value: s.pitch.latitudeDeg, min: -60, max: 70, step: 0.01, unit: '°', onInput: (v) => store.mutate((sc) => { sc.pitch.latitudeDeg = v; }) }),
          numberRow({ label: '经度', value: s.pitch.longitudeDeg, min: -180, max: 180, step: 0.01, unit: '°', onInput: (v) => store.mutate((sc) => { sc.pitch.longitudeDeg = v; }) }),
          numberRow({ label: '时区', value: s.pitch.timezoneOffsetH, min: -12, max: 14, step: 1, unit: 'h', onInput: (v) => store.mutate((sc) => { sc.pitch.timezoneOffsetH = v; }) }),
          h('div', { class: 'ctrl-hint', style: 'grid-column:auto' }, '经纬度与时区用于按日期时刻计算太阳方位（转播视角页）。'),
        ),
        card('数据', info,
          h('div', { class: 'toolbar' },
            button('恢复测试球场', () => {
              store.mutate((sc) => { Object.assign(sc.pitch, createTestPitchShallow()); });
            }),
          ),
        ),
      ),
      h('div', { style: 'min-width:0' }, frame,
        h('div', { class: 'legend', style: 'margin-top:10px' },
          h('span', null, h('i', { style: 'background:#fff' }), '标线'),
          h('span', null, h('i', { style: 'background:#2c7a43' }), '草坪'),
          h('span', null, h('i', { style: 'background:#16351f' }), '缓冲区'),
        ),
      ),
    ),
  );

  return {
    el,
    unmount: () => { unsub(); },
  };
}

function stat(k: string, v: string, u: string) {
  return h('div', { class: 'stat' },
    h('div', { class: 'k' }, k),
    h('div', { class: 'v' }, v, h('span', { class: 'u' }, u)),
  );
}

function estimateLineLength(s: typeof store.scheme): number {
  // 粗略：周长*2 + 禁区小禁区中圈
  const p = p0(s);
  const perimeter = 2 * (p.lengthM + p.widthM);
  return perimeter * 1.6 + 2 * 40 + 2 * 18 + 2 * Math.PI * 9.15;
}
function p0(s: typeof store.scheme) { return s.pitch; }

function createTestPitchShallow() {
  // 避免循环依赖，直接给标准值
  return {
    name: '云洲体育场 · 主场地',
    lengthM: 105, widthM: 68, runoffM: 4, lineWidthM: 0.12,
    latitudeDeg: 31.23, longitudeDeg: 121.47, timezoneOffsetH: 8,
  };
}
