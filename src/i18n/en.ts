/**
 * English copy. Keys match `ko` via `Catalog`.
 *
 * Download suffixes (`_나누기.zip`, `_합본.pdf`) and the footer credit
 * stay Korean. Saved files also keep the Korean untitled fallback and
 * page-range names from `ko.ts`, even though the on-screen labels
 * (`Untitled`, `Pages 1–10`) are translated here.
 */
import type { Catalog } from './ko';

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export const en = {
  appTitle: 'Split PDF',
  metaDescription:
    'Split a PDF by its bookmarks or page ranges, or merge several PDFs into one. Files stay in this browser and are never uploaded.',
  langGroup: 'Language',
  langKo: '한',
  langEn: 'EN',
  langKoAria: '한국어',
  langEnAria: 'English',
  kicker: 'Bookmark outline',
  tagline: 'Files never leave this browser.',
  tabSplit: 'Split',
  tabMerge: 'Merge',
  dropSplit: 'Drop a PDF here, or choose a file',
  dropMerge: 'Drop PDFs to merge, or choose files',
  chooseFile: 'Choose file',
  addFiles: 'Add files',
  otherFile: 'Choose another file',
  fileMeta: (pages: number, marks: number, size: string) =>
    marks > 0
      ? `${count(pages, 'page', 'pages')} · ${count(marks, 'bookmark', 'bookmarks')} · ${size}`
      : `${count(pages, 'page', 'pages')} · ${size}`,
  modeBookmark: 'Bookmarks',
  modePages: 'Page ranges',
  noBookmarks: 'This PDF has no bookmarks. You can still split it by page range.',
  level: (level: number) => `Level ${level}`,
  levelTabAria: (level: number, fileCount: number) =>
    `Level ${level}, ${count(fileCount, 'file', 'files')}`,
  levelSummary: (level: number, fileCount: number) =>
    `Level ${level} · ${count(fileCount, 'file', 'files')}`,
  levelsPresent: (levels: string) => `Levels in this file: ${levels}`,
  selectedCount: (selected: number) => `${selected} selected`,
  selectAll: 'Select all',
  selectNone: 'Deselect all',
  expandAll: 'Expand all',
  collapseAll: 'Collapse nested',
  expandSection: (title: string) => `Expand ${title}`,
  collapseSection: (title: string) => `Collapse ${title}`,
  tocLabel: 'Bookmark outline',
  searchToc: 'Search the outline',
  searchEmpty: 'No matches.',
  searchCount: (found: number) => count(found, 'result', 'results'),
  childCount: (nested: number) => count(nested, 'nested item', 'nested items'),
  insideFile: 'Stays inside the split file',
  excluded: 'Excluded',
  includeSection: (title: string) => `Include ${title}`,
  pageSpan: (start: number, end: number, pages: number) =>
    start === end ? `Page ${start}` : `Pages ${start}–${end} · ${count(pages, 'page', 'pages')}`,
  previewTitle: 'Files to create',
  previewSummary: (selected: number, excluded: number) =>
    excluded > 0 ? `${selected} selected · ${excluded} excluded` : `${selected} selected`,
  previewEmpty: 'No sections selected.',
  previewHint: 'A matching color in the outline and this list is one file.',
  splitHint: 'Each section runs up to the next bookmark at the same level. The last one runs to the end of the document.',
  subNote: 'Nested bookmarks stay inside the split file.',
  prefix: 'Number the start of each filename',
  prefixExample: '001_Title.pdf',
  rangeLabel: (start: number, end: number) => (start === end ? `Page ${start}` : `Pages ${start}–${end}`),
  partTitle: (start: number, end: number) => (start === end ? `Page ${start}` : `Pages ${start}–${end}`),
  exportOne: 'Save PDF',
  startSplit: (selected: number) => (selected > 0 ? `Start splitting (${selected})` : 'Start splitting'),
  saveOne: 'Save',
  saveZipAll: 'Save all as ZIP',
  resultSplit: (made: number) => (made === 1 ? 'Created 1 file.' : `Created ${made} files.`),
  resultKicker: 'Split finished',
  mergeKicker: 'Merge finished',
  resultHint: 'Save them one at a time, or download them all as a ZIP.',
  saved: 'Saved',
  saveAgain: 'Save again',
  zipSaved: 'ZIP saved',
  readingPct: (pct: number) => `Reading… ${pct}%`,
  opening: 'Opening…',
  zipping: 'Creating the ZIP…',
  progressSplit: (done: number, total: number, title: string) => {
    const chars = [...title];
    const short = chars.length > 16 ? `${chars.slice(0, 16).join('')}…` : title;
    return `${done}/${total} ${short}`;
  },
  everyLabel: 'pages per file',
  apply: 'Apply',
  customRanges: 'Enter page ranges',
  rangePlaceholder: '1-12 Chapter 1\n13-30 Chapter 2\n31- Appendix',
  rangeHelp: 'One range per line, written as start-end. The end page can be left blank.',
  rangeEmpty: 'Apply a range to see the list.',
  errRangeEmpty: 'Enter a page range.',
  errRangeFormat: "That doesn't look like a page range.",
  errRangeOrder: 'The start page comes after the end page.',
  errRangeBounds: 'A page number falls outside this document.',
  errNeedFile: 'Choose a PDF first.',
  errNeedPick: 'Select at least one section to save.',
  errType: 'Only PDF files can be used here.',
  errEncrypted: "This PDF is password-protected and can't be opened.",
  errRead: "This PDF couldn't be read.",
  errProcess: "The file couldn't be processed.",
  errEmpty: 'This PDF has no pages.',
  errNeedTwo: 'Add at least two PDFs.',
  errReading: 'Still reading the files.',
  mergeHint: 'Drag a handle to change the order.',
  mergeRun: 'Merge',
  mergeDone: 'The merged PDF is ready.',
  downloadMerged: 'Save merged PDF',
  merging: (done: number, total: number) => `Merging ${done} of ${total}`,
  remove: 'Remove',
  moveUp: 'Move up',
  moveDown: 'Move down',
  clearList: 'Clear list',
  emptyMerge: 'The list is empty.',
  readingRow: 'Reading…',
  dragHandle: 'Drag to reorder',
  splitZipSuffix: '_나누기.zip',
  mergedSuffix: '_합본.pdf',
  fallbackTitle: 'Untitled',
  footerCredit: (author: string) => `원작 ${author}`,
  footerRepo: 'GitHub',
  footerRepoAria: 'han-ent GitHub 저장소',
  footerBlog: '블로그',
  footerBlogAria: 'han-ent 공식 블로그',
} satisfies Catalog;
