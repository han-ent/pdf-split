/** Options shared by pdf.js reads. Fonts and cmaps are fetched only when a page is rendered. */
export function pdfjsReadOptions(data: Uint8Array): Record<string, unknown> {
  const fonts =
    typeof document !== 'undefined' && document.baseURI
      ? {
          standardFontDataUrl: new URL('standard_fonts/', document.baseURI).href,
          cMapUrl: new URL('cmaps/', document.baseURI).href,
          cMapPacked: true,
        }
      : {
          standardFontDataUrl: new URL(
            /* @vite-ignore */ '../../node_modules/pdfjs-dist/standard_fonts/',
            import.meta.url,
          ).href,
          cMapUrl: new URL(/* @vite-ignore */ '../../node_modules/pdfjs-dist/cmaps/', import.meta.url).href,
          cMapPacked: true,
        };
  return {
    data: data.slice(),
    isEvalSupported: false,
    disableRange: true,
    disableStream: true,
    disableAutoFetch: true,
    useSystemFonts: true,
    verbosity: 0,
    ...fonts,
  };
}
