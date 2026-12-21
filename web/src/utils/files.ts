import type { InputFormat } from '../types/piiwash';

export function inferFormatFromFilename(filename: string): InputFormat {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  switch (ext) {
    case 'csv':
    case 'tsv':
      return 'csv';
    case 'json':
      return 'json';
    case 'log':
    case 'jsonl':
    case 'ndjson':
      return 'log';
    default:
      return 'plain';
  }
}

export function extensionForFormat(format: InputFormat): string {
  switch (format) {
    case 'csv':
      return 'csv';
    case 'json':
      return 'json';
    case 'log':
      return 'log';
    case 'plain':
      return 'txt';
  }
}

export function downloadTextFile(filename: string, content: string, mimeType = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function categoryHighlightClass(category: string): string {
  switch (category) {
    case 'CORREO':
    case 'EMAIL':
      return 'entity-CORREO';
    case 'DOCUMENTO':
    case 'DOCUMENT':
      return 'entity-DOCUMENTO';
    case 'TARJETA':
    case 'CARD':
      return 'entity-TARJETA';
    case 'TELEFONO':
    case 'PHONE':
      return 'entity-TELEFONO';
    case 'IP':
      return 'entity-IP';
    case 'PERSONA':
    case 'PERSON':
      return 'entity-PERSONA';
    case 'ORGANIZACION':
    case 'ORGANIZATION':
      return 'entity-ORGANIZACION';
    case 'UBICACION':
    case 'LOCATION':
      return 'entity-UBICACION';
    default:
      return 'entity-CUSTOM';
  }
}
