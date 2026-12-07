// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { initLang } from '../src/i18n';
import { en } from '../src/i18n/en';
import { ko } from '../src/i18n/ko';
import { startApp } from '../src/ui/app';

function mount(): void {
  document.body.innerHTML = '<div id="app"></div>';
  initLang();
  startApp(document.getElementById('app')!);
}

async function waitForText(text: string): Promise<void> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (document.body.textContent?.includes(text)) return;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error(`missing ${text}`);
}

function tab(id: string): HTMLButtonElement {
  const node = document.querySelector<HTMLButtonElement>(`[data-tab="${id}"]`);
  if (!node) throw new Error(`missing tab ${id}`);
  return node;
}

describe('bookmark tab', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.lang = 'ko';
    window.history.replaceState(null, '', '/pdf-tools/');
  });

  it('keeps split as the default and translates the bookmark tab', async () => {
    mount();
    expect(document.body.textContent).toContain(ko.dropSplit);
    expect(document.body.textContent).toContain(ko.tabBookmark);
    expect(document.body.textContent).toContain(ko.tabMerge);

    tab('bookmark').click();
    expect(tab('bookmark').getAttribute('aria-selected')).toBe('true');
    await waitForText(ko.dropBookmark);
    expect(document.body.textContent).not.toContain(ko.dropSplit);

    document.querySelector<HTMLButtonElement>('.lang-switch [data-lang="en"]')!.click();
    expect(document.body.textContent).toContain(en.dropBookmark);
    expect(document.body.textContent).toContain(en.tabBookmark);
    expect(document.body.textContent).not.toContain(ko.dropBookmark);
    expect(document.body.textContent).not.toContain(ko.tabBookmark);

    tab('split').click();
    expect(document.body.textContent).toContain(en.dropSplit);
    expect(document.body.textContent).toContain(en.tabMerge);
  });
});
