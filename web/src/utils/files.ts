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
  URL.revokeObjectURL(url);
}

export function categoryHighlightClass(category: string): string {
  switch (category) {
    case 'CORREO':
      return 'entity-CORREO';
    case 'DOCUMENTO':
      return 'entity-DOCUMENTO';
    case 'TARJETA':
      return 'entity-TARJETA';
    case 'TELEFONO':
      return 'entity-TELEFONO';
    case 'IP':
      return 'entity-IP';
    case 'PERSONA':
      return 'entity-PERSONA';
    case 'ORGANIZACION':
      return 'entity-ORGANIZACION';
    case 'UBICACION':
      return 'entity-UBICACION';
    default:
      return 'entity-CUSTOM';
  }
}

export function formatConfidenceLabel(confidence: 'low' | 'medium' | 'high'): string {
  switch (confidence) {
    case 'high':
      return 'Alta';
    case 'medium':
      return 'Media';
    case 'low':
      return 'Baja';
  }
}
