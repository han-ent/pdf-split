import { describe, expect, it } from 'vitest';
import page from '../index.html?raw';
import { readLang } from '../src/i18n';
import { en } from '../src/i18n/en';
import { ko } from '../src/i18n/ko';

const koRecord = ko as Record<string, unknown>;
const enRecord = en as Record<string, unknown>;

describe('english catalog', () => {
  it('fails when any key is missing in en versus ko', () => {
    const koKeys = Object.keys(ko).sort();
    const enKeys = Object.keys(en).sort();
    const missingInEn = koKeys.filter((key) => !Object.prototype.hasOwnProperty.call(en, key));
    const missingInKo = enKeys.filter((key) => !Object.prototype.hasOwnProperty.call(ko, key));
    expect(missingInEn).toEqual([]);
    expect(missingInKo).toEqual([]);
    expect(enKeys).toEqual(koKeys);
  });

  it('keeps the same kind of value for every key', () => {
    for (const key of Object.keys(ko)) {
      expect(typeof enRecord[key]).toBe(typeof koRecord[key]);
      if (typeof koRecord[key] === 'string') {
        expect(enRecord[key]).not.toBe('');
        expect(koRecord[key]).not.toBe('');
      }
      if (typeof koRecord[key] === 'function' && typeof enRecord[key] === 'function') {
        expect(enRecord[key].length).toBe(koRecord[key].length);
      }
    }
  });

  it('leaves download suffixes and the footer credit in Korean', () => {
    expect(en.splitZipSuffix).toBe(ko.splitZipSuffix);
    expect(en.mergedSuffix).toBe(ko.mergedSuffix);
    expect(en.bookmarkSuffix).toBe(ko.bookmarkSuffix);
    expect(en.footerCredit('han-ent')).toBe('원작 han-ent');
    expect(en.footerCredit('han-ent')).toBe(ko.footerCredit('han-ent'));
    expect(en.footerBlog).toBe(ko.footerBlog);
    expect(en.footerRepoAria).toBe(ko.footerRepoAria);
    expect(en.footerBlogAria).toBe(ko.footerBlogAria);
  });

  it('keeps the published Korean title and description as the default document copy', () => {
    expect(page).toContain(`<title>${ko.appTitle}</title>`);
    expect(page).toContain(`content="${ko.metaDescription}"`);
    expect(page).toContain('lang="ko"');
  });
});

describe('readLang', () => {
  it('defaults to Korean', () => {
    expect(readLang('', null)).toBe('ko');
    expect(readLang('?lang=fr', null)).toBe('ko');
    expect(readLang('?lang=', 'nope')).toBe('ko');
  });

  it('lets ?lang= override a stored choice', () => {
    expect(readLang('?lang=en', 'ko')).toBe('en');
    expect(readLang('?lang=EN', 'ko')).toBe('en');
    expect(readLang('lang=ko', 'en')).toBe('ko');
  });

  it('uses the stored choice when the query is absent or unknown', () => {
    expect(readLang('', 'en')).toBe('en');
    expect(readLang('?other=1', 'en')).toBe('en');
    expect(readLang('', 'ko')).toBe('ko');
  });
});
