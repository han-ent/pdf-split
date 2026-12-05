import { catalogFor, getLang, type Catalog } from '../i18n';
import {
  addMark,
  canIndent,
  canMoveSibling,
  canOutdent,
  deleteMark,
  indentMark,
  marksFromFlat,
  marksToFlat,
  marksToOutline,
  moveBlockTo,
  moveSibling,
  outdentMark,
  pageHasMark,
  renameMark,
  gapFromBands,
  type EditMark,
} from '../lib/bookmarkEdit';
import { errorCodeFrom, type JobErrorCode } from '../lib/errors';
import { fileStem, formatBytes } from '../lib/format';
import { downloadBlob, isPdf, readFile } from '../lib/files';
import { sanitizeFilename } from '../lib/filenames';
import { openPdf, type PdfjsDoc } from '../lib/outlineRead';
import { loadPdfjs } from '../lib/pdfjsClient';
import { saveWithOutline } from '../lib/saveOutline';
import type { FlatBookmark } from '../lib/types';

export interface BookmarkHost {
  render(): void;
  handoff(file: File, pageCount: number, flat: FlatBookmark[]): void;
  isAppBusy(): boolean;
  tab(): string;
}

type PaneIssue = 'type' | 'empty' | JobErrorCode;

const PREVIEW_WIDTH = 1400;
const THUMB_WIDTH = 160;

let host: BookmarkHost | null = null;
let installed = false;
let busy = false;
let file: File | null = null;
let bytes: Uint8Array | null = null;
let preview: PdfjsDoc | null = null;
let pageCount = 0;
let currentPage = 1;
let marks: EditMark[] = [];
let activeId: string | null = null;
let quickAdd = false;
let saved = false;
let error: PaneIssue | null = null;
let openingName: string | null = null;
let statusLabel: (() => string) | null = null;
let statusRatio: number | null = null;
let pendingFocusId: string | null = null;
let openGeneration = 0;
let idSeq = 0;
let pumpToken = 0;
let paintChain: Promise<void> = Promise.resolve();
const previewCache = new Map<number, string>();
const previewOrder: number[] = [];
const thumbCache = new Map<number, string>();

export function bookmarkBusy(): boolean {
  return busy;
}

export function installBookmarkTab(next: BookmarkHost): void {
  host = next;
  if (installed) return;
  installed = true;
  window.addEventListener('keydown', onKey);
}

export function renderBookmarkPane(): HTMLElement {
  const stack = el('div', 'stack');
  stack.id = 'bookmark-pane';
  if (!file) {
    stack.append(dropZone());
    if (openingName) {
      const card = el('div', 'card');
      card.append(el('div', 'filename', openingName), el('p', 'meta', copy().opening));
      stack.append(card);
    }
  } else {
    stack.append(fileBar(), toolbar(), stage(), actionBar());
  }
  stack.append(statusBlock());
  if (error) stack.append(banner(issueText(error)));
  return stack;
}

export function mountBookmarkPane(): void {
  if (!document.getElementById('bookmark-pane') || !file) return;
  const list = document.getElementById('bm-list');
  if (list) bindListDrag(list);
  revealCurrent();
  focusPending();
  schedulePaint();
}

function copy(): Catalog {
  return catalogFor(getLang());
}

function nextId(): string {
  idSeq += 1;
  return `m${idSeq}`;
}

function requestRender(): void {
  host?.render();
}

function titledMarks(): EditMark[] {
  const text = copy();
  return marks.map((mark) => ({
    ...mark,
    title: mark.title.trim() || text.bmDefaultTitle(mark.page),
  }));
}

function showPage(page: number): void {
  if (!pageCount) return;
  const next = Math.max(1, Math.min(pageCount, Math.floor(page) || currentPage));
  if (next === currentPage) return;
  currentPage = next;
  if (quickAdd && !pageHasMark(marks, next)) {
    const id = nextId();
    marks = addMark(marks, next, copy().bmDefaultTitle(next), id, pageCount);
    activeId = id;
    pendingFocusId = id;
    saved = false;
  }
  requestRender();
}

function addAtCurrent(): void {
  if (!file || busy) return;
  const id = nextId();
  marks = addMark(marks, currentPage, copy().bmDefaultTitle(currentPage), id, pageCount);
  activeId = id;
  pendingFocusId = id;
  saved = false;
  requestRender();
}

function commit(next: EditMark[], id: string | null): void {
  marks = next;
  activeId = id;
  saved = false;
  requestRender();
}

function activate(mark: EditMark): void {
  activeId = mark.id;
  if (mark.page !== currentPage) showPage(mark.page);
  else requestRender();
}

function confirmTitle(): void {
  const node = document.activeElement;
  if (node instanceof HTMLElement) node.blur();
  if (quickAdd && currentPage < pageCount) showPage(currentPage + 1);
}

function onKey(event: KeyboardEvent): void {
  if (!host || host.tab() !== 'bookmark' || !file || busy) return;
  if (event.metaKey || event.ctrlKey) return;
  const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement;
  if (event.altKey) {
    if (typing || !activeId) return;
    if (event.key === 'ArrowRight' && canIndent(marks, activeId)) {
      event.preventDefault();
      commit(indentMark(marks, activeId), activeId);
    } else if (event.key === 'ArrowLeft' && canOutdent(marks, activeId)) {
      event.preventDefault();
      commit(outdentMark(marks, activeId), activeId);
    } else if (event.key === 'ArrowUp' && canMoveSibling(marks, activeId, -1)) {
      event.preventDefault();
      commit(moveSibling(marks, activeId, -1), activeId);
    } else if (event.key === 'ArrowDown' && canMoveSibling(marks, activeId, 1)) {
      event.preventDefault();
      commit(moveSibling(marks, activeId, 1), activeId);
    }
    return;
  }
  if (typing) {
    if (
      event.key === 'Enter' &&
      !event.repeat &&
      event.target instanceof HTMLInputElement &&
      event.target.classList.contains('bm-title')
    ) {
      event.preventDefault();
      confirmTitle();
    } else if (event.key === 'Escape' && event.target instanceof HTMLElement) {
      event.target.blur();
    }
    return;
  }
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
    event.preventDefault();
    showPage(currentPage + 1);
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
    event.preventDefault();
    showPage(currentPage - 1);
  } else if (!event.repeat && (event.key === 'b' || event.key === 'B' || event.key === 'ㅠ')) {
    event.preventDefault();
    addAtCurrent();
  }
}

async function closePreview(): Promise<void> {
  pumpToken += 1;
  const doc = preview;
  preview = null;
  if (!doc) return;
  await doc.destroy().catch(() => undefined);
}

function resetCaches(): void {
  previewCache.clear();
  previewOrder.length = 0;
  thumbCache.clear();
}

async function openFiles(files: File[]): Promise<void> {
  const picked = files.find(isPdf);
  if (!picked) {
    error = files.length ? 'type' : null;
    requestRender();
    return;
  }
  const generation = ++openGeneration;
  busy = true;
  error = null;
  openingName = picked.name;
  statusLabel = () => copy().opening;
  statusRatio = null;
  requestRender();
  try {
    const data = await readFile(picked, (ratio) => {
      if (generation !== openGeneration) return;
      showStatus(() => copy().readingPct(Math.round(ratio * 100)), ratio);
    });
    if (generation !== openGeneration) return;
    showStatus(() => copy().opening, 0.9);
    const opened = await openPdf(data);
    if (generation !== openGeneration) {
      await opened.doc.destroy();
      return;
    }
    if (opened.pageCount < 1) {
      await opened.doc.destroy();
      error = 'empty';
      return;
    }
    await closePreview();
    if (generation !== openGeneration) {
      await opened.doc.destroy();
      return;
    }
    file = picked;
    bytes = data;
    pageCount = opened.pageCount;
    currentPage = 1;
    marks = marksFromFlat(opened.flat, () => nextId());
    activeId = marks[0]?.id ?? null;
    saved = false;
    resetCaches();
    preview = opened.doc;
  } catch (err) {
    console.error(err);
    if (generation !== openGeneration) return;
    error = errorCodeFrom(err);
    file = null;
    bytes = null;
    marks = [];
    pageCount = 0;
    activeId = null;
    await closePreview();
  } finally {
    if (generation === openGeneration) {
      busy = false;
      openingName = null;
      statusLabel = null;
      statusRatio = null;
      requestRender();
    }
  }
}

async function chooseAnother(): Promise<void> {
  if (busy) return;
  openGeneration += 1;
  await closePreview();
  file = null;
  bytes = null;
  marks = [];
  pageCount = 0;
  currentPage = 1;
  activeId = null;
  error = null;
  saved = false;
  resetCaches();
  requestRender();
}

async function savePdf(): Promise<void> {
  if (!file || !bytes || busy) return;
  busy = true;
  error = null;
  statusLabel = () => copy().bmSaving;
  statusRatio = null;
  requestRender();
  try {
    const out = await saveWithOutline(bytes, marksToOutline(titledMarks()));
    const packed = new Uint8Array(out.byteLength);
    packed.set(out);
    const filename = `${sanitizeFilename(fileStem(file.name), 'pdf')}${copy().bookmarkSuffix}`;
    downloadBlob(new Blob([packed.buffer], { type: 'application/pdf' }), filename);
    saved = true;
  } catch (err) {
    console.error(err);
    error = errorCodeFrom(err);
  } finally {
    busy = false;
    statusLabel = null;
    statusRatio = null;
    requestRender();
  }
}

function splitNow(): void {
  if (!file || busy || host?.isAppBusy()) return;
  host?.handoff(file, pageCount, marksToFlat(titledMarks()));
}

function rememberPreview(page: number, url: string): void {
  const existing = previewOrder.indexOf(page);
  if (existing >= 0) previewOrder.splice(existing, 1);
  previewOrder.push(page);
  previewCache.set(page, url);
  while (previewOrder.length > 10) {
    const old = previewOrder.shift();
    if (old !== undefined) previewCache.delete(old);
  }
}

function pageOrder(current: number, total: number): number[] {
  const order = [current];
  for (let distance = 1; order.length < total; distance += 1) {
    if (current - distance >= 1) order.push(current - distance);
    if (current + distance <= total) order.push(current + distance);
  }
  return order;
}

async function raster(pageNumber: number, targetWidth: number, quality: number): Promise<string> {
  if (!preview) throw new Error('closed');
  const page = await preview.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: targetWidth / base.width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('canvas');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: context, viewport }).promise;
  return canvas.toDataURL('image/jpeg', quality);
}

function schedulePaint(): void {
  const token = ++pumpToken;
  paintChain = paintChain.then(() => runPaint(token), () => runPaint(token));
}

async function runPaint(token: number): Promise<void> {
  const doc = preview;
  const page = currentPage;
  if (!doc || token !== pumpToken) return;
  if (!previewCache.has(page)) {
    try {
      const url = await raster(page, PREVIEW_WIDTH, 0.92);
      if (token !== pumpToken || preview !== doc) return;
      rememberPreview(page, url);
    } catch (err) {
      if (!renderCancelled(err)) console.error(err);
    }
  }
  const live = document.getElementById('bm-preview-img');
  const previewUrl = previewCache.get(page);
  if (live instanceof HTMLImageElement && previewUrl) live.src = previewUrl;
  for (const thumb of pageOrder(page, pageCount)) {
    if (token !== pumpToken || preview !== doc) return;
    if (!thumbCache.has(thumb)) {
      try {
        const url = await raster(thumb, THUMB_WIDTH, 0.72);
        if (token !== pumpToken) return;
        thumbCache.set(thumb, url);
      } catch (err) {
        if (!renderCancelled(err)) console.error(err);
        continue;
      }
    }
    const slot = document.querySelector<HTMLImageElement>(`img[data-bm-thumb="${thumb}"]`);
    const url = thumbCache.get(thumb);
    if (slot && url) slot.src = url;
  }
}

function fileBar(): HTMLElement {
  const card = el('div', 'card filebar');
  const text = el('div');
  text.append(
    el('div', 'filename', file!.name),
    el('p', 'meta', copy().fileMeta(pageCount, marks.length, formatBytes(file!.size))),
  );
  card.append(text, btn(copy().otherFile, 'btn secondary', () => void chooseAnother()));
  return card;
}

function toolbar(): HTMLElement {
  const text = copy();
  const bar = el('div', 'bm-toolbar');
  bar.append(btn(text.bmAdd, 'btn secondary bm-add', addAtCurrent));
  const label = el('label', 'check bm-quick');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.id = 'bm-quick';
  box.checked = quickAdd;
  box.disabled = busy;
  box.addEventListener('change', () => {
    quickAdd = box.checked;
  });
  const caption = el('span');
  caption.append(document.createTextNode(text.bmQuick));
  label.append(box, caption);
  bar.append(label, el('p', 'hint bm-keys', text.bmKeys));
  return bar;
}

function stage(): HTMLElement {
  const box = el('div', 'bm-stage');
  const thumbs = el('div', 'bm-thumbs');
  thumbs.id = 'bm-thumbs';
  thumbs.setAttribute('aria-label', copy().bmThumbs);
  for (let page = 1; page <= pageCount; page += 1) thumbs.append(thumbButton(page));
  box.append(thumbs, previewPane(), editor());
  return box;
}

function thumbButton(page: number): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'bm-thumb';
  button.disabled = busy;
  if (page === currentPage) button.setAttribute('aria-current', 'true');
  button.setAttribute('aria-label', copy().bmThumb(page));
  button.addEventListener('click', () => showPage(page));
  const image = document.createElement('img');
  image.alt = '';
  image.dataset.bmThumb = String(page);
  const url = thumbCache.get(page);
  if (url) image.src = url;
  button.append(image, el('span', 'bm-thumb-num', String(page)));
  return button;
}

function previewPane(): HTMLElement {
  const text = copy();
  const box = el('section', 'bm-preview');
  box.setAttribute('aria-label', text.bmPreview);
  const frame = el('div', 'bm-preview-frame');
  const image = document.createElement('img');
  image.id = 'bm-preview-img';
  image.className = 'bm-preview-img';
  image.alt = `${text.bmPreview}, ${text.bmPageStatus(currentPage, pageCount)}`;
  const cached = previewCache.get(currentPage);
  if (cached) image.src = cached;
  frame.append(image);
  const nav = el('div', 'bm-nav');
  nav.append(
    btn(text.bmPrev, 'btn secondary', () => showPage(currentPage - 1), currentPage <= 1),
    pageField(),
    btn(text.bmNext, 'btn secondary', () => showPage(currentPage + 1), currentPage >= pageCount),
  );
  box.append(el('h2', 'pane-title', text.bmPreview), frame, nav);
  return box;
}

function pageField(): HTMLElement {
  const wrap = el('div', 'bm-page-label');
  const input = document.createElement('input');
  input.id = 'bm-page';
  input.className = 'bm-page';
  input.inputMode = 'numeric';
  input.autocomplete = 'off';
  input.value = String(currentPage);
  input.disabled = busy;
  input.setAttribute('aria-label', copy().bmPageLabel);
  const go = () => {
    const value = Number(input.value);
    if (Number.isInteger(value) && value > 0) showPage(value);
  };
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    go();
  });
  input.addEventListener('change', go);
  wrap.append(input, el('span', 'bm-page-total', copy().bmPageTotal(pageCount)));
  return wrap;
}

function editor(): HTMLElement {
  const text = copy();
  const box = el('section', 'bm-editor');
  const head = el('div', 'bm-list-head');
  head.append(el('h2', 'pane-title', text.bmList), el('p', 'meta', text.bmCount(marks.length)));
  const list = el('div', 'bm-list');
  list.id = 'bm-list';
  list.setAttribute('role', 'list');
  list.setAttribute('aria-label', text.bmList);
  if (marks.length === 0) list.append(el('p', 'window-empty', text.bmEmpty));
  marks.forEach((mark, index) => list.append(markRow(mark, index)));
  box.append(head, list);
  return box;
}

function markRow(mark: EditMark, index: number): HTMLElement {
  const text = copy();
  const row = el('div', 'bm-item');
  row.dataset.id = mark.id;
  row.dataset.index = String(index);
  row.setAttribute('role', 'listitem');
  row.setAttribute('aria-level', String(mark.level));
  row.style.setProperty('--depth', String(Math.min(mark.level - 1, 6)));
  if (mark.id === activeId) row.classList.add('is-active');
  if (mark.page === currentPage) row.classList.add('is-here');
  row.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest('button, input, label, a')) return;
    activate(mark);
  });

  const handle = el('span', 'bm-handle');
  handle.title = text.dragHandle;
  handle.setAttribute('aria-label', text.dragHandle);
  handle.append(el('i'), el('i'), el('i'));

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'bm-title';
  input.id = `bm-title-${mark.id}`;
  input.value = mark.title;
  input.disabled = busy;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-label', text.bmTitle);
  let composing = false;
  input.addEventListener('compositionstart', () => {
    composing = true;
  });
  input.addEventListener('compositionend', () => {
    composing = false;
    marks = renameMark(marks, mark.id, input.value);
    saved = false;
  });
  input.addEventListener('input', () => {
    if (composing) return;
    marks = renameMark(marks, mark.id, input.value);
    saved = false;
  });
  input.addEventListener('focus', () => {
    activeId = mark.id;
  });

  const jump = btn(text.bmPageJump(mark.page), 'btn ghost', () => activate(mark));
  jump.setAttribute('aria-label', text.bmGoto(mark.title.trim() || text.bmDefaultTitle(mark.page), mark.page));
  const actions = el('div', 'bm-actions');
  actions.append(
    jump,
    btn(text.moveUp, 'btn ghost', () => commit(moveSibling(marks, mark.id, -1), mark.id), !canMoveSibling(marks, mark.id, -1)),
    btn(text.moveDown, 'btn ghost', () => commit(moveSibling(marks, mark.id, 1), mark.id), !canMoveSibling(marks, mark.id, 1)),
    btn(text.bmIndent, 'btn ghost', () => commit(indentMark(marks, mark.id), mark.id), !canIndent(marks, mark.id)),
    btn(text.bmOutdent, 'btn ghost', () => commit(outdentMark(marks, mark.id), mark.id), !canOutdent(marks, mark.id)),
    btn(text.bmDelete, 'btn ghost', () => {
      const next = deleteMark(marks, mark.id);
      const neighbor = next[Math.min(index, Math.max(0, next.length - 1))]?.id ?? null;
      commit(next, activeId === mark.id ? neighbor : activeId);
    }),
  );
  const body = el('div', 'bm-body');
  body.append(input, actions);
  row.append(handle, body);
  return row;
}

function actionBar(): HTMLElement {
  const text = copy();
  const bar = el('div', 'action-bar');
  const save = btn(saved ? text.saved : text.bmSave, saved ? 'btn secondary is-saved' : 'btn secondary', () => void savePdf());
  if (saved) {
    save.title = text.saveAgain;
    save.setAttribute('aria-label', text.saveAgain);
  }
  bar.append(btn(text.bmSplit, 'btn primary', splitNow), save);
  return bar;
}

function statusBlock(): HTMLElement {
  const text = statusLabel ? statusLabel() : '';
  const box = el('div');
  const status = el('p', 'status', text);
  status.id = 'bm-status';
  status.setAttribute('aria-live', 'polite');
  status.hidden = !text;
  const progress = el('div', 'bm-progress');
  progress.id = 'bm-progress';
  progress.setAttribute('role', 'progressbar');
  progress.setAttribute('aria-valuemin', '0');
  progress.setAttribute('aria-valuemax', '100');
  progress.hidden = !busy;
  if (text) progress.setAttribute('aria-valuetext', text);
  const bar = el('div', statusRatio === null ? 'indeterminate' : '');
  bar.id = 'bm-bar';
  if (statusRatio !== null) {
    const pct = String(Math.round(statusRatio * 100));
    bar.style.width = `${pct}%`;
    progress.setAttribute('aria-valuenow', pct);
  }
  progress.append(bar);
  box.append(status, progress);
  return box;
}

function showStatus(label: () => string, ratio: number | null): void {
  statusLabel = label;
  statusRatio = ratio;
  const text = label();
  const status = document.getElementById('bm-status');
  const progress = document.getElementById('bm-progress');
  const bar = document.getElementById('bm-bar');
  if (status) {
    status.hidden = !text;
    status.textContent = text;
  }
  if (progress) {
    progress.hidden = false;
    if (ratio === null) progress.removeAttribute('aria-valuenow');
    else progress.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
    if (text) progress.setAttribute('aria-valuetext', text);
  }
  if (bar) {
    bar.classList.toggle('indeterminate', ratio === null);
    bar.style.width = ratio === null ? '' : `${Math.round(ratio * 100)}%`;
  }
}

function dropZone(): HTMLElement {
  const input = document.createElement('input');
  input.className = 'file-input';
  input.type = 'file';
  input.accept = 'application/pdf,.pdf';
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  input.addEventListener('change', () => {
    const picked = [...(input.files ?? [])];
    input.value = '';
    if (picked.length > 0) void openFiles(picked);
  });
  const zone = el('div', 'drop');
  const ribbon = el('span', 'drop-ribbon');
  ribbon.setAttribute('aria-hidden', 'true');
  zone.append(ribbon, el('p', 'drop-label', copy().dropBookmark), btn(copy().chooseFile, 'btn secondary', () => input.click()), input);
  zone.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest('button, input')) return;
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
    const picked = [...(event.dataTransfer?.files ?? [])];
    if (picked.length > 0) void openFiles(picked);
  });
  return zone;
}

interface DragBand {
  id: string;
  index: number;
  top: number;
  bottom: number;
  offsetTop: number;
  height: number;
}

function bindListDrag(list: HTMLElement): void {
  let drag: { id: string; pointerId: number; startY: number; moved: boolean; gap: number; bands: DragBand[] } | null = null;
  const rows = () => [...list.querySelectorAll<HTMLElement>('.bm-item')];
  const line = () => {
    let node = list.querySelector<HTMLElement>('.bm-drop-line');
    if (!node) {
      node = document.createElement('div');
      node.className = 'bm-drop-line';
      list.append(node);
    }
    return node;
  };
  const placeLine = (gap: number, bands: readonly DragBand[]) => {
    const marker = line();
    if (bands.length === 0) {
      marker.hidden = true;
      return;
    }
    marker.hidden = false;
    const at = bands.find((band) => band.index === gap);
    const last = bands[bands.length - 1];
    const top = at ? at.offsetTop : last.offsetTop + last.height;
    marker.style.top = `${Math.max(0, top - 2)}px`;
  };
  list.addEventListener('pointerdown', (event) => {
    if (busy || event.button !== 0) return;
    if (!(event.target instanceof Element)) return;
    const handle = event.target.closest('.bm-handle');
    if (!handle) return;
    const row = handle.closest('.bm-item');
    if (!(row instanceof HTMLElement) || !row.dataset.id) return;
    const bands = rows().map((item) => {
      const box = item.getBoundingClientRect();
      return {
        id: item.dataset.id ?? '',
        index: Number(item.dataset.index),
        top: box.top,
        bottom: box.bottom,
        offsetTop: item.offsetTop,
        height: item.offsetHeight,
      };
    });
    drag = {
      id: row.dataset.id,
      pointerId: event.pointerId,
      startY: event.clientY,
      moved: false,
      gap: Number(row.dataset.index),
      bands,
    };
    row.classList.add('is-dragging');
    list.classList.add('is-sorting');
    if (handle instanceof HTMLElement) handle.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  list.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (Math.abs(event.clientY - drag.startY) > 4) drag.moved = true;
    const still = drag.bands.filter((band) => band.id !== drag?.id);
    drag.gap = gapFromBands(event.clientY, still, marks);
    if (drag.moved) placeLine(drag.gap, drag.bands);
    const current = rows().find((item) => item.dataset.id === drag?.id);
    if (current) current.style.transform = drag.moved ? `translateY(${event.clientY - drag.startY}px)` : '';
  });
  const finish = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const done = drag;
    drag = null;
    list.classList.remove('is-sorting');
    list.querySelector('.bm-drop-line')?.remove();
    if (done.moved) {
      commit(moveBlockTo(marks, done.id, done.gap), done.id);
      return;
    }
    for (const row of rows()) {
      row.style.transform = '';
      row.classList.remove('is-dragging');
    }
  };
  list.addEventListener('pointerup', finish);
  list.addEventListener('pointercancel', finish);
}

function renderCancelled(err: unknown): boolean {
  const name = err instanceof Error ? err.name : '';
  const message = err instanceof Error ? err.message : String(err);
  return name === 'RenderingCancelledException' || /RenderingCancelled/i.test(message);
}

void loadPdfjs();

function revealCurrent(): void {
  const strip = document.getElementById('bm-thumbs');
  const current = strip?.querySelector<HTMLElement>('[aria-current="true"]');
  if (strip && current) {
    const horizontal = getComputedStyle(strip).flexDirection === 'row';
    ensureVisible(strip, current, horizontal);
  }
  const list = document.getElementById('bm-list');
  const active = list?.querySelector<HTMLElement>('.bm-item.is-active, .bm-item.is-here');
  if (!list || !active) return;
  if (list.scrollHeight > list.clientHeight + 8) ensureVisible(list, active, false);
  else active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function ensureVisible(scroller: HTMLElement, child: HTMLElement, horizontal: boolean): void {
  const outer = scroller.getBoundingClientRect();
  const inner = child.getBoundingClientRect();
  if (horizontal) {
    if (inner.left < outer.left) scroller.scrollLeft -= outer.left - inner.left;
    else if (inner.right > outer.right) scroller.scrollLeft += inner.right - outer.right;
    return;
  }
  if (inner.top < outer.top) scroller.scrollTop -= outer.top - inner.top;
  else if (inner.bottom > outer.bottom) scroller.scrollTop += inner.bottom - outer.bottom;
}

function focusPending(): void {
  if (!pendingFocusId) return;
  const input = document.getElementById(`bm-title-${pendingFocusId}`);
  pendingFocusId = null;
  if (!(input instanceof HTMLInputElement)) return;
  input.focus({ preventScroll: true });
  input.select();
}

function issueText(code: PaneIssue): string {
  const text = copy();
  if (code === 'type') return text.errType;
  if (code === 'empty') return text.errEmpty;
  if (code === 'encrypted') return text.errEncrypted;
  if (code === 'read') return text.errRead;
  return text.errProcess;
}

function banner(text: string): HTMLElement {
  const node = el('p', 'banner error', text);
  node.setAttribute('role', 'alert');
  return node;
}

function btn(label: string, className: string, onClick: () => void, disabled = false): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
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
