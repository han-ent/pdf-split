// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { LANG_STORAGE_KEY, initLang } from '../src/i18n';
import { en } from '../src/i18n/en';
import { ko } from '../src/i18n/ko';
import { startApp } from '../src/ui/app';

function mount(): HTMLElement {
  document.head.innerHTML = [
    `<meta name="description" content="${ko.metaDescription}" />`,
    `<meta property="og:title" content="${ko.appTitle}" />`,
    `<meta property="og:description" content="${ko.metaDescription}" />`,
    `<meta property="og:locale" content="ko_KR" />`,
    `<meta property="og:url" content="https://han-ent.github.io/pdf-tools/" />`,
    `<meta name="twitter:title" content="${ko.appTitle}" />`,
    `<meta name="twitter:description" content="${ko.metaDescription}" />`,
  ].join('');
  document.body.innerHTML = '<div id="app"></div>';
  const app = document.getElementById('app');
  if (!app) throw new Error('missing app root');
  return app;
}

function meta(selector: string): string | null {
  return document.querySelector(selector)?.getAttribute('content') ?? null;
}

function press(lang: 'ko' | 'en'): void {
  const button = document.querySelector<HTMLButtonElement>(`.lang-switch [data-lang="${lang}"]`);
  expect(button).not.toBeNull();
  button!.click();
}

describe('language toggle', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.lang = 'ko';
    document.title = ko.appTitle;
    window.history.replaceState(null, '', '/pdf-tools/');
  });

  it('switches visible copy to English and remembers the choice', () => {
    const app = mount();
    initLang();
    startApp(app);

    expect(document.documentElement.lang).toBe('ko');
    expect(document.title).toBe(ko.appTitle);
    expect(meta('meta[name="description"]')).toBe(ko.metaDescription);
    expect(document.body.textContent).toContain(ko.appTitle);
    expect(document.body.textContent).toContain(ko.dropSplit);
    expect(document.body.textContent).toContain(ko.tabMerge);
    expect(document.body.textContent).toContain('원작 han-ent');
    expect(document.querySelector('.lang-btn[data-lang="ko"]')?.getAttribute('aria-pressed')).toBe('true');

    press('en');

    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toBe(en.appTitle);
    expect(meta('meta[name="description"]')).toBe(en.metaDescription);
    expect(meta('meta[property="og:locale"]')).toBe('en_US');
    expect(meta('meta[property="og:url"]')).toBe('https://han-ent.github.io/pdf-tools/');
    expect(document.body.textContent).toContain(en.appTitle);
    expect(document.body.textContent).toContain(en.dropSplit);
    expect(document.body.textContent).toContain(en.tagline);
    expect(document.body.textContent).toContain(en.tabMerge);
    expect(document.body.textContent).not.toContain(ko.dropSplit);
    expect(document.body.textContent).toContain('원작 han-ent');
    expect(document.querySelector('.lang-btn[data-lang="en"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('.lang-btn[data-lang="en"]')?.getAttribute('aria-label')).toBe('English');
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe('en');

    document.body.innerHTML = '<div id="app"></div>';
    initLang();
    startApp(document.getElementById('app')!);

    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toBe(en.appTitle);
    expect(document.body.textContent).toContain(en.dropSplit);
    expect(document.body.textContent).toContain(en.tabSplit);
    expect(document.querySelector('.lang-btn[data-lang="en"]')?.getAttribute('aria-pressed')).toBe('true');

    press('ko');

    expect(document.documentElement.lang).toBe('ko');
    expect(document.title).toBe(ko.appTitle);
    expect(document.body.textContent).toContain(ko.dropSplit);
    expect(document.body.textContent).toContain(ko.tagline);
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe('ko');
  });

  it('honors ?lang=en over a stored Korean choice', () => {
    localStorage.setItem(LANG_STORAGE_KEY, 'ko');
    window.history.replaceState(null, '', '/pdf-tools/?lang=en');
    const app = mount();
    initLang();
    startApp(app);

    expect(document.documentElement.lang).toBe('en');
    expect(document.body.textContent).toContain(en.appTitle);
    expect(document.body.textContent).toContain(en.chooseFile);
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe('en');
    expect(meta('meta[property="og:url"]')).toBe('https://han-ent.github.io/pdf-tools/');
  });
});
