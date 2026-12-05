import './tools.css';
import { PDFDocument } from 'pdf-lib';
import { catalogFor, getLang } from '../../i18n';
import { ko } from '../../i18n/ko';
import { compressPdf, type CompressOptions } from '../../lib/compressPdf';
import { downloadBlob, isPdf, readFile } from '../../lib/files';
import { sanitizeFilename } from '../../lib/filenames';
import { fileStem, formatBytes } from '../../lib/format';
import type { ToolApi } from '../toolTabs';
import { banner, button, dropZone, el, toolError } from './widgets';

let file: File | null = null;
let bytes: Uint8Array | null = null;
let pageCount = 0;
let busy = false;
let error = '';
let strip = false;
let dpi: number | null = null;
let quality = 75;
let result: { bytes: Uint8Array; keptOriginal: boolean; imagesChanged: number; imagesFailed: number } | null = null;
let api: ToolApi | null = null;

function text() {
  return catalogFor(getLang());
}

export const compressTab = {
  mount(host: HTMLElement, next: ToolApi): void {
    api = next;
    draw(host);
  },
  unmount(): void {
    api?.setBusy(false);
  },
};

function draw(host: HTMLElement): void {
  const copy = text();
  host.replaceChildren();
  if (!file || !bytes) {
    host.append(dropZone(copy.compressDrop, copy.chooseFile, false, busy, (files) => void open(host, files)));
    if (error) host.append(banner(error, 'error'));
    return;
  }
  const card = el('div', 'card');
  const head = el('div', 'filebar');
  const info = el('div');
  info.append(
    el('div', 'filename', file.name),
    el('p', 'meta', copy.fileMeta(pageCount, 0, formatBytes(bytes.byteLength))),
  );
  head.append(
    info,
    button(copy.otherFile, 'btn secondary', () => {
      file = null;
      bytes = null;
      result = null;
      error = '';
      draw(host);
    }, busy),
  );
  card.append(head, el('p', 'hint', copy.compressIntro), el('p', 'hint', copy.compressNote));

  const stripLabel = el('label', 'check');
  const stripBox = document.createElement('input');
  stripBox.type = 'checkbox';
  stripBox.checked = strip;
  stripBox.disabled = busy;
  stripBox.addEventListener('change', () => {
    strip = stripBox.checked;
  });
  const stripText = el('span');
  stripText.append(document.createTextNode(copy.compressStrip), el('span', 'meta', ` ${copy.compressStripHelp}`));
  stripLabel.append(stripBox, stripText);

  const level = el('div', 'choice-row');
  level.setAttribute('role', 'radiogroup');
  level.setAttribute('aria-label', copy.compressLevel);
  for (const option of [null, 300, 150, 96] as const) {
    const label = el('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'compress-dpi';
    radio.checked = dpi === option;
    radio.disabled = busy;
    radio.addEventListener('change', () => {
      dpi = option;
      draw(host);
    });
    label.append(radio, document.createTextNode(option === null ? copy.compressLossless : copy.compressDpi(option)));
    level.append(label);
  }

  card.append(stripLabel, el('p', 'meta', copy.compressLevel), level);
  if (dpi !== null) {
    const row = el('div', 'slider-row');
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = '40';
    slider.max = '95';
    slider.step = '1';
    slider.value = String(quality);
    slider.disabled = busy;
    slider.setAttribute('aria-label', copy.compressQuality);
    const value = el('span', 'meta', String(quality));
    slider.addEventListener('input', () => {
      quality = Number(slider.value);
      value.textContent = String(quality);
    });
    row.append(el('span', '', copy.compressQuality), slider, value);
    card.append(row);
  }
  card.append(button(copy.compressRun, 'btn primary', () => void run(host), busy));
  host.append(card);

  if (result && bytes) {
    const done = el('section', 'card result-sheet');
    const before = bytes.byteLength;
    const after = result.bytes.byteLength;
    const pct = before > 0 ? Math.max(0, Math.round((1 - after / before) * 100)) : 0;
    done.append(el('h2', '', result.keptOriginal ? copy.compressKept : copy.compressSavedPct(pct)));
    const sizes = el('p', 'size-line');
    sizes.append(
      el('span', '', `${copy.compressBefore} ${formatBytes(before)}`),
      el('span', '', `${copy.compressAfter} ${formatBytes(after)}`),
    );
    done.append(sizes);
    if (!result.keptOriginal && result.imagesChanged > 0) done.append(el('p', 'hint', copy.compressImages(result.imagesChanged)));
    if (result.imagesFailed > 0) done.append(banner(copy.compressImageFail(result.imagesFailed), 'notice'));
    const save = button(copy.compressDownload, 'btn primary', () => {
      downloadBlob(new Blob([Uint8Array.from(result!.bytes)], { type: 'application/pdf' }), downloadName());
    });
    done.append(save);
    host.append(done);
  }
  if (error) host.append(banner(error, 'error'));
  const status = el('p', 'status', busy ? copy.compressWorking : '');
  status.id = 'tool-status';
  host.append(status);
}

function downloadName(): string {
  return `${sanitizeFilename(fileStem(file?.name ?? 'pdf'), 'pdf')}${ko.compressSuffix}`;
}

async function open(host: HTMLElement, files: File[]): Promise<void> {
  const next = files.find(isPdf);
  if (!next) {
    error = text().errType;
    draw(host);
    return;
  }
  busy = true;
  error = '';
  result = null;
  api?.setBusy(true);
  draw(host);
  try {
    const data = await readFile(next, () => {});
    const doc = await PDFDocument.load(data.slice());
    pageCount = doc.getPageCount();
    if (pageCount < 1) throw new Error('empty');
    file = next;
    bytes = data;
  } catch (err) {
    console.error(err);
    error = toolError(err, text());
    file = null;
    bytes = null;
  } finally {
    busy = false;
    api?.setBusy(false);
    draw(host);
  }
}

async function run(host: HTMLElement): Promise<void> {
  if (!bytes || busy) return;
  busy = true;
  error = '';
  result = null;
  api?.setBusy(true);
  draw(host);
  try {
    const options: CompressOptions = { stripMetadata: strip, imageDpi: dpi, jpegQuality: quality };
    const compressed = await compressPdf(bytes, options);
    const opened = await PDFDocument.load(compressed.bytes.slice());
    if (opened.getPageCount() !== pageCount) throw new Error('pages');
    result = compressed;
  } catch (err) {
    console.error(err);
    error = toolError(err, text());
  } finally {
    busy = false;
    api?.setBusy(false);
    draw(host);
  }
}
