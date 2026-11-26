import { h, card, button, sliderRow, selectRow, toggleRow } from '../dom';
import type { PageHandle } from '../shell';
import { store } from '../../core/store';
import { kvSet } from '../../core/db';
import { evaluateAllCameras } from '../../core/contrast';

export function renderSettingsPage(): PageHandle {
  const s = store.scheme;
  const reportHost = h('div');

  function runReport() {
    const reports = evaluateAllCameras(store.scheme);
    reportHost.replaceChildren(
      h('div', { class: 'table-wrap' },
        h('table', { class: 'data' },
          h('thead', null, h('tr', null, h('th', null, '机位'), h('th', null, 'Michelson'), h('th', null, 'Signed'), h('th', null, '亮暗比'), h('th', null, '评级'))),
          h('tbody', null, ...reports.map((r) => h('tr', null,
            h('td', null, r.cameraName),
            h('td', { class: 'mono' }, `${(r.michelson * 100).toFixed(2)}%`),
            h('td', { class: 'mono' }, r.signedContrast.toFixed(4)),
            h('td', { class: 'mono' }, r.ratio.toFixed(2)),
            h('td', null, r.rating),
          ))),
        ),
      ),
    );
  }
  runReport();

  const el = h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', null,
        h('h1', { class: 'page-title' }, '设置'),
        h('div', { class: 'page-desc' }, '画质与性能、渲染开关、本地数据。所有方案与草稿仅保存在本机 IndexedDB。'),
      ),
    ),
    h('div', { class: 'grid cols-2' },
      h('div', { style: 'display:flex;flex-direction:column;gap:16px;min-width:0' },
        card('性能与画质',
          selectRow({ label: '草叶密度', value: s.settings.quality.bladeDensity,
            options: [
              { value: 'low', label: '低 ~12 万' },
              { value: 'medium', label: '中 ~26 万' },
              { value: 'high', label: '高 ~43 万' },
              { value: 'ultra', label: '极致 ~90 万' },
              { value: 'custom', label: '自定义' },
            ],
            onChange: (v) => store.mutate((sc) => { sc.settings.quality.bladeDensity = v; }) }),
          s.settings.quality.bladeDensity === 'custom'
            ? sliderRow({ label: '自定义实例', value: s.settings.quality.customBladeCount, min: 50000, max: 1_500_000, step: 10000, digits: 0,
                onInput: (v) => store.mutate((sc) => { sc.settings.quality.customBladeCount = v; }) })
            : null,
          sliderRow({ label: '渲染比例', value: s.settings.quality.renderScale, min: 0.5, max: 1.5, step: 0.05, digits: 2,
            onInput: (v) => store.mutate((sc) => { sc.settings.quality.renderScale = v; }) }),
          sliderRow({ label: '目标帧率', value: s.settings.quality.targetFps, min: 30, max: 120, step: 1, unit: 'fps', digits: 0,
            onInput: (v) => store.mutate((sc) => { sc.settings.quality.targetFps = v; }) }),
          toggleRow({ label: '性能自适应', checked: s.settings.quality.adaptive,
            hint: '低于目标帧率约 4fps 并持续两个采样窗口时，自动以 0.1 步长降低渲染分辨率（最低 0.6×）。',
            onChange: (v) => store.mutate((sc) => { sc.settings.quality.adaptive = v; }) }),
          toggleRow({ label: '显示 FPS', checked: s.settings.quality.showFps,
            onChange: (v) => store.mutate((sc) => { sc.settings.quality.showFps = v; }) }),
          sliderRow({ label: '曝光', value: s.settings.exposure, min: 0.6, max: 1.6, step: 0.02, digits: 2,
            onInput: (v) => store.mutate((sc) => { sc.settings.exposure = v; }) }),
        ),
        card('渲染开关',
          toggleRow({ label: '草叶实例', checked: s.settings.showBlades, onChange: (v) => store.mutate((sc) => { sc.settings.showBlades = v; }) }),
          toggleRow({ label: '球场标线', checked: s.settings.showMarkings, onChange: (v) => store.mutate((sc) => { sc.settings.showMarkings = v; }) }),
          toggleRow({ label: '路径叠加', checked: s.settings.showPathOverlay, onChange: (v) => store.mutate((sc) => { sc.settings.showPathOverlay = v; }) }),
        ),
        card('数据管理',
          h('div', { class: 'small-text muted' }, '当前草稿以键值形式自动写入 IndexedDB（键 draft）；命名方案在「方案库」中管理。'),
          h('div', { class: 'toolbar' },
            button('立即保存草稿', async () => { await kvSet('draft', store.scheme); }),
            button('恢复默认测试方案', () => {
              if (confirm('用自带测试球场/机位覆盖当前草稿？')) { store.newScheme(); location.reload(); }
            }, 'danger'),
          ),
        ),
      ),
      h('div', { style: 'display:flex;flex-direction:column;gap:16px;min-width:0' },
        card('BRDF 对比度自检（当前方案）',
          h('div', { class: 'toolbar' }, button('重新计算', runReport, 'small')),
          reportHost,
          h('div', { class: 'note-box ok' }, '不变量：任意机位下，全局反向都会让 signed 对比度严格变号、绝对值不变；同一点 d 与 −d 的显示亮度在反向前后严格交换。该性质由核心测试脚本 scripts/test-core.ts 保证。'),
        ),
        card('条纹为什么会亮 / 暗',
          h('div', { class: 'small-text', style: 'display:flex;flex-direction:column;gap:8px;color:var(--txt-2)' },
            h('p', { style: 'margin:0' }, '1. 割草机往返作业，相邻行程草尖倒伏方向严格相反（方向场数据）。'),
            h('p', { style: 'margin:0' }, '2. 倒伏形成倾斜的宏观叶面法线；顺茬看到更多偏深的正面反射，逆茬看到偏亮、偏银绿的叶背，双面反射率按视线方向做奇对称混合。'),
            h('p', { style: 'margin:0' }, '3. 光照用各向异性 GGX BRDF：切向沿叶片方向，纵/横粗糙度不同，高光沿条纹拉长。'),
            h('p', { style: 'margin:0' }, '4. 机位高度、方位与太阳/灯塔位置改变视线向量 V 与光线 L，因此高/低机位量化出的 Michelson 对比度不同；条纹走向与机位视线平行时甚至会低于 1%，即转播画面里“出不来”。'),
          ),
        ),
      ),
    ),
  );

  return { el };
}
