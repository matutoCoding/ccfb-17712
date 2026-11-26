// 极简 hyperscript + 表单绑定工具
export type Child = Node | string | number | false | null | undefined | Child[];

type ElProps<K extends keyof HTMLElementTagNameMap> = Omit<
  Partial<HTMLElementTagNameMap[K]>,
  'style' | 'value' | 'min' | 'max' | 'step' | 'width' | 'height'
> & {
  class?: string;
  dataset?: Record<string, string>;
  html?: string;
  style?: string | Record<string, string>;
  value?: string | number;
  min?: string | number;
  max?: string | number;
  step?: string | number;
  width?: string | number;
  height?: string | number;
} & { [attr: string]: unknown };

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: ElProps<K> | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = String(v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'style' && typeof v === 'string') el.style.cssText = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'html') {
        el.innerHTML = String(v);
      } else if (k.startsWith('on') && typeof v === 'function') {
        el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      } else {
        try {
          (el as unknown as Record<string, unknown>)[k] = v;
        } catch {
          el.setAttribute(k, String(v));
        }
      }
    }
  }
  appendChildren(el, children);
  return el;
}

export function appendChildren(el: HTMLElement, children: Child[]) {
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el: HTMLElement) {
  el.replaceChildren();
}

/** 滑块行：label + range + 数值 */
export function sliderRow(opts: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  digits?: number;
  hint?: string;
  onInput: (v: number) => void;
}): HTMLElement {
  const val = h('span', { class: 'ctrl-value' }, formatVal(opts.value, opts.digits));
  const input = h('input', {
    type: 'range',
    min: String(opts.min),
    max: String(opts.max),
    step: String(opts.step),
    value: String(opts.value),
  }) as HTMLInputElement;
  input.addEventListener('input', () => {
    const v = Number(input.value);
    val.textContent = formatVal(v, opts.digits) + (opts.unit ? ` ${opts.unit}` : '');
    opts.onInput(v);
  });
  val.textContent = formatVal(opts.value, opts.digits) + (opts.unit ? ` ${opts.unit}` : '');
  return h('label', { class: 'ctrl-row' },
    h('span', { class: 'ctrl-label' }, opts.label),
    h('span', { class: 'ctrl-control' }, input, val),
    opts.hint ? h('span', { class: 'ctrl-hint' }, opts.hint) : null,
  );
}

function formatVal(v: number, digits?: number): string {
  if (digits != null) return v.toFixed(digits);
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

export function numberRow(opts: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  onInput: (v: number) => void;
}): HTMLElement {
  const input = h('input', {
    type: 'number',
    class: 'num-input',
    value: String(opts.value),
    min: opts.min != null ? String(opts.min) : undefined,
    max: opts.max != null ? String(opts.max) : undefined,
    step: opts.step != null ? String(opts.step) : undefined,
  }) as HTMLInputElement;
  input.addEventListener('change', () => {
    const v = Number(input.value);
    if (Number.isFinite(v)) opts.onInput(v);
  });
  return h('label', { class: 'ctrl-row inline' },
    h('span', { class: 'ctrl-label' }, opts.label),
    h('span', { class: 'ctrl-control' }, input, opts.unit ? h('span', { class: 'ctrl-unit' }, opts.unit) : null),
  );
}

export function selectRow<T extends string>(opts: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
}): HTMLElement {
  const sel = h('select', { class: 'select-input' }) as HTMLSelectElement;
  for (const o of opts.options) {
    const op = h('option', { value: o.value }, o.label) as HTMLOptionElement;
    if (o.value === opts.value) op.selected = true;
    sel.append(op);
  }
  sel.addEventListener('change', () => opts.onChange(sel.value as T));
  return h('label', { class: 'ctrl-row inline' },
    h('span', { class: 'ctrl-label' }, opts.label),
    h('span', { class: 'ctrl-control' }, sel),
  );
}

export function colorRow(opts: { label: string; value: string; onChange: (hex: string) => void }): HTMLElement {
  const input = h('input', { type: 'color', value: opts.value }) as HTMLInputElement;
  input.addEventListener('input', () => opts.onChange(input.value));
  return h('label', { class: 'ctrl-row inline' },
    h('span', { class: 'ctrl-label' }, opts.label),
    h('span', { class: 'ctrl-control color-control' }, input, h('span', { class: 'color-hex' }, opts.value)),
  );
}

export function toggleRow(opts: { label: string; checked: boolean; hint?: string; onChange: (v: boolean) => void }): HTMLElement {
  const sw = h('button', {
    type: 'button',
    class: 'switch' + (opts.checked ? ' on' : ''),
    role: 'switch',
  }, h('span', { class: 'switch-knob' })) as HTMLButtonElement;
  sw.setAttribute('aria-checked', String(opts.checked));
  sw.addEventListener('click', () => {
    const next = !sw.classList.contains('on');
    sw.classList.toggle('on', next);
    sw.setAttribute('aria-checked', String(next));
    opts.onChange(next);
  });
  return h('div', { class: 'ctrl-row inline toggle-row' },
    h('span', { class: 'ctrl-label' }, opts.label),
    sw,
    opts.hint ? h('span', { class: 'ctrl-hint' }, opts.hint) : null,
  );
}

export function button(
  label: string,
  onClick: () => void,
  variant: 'primary' | 'ghost' | 'danger' | 'small' = 'ghost',
): HTMLButtonElement {
  const cls = variant === 'primary' ? 'btn primary' : variant === 'danger' ? 'btn danger' : variant === 'small' ? 'btn small' : 'btn';
  const b = h('button', { class: cls, type: 'button' }, label) as HTMLButtonElement;
  b.addEventListener('click', onClick);
  return b;
}

export function card(title: string, ...content: Child[]): HTMLElement {
  return h('section', { class: 'card' },
    h('header', { class: 'card-title' }, title),
    h('div', { class: 'card-body' }, ...content),
  );
}

export function badge(text: string, tone: 'good' | 'warn' | 'bad' | 'info' = 'info'): HTMLElement {
  return h('span', { class: `badge ${tone}` }, text);
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
export function toast(msg: string, tone: 'info' | 'ok' | 'err' = 'info') {
  let host = document.querySelector('.toast-host') as HTMLElement | null;
  if (!host) {
    host = h('div', { class: 'toast-host' });
    document.body.append(host);
  }
  const t = h('div', { class: `toast ${tone}` }, msg);
  host.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 300);
  }, 2600);
  if (toastTimer) clearTimeout(toastTimer);
}

export function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadText(filename: string, text: string, mime = 'text/plain') {
  downloadBlob(filename, new Blob([text], { type: `${mime};charset=utf-8` }));
}
