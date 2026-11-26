import { h, button, toast } from './dom';
import { store } from '../core/store';
import { getAllSchemes, saveScheme, deleteScheme } from '../core/db';
import type { Scheme } from '../core/types';

export type PageKey = 'pitch' | 'pattern' | 'path' | 'camera' | 'condition' | 'settings';

export interface PageContext {
  root: HTMLElement;
}
export interface PageHandle {
  el: HTMLElement;
  unmount?: () => void;
}
export type PageFactory = () => PageHandle;

const NAV: Array<{ key: PageKey; label: string; icon: string; sub: string }> = [
  { key: 'pitch', label: '球场档案', icon: '🏟', sub: '尺寸与标线' },
  { key: 'pattern', label: '剪草图案', icon: '▤', sub: '直条/方格/斜格/同心圆/自画' },
  { key: 'path', label: '剪草路径', icon: '⤳', sub: '幅宽规划与路线导出' },
  { key: 'camera', label: '转播视角', icon: '🎥', sub: 'WebGPU 实时预览与对比度' },
  { key: 'condition', label: '草况记录', icon: '🌱', sub: '草高/密度/磨损黄化' },
  { key: 'settings', label: '设置', icon: '⚙', sub: '画质/性能/数据' },
];

export function startShell(renderPage: (key: PageKey) => PageHandle) {
  const app = document.getElementById('app')!;
  app.replaceChildren();

  const main = h('main', { class: 'main' }) as HTMLElement;
  let current: PageHandle | null = null;

  const navButtons = new Map<PageKey, HTMLButtonElement>();
  const nav = h('nav', { class: 'sidebar' },
    ...NAV.map((n) => {
      const b = h('button', { class: 'nav-item', type: 'button' },
        h('span', { class: 'ico' }, n.icon),
        h('span', null, n.label),
      ) as HTMLButtonElement;
      b.title = n.sub;
      b.addEventListener('click', () => {
        location.hash = `#/${n.key}`;
      });
      navButtons.set(n.key, b);
      return b;
    }),
    h('div', { class: 'nav-foot' },
      h('div', null, '草纹演播室 v1.0'),
      h('div', { style: 'margin-top:4px' }, 'TypeScript · WebGPU · IndexedDB'),
    ),
  );

  const nameInput = h('input', { type: 'text', value: store.scheme.name, 'aria-label': '方案名称' }) as HTMLInputElement;
  nameInput.addEventListener('input', () => store.mutate((s) => { s.name = nameInput.value; }));
  store.subscribe(() => {
    if (document.activeElement !== nameInput && nameInput.value !== store.scheme.name) {
      nameInput.value = store.scheme.name;
    }
  });

  const saveState = h('span', { class: 'save-state' }, '草稿自动保存到本机');
  const markSaved = () => {
    saveState.textContent = `已保存 ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`;
  };

  const topbar = h('header', { class: 'topbar' },
    h('div', { class: 'brand' },
      h('div', { class: 'brand-mark' }),
      h('div', null,
        h('div', { class: 'brand-name' }, '草纹演播室'),
        h('div', { class: 'brand-sub' }, 'TURF STRIPE STUDIO'),
      ),
    ),
    h('div', { class: 'top-scheme' }, nameInput, saveState),
    h('div', { class: 'top-actions' },
      button('方案库', () => openSchemeLibrary((s) => {
        store.replaceScheme(s);
        toast(`已载入「${s.name}」`, 'ok');
        route();
      }), 'ghost'),
      button('保存方案', async () => {
        await saveScheme(store.scheme);
        markSaved();
        toast('方案已存入 IndexedDB', 'ok');
      }, 'primary'),
    ),
  );

  const shell = h('div', { class: 'app-shell' }, topbar, nav, main);
  app.append(shell);

  function route() {
    const key = (location.hash.replace('#/', '') || 'camera') as PageKey;
    const valid = NAV.some((n) => n.key === key) ? key : 'camera';
    navButtons.forEach((b, k) => b.classList.toggle('active', k === valid));
    current?.unmount?.();
    main.replaceChildren();
    current = renderPage(valid);
    main.append(current.el);
  }
  window.addEventListener('hashchange', route);
  if (!location.hash) location.hash = '#/camera';
  route();
}

function openSchemeLibrary(onLoad: (s: Scheme) => void) {
  const backdrop = h('div', { class: 'modal-backdrop' });
  const list = h('div', { class: 'scheme-list' }, h('div', { class: 'muted' }, '读取中…'));

  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });

  const modal = h('div', { class: 'modal' },
    h('div', { class: 'modal-head' },
      h('h3', null, '方案库（IndexedDB）'),
      h('button', { class: 'icon-x', type: 'button', onClick: close as unknown as EventListener }, '×'),
    ),
    h('div', { class: 'modal-body' },
      h('div', { class: 'toolbar', style: 'margin-bottom:14px' },
        button('导出当前方案 JSON', () => exportJSON(store.scheme), 'small'),
        button('导入 JSON', () => importJSON((s) => { onLoad(s); close(); }), 'small'),
        h('span', { class: 'spacer' }),
        button('新建空白默认方案', () => {
          if (confirm('用默认测试方案覆盖当前草稿？未保存的修改会丢失。')) {
            store.newScheme();
            close();
            location.hash = '#/camera';
            location.reload();
          }
        }, 'small'),
      ),
      list,
    ),
  );
  backdrop.append(modal);
  document.body.append(backdrop);

  getAllSchemes().then((schemes) => {
    list.replaceChildren();
    if (schemes.length === 0) {
      list.append(h('div', { class: 'note-box' }, '还没有命名方案。配置好后点右上角「保存方案」，草稿会自动保存在本机。'));
      return;
    }
    for (const s of schemes) {
      const item = h('div', { class: 'scheme-item' },
        h('div', { style: 'flex:1;min-width:0' },
          h('div', { class: 'si-name' }, s.name),
          h('div', { class: 'si-meta' },
            `${s.pitch.name} · ${s.pitch.lengthM}×${s.pitch.widthM}m · ${s.cameras.length} 机位 · 更新于 ${new Date(s.updatedAt).toLocaleString('zh-CN')}`,
          ),
        ),
        button('载入', () => { onLoad(s); close(); }, 'primary'),
        button('导出', () => exportJSON(s), 'small'),
        button('删除', async () => {
          if (confirm(`删除方案「${s.name}」？`)) {
            await deleteScheme(s.id);
            item.remove();
            toast('已删除', 'ok');
          }
        }, 'danger'),
      );
      list.append(item);
    }
  });
}

function exportJSON(s: Scheme) {
  const blob = new Blob([JSON.stringify(s, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${s.name}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

function importJSON(onOk: (s: Scheme) => void) {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = 'application/json,.json';
  inp.addEventListener('change', async () => {
    const file = inp.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Scheme;
      if (!parsed.pitch || !parsed.pattern || !parsed.cameras) throw new Error('缺少必要字段');
      onOk(parsed);
      toast('导入成功', 'ok');
    } catch (e) {
      toast(`导入失败：${(e as Error).message}`, 'err');
    }
  });
  inp.click();
}
