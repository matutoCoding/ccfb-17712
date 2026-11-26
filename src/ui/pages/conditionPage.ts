import { h, card, button, sliderRow, numberRow, colorRow } from '../dom';
import type { PageHandle } from '../shell';
import { store } from '../../core/store';
import type { ConditionRecord, Scheme, WearZone } from '../../core/types';
import { uid } from '../../core/math';
import { drawSchemeMap, screenToWorld, type T2 } from '../pitch2d';
import { getAllRecords, saveRecord, deleteRecord } from '../../core/db';

export function renderConditionPage(): PageHandle {
  const s = store.scheme;
  const canvas = h('canvas', { style: 'width:100%;height:min(60vh,560px);cursor:crosshair' }) as HTMLCanvasElement;
  const frame = h('div', { class: 'canvas-frame', style: 'padding:8px;background:#0c1a12' }, canvas);
  let lastT: T2 | null = null;
  let selectedZone: string | null = s.condition.wearZones[0]?.id ?? null;

  const redraw = () => requestAnimationFrame(() => {
    lastT = drawSchemeMap(canvas, store.scheme, { wear: true, paths: false });
  });
  const unsub = store.subscribe(redraw);
  redraw();

  canvas.addEventListener('click', (e) => {
    if (!lastT) return;
    const rect = canvas.getBoundingClientRect();
    const w = screenToWorld(lastT, e.clientX - rect.left, e.clientY - rect.top);
    if (Math.abs(w.x) > s.pitch.lengthM / 2 || Math.abs(w.z) > s.pitch.widthM / 2) return;
    const zone: WearZone = {
      id: uid('wear'), name: `磨损区 ${store.scheme.condition.wearZones.length + 1}`,
      x: +w.x.toFixed(1), z: +w.z.toFixed(1), radiusXM: 6, radiusZM: 4, strength: 0.6, yellowing: 0.5,
    };
    store.mutate((sc) => { sc.condition.wearZones.push(zone); });
    selectedZone = zone.id;
    buildZoneEditor();
  });

  const zoneHost = h('div');
  function buildZoneEditor() {
    zoneHost.replaceChildren();
    const zones = store.scheme.condition.wearZones;
    if (!selectedZone || !zones.some((z) => z.id === selectedZone)) selectedZone = zones[0]?.id ?? null;
    const z = zones.find((zz) => zz.id === selectedZone);
    const chips = h('div', { class: 'toolbar' },
      ...zones.map((zz) => {
        const b = button(zz.name, () => { selectedZone = zz.id; buildZoneEditor(); }, zz.id === selectedZone ? 'primary' : 'small');
        return b;
      }),
      button('+ 在图上点击添加', () => {}, 'small'),
    );
    zoneHost.append(chips);
    if (!z) {
      zoneHost.append(h('div', { class: 'muted small-text' }, '暂无磨损区。在右侧球场上点击即可添加。'));
      return;
    }
    zoneHost.append(
      h('div', { class: 'ctrl-row inline' },
        h('span', { class: 'ctrl-label' }, '名称'),
        h('input', { type: 'text', value: z.name, onChange: (e: Event) => { z.name = (e.target as HTMLInputElement).value; store.commit(); } }),
      ),
      sliderRow({ label: '中心 X', value: z.x, min: -52, max: 52, step: 0.5, unit: 'm', digits: 1,
        onInput: (v) => store.mutate((sc) => { zz(sc, z.id).x = v; }) }),
      sliderRow({ label: '中心 Z', value: z.z, min: -34, max: 34, step: 0.5, unit: 'm', digits: 1,
        onInput: (v) => store.mutate((sc) => { zz(sc, z.id).z = v; }) }),
      sliderRow({ label: '横向半径', value: z.radiusXM, min: 1, max: 20, step: 0.5, unit: 'm', digits: 1,
        onInput: (v) => store.mutate((sc) => { zz(sc, z.id).radiusXM = v; }) }),
      sliderRow({ label: '纵向半径', value: z.radiusZM, min: 1, max: 15, step: 0.5, unit: 'm', digits: 1,
        onInput: (v) => store.mutate((sc) => { zz(sc, z.id).radiusZM = v; }) }),
      sliderRow({ label: '磨损强度', value: z.strength, min: 0, max: 1, step: 0.01, digits: 2,
        onInput: (v) => store.mutate((sc) => { zz(sc, z.id).strength = v; }) }),
      sliderRow({ label: '黄化程度', value: z.yellowing, min: 0, max: 1, step: 0.01, digits: 2,
        hint: '球门区高频踩踏 -> 草稀、偏黄，渲染时颜色向枯黄混合并降低密度。',
        onInput: (v) => store.mutate((sc) => { zz(sc, z.id).yellowing = v; }) }),
      button('删除该磨损区', () => {
        store.mutate((sc) => {
          const i = sc.condition.wearZones.findIndex((w2) => w2.id === z.id);
          if (i >= 0) sc.condition.wearZones.splice(i, 1);
        });
        selectedZone = null;
        buildZoneEditor();
      }, 'danger'),
    );
  }
  buildZoneEditor();
  const unsubZone = store.subscribe(() => { /* 滑块直接改对象，面板无需重建 */ });

  // ---------- 巡检记录 ----------
  const recHost = h('div');
  async function refreshRecords() {
    let recs: ConditionRecord[] = [];
    try { recs = await getAllRecords(); } catch { recs = store.records; }
    store.records = recs;
    const rows = recs.map((r) => h('tr', null,
      h('td', { class: 'mono' }, r.date),
      h('td', null, `${r.heightMm} mm`),
      h('td', null, `${Math.round(r.density * 100)}%`),
      h('td', null, `${r.wearPct}%`),
      h('td', null, `${r.yellowPct}%`),
      h('td', null, r.mowed ? '✓ 已剪' : '—'),
      h('td', { class: 'muted' }, r.note),
      h('td', null,
        h('div', { class: 'toolbar' },
          button('应用', () => {
            store.mutate((sc) => {
              sc.condition.grassHeightMm = r.heightMm;
              sc.condition.density = r.density;
            });
          }, 'small'),
          button('删除', async () => { await deleteRecord(r.id); refreshRecords(); }, 'danger'),
        ),
      ),
    ));
    recHost.replaceChildren(
      h('div', { class: 'table-wrap' },
        h('table', { class: 'data' },
          h('thead', null, h('tr', null,
            ['日期', '草高', '密度', '磨损', '黄化', '修剪', '备注', '操作'].map((x) => h('th', null, x)),
          )),
          h('tbody', null, ...(rows.length ? rows : [h('tr', null, h('td', { colSpan: 8, class: 'muted', style: 'text-align:center;padding:22px' }, '暂无巡检记录，用下方表单添加。'))])),
        ),
      ),
    );
  }
  refreshRecords();

  const form = buildRecordForm(() => refreshRecords());

  const el = h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', null,
        h('h1', { class: 'page-title' }, '草况记录'),
        h('div', { class: 'page-desc' }, '维护当前草高、密度与磨损/黄化区；球门区与中圈拼抢高频区域颜色偏黄、密度下降，会同时影响 2D 地图与 WebGPU 渲染。巡检记录持久化在 IndexedDB。'),
      ),
    ),
    h('div', { class: 'grid cols-2' },
      h('div', { style: 'display:flex;flex-direction:column;gap:16px;min-width:0' },
        card('基础草况',
          sliderRow({ label: '平均草高', value: s.condition.grassHeightMm, min: 12, max: 60, step: 1, unit: 'mm', digits: 0,
            onInput: (v) => store.mutate((sc) => { sc.condition.grassHeightMm = v; }) }),
          sliderRow({ label: '平均密度', value: s.condition.density, min: 0.5, max: 1, step: 0.01, digits: 2,
            onInput: (v) => store.mutate((sc) => { sc.condition.density = v; }) }),
          colorRow({ label: '健康草色', value: rgbHex(s.condition.healthyColor),
            onChange: (hex) => store.mutate((sc) => { sc.condition.healthyColor = hexRgb(hex); }) }),
          colorRow({ label: '枯黄颜色', value: rgbHex(s.condition.wornColor),
            onChange: (hex) => store.mutate((sc) => { sc.condition.wornColor = hexRgb(hex); }) }),
        ),
        card('磨损 / 黄化区', zoneHost),
        card('新增巡检记录', form),
        card('历史记录（IndexedDB）', recHost),
      ),
      h('div', { style: 'min-width:0;position:sticky;top:0' },
        frame,
        h('div', { class: 'legend', style: 'margin-top:10px' },
          h('span', null, h('span', { class: 'swatch-box', style: 'background:rgba(196,170,74,.55);border-color:#c4aa4a' }), '磨损/黄化强度')),
      ),
    ),
  );

  return { el, unmount: () => { unsub(); unsubZone(); } };
}

function zz(sc: Scheme, id: string): WearZone {
  return sc.condition.wearZones.find((w) => w.id === id)!;
}

function rgbHex(c: [number, number, number]): string {
  const f = (v: number) => Math.round(v * 255).toString(16).padStart(2, '0');
  return `#${f(c[0])}${f(c[1])}${f(c[2])}`;
}
function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function buildRecordForm(onSaved: () => void): HTMLElement {
  const nowD = new Date();
  const today = `${nowD.getFullYear()}-${String(nowD.getMonth() + 1).padStart(2, '0')}-${String(nowD.getDate()).padStart(2, '0')}`;
  const dateI = h('input', { type: 'date', value: today }) as HTMLInputElement;
  const hI = h('input', { type: 'number', value: '28', min: 10, max: 80 }) as HTMLInputElement;
  const dI = h('input', { type: 'number', value: '0.94', min: 0.4, max: 1, step: 0.01 }) as HTMLInputElement;
  const wI = h('input', { type: 'number', value: '12', min: 0, max: 100 }) as HTMLInputElement;
  const yI = h('input', { type: 'number', value: '8', min: 0, max: 100 }) as HTMLInputElement;
  const mowI = h('input', { type: 'checkbox', checked: true }) as HTMLInputElement;
  const noteI = h('input', { type: 'text', placeholder: '例如：北门前禁区补草、压实' }) as HTMLInputElement;

  const field = (label: string, input: HTMLElement) => h('label', { class: 'field' }, h('span', null, label), input);

  return h('div', { style: 'display:flex;flex-direction:column;gap:10px' },
    h('div', { class: 'record-form' },
      field('日期', dateI), field('草高 mm', hI), field('密度 0-1', dI), field('磨损 %', wI),
      field('黄化 %', yI), field('备注', noteI),
      h('div', { class: 'field' }, h('span', null, '今日已剪'), mowI),
      h('div', null, button('保存记录', async () => {
        const rec: ConditionRecord = {
          id: uid('rec'), pitchId: store.scheme.pitch.id, date: dateI.value || today,
          heightMm: Number(hI.value) || 28, density: Number(dI.value) || 0.9,
          wearPct: Number(wI.value) || 0, yellowPct: Number(yI.value) || 0,
          moisture: 0.5, mowed: mowI.checked, note: noteI.value, createdAt: Date.now(),
        };
        await saveRecord(rec);
        onSaved();
      }, 'primary')),
    ),
  );
}
