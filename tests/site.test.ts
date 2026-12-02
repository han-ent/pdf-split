import { describe, expect, it } from 'vitest';
import { BLOG_URL, REPO_URL, visibleBlogUrl } from '../src/site';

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
    expect(REPO_URL).toBe('https://github.com/han-ent/pdf-split');
  });
});
