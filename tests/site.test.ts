import { describe, expect, it } from 'vitest';
import page from '../index.html?raw';
import { ko } from '../src/i18n/ko';
import { AUTHOR, BLOG_URL, REPO_URL, visibleBlogUrl } from '../src/site';

const trackedText = import.meta.glob(
  ['../**/*.{ts,html,md,css,svg,yml,yaml,json}', '../**/.gitignore', '../LICENSE'],
  { query: '?raw', import: 'default', eager: true },
) as Record<string, string>;

describe('site attribution', () => {
  it('keeps the blog link hidden until a real URL is pasted', () => {
    expect(BLOG_URL).toBe('');
    expect(visibleBlogUrl()).toBe('');
    expect(visibleBlogUrl('   ')).toBe('');
    expect(visibleBlogUrl('여기에 블로그 주소')).toBe('');
    expect(visibleBlogUrl('blog.naver.com/han-ent')).toBe('');
    expect(visibleBlogUrl('javascript:alert(1)')).toBe('');
  });

  it('shows a blog link only for an absolute http(s) URL', () => {
    expect(visibleBlogUrl('https://blog.naver.com/han-ent')).toBe('https://blog.naver.com/han-ent');
    expect(visibleBlogUrl(' http://example.com/blog ')).toBe('http://example.com/blog');
  });

  it('points the footer repository link at this project', () => {
    expect(REPO_URL).toBe('https://github.com/han-ent/pdf-tools');
  });

  it('credits the footer as 원작 han-ent', () => {
    expect(AUTHOR).toBe('han-ent');
    expect(ko.footerCredit(AUTHOR)).toBe('원작 han-ent');
  });

  it('publishes the canonical page and social cards', () => {
    expect(page).toContain('rel="canonical" href="https://han-ent.github.io/pdf-tools/"');
    expect(page).toContain('property="og:url" content="https://han-ent.github.io/pdf-tools/"');
    expect(page).toContain(`property="og:title" content="${ko.appTitle}"`);
    expect(page).toContain('name="twitter:card" content="summary"');
    expect(page).toContain(`name="twitter:title" content="${ko.appTitle}"`);
  });

  it('keeps the retired upstream handle out of tracked text files', () => {
    const needle = ['ys', 'laube'].join('-');
    expect(Object.keys(trackedText).some((path) => path.endsWith('README.md'))).toBe(true);
    const hits = Object.entries(trackedText)
      .filter(([, text]) => text.includes(needle))
      .map(([path]) => path);
    expect(hits).toEqual([]);
  });
});
