import type { ConditionRecord, Scheme } from './types';
import { createDefaultScheme } from './defaults';
import { kvGet, kvSet } from './db';

type Listener = () => void;

class Store {
  scheme: Scheme = createDefaultScheme();
  records: ConditionRecord[] = [];
  private listeners = new Set<Listener>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  ready: Promise<void>;

  constructor() {
    this.ready = this.hydrate();
  }

  private async hydrate() {
    try {
      const draft = await kvGet<Scheme>('draft');
      if (draft && draft.pitch && draft.pattern) {
        // 合并默认值，避免旧草稿缺字段
        const d = createDefaultScheme();
        this.scheme = {
          ...d,
          ...draft,
          settings: { ...d.settings, ...draft.settings, quality: { ...d.settings.quality, ...draft.settings?.quality } },
          sun: { ...d.sun, ...draft.sun },
          pathConfig: { ...d.pathConfig, ...draft.pathConfig },
          condition: { ...d.condition, ...draft.condition },
          pattern: { ...d.pattern, ...draft.pattern },
          pitch: { ...d.pitch, ...draft.pitch },
        };
      }
      const recs = await kvGet<ConditionRecord[]>('records-cache');
      if (Array.isArray(recs)) this.records = recs;
    } catch (e) {
      console.warn('IndexedDB 读取草稿失败，使用默认方案', e);
    }
    this.emit();
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) fn();
  }

  /** 原地修改 scheme 后调用：刷新 UI + 防抖存草稿 */
  commit = (reason?: string) => {
    this.scheme.updatedAt = Date.now();
    this.emit();
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      kvSet('draft', this.scheme).catch((e) => console.warn('草稿保存失败', e));
      kvSet('records-cache', this.records).catch(() => {});
    }, 350);
    void reason;
  };

  mutate(fn: (s: Scheme) => void, reason?: string) {
    fn(this.scheme);
    this.commit(reason);
  }

  setRecords(recs: ConditionRecord[]) {
    this.records = recs;
    this.commit();
  }

  replaceScheme(s: Scheme) {
    this.scheme = s;
    this.commit();
  }

  newScheme() {
    this.scheme = createDefaultScheme();
    this.commit();
  }
}

export const store = new Store();
