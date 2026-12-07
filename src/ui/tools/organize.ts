import './tools.css';
import { catalogFor, getLang } from '../../i18n';
import { ko } from '../../i18n/ko';
import {
  assemblePages,
  moveItem,
  normalizeQuarters,
  thumbBitmapSize,
  type PagePlacement,
} from '../../lib/assemblePages';
import { downloadBlob, isPdf, readFile, releaseDownloads } from '../../lib/files';
import { sanitizeFilename } from '../../lib/filenames';
import { fileStem, formatBytes } from '../../lib/format';
import { loadPdfjs } from '../../lib/pdfjsClient';
import { outlineFromFlat } from '../../lib/organizeOutline';
import { readOutline } from '../../lib/outlineRead';
import { pdfjsReadOptions } from '../../lib/pdfjsEnv';
import type { ToolApi } from '../toolTabs';
import { banner, button, dropZone, el, toolError } from './widgets';

interface Slot {
  id: string;
  sourceId: string;
  pageIndex: number;
  quarterTurns: number;
  selected: boolean;
}

interface Source {
  id: string;
  name: string;
  bytes: Uint8Array;
  outline: ReturnType<typeof outlineFromFlat>;
}

interface ThumbPage {
  rotate: number;
  getViewport(params: { scale: number; rotation?: number }): { width: number; height: number };
  render(params: { canvasContext: CanvasRenderingContext2D; viewport: unknown }): { promise: Promise<void> };
  cleanup(): void;
}

interface ThumbDoc {
  getPage(n: number): Promise<ThumbPage>;
  destroy(): Promise<void>;
}

let sources: Source[] = [];
let slots: Slot[] = [];
let idSeq = 0;
let busy = false;
let error = '';
let notice = '';
let generation = 0;
let scrollTop = 0;
let api: ToolApi | null = null;
let observer: IntersectionObserver | null = null;
const docs = new Map<string, Promise<ThumbDoc>>();

function text() {
  return catalogFor(getLang());
}

async function openSource(bytes: Uint8Array): Promise<{ pageCount: number; outline: ReturnType<typeof outlineFromFlat> }> {
  const read = await readOutline(bytes);
  if (read.pageCount < 1) throw new Error('empty');
  return { pageCount: read.pageCount, outline: outlineFromFlat(read.flat) };
}

function placements(onlySelected: boolean): PagePlacement[] {
  return slots
    .filter((slot) => !onlySelected || slot.selected)
    .map((slot) => ({
      sourceId: slot.sourceId,
      pageIndex: slot.pageIndex,
      quarterTurns: normalizeQuarters(slot.quarterTurns),
    }));
}

async function build(onlySelected: boolean): Promise<Uint8Array> {
  const chosen = placements(onlySelected);
  const used = new Set(chosen.map((item) => item.sourceId));
  return assemblePages(
    sources
      .filter((source) => used.has(source.id))
      .map((source) => ({ id: source.id, bytes: source.bytes, outline: source.outline })),
    chosen,
  );
}

function fileName(suffix: string): string {
  const stem = sanitizeFilename(fileStem(sources[0]?.name ?? 'pdf'), 'pdf');
  return `${stem}${suffix}`;
}

async function openDoc(sourceId: string): Promise<ThumbDoc> {
  const existing = docs.get(sourceId);
  if (existing) return existing;
  const source = sources.find((item) => item.id === sourceId);
  if (!source) throw new Error('missing source');
  const pdfjsApi = await loadPdfjs();
  const pending = pdfjsApi.getDocument(pdfjsReadOptions(source.bytes)).promise as unknown as Promise<ThumbDoc>;
  docs.set(sourceId, pending);
  return pending;
}

async function closeDocs(): Promise<void> {
  const pending = [...docs.values()];
  docs.clear();
  for (const item of pending) {
    try {
      (await item).destroy();
    } catch {
      /* The document may already be gone. */
    }
  }
}

function reset(nextSources: Source[], nextSlots: Slot[]): void {
  sources = nextSources;
  slots = nextSlots;
}

export const organizeTab = {
  mount(host: HTMLElement, next: ToolApi): void {
    api = next;
    draw(host, ++generation);
  },
  unmount(): void {
    generation += 1;
    observer?.disconnect();
    observer = null;
    api?.setBusy(false);
  },
};

function draw(host: HTMLElement, gen: number): void {
  observer?.disconnect();
  const copy = text();
  const selected = slots.filter((slot) => slot.selected).length;
  host.replaceChildren();
  if (sources.length === 0) {
    host.append(
      dropZone(copy.organizeDrop, copy.chooseFile, false, busy, (files) => void loadMain(host, files)),
      el('p', 'hint', copy.organizeHint),
    );
    if (error) host.append(banner(error, 'error'));
    return;
  }
  const card = el('div', 'card');
  const head = el('div', 'filebar');
  const info = el('div');
  info.append(
    el('div', 'filename', sources[0].name),
    el('p', 'meta', `${copy.organizeCount(slots.length, selected)} · ${formatBytes(sources[0].bytes.byteLength)}`),
  );
  head.append(
    info,
    button(copy.otherFile, 'btn secondary', () => void clearAll(host), busy),
  );
  const tools = el('div', 'tool-bar');
  tools.append(
    button(copy.selectAll, 'btn ghost', () => {
      slots = slots.map((slot) => ({ ...slot, selected: true }));
      draw(host, gen);
    }, busy || slots.length === 0),
    button(copy.selectNone, 'btn ghost', () => {
      slots = slots.map((slot) => ({ ...slot, selected: false }));
      draw(host, gen);
    }, busy || selected === 0),
    button(copy.organizeRotateSelectedLeft, 'btn ghost', () => rotateSelected(host, gen, -1), busy || selected === 0),
    button(copy.organizeRotateSelectedRight, 'btn ghost', () => rotateSelected(host, gen, 1), busy || selected === 0),
    button(copy.organizeDeleteSelected, 'btn ghost', () => {
      slots = slots.filter((slot) => !slot.selected);
      draw(host, gen);
    }, busy || selected === 0),
    button(copy.organizeExtract, 'btn secondary', () => void save(host, true), busy || selected === 0),
    button(copy.organizeInsert, 'btn secondary', () => pickInsert(host), busy),
    button(copy.organizeSave, 'btn primary', () => void save(host, false), busy || slots.length === 0),
  );
  card.append(head, el('p', 'hint', copy.organizeHint), tools);
  if (slots.length === 0) card.append(el('p', 'hint', copy.organizeEmpty));
  else {
    const grid = el('div', 'page-grid');
    grid.id = 'page-grid';
    slots.forEach((slot, index) => grid.append(cardFor(host, gen, slot, index)));
    card.append(grid);
    bindDrag(host, gen, grid);
  }
  host.append(card);
  if (error) host.append(banner(error, 'error'));
  if (notice) host.append(banner(notice, 'notice'));
  const status = el('p', 'status', busy ? copy.organizeWorking : '');
  status.id = 'tool-status';
  host.append(status);
  const scroller = host.querySelector<HTMLElement>('#page-grid');
  if (scroller) scroller.scrollTop = scrollTop;
  observe(host, gen);
}

function cardFor(host: HTMLElement, gen: number, slot: Slot, index: number): HTMLElement {
  const copy = text();
  const pageNo = index + 1;
  const card = el('article', 'page-card');
  card.dataset.index = String(index);
  card.dataset.source = slot.sourceId;
  card.dataset.page = String(slot.pageIndex);
  card.dataset.turns = String(normalizeQuarters(slot.quarterTurns));
  const thumb = el('div', 'page-thumb');
  thumb.dataset.thumb = slot.id;
  const meta = el('div', 'page-meta');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.className = 'toc-check';
  box.checked = slot.selected;
  box.disabled = busy;
  box.setAttribute('aria-label', copy.organizeSelectAria(pageNo));
  box.addEventListener('change', () => {
    slots = slots.map((item) => (item.id === slot.id ? { ...item, selected: box.checked } : item));
    draw(host, gen);
  });
  const handle = el('span', 'handle');
  handle.title = copy.dragHandle;
  handle.append(el('i'), el('i'), el('i'));
  meta.append(box, el('span', 'page-num', String(pageNo)), handle);
  const actions = el('div', 'page-actions');
  const left = button(copy.organizeRotateLeft, 'btn ghost', () => turnOne(host, gen, slot.id, -1), busy);
  left.setAttribute('aria-label', copy.organizeRotateLeftAria(pageNo));
  const right = button(copy.organizeRotateRight, 'btn ghost', () => turnOne(host, gen, slot.id, 1), busy);
  right.setAttribute('aria-label', copy.organizeRotateRightAria(pageNo));
  const prev = button(copy.organizeMovePrev, 'btn ghost', () => {
    slots = moveItem(slots, index, index - 1);
    draw(host, gen);
  }, busy || index === 0);
  prev.setAttribute('aria-label', copy.organizeMovePrevAria(pageNo));
  const next = button(copy.organizeMoveNext, 'btn ghost', () => {
    slots = moveItem(slots, index, index + 1);
    draw(host, gen);
  }, busy || index === slots.length - 1);
  next.setAttribute('aria-label', copy.organizeMoveNextAria(pageNo));
  const remove = button(copy.remove, 'btn ghost', () => {
    slots = slots.filter((item) => item.id !== slot.id);
    draw(host, gen);
  }, busy);
  remove.setAttribute('aria-label', copy.organizeDeleteAria(pageNo));
  actions.append(left, right, prev, next, remove);
  card.append(thumb, meta, actions);
  return card;
}

function observe(host: HTMLElement, gen: number): void {
  const grid = host.querySelector<HTMLElement>('#page-grid');
  if (!grid) return;
  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const card = entry.target as HTMLElement;
        if (entry.isIntersecting) void paintThumb(card, gen);
        else clearThumb(card);
      }
    },
    { root: null, rootMargin: '300px 0px' },
  );
  for (const card of grid.querySelectorAll<HTMLElement>('.page-card')) observer.observe(card);
}

function clearThumb(card: HTMLElement): void {
  const thumb = card.querySelector<HTMLElement>('.page-thumb');
  if (!thumb) return;
  thumb.dataset.paint = String(Number(thumb.dataset.paint ?? '0') + 1);
  const canvas = thumb.querySelector('canvas');
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
    canvas.remove();
  }
}

async function paintThumb(card: HTMLElement, gen: number): Promise<void> {
  const thumb = card.querySelector<HTMLElement>('.page-thumb');
  if (!thumb || thumb.querySelector('canvas') || gen !== generation) return;
  const paint = String(Number(thumb.dataset.paint ?? '0') + 1);
  thumb.dataset.paint = paint;
  const stale = () => gen !== generation || !thumb.isConnected || thumb.dataset.paint !== paint;
  const sourceId = card.dataset.source ?? '';
  const pageIndex = Number(card.dataset.page ?? '0');
  const turns = Number(card.dataset.turns ?? '0');
  try {
    const doc = await openDoc(sourceId);
    if (stale()) return;
    const page = await doc.getPage(pageIndex + 1);
    if (stale()) return;
    const rotation = (((page.rotate || 0) + turns * 90) % 360 + 360) % 360;
    const base = page.getViewport({ scale: 1, rotation });
    const cssWidth = Math.max(1, thumb.clientWidth || 120);
    const cssHeight = cssWidth * (base.height / base.width);
    const bitmap = thumbBitmapSize(cssWidth, cssHeight, window.devicePixelRatio || 1);
    const viewport = page.getViewport({ scale: bitmap.width / base.width, rotation });
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.setAttribute('aria-label', text().organizeThumb(Number(card.dataset.index ?? '0') + 1));
    const ctx = canvas.getContext('2d');
    if (!ctx || stale()) return;
    thumb.replaceChildren(canvas);
    await page.render({ canvasContext: ctx, viewport }).promise;
    page.cleanup();
    if (stale()) {
      canvas.width = 0;
      canvas.height = 0;
      canvas.remove();
    }
  } catch (err) {
    console.error(err);
  }
}

function bindDrag(host: HTMLElement, gen: number, grid: HTMLElement): void {
  let drag: { from: number; pointerId: number } | null = null;
  grid.addEventListener('pointerdown', (event) => {
    if (busy || event.button !== 0) return;
    const handle = (event.target as HTMLElement).closest('.handle');
    const card = handle?.closest<HTMLElement>('.page-card');
    if (!handle || !card) return;
    drag = { from: Number(card.dataset.index), pointerId: event.pointerId };
    card.classList.add('is-dragging');
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  grid.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const under = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.page-card');
    for (const card of grid.querySelectorAll('.is-drop')) card.classList.remove('is-drop');
    if (under) under.classList.add('is-drop');
  });
  const finish = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const from = drag.from;
    drag = null;
    const under = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.page-card');
    const to = under ? Number(under.dataset.index) : from;
    scrollTop = grid.scrollTop;
    slots = moveItem(slots, from, to);
    draw(host, gen);
  };
  grid.addEventListener('pointerup', finish);
  grid.addEventListener('pointercancel', finish);
}

function rotateSelected(host: HTMLElement, gen: number, delta: number): void {
  slots = slots.map((slot) =>
    slot.selected ? { ...slot, quarterTurns: normalizeQuarters(slot.quarterTurns + delta) } : slot,
  );
  draw(host, gen);
}

function turnOne(host: HTMLElement, gen: number, id: string, delta: number): void {
  slots = slots.map((slot) =>
    slot.id === id ? { ...slot, quarterTurns: normalizeQuarters(slot.quarterTurns + delta) } : slot,
  );
  draw(host, gen);
}

async function clearAll(host: HTMLElement): Promise<void> {
  if (busy) return;
  await closeDocs();
  reset([], []);
  error = '';
  notice = '';
  releaseDownloads();
  draw(host, generation);
}

async function loadMain(host: HTMLElement, files: File[]): Promise<void> {
  const file = files.find(isPdf);
  if (!file) {
    error = text().errType;
    draw(host, generation);
    return;
  }
  busy = true;
  error = '';
  notice = '';
  api?.setBusy(true);
  draw(host, generation);
  try {
    await closeDocs();
    const bytes = await readFile(file, () => {});
    const opened = await openSource(bytes);
    const id = `s${++idSeq}`;
    reset(
      [{ id, name: file.name, bytes, outline: opened.outline }],
      Array.from({ length: opened.pageCount }, (_, pageIndex) => ({
        id: `p${++idSeq}`,
        sourceId: id,
        pageIndex,
        quarterTurns: 0,
        selected: false,
      })),
    );
  } catch (err) {
    console.error(err);
    error = toolError(err, text());
    reset([], []);
  } finally {
    busy = false;
    api?.setBusy(false);
    draw(host, generation);
  }
}

function pickInsert(host: HTMLElement): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/pdf,.pdf';
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) void insertFile(host, file);
  });
  input.click();
}

async function insertFile(host: HTMLElement, file: File): Promise<void> {
  if (!isPdf(file)) {
    error = text().errType;
    draw(host, generation);
    return;
  }
  busy = true;
  error = '';
  notice = '';
  api?.setBusy(true);
  draw(host, generation);
  try {
    const bytes = await readFile(file, () => {});
    const opened = await openSource(bytes);
    const id = `s${++idSeq}`;
    sources = [...sources, { id, name: file.name, bytes, outline: opened.outline }];
    const added = Array.from({ length: opened.pageCount }, (_, pageIndex) => ({
      id: `p${++idSeq}`,
      sourceId: id,
      pageIndex,
      quarterTurns: 0,
      selected: false,
    }));
    const lastSelected = slots.reduce((at, slot, index) => (slot.selected ? index : at), -1);
    const at = lastSelected >= 0 ? lastSelected + 1 : slots.length;
    slots = [...slots.slice(0, at), ...added, ...slots.slice(at)];
    notice = text().organizeInserted(opened.pageCount);
  } catch (err) {
    console.error(err);
    error = toolError(err, text());
  } finally {
    busy = false;
    api?.setBusy(false);
    draw(host, generation);
  }
}

async function save(host: HTMLElement, onlySelected: boolean): Promise<void> {
  if (busy) return;
  if (onlySelected && !slots.some((slot) => slot.selected)) {
    error = text().organizeNeedPick;
    draw(host, generation);
    return;
  }
  if (!onlySelected && slots.length === 0) {
    error = text().organizeEmpty;
    draw(host, generation);
    return;
  }
  busy = true;
  error = '';
  notice = '';
  api?.setBusy(true);
  draw(host, generation);
  try {
    const bytes = await build(onlySelected);
    const blob = new Blob([Uint8Array.from(bytes)], { type: 'application/pdf' });
    downloadBlob(blob, fileName(ko.organizeSuffix));
  } catch (err) {
    console.error(err);
    error = toolError(err, text());
  } finally {
    busy = false;
    api?.setBusy(false);
    draw(host, generation);
  }
}
