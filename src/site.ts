/** Name shown in the in-app attribution footer. */
export const AUTHOR = 'han-ent';

/** Public source repository. The footer always links here. */
export const REPO_URL = 'https://github.com/han-ent/pdf-tools';

/**
 * Official blog URL (Naver Blog).
 *
 * Paste the full URL when it is ready, then the footer will show it:
 * export const BLOG_URL = 'https://blog.naver.com/your-id';
 *
 * Leave this empty until then. The footer renders a blog link only when the
 * value is a non-empty http(s) URL, so a placeholder is never shown as a link.
 */
export const BLOG_URL = '';

/** Return a blog href only for an absolute http(s) URL. Empty and placeholder text stay hidden. */
export function visibleBlogUrl(value: string = BLOG_URL): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    return url.toString();
  } catch {
    return '';
  }
}
