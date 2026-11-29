import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import {
  Archive,
  Check,
  CheckSquare,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileArchive,
  FileLock2,
  FilePlus2,
  Folder,
  FolderLock,
  FolderPlus,
  FolderTree,
  HardDrive,
  KeyRound,
  Layers,
  Lock,
  MoveRight,
  PieChart as PieChartIcon,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Star,
  Trash2,
  Unlock,
  Upload,
  Loader2,
  AlertOctagon,
} from 'lucide-react';
import type { VaultFile } from '../types.ts';
import { apiClient, type VaultConfigDto, type VaultObjectSummaryDto } from '../services/apiClient.ts';
import {
  createNewVaultIdentity,
  decryptVaultMetadata,
  decryptVaultPayload,
  encryptVaultEntry,
  fromBase64,
  randomBytes,
  unlockVaultWithPassphrase,
  unlockVaultWithRecoveryPhrase,
  unwrapDek,
} from '../crypto/roohVaultCrypto.ts';
import { sealMediaWithRoohKey } from '../crypto/roohOfflineMediaCrypto.ts';

interface RoohVaultViewProps {
  token: string;
  username: string;
  masterKey: Uint8Array | null;
  onUnlockMasterKey: (key: Uint8Array) => void;
  onLockVault: () => void;
  onOpenZipEngine: () => void;
  onForceLogout?: () => void;
}

const TOTAL_VAULT_CAPACITY_BYTES = 1024 * 1024 * 1024 * 1024; // 1.00 TB Cloud Vault Pro Max Tier

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes < 1024 * 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024 * 1024 * 1024)).toFixed(2)} TB`;
}

function inferMimeType(fileName: string, storedMime?: string): string {
  if (storedMime && storedMime !== 'application/octet-stream') {
    return storedMime;
  }
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.heic')) return 'image/heic';
  if (lower.endsWith('.heif')) return 'image/heif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) return 'video/mp4';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mkv')) return 'video/x-matroska';
  if (lower.endsWith('.avi')) return 'video/x-msvideo';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.log')) return 'text/plain';
  if (lower.endsWith('.json')) return 'application/json';
  return storedMime || 'application/octet-stream';
}

function triggerDirectBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 6000);
}

export const RoohVaultView: React.FC<RoohVaultViewProps> = ({
  token,
  username,
  masterKey,
  onUnlockMasterKey,
  onLockVault,
  onOpenZipEngine,
  onForceLogout,
}) => {
  const [config, setConfig] = useState<VaultConfigDto | null>(null);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [unlockMode, setUnlockMode] = useState<'passphrase' | 'recovery'>('passphrase');
  const [passphraseInput, setPassphraseInput] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [recoveryInput, setRecoveryInput] = useState('');
  const [generatedRecovery, setGeneratedRecovery] = useState<string | null>(null);
  const [copiedRecovery, setCopiedRecovery] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [busyAuth, setBusyAuth] = useState(false);

  // Clear Account Data State
  const [showClearDataModal, setShowClearDataModal] = useState(false);
  const [clearVaultFilesOpt, setClearVaultFilesOpt] = useState(true);
  const [resetVaultKeyOpt, setResetVaultKeyOpt] = useState(false);
  const [clearSessionDataOpt, setClearSessionDataOpt] = useState(true);
  const [clearSecurityLogsOpt, setClearSecurityLogsOpt] = useState(false);
  const [deleteAccountOpt, setDeleteAccountOpt] = useState(false);
  const [clearDataBusy, setClearDataBusy] = useState(false);

  const [rawObjects, setRawObjects] = useState<VaultObjectSummaryDto[]>([]);
  const [loadingObjects, setLoadingObjects] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Privacy Pro Max State (Conceals original names and media definitions after upload)
  const [privacyProMax, setPrivacyProMax] = useState(true);
  const [showOpaqueView, setShowOpaqueView] = useState(false);

  // Multi-File Batch Selection & Actions
  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchProgress, setBatchProgress] = useState<string | null>(null);

  const [filterMode, setFilterMode] = useState<'all' | 'starred' | 'trash'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showCharts, setShowCharts] = useState(true);

  // Folder Navigation State
  const [currentFolderPath, setCurrentFolderPath] = useState<string>('/');
  const [createdFolders, setCreatedFolders] = useState<string[]>(['/personal', '/media', '/documents']);
  const [showNewFolderModal, setShowNewFolderModal] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [showMoveModal, setShowMoveModal] = useState(false);
  const [targetMoveFolder, setTargetMoveFolder] = useState('/');

  const [showNoteComposer, setShowNoteComposer] = useState(false);
  const [noteTitle, setNoteTitle] = useState('vault-note.txt');
  const [noteFolder, setNoteFolder] = useState('/personal');
  const [noteBody, setNoteBody] = useState('');
  const [previewedText, setPreviewedText] = useState<{ name: string; content: string; sha256: string } | null>(
    null
  );
  const [previewedMedia, setPreviewedMedia] = useState<{
    name: string;
    mimeType: string;
    url: string;
    blob: Blob;
    sha256: string;
    size: number;
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Offline ROOH Key display modal for single downloads
  const [lastDownloadedKeyInfo, setLastDownloadedKeyInfo] = useState<{
    fileName: string;
    roohKey: string;
    size: number;
  } | null>(null);
  const [copiedKeyString, setCopiedKeyString] = useState(false);

  const refreshVaultState = async () => {
    setLoadingObjects(true);
    setVaultError(null);
    try {
      const [cfgRes, objRes] = await Promise.all([
        apiClient.getVaultConfig(token),
        apiClient.listVaultObjects(token),
      ]);
      setConfig(cfgRes.config);
      setRawObjects(objRes.objects);
      setConfigLoaded(true);
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Unable to reach ROOH CLOUD Vault.');
      setConfigLoaded(true);
    } finally {
      setLoadingObjects(false);
    }
  };

  useEffect(() => {
    refreshVaultState();
  }, [token]);

  useEffect(() => {
    return () => {
      if (previewedMedia?.url) {
        URL.revokeObjectURL(previewedMedia.url);
      }
    };
  }, [previewedMedia]);

  const decryptedFiles: VaultFile[] = useMemo(() => {
    if (!masterKey) return [];
    return rawObjects.map((obj) => {
      const base: VaultFile = {
        id: obj.id,
        userId: obj.userId,
        opaqueObjectId: obj.opaqueObjectId,
        storageKey: `rooh-r2://${obj.opaqueObjectId}`,
        encryptedSize: obj.encryptedSize,
        paddedSize: obj.paddedSize,
        chunkCount: obj.chunkCount,
        keyVersion: obj.keyVersion,
        containerVersion: obj.containerVersion,
        encryptedMetadataBlob: obj.encryptedMetadataBlob,
        encryptedMetadataNonce: obj.encryptedMetadataNonce,
        wrappedDek: obj.wrappedDek,
        wrappedDekNonce: obj.wrappedDekNonce,
        isFolder: obj.isFolder,
        isFavorite: obj.isFavorite,
        isDeleted: obj.isDeleted,
        deletedAt: obj.isDeleted ? obj.updatedAt : null,
        retentionExpiresAt: null,
        version: 1,
        createdAt: obj.createdAt,
        updatedAt: obj.updatedAt,
      };
      try {
        base.decryptedMeta = decryptVaultMetadata(masterKey, base);
      } catch {
        // Key mismatch leaves metadata unreadable on client too
      }
      return base;
    });
  }, [rawObjects, masterKey]);

  const visibleFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return decryptedFiles.filter((file) => {
      if (filterMode === 'trash' && !file.isDeleted) return false;
      if (filterMode !== 'trash' && file.isDeleted) return false;
      if (filterMode === 'starred' && !file.isFavorite) return false;

      const fileFolder = file.decryptedMeta?.folderPath || '/';
      if (!q && filterMode === 'all' && fileFolder !== currentFolderPath) {
        return false;
      }

      if (!q) return true;
      const name = (file.decryptedMeta?.originalName || file.opaqueObjectId).toLowerCase();
      const folder = fileFolder.toLowerCase();
      return name.includes(q) || folder.includes(q) || file.opaqueObjectId.toLowerCase().includes(q);
    });
  }, [decryptedFiles, filterMode, searchQuery, currentFolderPath]);

  const totalPaddedBytes = useMemo(
    () => rawObjects.reduce((acc, item) => acc + item.paddedSize, 0),
    [rawObjects]
  );

  // Storage Categorization for Recharts Visual Representation
  const storageMetrics = useMemo(() => {
    let roohEncBytes = 0;
    let videoBytes = 0;
    let archiveBytes = 0;
    let docBytes = 0;
    let otherBytes = 0;

    let roohEncCount = 0;
    let videoCount = 0;
    let archiveCount = 0;
    let docCount = 0;
    let otherCount = 0;

    for (const f of rawObjects) {
      if (f.isDeleted) continue;
      const matched = decryptedFiles.find((d) => d.id === f.id);
      const name = (matched?.decryptedMeta?.originalName || '').toLowerCase();
      const mime = (matched?.decryptedMeta?.mimeType || '').toLowerCase();
      const sz = f.paddedSize || f.encryptedSize;

      if (
        name.endsWith('.rooh.enc') ||
        name.endsWith('.enc') ||
        f.opaqueObjectId.includes('enc') ||
        !matched?.decryptedMeta
      ) {
        roohEncBytes += sz;
        roohEncCount += 1;
      } else if (
        mime.startsWith('video/') ||
        mime.startsWith('audio/') ||
        /\.(mp4|webm|mkv|mov|avi|flv|wmv|mp3|wav|m4a|aac|flac)$/i.test(name)
      ) {
        videoBytes += sz;
        videoCount += 1;
      } else if (
        mime.includes('zip') ||
        mime.includes('tar') ||
        mime.includes('compressed') ||
        /\.(zip|rar|7z|tar|gz|bz2)$/i.test(name)
      ) {
        archiveBytes += sz;
        archiveCount += 1;
      } else if (
        mime.startsWith('text/') ||
        mime.includes('json') ||
        mime.includes('pdf') ||
        mime.includes('document') ||
        /\.(txt|pdf|md|json|csv|docx?|xlsx?)$/i.test(name)
      ) {
        docBytes += sz;
        docCount += 1;
      } else {
        otherBytes += sz;
        otherCount += 1;
      }
    }

    const totalUsed = roohEncBytes + videoBytes + archiveBytes + docBytes + otherBytes;
    const remaining = Math.max(0, TOTAL_VAULT_CAPACITY_BYTES - totalUsed);

    const chartData = [
      { name: '.rooh.enc Sealed', value: roohEncBytes, count: roohEncCount, color: '#10b981' },
      { name: 'Videos & Media', value: videoBytes, count: videoCount, color: '#06b6d4' },
      { name: 'Archives & ZIPs', value: archiveBytes, count: archiveCount, color: '#8b5cf6' },
      { name: 'Docs & Notes', value: docBytes, count: docCount, color: '#f59e0b' },
      { name: 'Other Ciphertext', value: otherBytes, count: otherCount, color: '#ec4899' },
      { name: 'Remaining Free', value: remaining, count: 0, color: '#27272a' },
    ].filter((item) => item.value > 0);

    return {
      chartData,
      totalUsed,
      remaining,
      usedPercent: Math.min(100, Math.round((totalUsed / TOTAL_VAULT_CAPACITY_BYTES) * 100)),
      roohEncBytes,
      videoBytes,
      archiveBytes,
      docBytes,
      otherBytes,
    };
  }, [rawObjects, decryptedFiles]);

  const handleInitializeVault = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (passphraseInput.trim().length < 6) {
      setAuthError('Vault encryption passphrase must be at least 6 characters.');
      return;
    }
    if (passphraseInput !== confirmPassphrase) {
      setAuthError('Passphrase confirmation does not match.');
      return;
    }

    setBusyAuth(true);
    try {
      const setup = createNewVaultIdentity(passphraseInput);
      const saved = await apiClient.saveVaultConfig(token, setup.configPayload);
      setConfig(saved.config);
      setGeneratedRecovery(setup.recoveryPhrase);
      onUnlockMasterKey(setup.masterKey);
      setPassphraseInput('');
      setConfirmPassphrase('');
      setStatusNotice('Zero-knowledge Master Key initialized locally via Argon2id.');
      await refreshVaultState();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Vault initialization failed.');
    } finally {
      setBusyAuth(false);
    }
  };

  const handleUnlockVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!config) return;
    setAuthError(null);
    setBusyAuth(true);
    try {
      const key =
        unlockMode === 'passphrase'
          ? unlockVaultWithPassphrase(passphraseInput, config)
          : unlockVaultWithRecoveryPhrase(recoveryInput, config);
      onUnlockMasterKey(key);
      setPassphraseInput('');
      setRecoveryInput('');
      setStatusNotice('Vault unlocked locally in browser memory.');
      await refreshVaultState();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to unlock Vault.');
    } finally {
      setBusyAuth(false);
    }
  };

  const runConcurrent = async <T,>(
    items: T[],
    concurrency: number,
    worker: (item: T, index: number) => Promise<void>
  ) => {
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (cursor < items.length) {
        const idx = cursor;
        cursor += 1;
        await worker(items[idx], idx);
      }
    });
    await Promise.all(workers);
  };

  // High-Speed Parallel Multi-File Upload (5 concurrent workers, up to 500MB per file)
  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!masterKey || !fileList || fileList.length === 0) return;
    setUploading(true);
    setVaultError(null);
    setStatusNotice(null);

    const files = Array.from(fileList);
    let completedCount = 0;
    let successCount = 0;
    const errors: string[] = [];

    try {
      setUploadProgressText(`Parallel upload: 0 / ${files.length} files...`);
      await runConcurrent(files, 5, async (file) => {
        if (file.size > 500 * 1024 * 1024) {
          errors.push(`"${file.name}" exceeds the 500 MB per-file upload cap.`);
          completedCount += 1;
          setUploadProgressText(`Parallel upload: ${completedCount} / ${files.length} files...`);
          return;
        }

        try {
          const buf = new Uint8Array(await file.arrayBuffer());
          const encrypted = encryptVaultEntry({
            masterKey,
            plainBytes: buf,
            originalName: file.name,
            mimeType: file.type || 'application/octet-stream',
            folderPath: currentFolderPath,
            keyVersion: config?.keyVersion || 1,
            padBlockSize: 4096,
          });
          await apiClient.createVaultObject(token, encrypted);
          successCount += 1;
        } catch (fileErr) {
          errors.push(`"${file.name}": ${fileErr instanceof Error ? fileErr.message : 'Upload failed'}`);
        } finally {
          completedCount += 1;
          setUploadProgressText(`Parallel upload: ${completedCount} / ${files.length} files...`);
        }
      });

      if (successCount > 0) {
        setStatusNotice(
          `Privacy Pro Max: Parallel-encrypted & stored ${successCount} file(s). Original names & types are zero-knowledge sealed.`
        );
      }
      if (errors.length > 0) {
        setVaultError(`Some files could not be uploaded: ${errors.join(', ')}`);
      }
      await refreshVaultState();
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Encryption upload failed.');
    } finally {
      setUploading(false);
      setUploadProgressText(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleCreateEncryptedNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!masterKey) return;
    const cleanName = noteTitle.trim() || 'untitled.txt';
    const cleanFolder = noteFolder.trim().startsWith('/') ? noteFolder.trim() : `/${noteFolder.trim()}`;
    setUploading(true);
    setVaultError(null);
    try {
      const plainBytes = new TextEncoder().encode(noteBody || 'Empty encrypted note');
      const encrypted = encryptVaultEntry({
        masterKey,
        plainBytes,
        originalName: cleanName,
        mimeType: 'text/plain',
        folderPath: cleanFolder || '/',
        keyVersion: config?.keyVersion || 1,
        padBlockSize: 4096,
      });
      await apiClient.createVaultObject(token, encrypted);
      setShowNoteComposer(false);
      setNoteBody('');
      setStatusNotice(`Stored encrypted note "${cleanName}" (server received opaque ID only).`);
      await refreshVaultState();
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Unable to store encrypted note.');
    } finally {
      setUploading(false);
    }
  };

  const saveFilesViaShareOrDownload = async (
    items: Array<{ blob: Blob; fileName: string; mimeType: string }>,
    preferNativeShare: boolean
  ): Promise<'shared' | 'downloaded'> => {
    if (preferNativeShare && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        const shareFiles = items.map(
          (item) => new File([item.blob], item.fileName, { type: item.mimeType || 'application/octet-stream' })
        );
        if (typeof navigator.canShare === 'function' && navigator.canShare({ files: shareFiles })) {
          await navigator.share({
            files: shareFiles,
            title: items.length === 1 ? items[0].fileName : `${items.length} ROOH Cloud files`,
          });
          return 'shared';
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          // User dismissed share sheet; fall back to direct download only if single click? No, return shared cancelled or download
          // Actually let's fall back to direct download only on technical errors, not explicit cancel
          throw new Error('Save sheet cancelled.');
        }
      }
    }

    for (let i = 0; i < items.length; i += 1) {
      triggerDirectBlobDownload(items[i].blob, items[i].fileName);
      if (i < items.length - 1) {
        await new Promise((r) => window.setTimeout(r, 180));
      }
    }
    return 'downloaded';
  };

  // Single Decrypt & Save to Gallery / Device or Preview
  const handleDownloadOrPreview = async (
    file: VaultFile,
    mode: 'download' | 'preview' | 'share-gallery'
  ) => {
    if (!masterKey) return;
    setVaultError(null);
    try {
      const { object } = await apiClient.getVaultObject(token, file.id);
      const plainBytes = decryptVaultPayload({
        masterKey,
        wrappedDek: object.wrappedDek,
        wrappedDekNonce: object.wrappedDekNonce,
        ciphertextB64: object.ciphertextB64,
        expectedSha256: file.decryptedMeta?.sha256,
      });

      const fileName = file.decryptedMeta?.originalName || `${object.opaqueObjectId}.bin`;
      const mimeType = inferMimeType(fileName, file.decryptedMeta?.mimeType);
      const blobBytes = new Uint8Array(plainBytes.byteLength);
      blobBytes.set(plainBytes);
      const blob = new Blob([blobBytes], { type: mimeType });

      if (mode === 'preview') {
        if (mimeType.startsWith('image/') || mimeType.startsWith('video/') || mimeType.startsWith('audio/')) {
          if (previewedMedia?.url) URL.revokeObjectURL(previewedMedia.url);
          setPreviewedText(null);
          setPreviewedMedia({
            name: fileName,
            mimeType,
            url: URL.createObjectURL(blob),
            blob,
            sha256: file.decryptedMeta?.sha256 || 'verified',
            size: plainBytes.byteLength,
          });
          return;
        }
        const text = new TextDecoder().decode(plainBytes.slice(0, 64_000));
        setPreviewedMedia(null);
        setPreviewedText({
          name: fileName,
          content: text,
          sha256: file.decryptedMeta?.sha256 || 'verified',
        });
        return;
      }

      const outcome = await saveFilesViaShareOrDownload(
        [{ blob, fileName, mimeType }],
        mode === 'share-gallery'
      );
      setStatusNotice(
        outcome === 'shared'
          ? `Opened native Save/Share sheet for "${fileName}" — choose "Save Image/Video" to place it directly in your Gallery.`
          : `Decrypted & saved "${fileName}" (${formatBytes(plainBytes.byteLength)}) to your device Downloads / Gallery.`
      );
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Decryption failed.');
    }
  };

  // High-Speed Parallel Multi-File Direct Save (individual files -> Gallery / Downloads without ZIP)
  const handleBatchDownloadDirect = async () => {
    if (!masterKey || selectedFileIds.size === 0) return;
    setBatchBusy(true);
    setVaultError(null);
    setStatusNotice(null);

    try {
      const targetFiles = visibleFiles.filter((f) => selectedFileIds.has(f.id));
      let completed = 0;
      const prepared: Array<{ blob: Blob; fileName: string; mimeType: string }> = new Array(targetFiles.length);

      setBatchProgress(`Decrypting 0 / ${targetFiles.length} files for Gallery / Device...`);
      await runConcurrent(targetFiles, 5, async (file, idx) => {
        const { object } = await apiClient.getVaultObject(token, file.id);
        const plainBytes = decryptVaultPayload({
          masterKey,
          wrappedDek: object.wrappedDek,
          wrappedDekNonce: object.wrappedDekNonce,
          ciphertextB64: object.ciphertextB64,
          expectedSha256: file.decryptedMeta?.sha256,
        });

        const fileName = file.decryptedMeta?.originalName || `${file.opaqueObjectId}.bin`;
        const mimeType = inferMimeType(fileName, file.decryptedMeta?.mimeType);
        const copy = new Uint8Array(plainBytes.byteLength);
        copy.set(plainBytes);
        prepared[idx] = {
          blob: new Blob([copy], { type: mimeType }),
          fileName,
          mimeType,
        };

        completed += 1;
        setBatchProgress(`Decrypting ${completed} / ${targetFiles.length} files for Gallery / Device...`);
      });

      setBatchProgress('Saving original files directly to your device...');
      const outcome = await saveFilesViaShareOrDownload(prepared, true);
      setStatusNotice(
        outcome === 'shared'
          ? `Sent ${targetFiles.length} original file(s) to your device Save / Gallery sheet.`
          : `Saved ${targetFiles.length} original file(s) directly to your Downloads / Gallery (no ZIP).`
      );
      setSelectedFileIds(new Set());
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Multi-file direct save failed.');
    } finally {
      setBatchBusy(false);
      setBatchProgress(null);
    }
  };

  // High-Speed Parallel Multi-File Batch Download (5 concurrent streams + fast STORE zip)
  const handleBatchDownloadZip = async () => {
    if (!masterKey || selectedFileIds.size === 0) return;
    setBatchBusy(true);
    setVaultError(null);
    setStatusNotice(null);

    try {
      const zip = new JSZip();
      const targetFiles = visibleFiles.filter((f) => selectedFileIds.has(f.id));
      let completed = 0;
      const usedNames = new Set<string>();

      setBatchProgress(`Fast parallel download: 0 / ${targetFiles.length} files...`);
      await runConcurrent(targetFiles, 5, async (file, idx) => {
        const { object } = await apiClient.getVaultObject(token, file.id);
        const plainBytes = decryptVaultPayload({
          masterKey,
          wrappedDek: object.wrappedDek,
          wrappedDekNonce: object.wrappedDekNonce,
          ciphertextB64: object.ciphertextB64,
          expectedSha256: file.decryptedMeta?.sha256,
        });

        const entryName = file.decryptedMeta?.originalName || `${file.opaqueObjectId}.bin`;
        const safeName = usedNames.has(entryName) ? `${idx + 1}_${entryName}` : entryName;
        usedNames.add(safeName);
        zip.file(safeName, plainBytes);

        completed += 1;
        setBatchProgress(`Fast parallel download: ${completed} / ${targetFiles.length} files...`);
      });

      setBatchProgress('Building instant ZIP bundle...');
      const zipBytes = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
      const copy = new Uint8Array(zipBytes.byteLength);
      copy.set(zipBytes);
      triggerDirectBlobDownload(
        new Blob([copy], { type: 'application/zip' }),
        `rooh-vault-decrypted-batch-${Date.now()}.zip`
      );

      setStatusNotice(
        `Multi-file download complete: ${targetFiles.length} files decrypted & bundled into ZIP.`
      );
      setSelectedFileIds(new Set());
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Multi-file download failed.');
    } finally {
      setBatchBusy(false);
      setBatchProgress(null);
    }
  };

  // High-Speed Parallel Batch Download as Sealed .rooh.enc packages + keys
  const handleBatchDownloadSealedEnc = async () => {
    if (!masterKey || selectedFileIds.size === 0) return;
    setBatchBusy(true);
    setVaultError(null);
    setStatusNotice(null);

    try {
      const zip = new JSZip();
      const targetFiles = visibleFiles.filter((f) => selectedFileIds.has(f.id));
      let completed = 0;
      const keyManifest: string[] = ['=== ROOH CLOUD VAULT SEALED KEY MANIFEST ===\n'];

      setBatchProgress(`Fast parallel sealing: 0 / ${targetFiles.length} packages...`);
      await runConcurrent(targetFiles, 5, async (file) => {
        const { object } = await apiClient.getVaultObject(token, file.id);
        const plainBytes = decryptVaultPayload({
          masterKey,
          wrappedDek: object.wrappedDek,
          wrappedDekNonce: object.wrappedDekNonce,
          ciphertextB64: object.ciphertextB64,
          expectedSha256: file.decryptedMeta?.sha256,
        });

        const origName = file.decryptedMeta?.originalName || `${file.opaqueObjectId}.bin`;
        const sealed = sealMediaWithRoohKey({
          bytes: plainBytes,
          filename: origName,
          mimeType: file.decryptedMeta?.mimeType || 'application/octet-stream',
        });

        zip.file(sealed.opaqueFilename, sealed.encryptedBytes);
        keyManifest.push(`File: ${sealed.opaqueFilename}\nOriginal: ${origName}\nROOH Key: ${sealed.roohKeyString}\n`);
        completed += 1;
        setBatchProgress(`Fast parallel sealing: ${completed} / ${targetFiles.length} packages...`);
      });

      zip.file('ROOH-KEYS-MANIFEST.txt', keyManifest.join('\n'));
      setBatchProgress('Packaging sealed .rooh.enc archive...');
      const zipBytes = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
      const copy = new Uint8Array(zipBytes.byteLength);
      copy.set(zipBytes);
      const blob = new Blob([copy], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `rooh-sealed-packages-${Date.now()}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);

      setStatusNotice(
        `Downloaded ${targetFiles.length} opaque .rooh.enc package(s) with keys in a secure bundle.`
      );
      setSelectedFileIds(new Set());
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Batch sealing failed.');
    } finally {
      setBatchBusy(false);
      setBatchProgress(null);
    }
  };

  const handleCreateFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newFolderName.trim();
    if (!clean) return;
    const pathFormatted = clean.startsWith('/') ? clean : `/${clean}`;
    if (!createdFolders.includes(pathFormatted)) {
      setCreatedFolders((prev) => [...prev, pathFormatted]);
    }
    setCurrentFolderPath(pathFormatted);
    setNewFolderName('');
    setShowNewFolderModal(false);
    setStatusNotice(`Created and navigated to folder "${pathFormatted}".`);
  };

  const handleBatchMove = async (targetFolder: string) => {
    if (!masterKey || selectedFileIds.size === 0) return;
    setBatchBusy(true);
    setVaultError(null);
    setStatusNotice(null);
    try {
      const targetFiles = decryptedFiles.filter((f) => selectedFileIds.has(f.id));
      let movedCount = 0;
      await runConcurrent(targetFiles, 5, async (file) => {
        const { object } = await apiClient.getVaultObject(token, file.id);
        const plainBytes = decryptVaultPayload({
          masterKey,
          wrappedDek: object.wrappedDek,
          wrappedDekNonce: object.wrappedDekNonce,
          ciphertextB64: object.ciphertextB64,
          expectedSha256: file.decryptedMeta?.sha256,
        });
        const origName = file.decryptedMeta?.originalName || 'file.bin';
        const mimeType = file.decryptedMeta?.mimeType || 'application/octet-stream';
        const encrypted = encryptVaultEntry({
          masterKey,
          plainBytes,
          originalName: origName,
          mimeType,
          folderPath: targetFolder,
          keyVersion: config?.keyVersion || 1,
          padBlockSize: 4096,
        });
        await apiClient.createVaultObject(token, encrypted);
        if (encrypted.opaqueObjectId !== object.opaqueObjectId) {
          await apiClient.deleteVaultObject(token, file.id);
        }
        movedCount += 1;
      });
      setStatusNotice(`Successfully moved ${movedCount} file(s) to "${targetFolder}".`);
      setSelectedFileIds(new Set());
      setShowMoveModal(false);
      await refreshVaultState();
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Batch move failed.');
    } finally {
      setBatchBusy(false);
    }
  };

  const handlePurgeAllTrash = async () => {
    if (!window.confirm('Permanently purge all files currently in Trash? This cannot be undone.')) return;
    setBatchBusy(true);
    setVaultError(null);
    setStatusNotice(null);
    try {
      const res = await apiClient.purgeVaultTrash(token);
      setStatusNotice(
        `Permanently purged ${res.purgedCount} file(s) from Trash and reclaimed ${formatBytes(res.reclaimedBytes)} of storage.`
      );
      await refreshVaultState();
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Purge trash failed.');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleExecuteClearData = async (e: React.FormEvent) => {
    e.preventDefault();
    setClearDataBusy(true);
    setVaultError(null);
    try {
      const res = await apiClient.clearAccountData(token, {
        clearVaultFiles: clearVaultFilesOpt,
        resetVaultKey: resetVaultKeyOpt,
        clearSessionData: clearSessionDataOpt,
        clearSecurityLogs: clearSecurityLogsOpt,
        deleteAccount: deleteAccountOpt,
      });
      setShowClearDataModal(false);
      if (res.accountDeleted || deleteAccountOpt) {
        onForceLogout?.();
        return;
      }
      setStatusNotice(
        `Account data cleared: ${res.purgedVaultObjects} vault object(s) purged (${formatBytes(res.reclaimedBytes)} freed), ${res.terminatedSessions} session(s) terminated, ${res.clearedRecords} record(s) wiped.`
      );
      if (resetVaultKeyOpt) {
        onLockVault();
      }
      await refreshVaultState();
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Clear account data failed.');
    } finally {
      setClearDataBusy(false);
    }
  };

  const toggleSelectAll = () => {
    if (selectedFileIds.size === visibleFiles.length && visibleFiles.length > 0) {
      setSelectedFileIds(new Set());
    } else {
      setSelectedFileIds(new Set(visibleFiles.map((f) => f.id)));
    }
  };

  const toggleFileSelection = (id: string) => {
    setSelectedFileIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (!configLoaded) {
    return (
      <div className="max-w-3xl mx-auto py-14 px-4 text-center text-sm text-zinc-400">
        Loading zero-knowledge vault envelope metadata...
      </div>
    );
  }

  // Independent Encryption Identity Lock Screen
  if (!masterKey) {
    return (
      <div className="max-w-xl mx-auto py-6 sm:py-10 px-4">
        <div className="rounded-xl border border-zinc-800 bg-[#111115] p-6 sm:p-7">
          <div className="flex items-center gap-2 text-xs font-mono text-emerald-400 mb-2">
            <Lock className="w-4 h-4" />
            <span>MODULE 01 · INDEPENDENT ENCRYPTION IDENTITY</span>
          </div>
          <h1 className="font-display text-2xl font-bold text-white">
            {config ? 'Unlock Your ROOH CLOUD Vault' : 'Initialize Your ROOH Encryption Key'}
          </h1>
          <p className="mt-2 text-sm text-zinc-400 leading-relaxed">
            Signed in as <span className="text-zinc-200 font-medium">{username}</span>. Your ROOH ID
            never possesses your Vault Master Key. All decryption occurs strictly in-memory on your device.
          </p>

          {authError && (
            <div className="mt-4 p-3 rounded-lg border border-red-500/40 bg-red-500/10 text-xs text-red-300">
              {authError}
            </div>
          )}

          {config ? (
            <form onSubmit={handleUnlockVault} className="mt-5 space-y-4">
              <div className="flex items-center gap-2 border-b border-zinc-800 pb-2">
                <button
                  type="button"
                  onClick={() => setUnlockMode('passphrase')}
                  className={`text-xs font-medium pb-1 transition-colors ${
                    unlockMode === 'passphrase'
                      ? 'text-emerald-400 border-b-2 border-emerald-400'
                      : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  Vault Passphrase
                </button>
                <button
                  type="button"
                  onClick={() => setUnlockMode('recovery')}
                  className={`text-xs font-medium pb-1 transition-colors ${
                    unlockMode === 'recovery'
                      ? 'text-emerald-400 border-b-2 border-emerald-400'
                      : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  12-Word Recovery Phrase
                </button>
              </div>

              {unlockMode === 'passphrase' ? (
                <div>
                  <label className="block text-xs font-mono text-zinc-400 mb-1">
                    Passphrase (Argon2id Key Derivation)
                  </label>
                  <input
                    type="password"
                    value={passphraseInput}
                    onChange={(e) => setPassphraseInput(e.target.value)}
                    placeholder="Enter your master vault passphrase"
                    className="w-full px-3.5 py-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white focus:outline-none focus:border-emerald-500"
                    autoFocus
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-mono text-zinc-400 mb-1">
                    12-Word Emergency Recovery Phrase
                  </label>
                  <input
                    type="text"
                    value={recoveryInput}
                    onChange={(e) => setRecoveryInput(e.target.value)}
                    placeholder="word1 word2 ... word12"
                    className="w-full px-3.5 py-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-sm font-mono text-white focus:outline-none focus:border-emerald-500"
                    autoFocus
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={busyAuth}
                className="w-full py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                <Unlock className="w-4 h-4" />
                <span>{busyAuth ? 'Deriving Key...' : 'Unlock Cloud Vault'}</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleInitializeVault} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-mono text-zinc-400 mb-1">
                  Create Master Passphrase
                </label>
                <input
                  type="password"
                  value={passphraseInput}
                  onChange={(e) => setPassphraseInput(e.target.value)}
                  placeholder="Min 6 characters (recommended 12+)"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white focus:outline-none focus:border-emerald-500"
                  autoFocus
                />
              </div>
              <div>
                <label className="block text-xs font-mono text-zinc-400 mb-1">Confirm Passphrase</label>
                <input
                  type="password"
                  value={confirmPassphrase}
                  onChange={(e) => setConfirmPassphrase(e.target.value)}
                  placeholder="Re-enter master passphrase"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs text-amber-200">
                Notice: There is NO password reset mechanism on the server. If both your passphrase
                and emergency recovery phrase are lost, encrypted vault payloads cannot be restored.
              </div>

              <button
                type="submit"
                disabled={busyAuth}
                className="w-full py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                <KeyRound className="w-4 h-4" />
                <span>{busyAuth ? 'Generating Argon2id Salt...' : 'Initialize Zero-Knowledge Vault'}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto py-5 sm:py-7 px-4 space-y-6">
      {/* Generated Recovery Phrase Drawer */}
      {generatedRecovery && (
        <div className="p-5 sm:p-6 rounded-xl border border-amber-500/40 bg-amber-500/10 space-y-3">
          <div className="flex items-center gap-2 text-xs font-mono text-amber-400">
            <ShieldAlert className="w-4 h-4" />
            <span>CRITICAL: SAVE YOUR 12-WORD EMERGENCY RECOVERY PHRASE NOW</span>
          </div>
          <p className="text-xs text-zinc-300">
            This phrase is never stored in plaintext on any server. If you forget your passphrase, this is
            the only way to restore your Master Vault Key.
          </p>
          <div className="p-3.5 rounded-lg bg-zinc-950 border border-zinc-800 font-mono text-sm text-amber-200 select-all">
            {generatedRecovery}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(generatedRecovery);
                setCopiedRecovery(true);
                setTimeout(() => setCopiedRecovery(false), 1800);
              }}
              className="px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-zinc-200 flex items-center gap-1.5"
            >
              {copiedRecovery ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedRecovery ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={() => setGeneratedRecovery(null)}
              className="px-3 py-1.5 rounded-lg bg-amber-500 text-zinc-950 text-xs font-semibold"
            >
              Saved Offline
            </button>
          </div>
        </div>
      )}

      {/* Primary Vault Header */}
      <div className="p-5 sm:p-6 rounded-xl border border-zinc-800 bg-[#111115] flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-emerald-400">
            <ShieldCheck className="w-4 h-4" />
            <span>ROOH CLOUD V1.0 · ZERO-KNOWLEDGE VAULT UNLOCKED</span>
          </div>
          <h1 className="mt-1 font-display text-xl sm:text-2xl font-bold text-white flex items-center gap-2">
            <span>Encrypted Digital Vault</span>
            <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-mono">
              💎 Kaptirooh Edition
            </span>
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            XChaCha20-Poly1305 · Per-file wrapped DEKs · 4 KB padded ciphertext · Multi-file batch support
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            onChange={(e) => handleUploadFiles(e.target.files)}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs flex items-center gap-1.5 disabled:opacity-60 shadow-lg"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{uploading ? (uploadProgressText || 'Uploading...') : 'Upload Multiple Files'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowNoteComposer((v) => !v)}
            className="px-3.5 py-2 rounded-lg border border-zinc-700 hover:border-zinc-500 bg-zinc-900 text-zinc-200 text-xs font-medium flex items-center gap-1.5"
          >
            <FilePlus2 className="w-3.5 h-3.5 text-emerald-400" />
            <span>New Note</span>
          </button>

          <button
            type="button"
            onClick={onOpenZipEngine}
            className="px-3.5 py-2 rounded-lg border border-zinc-700 hover:border-zinc-500 bg-zinc-900 text-zinc-200 text-xs font-medium flex items-center gap-1.5"
          >
            <Archive className="w-3.5 h-3.5 text-emerald-400" />
            <span>ZIP Engine (2 GB)</span>
          </button>

          <button
            type="button"
            onClick={() => setShowCharts((v) => !v)}
            className={`px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 border transition-colors ${
              showCharts
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                : 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-white'
            }`}
          >
            <PieChartIcon className="w-3.5 h-3.5" />
            <span>Storage Graph</span>
          </button>

          <button
            type="button"
            onClick={onLockVault}
            className="px-3 py-2 rounded-lg border border-red-500/40 bg-red-500/10 hover:bg-red-500/20 text-red-200 text-xs font-medium flex items-center gap-1.5"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Lock</span>
          </button>

          <button
            type="button"
            onClick={() => setShowClearDataModal(true)}
            className="px-3.5 py-2 rounded-lg border border-red-500/50 bg-red-500/15 hover:bg-red-500/25 text-red-300 text-xs font-semibold flex items-center gap-1.5 shadow-sm"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear Account Data</span>
          </button>
        </div>
      </div>

      {/* PRIVACY PRO MAX DISCLAIMER CARD 💎 */}
      <div className="p-4 sm:p-5 rounded-xl border border-emerald-500/30 bg-gradient-to-r from-emerald-950/40 via-zinc-900/60 to-zinc-900/40 text-xs space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-mono text-emerald-400 font-semibold">
            <Sparkles className="w-4 h-4 text-emerald-400" />
            <span>💎 KAPTIROOH PRIVACY PRO MAX — STRICT OBFUSCATION ACTIVE</span>
          </div>
          <button
            type="button"
            onClick={() => setPrivacyProMax((v) => !v)}
            className={`px-3 py-1 rounded-full text-xs font-mono font-medium flex items-center gap-1.5 border transition-colors ${
              privacyProMax
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 shadow-sm'
                : 'bg-zinc-800 text-zinc-400 border-zinc-700 hover:text-white'
            }`}
          >
            {privacyProMax ? <EyeOff className="w-3.5 h-3.5 text-emerald-400" /> : <Eye className="w-3.5 h-3.5 text-amber-400" />}
            <span>{privacyProMax ? 'Privacy Pro Max: MASKED (Default)' : 'ROOH Key Unmasked View'}</span>
          </button>
        </div>
        <p className="text-zinc-300 leading-relaxed">
          {privacyProMax
            ? 'Original file names, formats, extensions, and media definitions (images, videos, documents, archives) are strictly masked and zero-knowledge protected. Neither server nor unauthorized viewers can determine file contents or type. Contents & true names are only revealed upon Decrypt / Download using your authenticated ROOH Key / Master Key.'
            : 'Viewing local unmasked file names & definitions unlocked with your in-memory Master Key. Server records remain completely opaque.'}
        </p>
      </div>

      {/* RECHARTS VISUAL STORAGE REPRESENTATION CARD */}
      {showCharts && (
        <div className="p-5 sm:p-6 rounded-xl border border-zinc-800 bg-[#111115] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="text-xs font-mono text-emerald-400 flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5" />
                <span>STORAGE ALLOCATION &amp; CAPACITY BREAKDOWN</span>
              </div>
              <h2 className="text-base sm:text-lg font-bold text-white mt-0.5">
                Total Storage Used vs Remaining Capacity
              </h2>
            </div>
            <div className="flex items-center gap-2 text-xs font-mono">
              <span className="px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-300">
                Used: <strong className="text-emerald-400">{formatBytes(storageMetrics.totalUsed)}</strong> ({storageMetrics.usedPercent}%)
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-400">
                Free: <strong className="text-white">{formatBytes(storageMetrics.remaining)}</strong>
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-500">
                Max: {formatBytes(TOTAL_VAULT_CAPACITY_BYTES)}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            {/* Recharts Donut PieChart */}
            <div className="lg:col-span-5 h-64 flex items-center justify-center">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={storageMetrics.chartData}
                    cx="50%"
                    cy="50%"
                    innerRadius={65}
                    outerRadius={95}
                    paddingAngle={3}
                    dataKey="value"
                  >
                    {storageMetrics.chartData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} stroke="#111115" strokeWidth={2} />
                    ))}
                  </Pie>
                  <Tooltip
                    content={({ active, payload }) => {
                      if (active && payload && payload.length) {
                        const data = payload[0].payload;
                        return (
                          <div className="p-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs shadow-xl space-y-1">
                            <div className="font-semibold text-white flex items-center gap-2">
                              <span
                                className="w-2.5 h-2.5 rounded-full inline-block"
                                style={{ backgroundColor: data.color }}
                              />
                              <span>{data.name}</span>
                            </div>
                            <div className="text-zinc-300 font-mono">
                              Volume: {formatBytes(data.value)}
                            </div>
                            {data.count > 0 && (
                              <div className="text-zinc-400 font-mono">
                                Files: {data.count}
                              </div>
                            )}
                          </div>
                        );
                      }
                      return null;
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>

            {/* Category Breakdown Badges */}
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 flex items-center justify-between">
                <div>
                  <div className="text-[11px] font-mono text-emerald-400 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-400" />
                    <span>.rooh.enc Blobs</span>
                  </div>
                  <div className="text-base font-bold text-white mt-1">
                    {formatBytes(storageMetrics.roohEncBytes)}
                  </div>
                </div>
                <div className="text-xs font-mono text-zinc-400">Cryptographic</div>
              </div>

              <div className="p-3.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 flex items-center justify-between">
                <div>
                  <div className="text-[11px] font-mono text-cyan-400 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-cyan-400" />
                    <span>Videos &amp; Media</span>
                  </div>
                  <div className="text-base font-bold text-white mt-1">
                    {formatBytes(storageMetrics.videoBytes)}
                  </div>
                </div>
                <div className="text-xs font-mono text-zinc-400">MP4 / Streams</div>
              </div>

              <div className="p-3.5 rounded-lg border border-purple-500/30 bg-purple-500/10 flex items-center justify-between">
                <div>
                  <div className="text-[11px] font-mono text-purple-400 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-purple-400" />
                    <span>Archives &amp; ZIPs</span>
                  </div>
                  <div className="text-base font-bold text-white mt-1">
                    {formatBytes(storageMetrics.archiveBytes)}
                  </div>
                </div>
                <div className="text-xs font-mono text-zinc-400">Compressed</div>
              </div>

              <div className="p-3.5 rounded-lg border border-amber-500/30 bg-amber-500/10 flex items-center justify-between">
                <div>
                  <div className="text-[11px] font-mono text-amber-400 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-400" />
                    <span>Docs &amp; Notes</span>
                  </div>
                  <div className="text-base font-bold text-white mt-1">
                    {formatBytes(storageMetrics.docBytes)}
                  </div>
                </div>
                <div className="text-xs font-mono text-zinc-400">Text / Notes</div>
              </div>

              <div className="sm:col-span-2 p-3.5 rounded-lg border border-zinc-800 bg-zinc-950 flex items-center justify-between">
                <div>
                  <div className="text-[11px] font-mono text-zinc-400 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-zinc-600" />
                    <span>Remaining Free Quota</span>
                  </div>
                  <div className="text-base font-bold text-zinc-200 mt-1">
                    {formatBytes(storageMetrics.remaining)} free of {formatBytes(TOTAL_VAULT_CAPACITY_BYTES)}
                  </div>
                </div>
                {/* Progress bar */}
                <div className="w-32 bg-zinc-800 h-2 rounded-full overflow-hidden">
                  <div
                    className="bg-emerald-500 h-full rounded-full transition-all"
                    style={{ width: `${storageMetrics.usedPercent}%` }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-xl border border-zinc-800 bg-[#111115]">
          <div className="text-[11px] font-mono text-zinc-500">Stored Encrypted Objects</div>
          <div className="mt-1 font-display text-lg font-bold text-white tabular-nums">
            {rawObjects.filter((o) => !o.isDeleted).length}
          </div>
        </div>
        <div className="p-4 rounded-xl border border-zinc-800 bg-[#111115]">
          <div className="text-[11px] font-mono text-zinc-500">Padded Ciphertext Footprint</div>
          <div className="mt-1 font-display text-lg font-bold text-white tabular-nums">
            {formatBytes(totalPaddedBytes)}
          </div>
        </div>
        <div className="p-4 rounded-xl border border-zinc-800 bg-[#111115]">
          <div className="text-[11px] font-mono text-zinc-500">Metadata Privacy</div>
          <div className="mt-1 font-display text-sm font-semibold text-emerald-400">
            {privacyProMax ? '💎 Privacy Pro Max' : 'Master Key Unmasked'}
          </div>
        </div>
        <div className="p-4 rounded-xl border border-zinc-800 bg-[#111115]">
          <div className="text-[11px] font-mono text-zinc-500">Key Version</div>
          <div className="mt-1 font-display text-lg font-bold text-white font-mono">
            v{config?.keyVersion || 1}
          </div>
        </div>
      </div>

      {vaultError && (
        <div className="p-3.5 rounded-lg border border-red-500/40 bg-red-500/10 text-xs text-red-300">
          {vaultError}
        </div>
      )}
      {statusNotice && (
        <div className="p-3.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-xs text-emerald-200">
          {statusNotice}
        </div>
      )}
      {batchProgress && (
        <div className="p-3.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 text-xs text-cyan-200 flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-ping" />
          <span>{batchProgress}</span>
        </div>
      )}

      {/* Optional Encrypted Note Composer */}
      {showNoteComposer && (
        <form
          onSubmit={handleCreateEncryptedNote}
          className="p-5 rounded-xl border border-emerald-500/40 bg-[#121217] space-y-3"
        >
          <div className="text-xs font-mono text-emerald-400">Client-Side Encrypted File Builder</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="Filename (e.g. recovery-notes.txt)"
              className="px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white"
            />
            <input
              type="text"
              value={noteFolder}
              onChange={(e) => setNoteFolder(e.target.value)}
              placeholder="Encrypted folder path (e.g. /personal)"
              className="px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono text-white"
            />
          </div>
          <textarea
            rows={4}
            value={noteBody}
            onChange={(e) => setNoteBody(e.target.value)}
            placeholder="Plaintext stays strictly inside your browser until encrypted with a unique random DEK..."
            className="w-full px-3 py-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white focus:outline-none focus:border-emerald-500"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNoteComposer(false)}
              className="px-3 py-1.5 rounded-lg border border-zinc-700 text-xs text-zinc-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={uploading}
              className="px-4 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold"
            >
              Encrypt &amp; Store
            </button>
          </div>
        </form>
      )}

      {/* Local Decrypted Media (Image / Video / Audio) Viewer & Gallery Save Drawer */}
      {previewedMedia && (
        <div className="p-5 rounded-xl border border-emerald-500/40 bg-[#121217] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-white">{previewedMedia.name}</div>
              <div className="text-[11px] font-mono text-emerald-400 break-all">
                {previewedMedia.mimeType} · {formatBytes(previewedMedia.size)} · SHA-256: {previewedMedia.sha256.slice(0, 16)}...
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const outcome = await saveFilesViaShareOrDownload(
                      [
                        {
                          blob: previewedMedia.blob,
                          fileName: previewedMedia.name,
                          mimeType: previewedMedia.mimeType,
                        },
                      ],
                      true
                    );
                    setStatusNotice(
                      outcome === 'shared'
                        ? `Choose "Save Image" / "Save Video" in the share sheet to store "${previewedMedia.name}" in your Gallery.`
                        : `Saved "${previewedMedia.name}" directly to your Downloads / Gallery.`
                    );
                  } catch (err) {
                    setVaultError(err instanceof Error ? err.message : 'Save failed.');
                  }
                }}
                className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Save to Gallery / Device</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(previewedMedia.url);
                  setPreviewedMedia(null);
                }}
                className="px-3 py-1.5 rounded-lg border border-zinc-700 text-xs text-zinc-300 hover:text-white"
              >
                Close
              </button>
            </div>
          </div>

          <div className="rounded-lg overflow-hidden border border-zinc-800 bg-black flex items-center justify-center max-h-[420px]">
            {previewedMedia.mimeType.startsWith('image/') ? (
              <img
                src={previewedMedia.url}
                alt={previewedMedia.name}
                className="max-h-[400px] w-auto object-contain"
              />
            ) : previewedMedia.mimeType.startsWith('video/') ? (
              <video
                src={previewedMedia.url}
                controls
                playsInline
                className="max-h-[400px] w-full"
              />
            ) : (
              <audio src={previewedMedia.url} controls className="w-full p-4" />
            )}
          </div>
          <p className="text-[11px] text-zinc-400">
            Tip: On mobile (iPhone/Android), click <strong className="text-emerald-300">Save to Gallery / Device</strong> or long-press the photo above to save it straight into your Photos / Gallery app.
          </p>
        </div>
      )}

      {/* Local Decrypted Text Preview Drawer */}
      {previewedText && (
        <div className="p-5 rounded-xl border border-zinc-700 bg-[#121217] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-semibold text-white">{previewedText.name}</div>
            <button
              type="button"
              onClick={() => setPreviewedText(null)}
              className="text-xs text-zinc-400 hover:text-white"
            >
              Close Preview
            </button>
          </div>
          <div className="text-[11px] font-mono text-emerald-400 break-all">
            SHA-256 Verified: {previewedText.sha256}
          </div>
          <pre className="p-3 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 whitespace-pre-wrap max-h-60 overflow-y-auto">
            {previewedText.content}
          </pre>
        </div>
      )}

      {/* Folder Navigation & Breadcrumbs Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl border border-zinc-800 bg-[#111115]">
        <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono">
          <span className="text-zinc-500 mr-1">Folders:</span>
          {Array.from(
            new Set([
              '/',
              ...createdFolders,
              ...decryptedFiles.map((f) => f.decryptedMeta?.folderPath || '/'),
            ])
          ).map((fPath) => {
            const isCurrent = currentFolderPath === fPath;
            return (
              <button
                key={fPath}
                type="button"
                onClick={() => {
                  setCurrentFolderPath(fPath);
                  setFilterMode('all');
                }}
                className={`px-3 py-1.5 rounded-lg border flex items-center gap-1.5 transition-colors ${
                  isCurrent
                    ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300 font-semibold'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white'
                }`}
              >
                <Folder className="w-3.5 h-3.5 text-emerald-400" />
                <span>{fPath}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setShowNewFolderModal(true)}
          className="px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-950/40 hover:bg-emerald-900/50 text-xs font-mono text-emerald-300 flex items-center gap-1.5 transition-colors"
        >
          <FolderPlus className="w-3.5 h-3.5" />
          <span>New Folder</span>
        </button>
      </div>

      {/* Toolbar: Filters, Multi-Select Actions, Local Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {/* Select All Checkbox */}
          {visibleFiles.length > 0 && (
            <button
              type="button"
              onClick={toggleSelectAll}
              className="px-3 py-1.5 rounded-lg text-xs font-mono bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white flex items-center gap-1.5"
            >
              {selectedFileIds.size === visibleFiles.length && visibleFiles.length > 0 ? (
                <CheckSquare className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Square className="w-3.5 h-3.5 text-zinc-500" />
              )}
              <span>
                {selectedFileIds.size > 0 ? `Selected (${selectedFileIds.size})` : 'Select All'}
              </span>
            </button>
          )}

          {/* Batch Download / Batch Actions when multiple items are selected */}
          {selectedFileIds.size > 0 && (
            <>
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => setShowMoveModal(true)}
                className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-100 text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
              >
                <FolderTree className="w-3.5 h-3.5 text-emerald-400" />
                <span>Move ({selectedFileIds.size}) to Folder</span>
              </button>

              <button
                type="button"
                disabled={batchBusy}
                onClick={handleBatchDownloadDirect}
                className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 shadow"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Save Originals ({selectedFileIds.size}) to Gallery / Device</span>
              </button>

              <button
                type="button"
                disabled={batchBusy}
                onClick={handleBatchDownloadZip}
                className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-100 text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
              >
                <Archive className="w-3.5 h-3.5 text-emerald-400" />
                <span>Download as ZIP</span>
              </button>

              <button
                type="button"
                disabled={batchBusy}
                onClick={handleBatchDownloadSealedEnc}
                className="px-3 py-1.5 rounded-lg bg-purple-500/20 hover:bg-purple-500/30 border border-purple-500/40 text-purple-200 text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
              >
                <FileArchive className="w-3.5 h-3.5 text-purple-400" />
                <span>.rooh.enc Packages</span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  for (const id of Array.from(selectedFileIds)) {
                    await apiClient.updateVaultObjectFlags(token, id, { isDeleted: true });
                  }
                  setSelectedFileIds(new Set());
                  await refreshVaultState();
                }}
                className="px-3 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-300 text-xs flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Trash ({selectedFileIds.size})</span>
              </button>
            </>
          )}

          {(['all', 'starred', 'trash'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilterMode(tab)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors ${
                filterMode === tab
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                  : 'bg-zinc-900 text-zinc-400 border border-zinc-800 hover:text-white'
              }`}
            >
              {tab}
            </button>
          ))}

          {filterMode === 'trash' && visibleFiles.length > 0 && (
            <button
              type="button"
              disabled={batchBusy}
              onClick={handlePurgeAllTrash}
              className="px-3.5 py-1.5 rounded-lg bg-red-500 hover:bg-red-400 text-zinc-950 text-xs font-semibold flex items-center gap-1.5 shadow"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Purge All Trash ({visibleFiles.length})</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowOpaqueView((v) => !v)}
            className={`px-3 py-1.5 rounded-lg text-xs font-mono border flex items-center gap-1.5 ${
              showOpaqueView
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white'
            }`}
          >
            {showOpaqueView ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>{showOpaqueView ? 'Raw Server SQLite' : 'Client Memory'}</span>
          </button>
        </div>

        <div className="relative sm:w-64">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={privacyProMax ? "Search opaque identifiers..." : "Filter local decrypted names..."}
            className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white focus:outline-none focus:border-emerald-500"
          />
        </div>
      </div>

      {/* Vault Object List with Privacy Pro Max & Multi-Select Support */}
      <div className="rounded-xl border border-zinc-800 bg-[#111115] overflow-hidden">
        {loadingObjects ? (
          <div className="p-8 text-center text-xs text-zinc-400">Syncing encrypted manifests...</div>
        ) : visibleFiles.length === 0 ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
                handleUploadFiles(e.dataTransfer.files);
              }
            }}
            className="p-12 text-center space-y-4 border-2 border-dashed border-zinc-800 hover:border-emerald-500/50 transition-colors bg-[#111115] m-4 rounded-xl flex flex-col items-center justify-center cursor-pointer"
            onClick={() => fileInputRef.current?.click()}
          >
            <div className="w-16 h-16 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shadow-inner animate-pulse">
              <Upload className="w-8 h-8" />
            </div>
            <div className="space-y-1">
              <div className="text-base font-semibold text-white">
                {filterMode === 'trash' ? 'Trash is empty' : 'Your Cloud Vault is Empty'}
              </div>
              <p className="text-xs text-zinc-400 max-w-sm mx-auto">
                {filterMode === 'trash'
                  ? 'No deleted files in your vault.'
                  : 'Drag and drop any images, videos, PDFs, ZIPs, or documents here, or click to browse.'}
              </p>
            </div>
            {filterMode !== 'trash' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  fileInputRef.current?.click();
                }}
                className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs shadow-lg transition-transform hover:scale-105"
              >
                Select Files to Encrypt &amp; Upload
              </button>
            )}
            <div className="text-[11px] font-mono text-zinc-500 pt-2">
              XChaCha20-Poly1305 · Zero Knowledge · Up to 500 MB per file
            </div>
          </div>
        ) : (
          <div className="divide-y divide-zinc-800/80">
            {visibleFiles.map((file, idx) => {
              const meta = file.decryptedMeta;
              const isSelected = selectedFileIds.has(file.id);

              // Privacy Pro Max Masking Logic:
              // When privacyProMax is true, original filename and definition (img, vid, zip, doc)
              // are strictly concealed from the display!
              const displayTitle = privacyProMax
                ? `ROOH-ENC-${file.opaqueObjectId.slice(0, 16).toUpperCase()}`
                : showOpaqueView
                ? file.opaqueObjectId
                : meta?.originalName || file.opaqueObjectId;

              const displaySub = privacyProMax
                ? `Zero-Knowledge Sealed Container (.rooh.enc) · Padded ${formatBytes(file.paddedSize)} · Sealed Block #${idx + 1}`
                : showOpaqueView
                ? `Ciphertext Blob · ${file.paddedSize} padded B · Nonce ${file.wrappedDekNonce.slice(0, 10)}...`
                : `${meta?.folderPath || '/'} · ${meta?.mimeType || 'encrypted'} · ${formatBytes(
                    meta?.size || file.encryptedSize
                  )} (padded ${formatBytes(file.paddedSize)})`;

              return (
                <div
                  key={file.id}
                  className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                    isSelected ? 'bg-emerald-950/20' : 'hover:bg-zinc-900/40'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    {/* Checkbox for batch selection */}
                    <button
                      type="button"
                      aria-label={`Select ${displayTitle}`}
                      onClick={() => toggleFileSelection(file.id)}
                      className="mt-1 text-zinc-500 hover:text-white shrink-0"
                    >
                      {isSelected ? (
                        <CheckSquare className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <Square className="w-4 h-4 text-zinc-600" />
                      )}
                    </button>

                    <div className="w-9 h-9 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                      <FileLock2 className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white truncate flex items-center gap-2">
                        <span>{displayTitle}</span>
                        {file.isFavorite && <Star className="w-3.5 h-3.5 text-amber-400 shrink-0 fill-amber-400" />}
                        {privacyProMax && (
                          <span className="px-1.5 py-0.2 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-mono text-emerald-400 shrink-0">
                            Masked
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-mono text-zinc-500 truncate mt-0.5">
                        {displaySub}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {!file.isDeleted ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleDownloadOrPreview(file, 'preview')}
                          className="px-2.5 py-1.5 rounded-lg border border-zinc-700 hover:border-zinc-500 text-xs text-zinc-200 flex items-center gap-1"
                        >
                          <Eye className="w-3.5 h-3.5 text-cyan-400" />
                          <span>View</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadOrPreview(file, 'share-gallery')}
                          className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-xs text-emerald-200 font-medium flex items-center gap-1.5 shadow-sm"
                        >
                          <Download className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Save to Gallery / Device</span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Favorite ${displayTitle}`}
                          onClick={async () => {
                            await apiClient.updateVaultObjectFlags(token, file.id, {
                              isFavorite: !file.isFavorite,
                            });
                            await refreshVaultState();
                          }}
                          className="p-1.5 rounded-lg border border-zinc-800 hover:border-amber-500/40 text-zinc-400 hover:text-amber-300"
                        >
                          <Star className={`w-3.5 h-3.5 ${file.isFavorite ? 'text-amber-400 fill-amber-400' : ''}`} />
                        </button>
                        <button
                          type="button"
                          aria-label={`Move ${displayTitle} to trash`}
                          onClick={async () => {
                            await apiClient.updateVaultObjectFlags(token, file.id, { isDeleted: true });
                            await refreshVaultState();
                          }}
                          className="p-1.5 rounded-lg border border-zinc-800 hover:border-red-500/40 text-zinc-400 hover:text-red-300"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiClient.updateVaultObjectFlags(token, file.id, { isDeleted: false });
                            await refreshVaultState();
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-zinc-700 text-xs text-zinc-200 flex items-center gap-1"
                        >
                          <RotateCcw className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Restore</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiClient.deleteVaultObject(token, file.id);
                            await refreshVaultState();
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-red-500/20 border border-red-500/40 text-xs text-red-200"
                        >
                          Purge
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* New Folder Modal */}
      {showNewFolderModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleCreateFolder} className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#121217] p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-2 text-xs font-mono text-emerald-400">
              <FolderPlus className="w-4 h-4" />
              <span>CREATE NESTED CLOUD VAULT DIRECTORY</span>
            </div>
            <h3 className="text-lg font-bold text-white">New Folder Name</h3>
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="e.g. /media/vacation or /secrets"
              className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-white focus:outline-none focus:border-emerald-500"
              autoFocus
            />
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewFolderModal(false)}
                className="px-4 py-2 rounded-xl border border-zinc-700 text-xs text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold"
              >
                Create Folder
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Move Files Modal */}
      {showMoveModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#121217] p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-2 text-xs font-mono text-emerald-400">
              <FolderTree className="w-4 h-4" />
              <span>MOVE SELECTED FILES TO NESTED DIRECTORY</span>
            </div>
            <h3 className="text-lg font-bold text-white">Select Destination Folder</h3>
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {Array.from(
                new Set([
                  '/',
                  ...createdFolders,
                  ...decryptedFiles.map((f) => f.decryptedMeta?.folderPath || '/'),
                ])
              ).map((fPath) => (
                <button
                  key={`move-${fPath}`}
                  type="button"
                  onClick={() => setTargetMoveFolder(fPath)}
                  className={`w-full p-2.5 rounded-xl border text-left text-xs font-mono flex items-center justify-between ${
                    targetMoveFolder === fPath
                      ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Folder className="w-3.5 h-3.5 text-emerald-400" />
                    <span>{fPath}</span>
                  </span>
                  {targetMoveFolder === fPath && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                </button>
              ))}
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowMoveModal(false)}
                className="px-4 py-2 rounded-xl border border-zinc-700 text-xs text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => handleBatchMove(targetMoveFolder)}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold flex items-center gap-1.5"
              >
                {batchBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MoveRight className="w-3.5 h-3.5" />}
                <span>Move {selectedFileIds.size} File(s)</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clear Account Data Modal */}
      {showClearDataModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleExecuteClearData} className="w-full max-w-lg rounded-2xl border border-red-500/40 bg-[#121217] p-6 space-y-5 shadow-2xl">
            <div className="flex items-center gap-2 text-xs font-mono text-red-400">
              <AlertOctagon className="w-4 h-4" />
              <span>ROOH CLOUD · CLEAR ACCOUNT DATA &amp; STORAGE</span>
            </div>
            <div>
              <h3 className="text-lg font-bold text-white">Clear Account Data Features</h3>
              <p className="text-xs text-zinc-400 mt-1">
                Select what data you want to wipe from server storage and client memory. Freed space and deleted objects cannot be recovered.
              </p>
            </div>

            <div className="space-y-3 text-xs text-zinc-200 bg-zinc-950 p-4 rounded-xl border border-zinc-800">
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={clearVaultFilesOpt}
                  onChange={(e) => setClearVaultFilesOpt(e.target.checked)}
                  className="rounded border-zinc-700 bg-zinc-900 text-emerald-500 focus:ring-emerald-500 w-4 h-4"
                />
                <span>Purge all Cloud Vault encrypted files &amp; storage blobs</span>
              </label>

              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetVaultKeyOpt}
                  onChange={(e) => setResetVaultKeyOpt(e.target.checked)}
                  className="rounded border-zinc-700 bg-zinc-900 text-emerald-500 focus:ring-emerald-500 w-4 h-4"
                />
                <span>Reset master encryption passphrase envelope / config</span>
              </label>

              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={clearSessionDataOpt}
                  onChange={(e) => setClearSessionDataOpt(e.target.checked)}
                  className="rounded border-zinc-700 bg-zinc-900 text-emerald-500 focus:ring-emerald-500 w-4 h-4"
                />
                <span>Clear session history, browser snapshots &amp; encrypted notes</span>
              </label>

              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={clearSecurityLogsOpt}
                  onChange={(e) => setClearSecurityLogsOpt(e.target.checked)}
                  className="rounded border-zinc-700 bg-zinc-900 text-emerald-500 focus:ring-emerald-500 w-4 h-4"
                />
                <span>Clear operational security audit events</span>
              </label>

              <label className="flex items-center gap-2.5 cursor-pointer text-red-300">
                <input
                  type="checkbox"
                  checked={deleteAccountOpt}
                  onChange={(e) => setDeleteAccountOpt(e.target.checked)}
                  className="rounded border-red-700 bg-zinc-900 text-red-500 focus:ring-red-500 w-4 h-4"
                />
                <span className="font-semibold">Delete Account completely &amp; revoke all devices</span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowClearDataModal(false)}
                className="px-4 py-2 rounded-xl border border-zinc-700 text-xs text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={clearDataBusy}
                className="px-4 py-2 rounded-xl bg-red-500 hover:bg-red-400 text-zinc-950 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                {clearDataBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                <span>{deleteAccountOpt ? 'Delete Account & Wipe Everything' : 'Execute Clear Data'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Zero-Knowledge Disclaimer Footer */}
      <div className="p-4 rounded-xl border border-zinc-800/80 bg-zinc-950/60 flex items-center gap-3 text-xs text-zinc-400">
        <Shield className="w-4 h-4 text-emerald-400 shrink-0" />
        <span>
          💎 Kaptirooh Privacy Guarantee: All uploaded files are individually encrypted on-device before egress. Original filenames, extensions, and media definitions are strictly hidden in Cloud Vault and only decrypted when downloaded using your verified ROOH Key.
        </span>
      </div>
    </div>
  );
};
