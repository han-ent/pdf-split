import type { Catalog } from '../../i18n';
import { errorCodeFrom } from '../../lib/errors';
import { isPdf } from '../../lib/files';

export function el(tag: string, className = '', text = ''): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function button(
  label: string,
  className: string,
  onClick: () => void,
  disabled = false,
): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  const extra = className.replace(/\bbtn\b/g, '').trim();
  node.className = extra ? `btn ${extra}` : 'btn';
  node.textContent = label;
  node.disabled = disabled;
  node.addEventListener('click', (event) => {
    event.stopPropagation();
    onClick();
  });
  return node;
}

export function banner(text: string, tone: 'error' | 'notice'): HTMLElement {
  const node = el('p', `banner ${tone}`, text);
  if (tone === 'error') node.setAttribute('role', 'alert');
  return node;
}

export function toolError(err: unknown, text: Catalog): string {
  if (err instanceof Error && err.name === 'PdfToolError') {
    const code = (err as Error & { code?: string }).code;
    if (code === 'font') return text.errFont;
    return text.errEmpty;
  }
  const code = errorCodeFrom(err);
  if (code === 'encrypted') return text.errEncrypted;
  if (code === 'read') return text.errRead;
  if (String(err).includes('empty')) return text.errEmpty;
  return text.errProcess;
}

export function dropZone(
  label: string,
  choose: string,
  multiple: boolean,
  disabled: boolean,
  onFiles: (files: File[]) => void,
): HTMLElement {
  const input = document.createElement('input');
  input.className = 'file-input';
  input.type = 'file';
  input.accept = 'application/pdf,.pdf';
  input.multiple = multiple;
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  input.disabled = disabled;
  input.addEventListener('change', () => {
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length > 0) onFiles(files);
  });
  const zone = el('div', 'drop');
  const pick = button(choose, 'btn secondary', () => input.click(), disabled);
  const ribbon = el('span', 'drop-ribbon');
  ribbon.setAttribute('aria-hidden', 'true');
  zone.append(ribbon, el('p', 'drop-label', label), pick, input);
  zone.addEventListener('click', (event) => {
    if ((event.target as HTMLElement).closest('button, input')) return;
    if (!disabled) input.click();
  });
  zone.addEventListener('dragover', (event) => {
    event.preventDefault();
    zone.classList.add('hot');
  });
  zone.addEventListener('dragleave', () => zone.classList.remove('hot'));
  zone.addEventListener('drop', (event) => {
    event.preventDefault();
    zone.classList.remove('hot');
    if (disabled) return;
    const files = [...(event.dataTransfer?.files ?? [])].filter(isPdf);
    if (files.length > 0) onFiles(files);
  });
  return zone;
}

export function fieldLabel(id: string, label: string): HTMLLabelElement {
  const node = document.createElement('label');
  node.htmlFor = id;
  node.textContent = label;
  return node;
}
