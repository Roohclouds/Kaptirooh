import React, { useRef, useState } from 'react';
import { Download, Eye, EyeOff, FileKey2, KeyRound, Loader2, Unlock, Upload, X } from 'lucide-react';
import { openSealedMediaOffline } from '../crypto/roohOfflineMediaCrypto.ts';
import type { ExtractedZipEntry } from '../crypto/roohZipEngine.ts';

interface SharedKeyAccessProps {
  onOpenSlideshow: (entries: ExtractedZipEntry[]) => void;
}

interface FailedFile {
  name: string;
  reason: string;
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function saveEntry(entry: ExtractedZipEntry) {
  const copy = new Uint8Array(entry.bytes.byteLength);
  copy.set(entry.bytes);
  const url = URL.createObjectURL(new Blob([copy], { type: entry.mimeType }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = entry.fileName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const SharedKeyAccess: React.FC<SharedKeyAccessProps> = ({ onOpenSlideshow }) => {
  const [sealedFiles, setSealedFiles] = useState<File[]>([]);
  const [roohKey, setRoohKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<ExtractedZipEntry[]>([]);
  const [failed, setFailed] = useState<FailedFile[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const keyFileInputRef = useRef<HTMLInputElement>(null);

  const resetResults = () => {
    setOpened([]);
    setFailed([]);
    setError(null);
  };

  const handleSealedPick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;
    setSealedFiles((prev) => {
      const known = new Set(prev.map((f) => `${f.name}:${f.size}`));
      return [...prev, ...files.filter((f) => !known.has(`${f.name}:${f.size}`))];
    });
    resetResults();
  };

  const handleKeyFilePick = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      setRoohKey((await file.text()).trim());
      setError(null);
    } catch {
      setError('Could not read that .roohkey file.');
    }
  };

  const handleUnlock = async () => {
    if (sealedFiles.length === 0) {
      setError('Add the encrypted .rooh.enc file you received first.');
      return;
    }
    if (!roohKey.trim()) {
      setError('Enter the ROOH key the sender generated for this file.');
      return;
    }

    setBusy(true);
    resetResults();
    // Let the busy state paint before the synchronous decryption work starts.
    await new Promise((resolve) => setTimeout(resolve, 30));

    const ok: ExtractedZipEntry[] = [];
    const bad: FailedFile[] = [];
    for (const file of sealedFiles) {
      try {
        const encryptedBytes = new Uint8Array(await file.arrayBuffer());
        const result = openSealedMediaOffline({ encryptedBytes, roohKeyOrPassphrase: roohKey });
        ok.push({
          relativePath: result.filename,
          fileName: result.filename,
          folderPath: '',
          mimeType: result.mimeType,
          sizeBytes: result.size,
          compressedBytes: file.size,
          sha256: result.sha256,
          isNestedArchive: false,
          bytes: result.bytes,
        });
      } catch (err) {
        bad.push({ name: file.name, reason: err instanceof Error ? err.message : 'Decryption failed.' });
      }
    }

    setOpened(ok);
    setFailed(bad);
    setBusy(false);
    if (ok.length > 0) onOpenSlideshow(ok);
  };

  const clearAll = () => {
    setSealedFiles([]);
    setRoohKey('');
    resetResults();
  };

  return (
    <section
      aria-labelledby="shared-key-access-title"
      className="p-5 sm:p-6 rounded-xl border border-zinc-800 bg-[#111115] space-y-4"
    >
      <div className="flex items-start gap-3">
        <div className="mt-0.5 p-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 shrink-0">
          <KeyRound className="w-4 h-4" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h2 id="shared-key-access-title" className="font-display text-base sm:text-lg font-bold text-white">
            Open a shared file with a ROOH key
          </h2>
          <p className="mt-0.5 text-xs text-zinc-400 leading-relaxed">
            Got an encrypted <span className="font-mono text-zinc-300">.rooh.enc</span> file from someone? Enter
            the private ROOH key they generated. Decryption happens only on this device.
          </p>
        </div>
      </div>

      <div className="space-y-2">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".enc,.rooh.enc,application/octet-stream"
          onChange={handleSealedPick}
          className="sr-only"
          aria-label="Choose encrypted .rooh.enc files"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-lg border border-dashed border-zinc-700 hover:border-emerald-500/50 bg-zinc-950 text-sm text-zinc-300 hover:text-white transition-colors"
        >
          <Upload className="w-4 h-4" aria-hidden="true" />
          {sealedFiles.length > 0 ? 'Add more encrypted files' : 'Choose encrypted file(s)'}
        </button>

        {sealedFiles.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {sealedFiles.map((file) => (
              <li
                key={`${file.name}:${file.size}`}
                className="flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-md bg-zinc-900 border border-zinc-800 text-[11px] font-mono text-zinc-300 max-w-full"
              >
                <span className="truncate">{file.name}</span>
                <span className="text-zinc-500 shrink-0">{formatBytes(file.size)}</span>
                <button
                  type="button"
                  onClick={() => {
                    setSealedFiles((prev) => prev.filter((f) => f !== file));
                    resetResults();
                  }}
                  className="p-0.5 rounded hover:bg-zinc-800 text-zinc-500 hover:text-white"
                  aria-label={`Remove ${file.name}`}
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-1.5">
        <label htmlFor="shared-rooh-key" className="block text-xs font-mono text-zinc-400">
          Sender&apos;s ROOH key
        </label>
        <div className="flex gap-2">
          <div className="relative flex-1 min-w-0">
            <input
              id="shared-rooh-key"
              type={showKey ? 'text' : 'password'}
              value={roohKey}
              onChange={(e) => {
                setRoohKey(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return;
                e.preventDefault();
                void handleUnlock();
              }}
              placeholder="ROOH-KEY-V1-…"
              autoComplete="off"
              spellCheck={false}
              className="w-full pl-3 pr-10 py-2.5 rounded-lg bg-zinc-950 border border-zinc-800 focus:border-emerald-500/60 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 text-sm font-mono text-white placeholder:text-zinc-600"
            />
            <button
              type="button"
              onClick={() => setShowKey((v) => !v)}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 rounded text-zinc-500 hover:text-white"
              aria-label={showKey ? 'Hide key' : 'Show key'}
            >
              {showKey ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
            </button>
          </div>
          <input
            ref={keyFileInputRef}
            type="file"
            accept=".roohkey,application/json,text/plain"
            onChange={handleKeyFilePick}
            className="sr-only"
            aria-label="Load .roohkey file"
          />
          <button
            type="button"
            onClick={() => keyFileInputRef.current?.click()}
            className="flex items-center gap-1.5 px-3 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-xs text-zinc-300 hover:text-white shrink-0"
            title="Load a .roohkey file"
          >
            <FileKey2 className="w-4 h-4" aria-hidden="true" />
            <span className="hidden sm:inline">.roohkey</span>
            <span className="sr-only sm:hidden">Load .roohkey file</span>
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
          {error}
        </p>
      )}

      <div className="flex flex-col sm:flex-row gap-2">
        <button
          type="button"
          onClick={() => void handleUnlock()}
          disabled={busy}
          className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-sm font-semibold text-zinc-950 transition-colors"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Unlock className="w-4 h-4" aria-hidden="true" />}
          {busy ? 'Decrypting…' : 'Unlock & view'}
        </button>
        {(sealedFiles.length > 0 || roohKey) && (
          <button
            type="button"
            onClick={clearAll}
            className="px-4 py-2.5 rounded-lg border border-zinc-800 hover:bg-zinc-900 text-sm text-zinc-400 hover:text-white"
          >
            Clear
          </button>
        )}
      </div>

      {(opened.length > 0 || failed.length > 0) && (
        <div className="space-y-2" aria-live="polite">
          {opened.length > 0 && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-mono text-emerald-400">
                {opened.length} file{opened.length === 1 ? '' : 's'} unlocked · integrity verified
              </span>
              <button
                type="button"
                onClick={() => onOpenSlideshow(opened)}
                className="text-xs text-emerald-400 hover:text-emerald-300 underline-offset-2 hover:underline"
              >
                View again
              </button>
            </div>
          )}
          <ul className="rounded-lg border border-zinc-800 divide-y divide-zinc-800 overflow-hidden">
            {opened.map((entry) => (
              <li key={entry.sha256} className="p-3 bg-zinc-950 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-white truncate">{entry.fileName}</div>
                  <div className="text-[11px] font-mono text-zinc-500 truncate">
                    {entry.mimeType} · {formatBytes(entry.sizeBytes)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => saveEntry(entry)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-xs text-white shrink-0"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Save
                </button>
              </li>
            ))}
            {failed.map((item) => (
              <li key={item.name} className="p-3 bg-zinc-950">
                <div className="text-xs font-medium text-zinc-300 truncate">{item.name}</div>
                <div className="text-[11px] text-red-300">{item.reason}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};
