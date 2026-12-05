import { catalogFor, getLang, setLang, type Catalog, type Lang } from '../i18n';
import { ko } from '../i18n/ko';
import {
  buildToc,
  collectParentIds,
  defaultExpandedIds,
  fileRanges,
  flatToTree,
  levelsIn,
  outlineForPart,
  splitOutlineRows,
  type SplitRow,
  type TocNode,
} from '../lib/bookmarks';
import { outputFileNames, prefixWidth, sanitizeFilename } from '../lib/filenames';
import { loadPrefixPref, savePrefixPref } from '../lib/prefixPref';
import { errorCodeFrom, type JobErrorCode } from '../lib/errors';
import { fileStem, formatBytes } from '../lib/format';
import { downloadBlob, isPdf, readFile, releaseDownloads } from '../lib/files';
import { readOutline } from '../lib/outlineRead';
import type { BookmarkHost } from './bookmarkPane';
import { formatPageParts, parsePageRanges, rangesEvery, type RangeErrorCode } from '../lib/pageRanges';
import type { ProgressEvent } from '../lib/progress';
import { JobError, runJob } from '../lib/runJob';
import type { FlatBookmark, OutlineNode, PagePart } from '../lib/types';
import { AUTHOR, REPO_URL, visibleBlogUrl } from '../site';
import { isToolTab, mountToolTab, toolTabList, unmountToolTab, type ToolTabId } from './toolTabs';

function copy(): Catalog {
  return catalogFor(getLang());
}

type SplitIssue =
  | 'type'
  | 'needFile'
  | 'empty'
  | 'needPick'
  | 'range-empty'
  | 'range-format'
  | 'range-order'
  | 'range-bounds'
  | JobErrorCode;

type MergeIssue = 'type' | 'reading' | 'needTwo' | JobErrorCode;
type ItemIssue = 'empty' | JobErrorCode;

interface LoadedPdf {
  file: File;
  pageCount: number;
  flat: FlatBookmark[];
}

interface OutputFile {
  filename: string;
  blob: Blob;
  start?: number;
  end?: number;
  title?: string;
}

interface MergeItem {
  id: string;
  file: File;
  pageCount: number | null;
  outline: OutlineNode[] | null;
  error: ItemIssue | null;
}

type Tab = 'split' | 'bookmark' | 'merge' | ToolTabId;
type SplitKind = 'bookmark' | 'pages';

let root: HTMLElement;
let tab: Tab = 'split';
let busy = false;
let statusLabel: (() => string) | null = null;
let progressRatio: number | null = null;

let loaded: LoadedPdf | null = null;
let kind: SplitKind = 'bookmark';
let level = 1;
let prefix = false;
let prefixStart: 0 | 1 = 0;
let selected = new Set<number>();
let nameOverrides = new Map<number, string>();
let everyN = 10;
let pageInput = '';
let pageParts: PagePart[] | null = null;
let pageChecked = new Set<number>();
let splitOutputs: OutputFile[] | null = null;
let splitError: SplitIssue | null = null;
let notice: 'noBookmarks' | null = null;
let pendingName: string | null = null;
let tocRoots: TocNode[] = [];
let expanded = new Set<number>();
let treeQuery = '';
let savedFiles = new Set<string>();
let zipSaved = false;
let celebrate = false;
let focusResults = false;
const TAB_COUNT = 6;

type BookmarkModule = typeof import('./bookmarkPane');
let bookmarkMod: BookmarkModule | null = null;
let bookmarkLoading = false;

function bookmarkBusyNow(): boolean {
  return bookmarkMod?.bookmarkBusy() ?? false;
}

function bookmarkHost(): BookmarkHost {
  return {
    render,
    handoff: handoffBookmarks,
    isAppBusy: () => busy,
    tab: () => tab,
  };
}

function loadBookmarkPane(): void {
  if (bookmarkMod || bookmarkLoading) return;
  bookmarkLoading = true;
  void import('./bookmarkPane').then((mod) => {
    bookmarkMod = mod;
    bookmarkLoading = false;
    mod.installBookmarkTab(bookmarkHost());
    if (tab === 'bookmark') render();
  });
}

let mergeItems: MergeItem[] = [];
let mergeOutputs: OutputFile[] | null = null;
let mergeError: MergeIssue | null = null;
let mergeQueue: Promise<void> = Promise.resolve();
let idSeq = 0;

export function startApp(mount: HTMLElement): void {
  root = mount;
  const stored = loadPrefixPref();
  prefix = stored.on;
  prefixStart = stored.start;
  window.addEventListener('dragover', (event) => event.preventDefault());
  window.addEventListener('drop', (event) => event.preventDefault());
  render();
}

function render(): void {
  const focus = captureFocus();
  const pageY = window.scrollY;
  const view = el('div', 'wrap');
  const pane =
    tab === 'split'
      ? renderSplit()
      : tab === 'merge'
        ? renderMerge()
        : tab === 'bookmark'
          ? renderBookmarkSlot()
          : renderToolSlot();
  view.append(renderHeader(), pane, renderFooter());
  root.replaceChildren(view);
  root.toggleAttribute('aria-busy', busy);
  if (isToolTab(tab)) {
    const host = document.getElementById('tool-host');
    if (host) {
      host.textContent = copy().opening;
      void mountToolTab(tab, host, { setBusy: setToolBusy });
    }
  } else {
    unmountToolTab();
  }
  window.scrollTo(0, pageY);
  restoreFocus(focus);
  bookmarkMod?.mountBookmarkPane();
  if (focusResults) {
    focusResults = false;
    document.getElementById('split-results')?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  }
}

function renderHeader(): HTMLElement {
  const header = el('header');
  const top = el('div', 'topbar');
  const kicker = el('p', 'kicker');
  const mark = el('span', 'kicker-mark');
  mark.setAttribute('aria-hidden', 'true');
  kicker.append(mark, document.createTextNode(copy().kicker));
  top.append(kicker, langSwitch());
  header.append(top, el('h1', '', copy().appTitle), el('p', 'tagline', copy().tagline), tabs());
  return header;
}

function langSwitch(): HTMLElement {
  const text = copy();
  const group = el('div', 'lang-switch');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', text.langGroup);
  group.append(langButton('ko', text.langKo, text.langKoAria), langButton('en', text.langEn, text.langEnAria));
  return group;
}

function langButton(lang: Lang, label: string, name: string): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = 'lang-btn';
  node.dataset.lang = lang;
  node.textContent = label;
  node.title = name;
  node.setAttribute('aria-pressed', getLang() === lang ? 'true' : 'false');
  node.setAttribute('aria-label', name);
  node.addEventListener('click', (event) => {
    event.stopPropagation();
    if (getLang() === lang) return;
    setLang(lang);
    render();
    document.querySelector<HTMLButtonElement>(`.lang-switch [data-lang="${lang}"]`)?.focus();
  });
  return node;
}

function tabs(): HTMLElement {
  const bar = el('div', 'tabs');
  bar.append(
    tabButton('split', copy().tabSplit, tab === 'split', () => switchTab('split')),
    tabButton('bookmark', copy().tabBookmark, tab === 'bookmark', () => switchTab('bookmark')),
    tabButton('merge', copy().tabMerge, tab === 'merge', () => switchTab('merge')),
  );
  for (const tool of toolTabList) {
    const label =
      tool.id === 'organize' ? copy().tabOrganize : tool.id === 'compress' ? copy().tabCompress : copy().tabRedact;
    bar.append(tabButton(tool.id, label, tab === tool.id, () => switchTab(tool.id)));
  }
  return bar;
}

function renderToolSlot(): HTMLElement {
  const host = el('div', 'stack tool-host');
  host.id = 'tool-host';
  return host;
}

function setToolBusy(value: boolean): void {
  busy = value;
  root?.toggleAttribute('aria-busy', value);
  if (!root) return;
  for (const node of root.querySelectorAll<HTMLButtonElement>('.tabs .btn, .lang-btn')) node.disabled = value;
}

function tabButton(id: Tab, label: string, on: boolean, onClick: () => void): HTMLButtonElement {
  const node = button(label, '', onClick);
  node.dataset.tab = id;
  node.setAttribute('aria-selected', on ? 'true' : 'false');
  return node;
}

function switchTab(next: Tab): void {
  if (busy || bookmarkBusyNow() || tab === next) return;
  tab = next;
  if (next === 'bookmark') loadBookmarkPane();
  render();
}

function renderBookmarkSlot(): HTMLElement {
  if (!bookmarkMod) {
    loadBookmarkPane();
    const stack = el('div', 'stack');
    stack.append(el('p', 'status', copy().opening));
    return stack;
  }
  return bookmarkMod.renderBookmarkPane();
}

function handoffBookmarks(file: File, pageCount: number, flat: FlatBookmark[]): void {
  if (busy) return;
  releaseDownloads();
  adoptPdf(file, pageCount, flat);
  tab = 'split';
  render();
  window.scrollTo(0, 0);
}

function adoptPdf(file: File, pageCount: number, flat: FlatBookmark[]): void {
  loaded = { file, pageCount, flat };
  tocRoots = buildToc(flat, pageCount);
  const levels = levelsIn(flat);
  level = levels[0] ?? 1;
  expanded = new Set(defaultExpandedIds(tocRoots, level, flat.length));
  treeQuery = '';
  savedFiles = new Set();
  zipSaved = false;
  selected = new Set(flat.flatMap((item, index) => (item.level === level ? [index] : [])));
  nameOverrides = new Map();
  kind = flat.length > 0 ? 'bookmark' : 'pages';
  notice = flat.length > 0 ? null : 'noBookmarks';
  pageParts = null;
  pageInput = '';
  pageChecked = new Set();
  splitOutputs = null;
  splitError = null;
}

function renderSplit(): HTMLElement {
  const stack = el('div', 'stack');
  if (!loaded) {
    stack.append(dropZone(copy().dropSplit, false, (files) => void openSplit(files)));
    if (pendingName) {
      const card = el('div', 'card');
      card.append(el('div', 'filename', pendingName), el('p', 'meta', copy().opening));
      stack.append(card);
    }
  } else {
    stack.append(fileBar(), splitCard());
  }
  stack.append(statusBlock());
  if (splitError) stack.append(banner(splitIssueText(splitError), 'error'));
  if (notice) stack.append(banner(copy().noBookmarks, 'notice'));
  if (splitOutputs && splitOutputs.length > 0) stack.append(resultCard(splitOutputs, splitZipName(), copy().resultKicker));
  return stack;
}

function fileBar(): HTMLElement {
  const card = el('div', 'card filebar');
  const text = el('div');
  text.append(
    el('div', 'filename', loaded!.file.name),
    el('p', 'meta', copy().fileMeta(loaded!.pageCount, loaded!.flat.length, formatBytes(loaded!.file.size))),
  );
  card.append(text, button(copy().otherFile, 'btn secondary', () => clearSplit()));
  return card;
}

function clearSplit(): void {
  if (busy) return;
  loaded = null;
  splitOutputs = null;
  splitError = null;
  notice = null;
  pageParts = null;
  pageInput = '';
  pageChecked = new Set();
  selected = new Set();
  tocRoots = [];
  expanded = new Set();
  treeQuery = '';
  nameOverrides = new Map();
  savedFiles = new Set();
  zipSaved = false;
  releaseDownloads();
  render();
}

function splitCard(): HTMLElement {
  const card = el('div', 'card');
  card.append(segment());
  if (kind === 'bookmark') card.append(bookmarkBody());
  else card.append(pageBody());
  card.append(actionBar(copy().startSplit(splitExportCount()), () => void exportSplit(), splitExportCount() === 0));
  return card;
}

function segment(): HTMLElement {
  const bar = el('div', 'segment');
  const marks = button(copy().modeBookmark, '', () => {
    kind = 'bookmark';
    splitOutputs = null;
    render();
  });
  marks.setAttribute('aria-pressed', kind === 'bookmark' ? 'true' : 'false');
  marks.disabled = busy || !loaded || loaded.flat.length === 0;
  const pages = button(copy().modePages, '', () => {
    kind = 'pages';
    splitOutputs = null;
    render();
  });
  pages.setAttribute('aria-pressed', kind === 'pages' ? 'true' : 'false');
  bar.append(marks, pages);
  return bar;
}

function bookmarkRows(): SplitRow[] {
  if (!loaded) return [];
  return splitOutlineRows(loaded.flat, loaded.pageCount, selected, expanded, treeQuery);
}

function generatedNames(rows: readonly SplitRow[]): Map<number, string> {
  const files = rows.filter((row) => row.file);
  const names = outputFileNames(
    files.map((row) => row.title),
    prefix,
    ko.fallbackTitle,
    prefixStart,
  );
  return new Map(files.map((row, index) => [row.flatIndex, names[index]]));
}

function chosenFilename(flatIndex: number, generated: string): string {
  const custom = nameOverrides.get(flatIndex)?.trim();
  if (!custom) return generated;
  return custom.toLowerCase().endsWith('.pdf') ? custom : `${custom}.pdf`;
}

function bookmarkBody(): HTMLElement {
  const box = el('div');
  const rows = bookmarkRows();
  const names = generatedNames(rows);
  const tools = el('div', 'row tool-row');
  tools.append(
    button(copy().selectAll, 'btn ghost', () => {
      if (!loaded) return;
      selected = new Set(loaded.flat.map((_, index) => index));
      splitOutputs = null;
      render();
    }),
    button(copy().selectNone, 'btn ghost', () => {
      selected = new Set();
      splitOutputs = null;
      render();
    }),
    button(copy().expandAll, 'btn ghost', () => {
      expanded = new Set(collectParentIds(tocRoots));
      render();
    }),
    button(copy().collapseAll, 'btn ghost', () => {
      expanded = new Set(defaultExpandedIds(tocRoots, level, Number.POSITIVE_INFINITY));
      render();
    }),
  );
  const search = document.createElement('input');
  search.type = 'search';
  search.id = 'toc-search';
  search.className = 'toc-search';
  search.placeholder = copy().searchToc;
  search.setAttribute('aria-label', copy().searchToc);
  search.autocomplete = 'off';
  search.value = treeQuery;
  search.disabled = busy;
  search.addEventListener('input', () => {
    treeQuery = search.value;
    render();
  });
  const toolbar = el('div', 'toc-toolbar');
  toolbar.append(search, prefixCheck());
  const list = el('div', 'split-scroll');
  list.id = 'split-list';
  list.setAttribute('role', 'list');
  list.setAttribute('aria-label', copy().tocLabel);
  if (rows.length === 0) list.append(el('p', 'window-empty', treeQuery.trim() ? copy().searchEmpty : copy().noBookmarks));
  for (const row of rows) list.append(splitFileRow(row, names.get(row.flatIndex) ?? ''));
  const heading = treeQuery.trim() ? `${copy().tocLabel} · ${copy().searchCount(rows.length)}` : copy().tocLabel;
  box.append(tools, toolbar, el('h2', 'pane-title', heading), list, el('p', 'hint', copy().previewHint), el('p', 'hint', copy().splitHint));
  return box;
}

function splitFileRow(row: SplitRow, generated: string): HTMLElement {
  const text = copy();
  const node = el('div', `split-row${row.inside ? ' is-inside' : ''}${row.checked ? '' : ' is-off'}${row.empty ? ' is-empty-range' : ''}`);
  node.style.setProperty('--depth', String(Math.min(row.depth, 8)));
  node.setAttribute('role', 'listitem');
  if (row.file && row.ordinal !== null) node.style.setProperty('--tab', tabVar(row.ordinal));
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.className = 'toc-check';
  box.checked = row.checked;
  box.disabled = busy;
  box.setAttribute('aria-label', text.includeSection(row.title || text.fallbackTitle));
  box.addEventListener('change', () => {
    const next = new Set(selected);
    if (box.checked) next.add(row.flatIndex);
    else next.delete(row.flatIndex);
    selected = next;
    splitOutputs = null;
    render();
  });
  const badge = el('span', 'sig-index', row.file && row.ordinal !== null ? badgeText(row.ordinal) : '');
  if (!row.file) badge.classList.add('is-empty');
  const title = el('span', 'toc-title', row.title || text.fallbackTitle);
  title.title = row.title;
  const pages = row.end - row.start + 1;
  const range = el('span', 'toc-range', row.empty ? text.samePageEmpty : text.pageSpan(row.start, row.end, pages));
  node.append(box, badge, title, range);
  if (row.file) {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'split-name';
    input.id = `split-name-${row.flatIndex}`;
    input.value = nameOverrides.get(row.flatIndex) ?? generated;
    input.disabled = busy;
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', text.fileName);
    input.addEventListener('input', () => {
      nameOverrides.set(row.flatIndex, input.value);
      splitOutputs = null;
    });
    node.append(input);
  } else if (!row.empty) {
    node.append(el('div', 'toc-sub', row.inside ? text.insideFile : text.excluded));
  }
  return node;
}

function tabVar(ordinal: number): string {
  return `var(--tab-${((ordinal % TAB_COUNT) + TAB_COUNT) % TAB_COUNT})`;
}

function badgeText(ordinal: number): string {
  if (!prefix) return String(ordinal + 1);
  const total = fileRanges(loaded?.flat ?? [], selected, loaded?.pageCount ?? 1).filter((part) => !part.empty).length;
  return String(prefixStart + ordinal).padStart(prefixWidth(total, prefixStart), '0');
}

function pageBody(): HTMLElement {
  const box = el('div');
  const every = el('div', 'inline');
  every.style.marginTop = '16px';
  const input = document.createElement('input');
  input.type = 'number';
  input.min = '1';
  input.step = '1';
  input.inputMode = 'numeric';
  input.id = 'every-n';
  input.value = String(everyN);
  input.setAttribute('aria-label', copy().everyLabel);
  input.addEventListener('input', () => {
    const value = Number(input.value);
    if (Number.isInteger(value) && value > 0) everyN = value;
  });
  every.append(
    input,
    el('span', 'inline-label', copy().everyLabel),
    button(copy().apply, 'btn secondary', () => applyEvery(Number(input.value))),
  );

  const field = el('div', 'field');
  const label = el('label', '', copy().customRanges);
  label.setAttribute('for', 'ranges');
  const area = document.createElement('textarea');
  area.id = 'ranges';
  area.rows = 5;
  area.placeholder = copy().rangePlaceholder;
  area.value = pageInput;
  area.addEventListener('input', () => {
    pageInput = area.value;
  });
  field.append(label, area, el('p', 'help', copy().rangeHelp));
  const applyRow = el('div', 'row');
  applyRow.style.marginTop = '8px';
  applyRow.append(button(copy().apply, 'btn secondary', () => applyCustom(area.value)));
  field.append(applyRow);
  box.append(every, field, prefixCheck(), pagePreview());
  return box;
}

function pagePreview(): HTMLElement {
  if (!pageParts || pageParts.length === 0) return el('p', 'hint', copy().rangeEmpty);
  const list = el('ul', 'preview');
  const fileTitle = (part: PagePart) => part.title.trim() || ko.partTitle(part.start, part.end);
  const titles = pageParts.map((part) => part.title.trim() || copy().partTitle(part.start, part.end));
  const chosen = pageParts.filter((_, index) => pageChecked.has(index));
  const chosenTitles = chosen.map(fileTitle);
  const names = outputFileNames(chosenTitles, prefix, ko.fallbackTitle, prefixStart);
  const nameByIndex = new Map<number, string>();
  pageParts.forEach((_, index) => {
    if (!pageChecked.has(index)) return;
    const at = chosen.indexOf(pageParts![index]);
    if (at >= 0) nameByIndex.set(index, names[at]);
  });
  pageParts.forEach((part, index) => {
    const item = el('li');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = pageChecked.has(index);
    box.disabled = busy;
    box.addEventListener('change', () => {
      const next = new Set(pageChecked);
      if (box.checked) next.add(index);
      else next.delete(index);
      pageChecked = next;
      splitOutputs = null;
      render();
    });
    const text = el('div', 'name');
    text.append(el('div', 'filename', titles[index]), el('div', 'bm-file', nameByIndex.get(index) ?? ''));
    item.append(box, text, el('span', 'bm-range', copy().pageSpan(part.start, part.end, part.end - part.start + 1)));
    list.append(item);
  });
  return list;
}

function applyEvery(size: number): void {
  if (!loaded) return;
  const parsed = rangesEvery(loaded.pageCount, size);
  if (!parsed.ok) {
    splitError = rangeIssue(parsed.code);
    render();
    return;
  }
  everyN = size;
  setPageParts(parsed.parts);
}

function applyCustom(input: string): void {
  if (!loaded) return;
  pageInput = input;
  const parsed = parsePageRanges(input, loaded.pageCount);
  if (!parsed.ok) {
    splitError = rangeIssue(parsed.code);
    render();
    return;
  }
  setPageParts(parsed.parts);
}

function setPageParts(parts: PagePart[]): void {
  pageParts = parts;
  pageChecked = new Set(parts.map((_, index) => index));
  pageInput = formatPageParts(parts);
  splitError = null;
  splitOutputs = null;
  render();
}

function rememberPrefix(): void {
  savePrefixPref({ on: prefix, start: prefixStart });
}

function prefixCheck(): HTMLElement {
  const wrap = el('div', 'prefix-box');
  const label = el('label', 'check');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = prefix;
  box.disabled = busy;
  box.addEventListener('change', () => {
    prefix = box.checked;
    rememberPrefix();
    splitOutputs = null;
    render();
  });
  const text = el('span');
  text.append(document.createTextNode(`${copy().prefix} `), el('span', 'meta', copy().prefixExample(prefixStart)));
  label.append(box, text);
  wrap.append(label);
  if (!prefix) return wrap;
  const group = el('div', 'segment prefix-start');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', copy().prefixStartLabel);
  group.append(prefixStartButton(0, copy().prefixFrom00), prefixStartButton(1, copy().prefixFrom01));
  wrap.append(group);
  return wrap;
}

function prefixStartButton(start: 0 | 1, label: string): HTMLButtonElement {
  const node = button(label, 'prefix-start-btn', () => {
    if (prefixStart === start) return;
    prefixStart = start;
    rememberPrefix();
    splitOutputs = null;
    render();
  });
  node.setAttribute('aria-pressed', prefixStart === start ? 'true' : 'false');
  return node;
}

function splitExportCount(): number {
  if (!loaded) return 0;
  if (kind === 'bookmark') return fileRanges(loaded.flat, selected, loaded.pageCount).filter((part) => !part.empty).length;
  if (!pageParts) return 0;
  return pageParts.filter((_, index) => pageChecked.has(index)).length;
}

async function openSplit(files: File[]): Promise<void> {
  const file = files.find(isPdf);
  if (!file) {
    splitError = files.length ? 'type' : 'needFile';
    render();
    return;
  }
  busy = true;
  splitError = null;
  notice = null;
  splitOutputs = null;
  loaded = null;
  pendingName = file.name;
  releaseDownloads();
  render();
  try {
    const bytes = await readFile(file, (ratio) => {
      showProgress(ratio * 0.75, () => copy().readingPct(Math.round(ratio * 100)));
    });
    showProgress(0.85, () => copy().opening);
    const { pageCount, flat } = await readOutline(bytes);
    if (pageCount < 1) {
      splitError = 'empty';
      return;
    }
    adoptPdf(file, pageCount, flat);
  } catch (err) {
    console.error(err);
    splitError = jobCode(err);
    loaded = null;
  } finally {
    busy = false;
    pendingName = null;
    statusLabel = null;
    progressRatio = null;
    render();
  }
}

async function exportSplit(): Promise<void> {
  if (!loaded || busy) return;
  const pieces = kind === 'bookmark' ? bookmarkPieces() : pagePieces();
  if (!pieces) return;
  if (pieces.length === 0) {
    splitError = 'needPick';
    render();
    return;
  }
  busy = true;
  splitError = null;
  splitOutputs = null;
  releaseDownloads();
  render();
  try {
    showProgress(0.05, () => copy().opening);
    const bytes = await readFile(loaded.file, (ratio) => {
      showProgress(0.05 + ratio * 0.15, () => copy().readingPct(Math.round(ratio * 100)));
    });
    const buffer = bytes.buffer as ArrayBuffer;
    const done = await runJob({ op: 'split', buffer, pieces }, [buffer], paintJob);
    const made = done.files ?? [];
    splitOutputs = made.map((file, index) => ({
      filename: file.filename,
      blob: new Blob([file.buffer], { type: 'application/pdf' }),
      start: pieces[index]?.start,
      end: pieces[index]?.end,
      title: pieces[index]?.title,
    }));
    savedFiles = new Set();
    zipSaved = false;
    celebrate = true;
    focusResults = true;
  } catch (err) {
    console.error(err);
    splitError = jobCode(err);
  } finally {
    busy = false;
    statusLabel = null;
    progressRatio = null;
    render();
  }
}

function bookmarkPieces() {
  if (!loaded) return null;
  const plan = fileRanges(loaded.flat, selected, loaded.pageCount).filter((part) => !part.empty);
  const names = outputFileNames(
    plan.map((part) => part.title),
    prefix,
    ko.fallbackTitle,
    prefixStart,
  );
  return plan.map((part, index) => ({
    filename: chosenFilename(part.flatIndex, names[index]),
    title: part.title,
    start: part.start,
    end: part.end,
    outline: outlineForPart(loaded!.flat, part.flatIndex, part.start, part.end),
  }));
}

function pagePieces() {
  if (!loaded) return null;
  const area = document.querySelector<HTMLTextAreaElement>('#ranges');
  const source = area ? area.value : pageInput;
  let parts = pageParts;
  let checked = pageChecked;
  if (!parts || source.trim() !== formatPageParts(parts).trim()) {
    const parsed = parsePageRanges(source, loaded.pageCount);
    if (!parsed.ok) {
      splitError = rangeIssue(parsed.code);
      render();
      return null;
    }
    parts = parsed.parts;
    checked = new Set(parts.map((_, index) => index));
    pageParts = parts;
    pageChecked = checked;
    pageInput = formatPageParts(parts);
  }
  const chosen = parts.filter((_, index) => checked.has(index));
  const names = outputFileNames(
    chosen.map((part) => part.title.trim() || ko.partTitle(part.start, part.end)),
    prefix,
    ko.fallbackTitle,
    prefixStart,
  );
  return chosen.map((part, index) => ({
    filename: names[index],
    title: part.title.trim() || ko.partTitle(part.start, part.end),
    start: part.start,
    end: part.end,
    outline: [] as OutlineNode[],
  }));
}

function splitZipName(): string {
  const stem = sanitizeFilename(fileStem(loaded?.file.name ?? 'pdf'), 'pdf');
  return `${stem}${ko.splitZipSuffix}`;
}

function renderMerge(): HTMLElement {
  const stack = el('div', 'stack');
  stack.append(dropZone(copy().dropMerge, true, (files) => addMerge(files)));
  const card = el('div', 'card');
  const head = el('div', 'filebar');
  head.append(el('h2', '', copy().tabMerge));
  if (mergeItems.length > 0) {
    head.append(
      button(copy().clearList, 'btn ghost', () => {
        mergeItems = [];
        mergeOutputs = null;
        mergeError = null;
        releaseDownloads();
        render();
      }),
    );
  }
  card.append(head, el('p', 'hint', copy().mergeHint));
  if (mergeItems.length === 0) card.append(el('p', 'hint', copy().emptyMerge));
  else card.append(mergeList());
  card.append(
    actionBar(copy().mergeRun, () => void runMerge(), readyMerge().length < 2),
  );
  stack.append(card, statusBlock());
  if (mergeError) stack.append(banner(mergeIssueText(mergeError), 'error'));
  if (mergeOutputs && mergeOutputs.length > 0) stack.append(resultCard(mergeOutputs, null, copy().mergeKicker));
  return stack;
}

function readyMerge(): MergeItem[] {
  return mergeItems.filter((item) => item.pageCount !== null && !item.error && item.outline);
}

function mergeList(): HTMLElement {
  const list = el('div', 'merge-list');
  list.id = 'merge-list';
  mergeItems.forEach((item, index) => {
    const row = el('div', 'merge-item');
    row.dataset.index = String(index);
    const handle = el('span', 'handle');
    handle.title = copy().dragHandle;
    handle.append(el('i'), el('i'), el('i'));
    const body = el('div', 'merge-body');
    const meta = item.error
      ? itemIssueText(item.error)
      : item.pageCount === null
        ? copy().readingRow
        : copy().fileMeta(item.pageCount, item.outline?.length ? countNodes(item.outline) : 0, formatBytes(item.file.size));
    body.append(el('div', 'merge-name', item.file.name), el('div', 'meta', meta));
    const actions = el('div', 'merge-actions');
    actions.append(
      button(copy().moveUp, 'btn ghost', () => reorder(index, index - 1), index === 0),
      button(copy().moveDown, 'btn ghost', () => reorder(index, index + 1), index === mergeItems.length - 1),
      button(copy().remove, 'btn ghost', () => {
        mergeItems = mergeItems.filter((entry) => entry.id !== item.id);
        mergeOutputs = null;
        render();
      }),
    );
    body.append(actions);
    row.append(handle, body);
    list.append(row);
  });
  bindDrag(list);
  return list;
}

function countNodes(nodes: OutlineNode[]): number {
  return nodes.reduce((sum, node) => sum + 1 + countNodes(node.children), 0);
}

function reorder(from: number, to: number): void {
  if (busy || to < 0 || to >= mergeItems.length || from === to) return;
  const next = mergeItems.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  mergeItems = next;
  mergeOutputs = null;
  render();
}

function bindDrag(list: HTMLElement): void {
  let drag: { from: number; over: number; height: number; startY: number; pointerId: number } | null = null;
  const rows = () => [...list.querySelectorAll<HTMLElement>('.merge-item')];
  list.addEventListener('pointerdown', (event) => {
    if (busy || event.button !== 0) return;
    const handle = (event.target as HTMLElement).closest('.handle');
    if (!handle) return;
    const row = handle.closest('.merge-item') as HTMLElement;
    drag = {
      from: Number(row.dataset.index),
      over: Number(row.dataset.index),
      height: row.getBoundingClientRect().height + 8,
      startY: event.clientY,
      pointerId: event.pointerId,
    };
    row.classList.add('is-dragging');
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  list.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const shift = Math.round((event.clientY - drag.startY) / drag.height);
    const over = Math.max(0, Math.min(mergeItems.length - 1, drag.from + shift));
    drag.over = over;
    rows().forEach((row, index) => {
      let offset = 0;
      if (index === drag!.from) offset = (over - drag!.from) * drag!.height;
      else if (drag!.from < over && index > drag!.from && index <= over) offset = -drag!.height;
      else if (drag!.from > over && index < drag!.from && index >= over) offset = drag!.height;
      row.style.transform = offset ? `translateY(${offset}px)` : '';
    });
  });
  const finish = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const { from, over } = drag;
    drag = null;
    if (from !== over) reorder(from, over);
    else {
      rows().forEach((row) => {
        row.style.transform = '';
        row.classList.remove('is-dragging');
      });
    }
  };
  list.addEventListener('pointerup', finish);
  list.addEventListener('pointercancel', finish);
}

function addMerge(files: File[]): void {
  const pdfs = files.filter(isPdf);
  if (pdfs.length === 0) {
    mergeError = 'type';
    render();
    return;
  }
  mergeError = null;
  for (const file of pdfs) {
    const item: MergeItem = { id: `m${++idSeq}`, file, pageCount: null, outline: null, error: null };
    mergeItems = [...mergeItems, item];
    mergeQueue = mergeQueue.then(() => readMergeItem(item));
  }
  mergeOutputs = null;
  render();
}

async function readMergeItem(item: MergeItem): Promise<void> {
  if (!mergeItems.some((entry) => entry.id === item.id)) return;
  try {
    const bytes = await readFile(item.file, (ratio) => {
      if (tab === 'merge') showProgress(ratio, () => copy().readingPct(Math.round(ratio * 100)));
    });
    if (!mergeItems.some((entry) => entry.id === item.id)) return;
    const { pageCount, flat } = await readOutline(bytes);
    if (!mergeItems.some((entry) => entry.id === item.id)) return;
    if (pageCount < 1) item.error = 'empty';
    else {
      item.pageCount = pageCount;
      item.outline = flatToTree(flat);
    }
  } catch (err) {
    console.error(err);
    item.error = jobCode(err);
  } finally {
    if (tab === 'merge' && !busy) {
      statusLabel = null;
      progressRatio = null;
      render();
    }
  }
}

async function runMerge(): Promise<void> {
  if (busy) return;
  if (mergeItems.some((item) => item.pageCount === null && !item.error)) {
    mergeError = 'reading';
    render();
    return;
  }
  const ready = readyMerge();
  if (ready.length < 2) {
    mergeError = 'needTwo';
    render();
    return;
  }
  busy = true;
  mergeError = null;
  mergeOutputs = null;
  releaseDownloads();
  render();
  try {
    const files = [];
    const transfer: ArrayBuffer[] = [];
    for (let index = 0; index < ready.length; index += 1) {
      const item = ready[index];
      showProgress(index / ready.length * 0.2, () => copy().readingPct(Math.round((index / ready.length) * 100)));
      const bytes = await readFile(item.file, () => {});
      const buffer = bytes.buffer as ArrayBuffer;
      files.push({
        title: fileStem(item.file.name),
        buffer,
        outline: item.outline ?? [],
      });
      transfer.push(buffer);
    }
    const done = await runJob({ op: 'merge', files }, transfer, paintJob);
    const name = `${sanitizeFilename(fileStem(ready[0].file.name), 'pdf')}${ko.mergedSuffix}`;
    mergeOutputs = [
      {
        filename: name,
        blob: new Blob([done.buffer!], { type: 'application/pdf' }),
      },
    ];
    celebrate = true;
    focusResults = true;
  } catch (err) {
    console.error(err);
    mergeError = jobCode(err);
  } finally {
    busy = false;
    statusLabel = null;
    progressRatio = null;
    render();
  }
}

function resultCard(files: OutputFile[], zipName: string | null, kicker: string): HTMLElement {
  const card = el('section', 'card result-sheet');
  card.id = 'split-results';
  const settling = celebrate;
  celebrate = false;
  if (settling) {
    if (!prefersReducedMotion()) card.classList.add('is-settling');
    card.setAttribute('aria-live', 'polite');
  }
  const title = files.length === 1 && !zipName ? copy().mergeDone : copy().resultSplit(files.length);
  const head = el('div', 'result-head');
  head.append(el('p', 'result-kicker', kicker), el('h2', '', title));
  if (zipName) head.append(el('p', 'meta', copy().resultHint));
  const list = el('ul', 'results');
  files.forEach((file, index) => {
    const item = el('li');
    item.classList.add('sig');
    item.style.setProperty('--tab', tabVar(index));
    const body = el('div', 'result-name');
    body.append(el('div', 'sig-file', file.filename));
    if (file.start !== undefined && file.end !== undefined) {
      body.append(el('div', 'sig-meta', copy().pageSpan(file.start, file.end, file.end - file.start + 1)));
    }
    if (file.title) body.append(el('div', 'bm-file', shownTitle(file.title, file.start, file.end)));
    const saved = savedFiles.has(file.filename);
    const save = button(saved ? copy().saved : copy().saveOne, saved ? 'btn secondary is-saved' : 'btn secondary', () => {
      savedFiles = new Set(savedFiles);
      savedFiles.add(file.filename);
      downloadBlob(file.blob, file.filename);
      render();
    });
    if (saved) {
      save.setAttribute('aria-label', copy().saveAgain);
      save.title = copy().saveAgain;
    }
    item.append(el('span', 'sig-index', String(index + 1).padStart(2, '0')), body, save);
    list.append(item);
  });
  card.append(head, list);
  if (zipName && files.length > 1) {
    const bar = el('div', 'action-bar');
    const zip = button(
      zipSaved ? copy().zipSaved : copy().saveZipAll,
      zipSaved ? 'btn primary is-saved' : 'btn primary',
      () => void zipOutputs(files, zipName),
    );
    if (zipSaved) zip.title = copy().saveZipAll;
    bar.append(zip);
    card.append(bar);
  } else if (files.length === 1) {
    const bar = el('div', 'action-bar');
    const label = zipName ? copy().exportOne : copy().downloadMerged;
    const file = files[0];
    const saved = savedFiles.has(file.filename);
    bar.append(button(saved ? copy().saved : label, saved ? 'btn primary is-saved' : 'btn primary', () => {
      savedFiles = new Set(savedFiles);
      savedFiles.add(file.filename);
      downloadBlob(file.blob, file.filename);
      render();
    }));
    card.append(bar);
  }
  return card;
}

async function zipOutputs(files: OutputFile[], filename: string): Promise<void> {
  if (busy) return;
  busy = true;
  render();
  try {
    showProgress(null, () => copy().zipping);
    const payload = [];
    const transfer: ArrayBuffer[] = [];
    for (const file of files) {
      const buffer = await file.blob.arrayBuffer();
      payload.push({ filename: file.filename, buffer });
      transfer.push(buffer);
    }
    const done = await runJob({ op: 'zip', files: payload }, transfer, paintJob);
    downloadBlob(new Blob([done.buffer!], { type: 'application/zip' }), filename);
    zipSaved = true;
  } catch (err) {
    console.error(err);
    splitError = jobCode(err);
  } finally {
    busy = false;
    statusLabel = null;
    progressRatio = null;
    render();
  }
}

function actionBar(label: string, onClick: () => void, disabled: boolean): HTMLElement {
  const bar = el('div', 'action-bar');
  bar.append(button(label, 'btn primary', onClick, disabled));
  return bar;
}

function currentStatus(): string {
  return statusLabel ? statusLabel() : '';
}

function statusBlock(): HTMLElement {
  const text = currentStatus();
  const box = el('div');
  const status = el('p', 'status', text);
  status.id = 'status';
  status.setAttribute('aria-live', 'polite');
  status.hidden = !text;
  const progress = el('div', 'progress');
  progress.id = 'progress';
  progress.setAttribute('role', 'progressbar');
  progress.setAttribute('aria-valuemin', '0');
  progress.setAttribute('aria-valuemax', '100');
  progress.hidden = !busy;
  if (text) progress.setAttribute('aria-valuetext', text);
  const bar = el('div');
  bar.id = 'bar';
  if (progressRatio === null) bar.classList.add('indeterminate');
  else {
    bar.style.width = `${Math.round(progressRatio * 100)}%`;
    progress.setAttribute('aria-valuenow', String(Math.round(progressRatio * 100)));
  }
  progress.append(bar);
  box.append(status, progress);
  return box;
}

function showProgress(ratio: number | null, label: () => string): void {
  statusLabel = label;
  progressRatio = ratio;
  const text = label();
  const status = document.getElementById('status');
  const progress = document.getElementById('progress');
  const bar = document.getElementById('bar');
  if (status) {
    status.hidden = !text;
    status.textContent = text;
  }
  if (progress) {
    progress.hidden = false;
    if (ratio === null) progress.removeAttribute('aria-valuenow');
    else progress.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
    if (text) progress.setAttribute('aria-valuetext', text);
    else progress.removeAttribute('aria-valuetext');
  }
  if (bar) {
    bar.classList.toggle('indeterminate', ratio === null);
    bar.style.width = ratio === null ? '' : `${Math.round(ratio * 100)}%`;
  }
}

function paintJob(progress: ProgressEvent): void {
  if (progress.phase === 'zip') {
    showProgress(null, () => copy().zipping);
    return;
  }
  if (progress.phase === 'load') {
    showProgress(0.2, () => copy().opening);
    return;
  }
  if (progress.phase === 'file') {
    const ratio = progress.total > 0 ? progress.done / progress.total : 0;
    showProgress(0.15 + ratio * 0.8, () => copy().merging(progress.done, progress.total));
    return;
  }
  const ratio = progress.total > 0 ? progress.done / progress.total : 0;
  showProgress(0.15 + ratio * 0.8, () => copy().progressSplit(progress.done, progress.total, progress.title));
}

function banner(text: string, tone: 'error' | 'notice'): HTMLElement {
  const node = el('p', `banner ${tone}`, text);
  if (tone === 'error') node.setAttribute('role', 'alert');
  return node;
}

function dropZone(label: string, multiple: boolean, onFiles: (files: File[]) => void): HTMLElement {
  const input = document.createElement('input');
  input.className = 'file-input';
  input.type = 'file';
  input.accept = 'application/pdf,.pdf';
  input.multiple = multiple;
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  input.addEventListener('change', () => {
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length > 0) onFiles(files);
  });
  const zone = el('div', 'drop');
  const pick = button(multiple ? copy().addFiles : copy().chooseFile, 'btn secondary', () => input.click());
  const ribbon = el('span', 'drop-ribbon');
  ribbon.setAttribute('aria-hidden', 'true');
  zone.append(ribbon, el('p', 'drop-label', label), pick, input);
  zone.addEventListener('click', (event) => {
    if ((event.target as HTMLElement).closest('button, input')) return;
    if (!busy) input.click();
  });
  zone.addEventListener('dragover', (event) => {
    event.preventDefault();
    zone.classList.add('hot');
  });
  zone.addEventListener('dragleave', () => zone.classList.remove('hot'));
  zone.addEventListener('drop', (event) => {
    event.preventDefault();
    zone.classList.remove('hot');
    if (busy) return;
    const files = [...(event.dataTransfer?.files ?? [])];
    if (files.length > 0) onFiles(files);
  });
  return zone;
}

function jobCode(err: unknown): JobErrorCode {
  return err instanceof JobError ? err.code : errorCodeFrom(err);
}

function rangeIssue(code: RangeErrorCode): SplitIssue {
  if (code === 'empty') return 'range-empty';
  if (code === 'order') return 'range-order';
  if (code === 'bounds') return 'range-bounds';
  return 'range-format';
}

function splitIssueText(code: SplitIssue): string {
  const text = copy();
  switch (code) {
    case 'type':
      return text.errType;
    case 'needFile':
      return text.errNeedFile;
    case 'empty':
      return text.errEmpty;
    case 'needPick':
      return text.errNeedPick;
    case 'range-empty':
      return text.errRangeEmpty;
    case 'range-format':
      return text.errRangeFormat;
    case 'range-order':
      return text.errRangeOrder;
    case 'range-bounds':
      return text.errRangeBounds;
    case 'encrypted':
      return text.errEncrypted;
    case 'read':
      return text.errRead;
    case 'process':
      return text.errProcess;
  }
}

function mergeIssueText(code: MergeIssue): string {
  const text = copy();
  switch (code) {
    case 'type':
      return text.errType;
    case 'reading':
      return text.errReading;
    case 'needTwo':
      return text.errNeedTwo;
    case 'encrypted':
      return text.errEncrypted;
    case 'read':
      return text.errRead;
    case 'process':
      return text.errProcess;
  }
}

function itemIssueText(code: ItemIssue): string {
  if (code === 'empty') return copy().errEmpty;
  return splitIssueText(code);
}

/** Show a generated Korean filename label in the active language. Bookmark titles stay as written. */
function shownTitle(title: string, start?: number, end?: number): string {
  if (start !== undefined && end !== undefined && title === ko.partTitle(start, end)) return copy().partTitle(start, end);
  if (title === ko.fallbackTitle) return copy().fallbackTitle;
  return title;
}

function renderFooter(): HTMLElement {
  const footer = el('footer', 'site-footer');
  footer.append(el('span', 'site-credit', copy().footerCredit(AUTHOR)), footerSep(), footerLink(copy().footerRepo, REPO_URL, copy().footerRepoAria));
  const blog = visibleBlogUrl();
  if (blog) footer.append(footerSep(), footerLink(copy().footerBlog, blog, copy().footerBlogAria));
  return footer;
}

function footerSep(): HTMLElement {
  const sep = el('span', 'site-sep', '·');
  sep.setAttribute('aria-hidden', 'true');
  return sep;
}

function footerLink(label: string, href: string, ariaLabel: string): HTMLAnchorElement {
  const link = document.createElement('a');
  link.className = 'site-link';
  link.href = href;
  link.textContent = label;
  link.target = '_blank';
  link.rel = 'noreferrer noopener';
  link.setAttribute('aria-label', ariaLabel);
  return link;
}

function captureFocus(): { id: string; start: number | null; end: number | null } | null {
  const node = document.activeElement;
  if (!(node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) || !node.id) return null;
  return { id: node.id, start: node.selectionStart, end: node.selectionEnd };
}

function restoreFocus(saved: { id: string; start: number | null; end: number | null } | null): void {
  if (!saved) return;
  const node = document.getElementById(saved.id);
  if (!(node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement)) return;
  node.focus({ preventScroll: true });
  if (node instanceof HTMLTextAreaElement || node.type === 'text' || node.type === 'search') {
    const start = saved.start ?? node.value.length;
    const end = saved.end ?? start;
    node.setSelectionRange(start, end);
  }
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function button(label: string, className: string, onClick: () => void, disabled = false): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  const extra = className.replace(/\bbtn\b/g, '').trim();
  node.className = extra ? `btn ${extra}` : 'btn';
  node.textContent = label;
  node.disabled = disabled || busy;
  node.addEventListener('click', (event) => {
    event.stopPropagation();
    onClick();
  });
  return node;
}

function el(tag: string, className = '', text = ''): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
