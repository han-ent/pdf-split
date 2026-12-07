import './tools.css';
import { PDFDocument } from 'pdf-lib';
import { catalogFor, getLang } from '../../i18n';
import { ko } from '../../i18n/ko';
import { downloadBlob, isPdf, readFile } from '../../lib/files';
import { sanitizeFilename } from '../../lib/filenames';
import { fileStem, formatBytes } from '../../lib/format';
import { loadPdfjs } from '../../lib/pdfjsClient';
import { pdfjsReadOptions } from '../../lib/pdfjsEnv';
import { editPdf, PdfToolError, type PageMark, type PdfRect } from '../../lib/redactPdf';
import { rasterizePage } from '../../lib/rasterizePage';
import type { ToolApi } from '../toolTabs';
import { banner, button, dropZone, el, fieldLabel, toolError } from './widgets';

interface ViewPage {
  getViewport(params: { scale: number }): {
    width: number;
    height: number;
    convertToPdfPoint(x: number, y: number): number[];
    convertToViewportRectangle(rect: number[]): number[];
  };
  render(params: {
    canvasContext: CanvasRenderingContext2D;
    viewport: unknown;
    transform?: number[] | null;
  }): { promise: Promise<void> };
  cleanup(): void;
}

interface ViewDoc {
  numPages: number;
  getPage(n: number): Promise<ViewPage>;
  destroy(): Promise<void>;
}

type Mode = 'redact' | 'note';

let file: File | null = null;
let bytes: Uint8Array | null = null;
let doc: ViewDoc | null = null;
let pageIndex = 0;
let marks: PageMark[] = [];
let mode: Mode = 'redact';
let noteText = '';
let fontSize = 14;
let color = '#241c16';
let fill = true;
let busy = false;
let error = '';
let warning = '';
let api: ToolApi | null = null;
let fontBytes: Uint8Array | null = null;
let renderToken = 0;

function text() {
  return catalogFor(getLang());
}

export const redactTab = {
  mount(host: HTMLElement, next: ToolApi): void {
    api = next;
    void draw(host);
  },
  unmount(): void {
    renderToken += 1;
    api?.setBusy(false);
  },
};

async function draw(host: HTMLElement): Promise<void> {
  const copy = text();
  const token = ++renderToken;
  host.replaceChildren();
  if (!file || !bytes) {
    host.append(dropZone(copy.redactDrop, copy.chooseFile, false, busy, (files) => void open(host, files)));
    if (error) host.append(banner(error, 'error'));
    return;
  }
  const card = el('div', 'card');
  const head = el('div', 'filebar');
  const info = el('div');
  info.append(el('div', 'filename', file.name), el('p', 'meta', formatBytes(bytes.byteLength)));
  head.append(
    info,
    button(copy.otherFile, 'btn secondary', () => void clear(host), busy),
  );
  const modes = el('div', 'segment');
  const redactBtn = button(copy.redactModeRedact, '', () => {
    mode = 'redact';
    void draw(host);
  }, busy);
  redactBtn.setAttribute('aria-pressed', mode === 'redact' ? 'true' : 'false');
  const noteBtn = button(copy.redactModeNote, '', () => {
    mode = 'note';
    void draw(host);
  }, busy);
  noteBtn.setAttribute('aria-pressed', mode === 'note' ? 'true' : 'false');
  modes.append(redactBtn, noteBtn);
  card.append(head, modes, banner(mode === 'redact' ? copy.redactWarn : copy.redactNoteHelp, 'notice'));
  card.append(el('p', 'hint', copy.redactDraw), el('p', 'hint', copy.redactKorean));
  if (marks.some((mark) => mark.kind === 'redact') && marks.some((mark) => mark.kind === 'note')) {
    card.append(el('p', 'hint', copy.redactMixed));
  }
  if (mode === 'note') card.append(noteFields());

  const stage = el('div', 'viewer-wrap');
  const viewer = el('div', 'viewer');
  viewer.id = 'redact-viewer';
  const canvas = document.createElement('canvas');
  const layer = el('div', 'draw-layer');
  viewer.append(canvas, layer);
  stage.append(viewer);
  card.append(stage);

  const total = doc?.numPages ?? 1;
  const nav = el('div', 'tool-bar');
  nav.append(
    button(copy.redactPrev, 'btn ghost', () => {
      pageIndex = Math.max(0, pageIndex - 1);
      void draw(host);
    }, busy || pageIndex === 0),
    el('span', 'page-num', copy.redactPage(pageIndex + 1, total)),
    button(copy.redactNext, 'btn ghost', () => {
      pageIndex = Math.min(total - 1, pageIndex + 1);
      void draw(host);
    }, busy || pageIndex >= total - 1),
    button(copy.redactClearPage, 'btn ghost', () => {
      marks = marks.filter((mark) => mark.pageIndex !== pageIndex);
      void draw(host);
    }, busy),
    button(copy.redactApply, 'btn primary', () => void apply(host), busy || marks.length === 0),
  );
  card.append(nav, markList(host));
  host.append(card);
  if (warning) host.append(banner(warning, 'notice'));
  if (error) host.append(banner(error, 'error'));
  const status = el('p', 'status', busy ? copy.redactWorking : '');
  host.append(status);
  if (token !== renderToken) return;
  await paint(canvas, layer, token);
}

function noteFields(): HTMLElement {
  const copy = text();
  const box = el('div', 'tool-fields');
  const textInput = document.createElement('input');
  textInput.type = 'text';
  textInput.value = noteText;
  textInput.placeholder = copy.redactTextPlaceholder;
  textInput.setAttribute('aria-label', copy.redactText);
  textInput.addEventListener('input', () => {
    noteText = textInput.value;
  });
  const size = document.createElement('input');
  size.type = 'number';
  size.min = '8';
  size.max = '72';
  size.value = String(fontSize);
  size.setAttribute('aria-label', copy.redactFontSize);
  size.addEventListener('input', () => {
    const value = Number(size.value);
    if (Number.isFinite(value)) fontSize = value;
  });
  const picker = document.createElement('input');
  picker.type = 'color';
  picker.value = color;
  picker.setAttribute('aria-label', copy.redactColor);
  picker.addEventListener('input', () => {
    color = picker.value;
  });
  const fillLabel = el('label', 'check');
  const fillBox = document.createElement('input');
  fillBox.type = 'checkbox';
  fillBox.checked = fill;
  fillBox.addEventListener('change', () => {
    fill = fillBox.checked;
  });
  fillLabel.append(fillBox, el('span', '', copy.redactFill));
  box.append(
    fieldLabel('redact-text', copy.redactText),
    textInput,
    fieldLabel('redact-size', copy.redactFontSize),
    size,
    fieldLabel('redact-color', copy.redactColor),
    picker,
    fillLabel,
  );
  textInput.id = 'redact-text';
  size.id = 'redact-size';
  picker.id = 'redact-color';
  return box;
}

function markList(host: HTMLElement): HTMLElement {
  const copy = text();
  const list = el('div', 'mark-list');
  marks.forEach((mark, index) => {
    if (mark.pageIndex !== pageIndex) return;
    const row = el('div', 'mark-row');
    const label = mark.kind === 'redact' ? copy.redactModeRedact : copy.redactModeNote;
    row.append(el('span', '', `${copy.redactBox(index + 1)} · ${label}`));
    row.append(button(copy.redactDeleteBox, 'btn ghost', () => {
      marks = marks.filter((_, at) => at !== index);
      void draw(host);
    }, busy));
    list.append(row);
  });
  return list;
}

async function paint(canvas: HTMLCanvasElement, layer: HTMLElement, token: number): Promise<void> {
  if (!doc) return;
  try {
    const page = await doc.getPage(pageIndex + 1);
    if (token !== renderToken) return;
    const stage = canvas.parentElement?.parentElement;
    const maxWidth = Math.max(260, (stage?.clientWidth ?? 640) - 4);
    const base = page.getViewport({ scale: 1 });
    const scale = maxWidth / base.width;
    const viewport = page.getViewport({ scale });
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.ceil(viewport.width * dpr);
    canvas.height = Math.ceil(viewport.height * dpr);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    await page.render({
      canvasContext: ctx,
      viewport,
      transform: dpr === 1 ? null : [dpr, 0, 0, dpr, 0, 0],
    }).promise;
    page.cleanup();
    if (token !== renderToken) return;
    drawMarks(layer, viewport);
    bindDraw(layer, viewport);
  } catch (err) {
    console.error(err);
    error = toolError(err, text());
  }
}

function drawMarks(
  layer: HTMLElement,
  viewport: { convertToViewportRectangle(rect: number[]): number[] },
): void {
  layer.replaceChildren();
  for (const mark of marks) {
    if (mark.pageIndex !== pageIndex) continue;
    layer.append(boxEl(viewport, mark.rect, mark.kind === 'note'));
  }
}

function boxEl(
  viewport: { convertToViewportRectangle(rect: number[]): number[] },
  rect: PdfRect,
  note: boolean,
): HTMLElement {
  const [x1, y1, x2, y2] = viewport.convertToViewportRectangle([
    rect.x,
    rect.y,
    rect.x + rect.width,
    rect.y + rect.height,
  ]);
  const node = el('div', note ? 'mark-box note' : 'mark-box');
  node.style.left = `${Math.min(x1, x2)}px`;
  node.style.top = `${Math.min(y1, y2)}px`;
  node.style.width = `${Math.abs(x2 - x1)}px`;
  node.style.height = `${Math.abs(y2 - y1)}px`;
  return node;
}

function bindDraw(
  layer: HTMLElement,
  viewport: { width: number; height: number; convertToPdfPoint(x: number, y: number): number[] },
): void {
  let start: { x: number; y: number } | null = null;
  let draft: HTMLElement | null = null;
  const point = (event: PointerEvent) => {
    const bounds = layer.getBoundingClientRect();
    const x = ((event.clientX - bounds.left) / bounds.width) * viewport.width;
    const y = ((event.clientY - bounds.top) / bounds.height) * viewport.height;
    return { x, y };
  };
  layer.addEventListener('pointerdown', (event) => {
    if (busy || event.button !== 0) return;
    start = point(event);
    draft = el('div', 'mark-box draft');
    layer.append(draft);
    layer.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  layer.addEventListener('pointermove', (event) => {
    if (!start || !draft) return;
    const current = point(event);
    const left = Math.min(start.x, current.x);
    const top = Math.min(start.y, current.y);
    draft.style.left = `${left}px`;
    draft.style.top = `${top}px`;
    draft.style.width = `${Math.abs(current.x - start.x)}px`;
    draft.style.height = `${Math.abs(current.y - start.y)}px`;
  });
  const finish = (event: PointerEvent) => {
    if (!start) return;
    const end = point(event);
    const [x1, y1] = viewport.convertToPdfPoint(start.x, start.y);
    const [x2, y2] = viewport.convertToPdfPoint(end.x, end.y);
    start = null;
    draft?.remove();
    draft = null;
    const rect = {
      x: Math.min(x1, x2),
      y: Math.min(y1, y2),
      width: Math.abs(x2 - x1),
      height: Math.abs(y2 - y1),
    };
    if (rect.width < 2 || rect.height < 2) return;
    const mark: PageMark =
      mode === 'redact'
        ? { kind: 'redact', pageIndex, rect }
        : { kind: 'note', pageIndex, rect, text: noteText, fontSize, color, fill };
    marks = [...marks, mark];
    const host = layer.closest('.tool-host');
    if (host) void draw(host as HTMLElement);
  };
  layer.addEventListener('pointerup', finish);
  layer.addEventListener('pointercancel', () => {
    start = null;
    draft?.remove();
    draft = null;
  });
}

async function clear(host: HTMLElement): Promise<void> {
  renderToken += 1;
  await doc?.destroy().catch(() => undefined);
  doc = null;
  file = null;
  bytes = null;
  marks = [];
  pageIndex = 0;
  error = '';
  void draw(host);
}

async function open(host: HTMLElement, files: File[]): Promise<void> {
  const next = files.find(isPdf);
  if (!next) {
    error = text().errType;
    void draw(host);
    return;
  }
  busy = true;
  error = '';
  api?.setBusy(true);
  void draw(host);
  try {
    await doc?.destroy().catch(() => undefined);
    const data = await readFile(next, () => {});
    const opened = await PDFDocument.load(data.slice());
    if (opened.getPageCount() < 1) throw new Error('empty');
    doc = (await (await loadPdfjs()).getDocument(pdfjsReadOptions(data)).promise) as unknown as ViewDoc;
    file = next;
    bytes = data;
    pageIndex = 0;
    marks = [];
  } catch (err) {
    console.error(err);
    error = toolError(err, text());
    file = null;
    bytes = null;
    doc = null;
  } finally {
    busy = false;
    api?.setBusy(false);
    void draw(host);
  }
}

function needsFont(items: readonly PageMark[]): boolean {
  return items.some((mark) => mark.kind === 'note' && [...mark.text].some((char) => (char.codePointAt(0) ?? 0) > 127));
}

async function koreanFont(): Promise<Uint8Array> {
  if (fontBytes) return fontBytes;
  const href = new URL('../../assets/NanumGothic-Regular.ttf', import.meta.url).href;
  const response = await fetch(href);
  if (!response.ok) throw new PdfToolError('font');
  fontBytes = new Uint8Array(await response.arrayBuffer());
  return fontBytes;
}

async function apply(host: HTMLElement): Promise<void> {
  if (!bytes || marks.length === 0 || busy) {
    if (marks.length === 0) error = text().redactNeedBox;
    void draw(host);
    return;
  }
  busy = true;
  error = '';
  warning = '';
  api?.setBusy(true);
  void draw(host);
  try {
    const font = needsFont(marks) ? await koreanFont() : null;
    const edited = await editPdf(bytes, marks, rasterizePage, font);
    warning = edited.textTruncated ? text().redactTruncated : '';
    downloadBlob(
      new Blob([Uint8Array.from(edited.bytes)], { type: 'application/pdf' }),
      `${sanitizeFilename(fileStem(file?.name ?? 'pdf'), 'pdf')}${ko.redactSuffix}`,
    );
    bytes = edited.bytes;
    marks = [];
    await doc?.destroy().catch(() => undefined);
    doc = (await (await loadPdfjs()).getDocument(pdfjsReadOptions(edited.bytes)).promise) as unknown as ViewDoc;
    pageIndex = 0;
  } catch (err) {
    console.error(err);
    error = toolError(err, text());
  } finally {
    busy = false;
    api?.setBusy(false);
    void draw(host);
  }
}
