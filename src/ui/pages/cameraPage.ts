import { h, card, button, sliderRow, selectRow, toggleRow, badge } from '../dom';
import type { PageHandle } from '../shell';
import { store } from '../../core/store';
import type { CameraSpec, ContrastReport } from '../../core/types';
import { PreviewRenderer, type RenderStats } from '../../render/PreviewRenderer';
import { evaluateAllCameras, probeFlip, type FlipProbe } from '../../core/contrast';
import { buildLightRig } from '../../core/sun';

export function renderCameraPage(): PageHandle {
  const s = store.scheme;
  const canvas = h('canvas', { class: 'webgpu' }) as HTMLCanvasElement;
  const stage = h('div', { class: 'cam-stage' }, canvas);

  // ---------- HUD ----------
  const fpsPill = h('div', { class: 'hud-pill' }, 'FPS —');
  const resPill = h('div', { class: 'hud-pill' }, '');
  const instPill = h('div', { class: 'hud-pill' }, '');
  const hud = h('div', { class: 'stage-hud' }, fpsPill, resPill, instPill);
  stage.append(hud);

  const switcher = h('div', { class: 'cam-switcher' });
  function buildChips() {
    switcher.replaceChildren();
    for (const cam of store.scheme.cameras) {
      const chip = h('button', { class: 'cam-chip' + (cam.id === store.scheme.activeCameraId ? ' active' : ''), type: 'button' }, cam.name) as HTMLButtonElement;
      chip.title = cam.description ?? '';
      chip.addEventListener('click', () => {
        store.mutate((sc) => { sc.activeCameraId = cam.id; });
        renderer?.setCamera(cam);
        buildChips();
        updateProbe();
      });
      switcher.append(chip);
    }
  }
  stage.append(switcher);

  const reverseBtn = button(s.pattern.reverse ? '↩ 已反向（点此恢复）' : '⇄ 全局反向修剪', () => {
    store.mutate((sc) => { sc.pattern.reverse = !sc.pattern.reverse; });
    reverseBtn.textContent = store.scheme.pattern.reverse ? '↩ 已反向（点此恢复）' : '⇄ 全局反向修剪';
    updateProbe();
    updateContrast();
  }, 'primary');
  const compareLabels = h('div', { class: 'compare-labels hidden' },
    h('span', { class: 'cmp-left' }, '顺剪 +d'),
    h('span', { class: 'cmp-right' }, '逆剪 −d'),
  );
  stage.append(compareLabels);

  const compareBtn = button('◧ 顺/逆同屏对照', () => {
    if (!renderer) return;
    renderer.compareAB = !renderer.compareAB;
    compareBtn.classList.toggle('primary', renderer.compareAB);
    compareLabels.classList.toggle('hidden', !renderer.compareAB);
  });
  const toolbar = h('div', { class: 'stage-toolbar' },
    reverseBtn,
    compareBtn,
    button('复位机位', () => { const c = activeCam(); if (c) renderer?.setCamera(c); }),
  );
  stage.append(toolbar);

  // ---------- Fallback ----------
  const fallback = h('div', { class: 'webgpu-fallback hidden' });
  stage.append(fallback);

  let renderer: PreviewRenderer | null = null;
  let cancelled = false;
  let stats: RenderStats | null = null;

  PreviewRenderer.create(canvas).then((r) => {
    if (cancelled) { r.dispose(); return; }
    renderer = r;
    r.setScheme(store.scheme);
    const cam = activeCam();
    if (cam) r.setCamera(cam);
    r.onStats = (st) => {
      stats = st;
      const cls = st.fps >= 45 ? 'fps-good' : st.fps >= 30 ? 'fps-mid' : 'fps-bad';
      fpsPill.innerHTML = `<b class="${cls}">${st.fps}</b> FPS · ${st.frameMs}ms`;
      resPill.textContent = `渲染分辨率 ×${st.resolutionScale} · ${(st.pixelCount / 1e6).toFixed(2)}MP`;
      instPill.textContent = `${st.instances.toLocaleString()} 草叶实例 · ${st.backend}`;
    };
    r.start();
  }).catch((err: Error) => {
    fallback.classList.remove('hidden');
    fallback.replaceChildren(
      h('h3', null, 'WebGPU 实时渲染不可用'),
      h('p', { style: 'max-width:560px' }, err.message),
      h('p', { class: 'small-text muted' }, '可使用最新版 Chrome / Edge（113+），确认 chrome://flags 中 WebGPU 已启用且硬件加速开启。下方 BRDF 对比度量化与顺/逆验证仍可完整使用。'),
    );
    canvas.classList.add('hidden');
  });

  function activeCam(): CameraSpec | undefined {
    return store.scheme.cameras.find((c) => c.id === store.scheme.activeCameraId) ?? store.scheme.cameras[0];
  }

  // ---------- 顺逆探针 ----------
  const probeHost = h('div');
  function updateProbe() {
    const cam = activeCam();
    if (!cam) return;
    const p: FlipProbe = probeFlip(store.scheme, cam, 6, 4);
    const maxL = Math.max(p.lumAlong, p.lumAgainst, 0.001);
    const actualPct = (p.lumActual / maxL) * 100;
    probeHost.replaceChildren(
      h('div', { class: 'flip-probe' },
        h('div', { class: 'toolbar' },
          h('strong', null, `同一点 · ${cam.name}`),
          h('span', { class: 'spacer' }),
          badge(`亮/暗 ${p.ratio.toFixed(2)}×`, p.ratio > 1.25 ? 'good' : p.ratio > 1.08 ? 'warn' : 'bad'),
        ),
        h('div', { class: 'small-text muted', style: 'margin:6px 0 2px' },
          p.alongBrighter ? '顺茬（+轴）更亮、逆茬更暗' : '逆茬更亮、顺茬更暗',
          '；点「全局反向」可看到两条数值严格交换。'),
        h('div', { class: 'flip-bars' },
          barRow('顺剪 d', p.lumAlong / maxL * 100, 'along', p.lumAlong.toFixed(3)),
          barRow('逆剪 −d', p.lumAgainst / maxL * 100, 'against', p.lumAgainst.toFixed(3)),
        ),
        h('div', { class: 'small-text' },
          `当前方案该点实际亮度 `,
          h('b', { class: store.scheme.pattern.reverse ? 'amber' : 'accent' }, p.lumActual.toFixed(3)),
          `（${store.scheme.pattern.reverse ? '全局已反向' : '未反向'}）`,
        ),
        h('div', { class: 'flip-track', style: 'height:4px;margin-top:6px' },
          h('div', { style: `height:100%;width:${actualPct}%;background:var(--blue);border-radius:4px` }),
        ),
      ),
    );
  }

  // ---------- 对比度表 ----------
  const contrastHost = h('div');
  function updateContrast() {
    const reports: ContrastReport[] = evaluateAllCameras(store.scheme);
    contrastHost.replaceChildren(
      ...reports.map((r) => {
        const pct = r.michelson * 100;
        const tone = r.rating === 'excellent' ? 'good' : r.rating === 'good' ? 'good' : r.rating === 'fair' ? 'warn' : 'bad';
        const label = { excellent: '强烈', good: '清晰', fair: '偏弱', weak: '出不来' }[r.rating];
        const active = r.cameraId === store.scheme.activeCameraId;
        return h('div', { class: 'contrast-row', style: active ? 'background:var(--accent-dim);border-radius:10px;padding-left:10px;padding-right:10px' : '' },
          h('div', null,
            h('div', { style: 'font-weight:650' }, r.cameraName),
            h('div', { class: 'small-text muted' }, r.note),
          ),
          h('div', { style: 'text-align:right' },
            h('div', null,
              h('span', { class: 'contrast-num' }, `${pct.toFixed(1)}%`),
              ' ',
              badge(label, tone),
            ),
            h('div', { class: 'small-text mono muted', style: 'margin-top:3px' },
              `signed ${r.signedContrast >= 0 ? '+' : ''}${r.signedContrast.toFixed(3)} · ${r.ratio.toFixed(2)}:1`),
          ),
          h('div', { class: 'contrast-meter' }, h('i', { style: `width:${Math.min(100, pct * 2.4)}%` })),
        );
      }),
    );
  }

  // ---------- 光照信息 ----------
  const sunInfo = h('div');
  function updateSunInfo() {
    const rig = buildLightRig(s.sun, s.pitch.lengthM, s.pitch.widthM, s.pitch.latitudeDeg, s.pitch.longitudeDeg, s.pitch.timezoneOffsetH);
    sunInfo.replaceChildren(
      h('div', { class: 'kv' },
        h('dt', null, '太阳高度'), h('dd', { class: 'mono' }, `${rig.solarElevationDeg.toFixed(1)}°`),
        h('dt', null, '太阳方位'), h('dd', { class: 'mono' }, `${rig.solarAzimuthDeg.toFixed(1)}°`),
        h('dt', null, '光照模式'), h('dd', null, rig.isNight ? '夜场灯塔（6 组）' : '自然光'),
      ),
    );
  }

  // 首次填充
  buildChips();
  updateProbe();
  updateContrast();
  updateSunInfo();

  // ---------- 订阅：同步 GPU + 防抖刷新量化面板 ----------
  let rafPending = false;
  const unsub = store.subscribe(() => {
    if (renderer) renderer.sync(store.scheme);
    if (!rafPending) {
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        updateProbe();
        updateContrast();
        updateSunInfo();
        buildChips();
      });
    }
  });

  // ---------- 右侧控件 ----------
  const side = h('aside', { class: 'cam-side' },
    card('顺 / 逆剪验证（最高优先级）', probeHost,
      h('div', { class: 'small-text muted' }, '同一采样点、同一机位、同一光照，仅把倒伏方向取反。BRDF 中双面反射率混合项关于方向严格奇对称，因此反向后两条亮度严格交换、signed 对比度严格变号。')),
    card('各机位条纹对比度量化', contrastHost),
    card('光照',
      selectRow({ label: '场景', value: s.sun.mode,
        options: [{ value: 'day', label: '下午场 / 自然光' }, { value: 'night', label: '夜场 / 灯塔' }],
        onChange: (v) => store.mutate((sc) => { sc.sun.mode = v; }) }),
      h('div', { class: 'inline-form' },
        h('div', { class: 'field' }, h('span', null, '日期'),
          h('input', { type: 'date', value: s.sun.date, onChange: (e: Event) => store.mutate((sc) => { sc.sun.date = (e.target as HTMLInputElement).value; }) })),
        h('div', { class: 'field' }, h('span', null, '时刻'),
          h('input', { type: 'time', value: s.sun.time, onChange: (e: Event) => store.mutate((sc) => { sc.sun.time = (e.target as HTMLInputElement).value; }) })),
      ),
      sunInfo,
      sliderRow({ label: '日光强度', value: s.sun.sunIntensity, min: 0, max: 6, step: 0.1, digits: 1,
        onInput: (v) => store.mutate((sc) => { sc.sun.sunIntensity = v; }) }),
      sliderRow({ label: '环境光', value: s.sun.ambientIntensity, min: 0, max: 1.5, step: 0.05, digits: 2,
        onInput: (v) => store.mutate((sc) => { sc.sun.ambientIntensity = v; }) }),
      sliderRow({ label: '灯塔强度', value: s.sun.floodIntensity, min: 0, max: 160, step: 1, digits: 0,
        onInput: (v) => store.mutate((sc) => { sc.sun.floodIntensity = v; }) }),
    ),
    card('渲染与叠加',
      selectRow({ label: '草叶密度', value: s.settings.quality.bladeDensity,
        options: [
          { value: 'low', label: '低 ~12 万实例' },
          { value: 'medium', label: '中 ~26 万' },
          { value: 'high', label: '高 ~43 万（推荐）' },
          { value: 'ultra', label: '极致 ~90 万' },
          { value: 'custom', label: '自定义' },
        ],
        onChange: (v) => store.mutate((sc) => { sc.settings.quality.bladeDensity = v; }) }),
      s.settings.quality.bladeDensity === 'custom'
        ? sliderRow({ label: '实例数', value: s.settings.quality.customBladeCount, min: 50000, max: 1_500_000, step: 10000, digits: 0,
            onInput: (v) => store.mutate((sc) => { sc.settings.quality.customBladeCount = v; }) })
        : null,
      sliderRow({ label: '渲染比例', value: s.settings.quality.renderScale, min: 0.5, max: 1.5, step: 0.05, digits: 2,
        onInput: (v) => store.mutate((sc) => { sc.settings.quality.renderScale = v; }) }),
      sliderRow({ label: '曝光', value: s.settings.exposure, min: 0.6, max: 1.6, step: 0.02, digits: 2,
        onInput: (v) => store.mutate((sc) => { sc.settings.exposure = v; }) }),
      toggleRow({ label: '性能自适应', checked: s.settings.quality.adaptive, hint: `低于目标 ${s.settings.quality.targetFps}fps 时自动降渲染分辨率`,
        onChange: (v) => store.mutate((sc) => { sc.settings.quality.adaptive = v; }) }),
      toggleRow({ label: '草叶实例', checked: s.settings.showBlades,
        onChange: (v) => store.mutate((sc) => { sc.settings.showBlades = v; }) }),
      toggleRow({ label: '球场标线', checked: s.settings.showMarkings,
        onChange: (v) => store.mutate((sc) => { sc.settings.showMarkings = v; }) }),
      toggleRow({ label: '路径叠加', checked: s.settings.showPathOverlay, hint: '需先在「剪草路径」生成规划',
        onChange: (v) => store.mutate((sc) => { sc.settings.showPathOverlay = v; }) }),
      h('div', { class: 'note-box' }, '画面操作：左键拖拽旋转、滚轮缩放、双击复位当前机位。'),
    ),
  );

  const layout = h('div', { class: 'cam-layout' }, stage, side);
  const el = h('div', { class: 'page wide' }, layout);

  return {
    el,
    unmount: () => {
      cancelled = true;
      unsub();
      renderer?.dispose();
    },
  };
}

function barRow(label: string, pct: number, cls: string, value: string) {
  return h('div', { class: 'flip-bar-row' },
    h('span', null, label),
    h('div', { class: 'flip-track' }, h('div', { class: `flip-fill ${cls}`, style: `width:${pct.toFixed(1)}%` })),
    h('span', { class: 'mono', style: 'text-align:right' }, value),
  );
}
