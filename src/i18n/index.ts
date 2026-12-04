import { en } from './en';
import { ko, type Catalog } from './ko';

export type { Catalog };
export type Lang = 'ko' | 'en';

/** localStorage key for the language toggle. */
export const LANG_STORAGE_KEY = 'pdf-split-lang';

const catalogs: Record<Lang, Catalog> = { ko, en };

let current: Lang = 'ko';

export function getLang(): Lang {
  return current;
}

export function catalogFor(lang: Lang): Catalog {
  return catalogs[lang];
}

/** Query string wins, then a stored choice, then Korean. */
export function readLang(search: string, stored: string | null): Lang {
  const query = new URLSearchParams(search.replace(/^\?/, '')).get('lang')?.trim().toLowerCase();
  if (query === 'en' || query === 'ko') return query;
  if (stored === 'en' || stored === 'ko') return stored;
  return 'ko';
}

function readStored(): string | null {
  try {
    return localStorage.getItem(LANG_STORAGE_KEY);
  } catch {
    return null;
  }
}

function persist(lang: Lang): void {
  try {
    localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    /* Private mode and blocked storage keep the choice for this view only. */
  }
}

function setMeta(doc: Document, selector: string, value: string): void {
  const node = doc.querySelector(selector);
  if (node) node.setAttribute('content', value);
}

/** Point the document at the active language without touching canonical or social URLs. */
export function applyDocumentLang(lang: Lang, doc: Document = document): void {
  const copy = catalogs[lang];
  doc.documentElement.lang = lang;
  doc.title = copy.appTitle;
  setMeta(doc, 'meta[name="description"]', copy.metaDescription);
  setMeta(doc, 'meta[property="og:title"]', copy.appTitle);
  setMeta(doc, 'meta[property="og:site_name"]', copy.appTitle);
  setMeta(doc, 'meta[property="og:description"]', copy.metaDescription);
  setMeta(doc, 'meta[property="og:locale"]', lang === 'ko' ? 'ko_KR' : 'en_US');
  setMeta(doc, 'meta[name="twitter:title"]', copy.appTitle);
  setMeta(doc, 'meta[name="twitter:description"]', copy.metaDescription);
}

/** Remember a choice from the toggle and refresh the document. */
export function setLang(lang: Lang): void {
  current = lang;
  persist(lang);
  if (typeof document !== 'undefined') applyDocumentLang(lang);
}

/**
 * Apply the language for this page load.
 * `?lang=en` or `?lang=ko` overrides the stored choice and is remembered.
 */
export function initLang(): Lang {
  const search = typeof location !== 'undefined' ? location.search : '';
  const lang = readLang(search, readStored());
  current = lang;
  if (typeof document !== 'undefined') applyDocumentLang(lang);
  const query = new URLSearchParams(search.replace(/^\?/, '')).get('lang')?.trim().toLowerCase();
  if (query === 'en' || query === 'ko') persist(lang);
  return lang;
}
