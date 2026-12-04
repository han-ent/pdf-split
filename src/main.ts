import './styles.css';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { initLang } from './i18n';
import { setPdfWorkerSrc } from './lib/outlineRead';
import { startApp } from './ui/app';

initLang();
setPdfWorkerSrc(workerUrl);
startApp(document.querySelector('#app') as HTMLElement);
