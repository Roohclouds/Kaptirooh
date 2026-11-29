import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, FileQuestion, Pause, Play, X } from 'lucide-react';
import type { ExtractedZipEntry } from '../crypto/roohZipEngine.ts';

interface ZipSlideshowProps {
  entries: ExtractedZipEntry[];
  startIndex?: number;
  onClose: () => void;
}

type PreviewKind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'unknown';

const TEXT_EXTENSIONS = /\.(txt|md|json|csv|log|xml|ya?ml|html?|css|js|ts|tsx|jsx|ini|toml|sh)$/i;
const AUTOPLAY_MS = 4000;
const TEXT_PREVIEW_LIMIT = 200_000;

function detectKind(entry: ExtractedZipEntry): PreviewKind {
  const mime = entry.mimeType.toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime === 'application/pdf') return 'pdf';
  if (mime.startsWith('text/') || mime.includes('json') || TEXT_EXTENSIONS.test(entry.fileName)) {
    return 'text';
  }
  return 'unknown';
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function toBlob(entry: ExtractedZipEntry): Blob {
  const copy = new Uint8Array(entry.bytes.byteLength);
  copy.set(entry.bytes);
  return new Blob([copy], { type: entry.mimeType || 'application/octet-stream' });
}

export const ZipSlideshow: React.FC<ZipSlideshowProps> = ({ entries, startIndex = 0, onClose }) => {
  const [index, setIndex] = useState(() => Math.min(Math.max(startIndex, 0), entries.length - 1));
  const [playing, setPlaying] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const thumbStripRef = useRef<HTMLDivElement>(null);

  const total = entries.length;
  const entry = entries[index];
  const kind = entry ? detectKind(entry) : 'unknown';

  const goTo = useCallback(
    (next: number) => setIndex(((next % total) + total) % total),
    [total]
  );
  const next = useCallback(() => goTo(index + 1), [goTo, index]);
  const prev = useCallback(() => goTo(index - 1), [goTo, index]);

  const objectUrl = useMemo(() => {
    if (!entry || kind === 'text' || kind === 'unknown') return null;
    return URL.createObjectURL(toBlob(entry));
  }, [entry, kind]);

  useEffect(() => {
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [objectUrl]);

  const textContent = useMemo(() => {
    if (!entry || kind !== 'text') return null;
    const slice = entry.bytes.subarray(0, TEXT_PREVIEW_LIMIT);
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(slice);
    return entry.bytes.byteLength > TEXT_PREVIEW_LIMIT ? `${decoded}\n\n… (truncated)` : decoded;
  }, [entry, kind]);

  useEffect(() => {
    closeButtonRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') prev();
      else if (e.key === ' ' && (e.target as HTMLElement)?.tagName !== 'VIDEO') {
        e.preventDefault();
        setPlaying((p) => !p);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [next, prev, onClose]);

  useEffect(() => {
    if (!playing || total < 2) return;
    if (kind === 'video' || kind === 'audio') return;
    const timer = window.setTimeout(next, AUTOPLAY_MS);
    return () => window.clearTimeout(timer);
  }, [playing, index, kind, next, total]);

  useEffect(() => {
    const strip = thumbStripRef.current;
    const active = strip?.querySelector<HTMLElement>(`[data-index="${index}"]`);
    active?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }, [index]);

  const touchStartX = useRef<number | null>(null);

  if (!entry) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Slideshow: ${entry.relativePath}`}
      className="fixed inset-0 z-[60] flex flex-col bg-zinc-950/97 backdrop-blur-sm"
    >
      <header className="flex items-center justify-between gap-3 px-4 py-3 border-b border-zinc-800">
        <div className="min-w-0">
          <p className="text-sm font-medium text-white truncate">{entry.relativePath}</p>
          <p className="text-[11px] font-mono text-zinc-500 truncate">
            {index + 1} / {total} · {entry.mimeType} · {formatBytes(entry.sizeBytes)}
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {total > 1 && (
            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              aria-label={playing ? 'Pause slideshow' : 'Play slideshow'}
              aria-pressed={playing}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-zinc-700 text-xs text-zinc-200 hover:border-emerald-500/60 hover:text-white"
            >
              {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              <span className="hidden sm:inline">{playing ? 'Pause' : 'Autoplay'}</span>
            </button>
          )}
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close slideshow"
            className="inline-flex items-center justify-center h-9 w-9 rounded-lg border border-zinc-700 text-zinc-200 hover:border-zinc-500 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      <div
        className="relative flex-1 min-h-0 flex items-center justify-center p-3 sm:p-6"
        onTouchStart={(e) => {
          touchStartX.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const start = touchStartX.current;
          const end = e.changedTouches[0]?.clientX;
          touchStartX.current = null;
          if (start == null || end == null) return;
          const delta = end - start;
          if (Math.abs(delta) > 50) (delta < 0 ? next : prev)();
        }}
      >
        {total > 1 && (
          <button
            type="button"
            onClick={prev}
            aria-label="Previous file"
            className="absolute left-2 sm:left-4 top-1/2 -translate-y-1/2 z-10 inline-flex items-center justify-center h-10 w-10 rounded-full bg-zinc-900/90 border border-zinc-700 text-white hover:border-emerald-500/60"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        <div key={entry.relativePath} className="w-full h-full flex items-center justify-center">
          {kind === 'image' && objectUrl && (
            <img
              src={objectUrl}
              alt={entry.fileName}
              className="max-w-full max-h-full object-contain rounded-lg"
            />
          )}
          {kind === 'video' && objectUrl && (
            <video
              src={objectUrl}
              controls
              autoPlay={playing}
              onEnded={() => playing && next()}
              className="max-w-full max-h-full rounded-lg bg-black"
            />
          )}
          {kind === 'audio' && objectUrl && (
            <div className="w-full max-w-md p-6 rounded-xl border border-zinc-800 bg-[#111115] text-center space-y-4">
              <p className="text-sm text-white truncate">{entry.fileName}</p>
              <audio
                src={objectUrl}
                controls
                autoPlay={playing}
                onEnded={() => playing && next()}
                className="w-full"
              />
            </div>
          )}
          {kind === 'pdf' && objectUrl && (
            <iframe
              src={objectUrl}
              title={entry.fileName}
              className="w-full h-full max-w-4xl rounded-lg bg-white"
            />
          )}
          {kind === 'text' && textContent !== null && (
            <pre className="w-full h-full max-w-4xl overflow-auto p-4 rounded-lg border border-zinc-800 bg-[#111115] text-xs leading-relaxed font-mono text-zinc-200 whitespace-pre-wrap break-words">
              {textContent}
            </pre>
          )}
          {kind === 'unknown' && (
            <div className="w-full max-w-sm p-6 rounded-xl border border-zinc-800 bg-[#111115] text-center space-y-2">
              <FileQuestion className="w-10 h-10 mx-auto text-zinc-500" />
              <p className="text-sm font-medium text-white break-all">{entry.fileName}</p>
              <p className="text-xs text-zinc-400">No inline preview for this file type.</p>
              <p className="text-[11px] font-mono text-zinc-500 break-all">
                SHA-256 {entry.sha256.slice(0, 24)}…
              </p>
            </div>
          )}
        </div>

        {total > 1 && (
          <button
            type="button"
            onClick={next}
            aria-label="Next file"
            className="absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 z-10 inline-flex items-center justify-center h-10 w-10 rounded-full bg-zinc-900/90 border border-zinc-700 text-white hover:border-emerald-500/60"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {total > 1 && (
        <div
          ref={thumbStripRef}
          className="flex gap-2 overflow-x-auto px-4 py-3 border-t border-zinc-800 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        >
          {entries.map((item, i) => (
            <button
              key={item.relativePath}
              type="button"
              data-index={i}
              onClick={() => goTo(i)}
              aria-label={`Show ${item.relativePath}`}
              aria-current={i === index ? 'true' : undefined}
              className={`shrink-0 max-w-40 px-3 py-2 rounded-lg border text-left transition-colors ${
                i === index
                  ? 'border-emerald-500 bg-emerald-500/10 text-white'
                  : 'border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:text-white hover:border-zinc-600'
              }`}
            >
              <span className="block text-[11px] font-mono text-zinc-500">
                {String(i + 1).padStart(2, '0')} · {detectKind(item)}
              </span>
              <span className="block text-xs truncate">{item.fileName}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
