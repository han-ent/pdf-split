import type { Catalog } from '../i18n';

/** Extra tabs. Append a row here instead of editing the split/merge screens. */
export type ToolTabId = 'organize' | 'compress' | 'redact';

export interface ToolApi {
  setBusy(busy: boolean): void;
}

export interface ToolModule {
  mount(host: HTMLElement, api: ToolApi): void;
  unmount(): void;
}

export const toolTabList: { id: ToolTabId; label: keyof Catalog }[] = [
  { id: 'organize', label: 'tabOrganize' },
  { id: 'compress', label: 'tabCompress' },
  { id: 'redact', label: 'tabRedact' },
];

const loaders: Record<ToolTabId, () => Promise<ToolModule>> = {
  organize: () => import('./tools/organize').then((mod) => mod.organizeTab),
  compress: () => import('./tools/compress').then((mod) => mod.compressTab),
  redact: () => import('./tools/redact').then((mod) => mod.redactTab),
};

export function isToolTab(value: string): value is ToolTabId {
  return value === 'organize' || value === 'compress' || value === 'redact';
}

let token = 0;
let current: (() => void) | null = null;

export function unmountToolTab(): void {
  token += 1;
  current?.();
  current = null;
}

export async function mountToolTab(id: ToolTabId, host: HTMLElement, api: ToolApi): Promise<void> {
  const mine = ++token;
  current?.();
  current = null;
  const mod = await loaders[id]();
  if (mine !== token || !host.isConnected) {
    mod.unmount();
    return;
  }
  mod.mount(host, api);
  current = () => mod.unmount();
}
