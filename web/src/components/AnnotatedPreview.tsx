import { useI18n } from '../i18n/useI18n';
import type { WasmDetection } from '../types/piiwash';
import { categoryHighlightClass } from '../utils/files';

interface AnnotatedPreviewProps {
  text: string;
  detections: WasmDetection[];
  excludedIds: ReadonlySet<number>;
  onToggleDetection: (id: number) => void;
}

/**
 * Interactive redaction review surface.
 * Uses exact UTF-16 code unit offsets produced by `piiwash-wasm` so accented
 * characters and emojis align precisely. Clicking any highlight toggles whether
 * that detection will be redacted or left intact as a false positive.
 */
export function AnnotatedPreview({
  text,
  detections,
  excludedIds,
  onToggleDetection,
}: AnnotatedPreviewProps) {
  const { t } = useI18n();

  if (!text) {
    return (
      <div className="flex h-64 items-center justify-center rounded border border-dashed border-[#D8E0EB] bg-[#F5F7FA]/60 px-6 text-center text-sm text-[#52627A]">
        {t.preview.empty}
      </div>
    );
  }

  const ordered = [...detections].sort((a, b) => a.start_utf16 - b.start_utf16);
  const nodes: React.ReactNode[] = [];
  let cursor = 0;

  for (const det of ordered) {
    if (det.start_utf16 < cursor) {
      continue;
    }
    if (det.start_utf16 > cursor) {
      nodes.push(<span key={`txt-${cursor}`}>{text.slice(cursor, det.start_utf16)}</span>);
    }

    const fragment = text.slice(det.start_utf16, det.end_utf16);
    const isExcluded = excludedIds.has(det.id);
    const colorClass = categoryHighlightClass(det.category);
    const stateLabel = isExcluded
      ? t.preview.titleExcluded(det.category)
      : t.preview.titleIncluded(det.category);

    nodes.push(
      <button
        key={`det-${det.id}`}
        type="button"
        onClick={() => onToggleDetection(det.id)}
        data-excluded={isExcluded ? 'true' : 'false'}
        aria-pressed={!isExcluded}
        aria-label={`${fragment} (${stateLabel})`}
        title={stateLabel}
        className={`entity-mark ${colorClass}`}
      >
        {fragment}
        <span className="ml-1 align-super text-[10px] font-semibold opacity-75">
          {det.category}
        </span>
      </button>,
    );

    cursor = det.end_utf16;
  }

  if (cursor < text.length) {
    nodes.push(<span key={`txt-tail-${cursor}`}>{text.slice(cursor)}</span>);
  }

  return (
    <div
      role="region"
      translate="no"
      aria-label={t.preview.ariaLabel}
      className="font-doc min-h-64 max-h-96 overflow-y-auto whitespace-pre-wrap break-words rounded border border-[#D8E0EB] bg-white p-4 text-[13px] leading-relaxed text-[#132238]"
    >
      {nodes}
    </div>
  );
}
