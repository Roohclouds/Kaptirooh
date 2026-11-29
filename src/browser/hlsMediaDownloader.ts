import muxjs from 'mux.js';

export interface HlsDownloadOptions {
  token?: string;
  referer?: string;
  onProgress?: (status: string) => void;
}

export interface AssembledHlsMedia {
  bytes: Uint8Array;
  mimeType: string;
  extension: 'mp4' | 'ts';
  segmentCount: number;
}

interface ParsedHlsSegment {
  url: string;
  seq: number;
  keyMethod: 'NONE' | 'AES-128';
  keyUri?: string;
  keyIvHex?: string;
  byteRange?: { length: number; offset: number };
}

function resolveUrlMaybeRelative(raw: string, baseUrl: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('/')) {
    return new URL(trimmed, window.location.origin).toString();
  }
  return new URL(trimmed, baseUrl).toString();
}

function isAlreadyProxyUrl(url: string): boolean {
  try {
    const parsed = new URL(url, window.location.origin);
    return parsed.pathname === '/api/v1/media/proxy';
  } catch {
    return url.includes('/api/v1/media/proxy');
  }
}

async function fetchWithCorsProxyFallback(
  targetUrl: string,
  options: HlsDownloadOptions,
  extraHeaders?: Record<string, string>
): Promise<Response> {
  let res: Response | null = null;
  let lastError: unknown = null;

  try {
    res = await fetch(targetUrl, extraHeaders ? { headers: extraHeaders } : undefined);
  } catch (err) {
    lastError = err;
  }

  if (
    (!res || !res.ok) &&
    !isAlreadyProxyUrl(targetUrl) &&
    (targetUrl.startsWith('http://') || targetUrl.startsWith('https://'))
  ) {
    const qs = new URLSearchParams({ url: targetUrl });
    if (options.referer) qs.set('referer', options.referer);
    if (options.token) qs.set('token', options.token);
    const headers: Record<string, string> = { ...(extraHeaders || {}) };
    if (options.token) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    const proxyRes = await fetch(`/api/v1/media/proxy?${qs.toString()}`, { headers });
    if (proxyRes.ok || !res) {
      res = proxyRes;
    }
  }

  if (!res) {
    throw new Error(
      lastError instanceof Error ? lastError.message : 'Unable to reach HLS media server.'
    );
  }
  if (!res.ok && res.status !== 206) {
    throw new Error(`HLS download failed (HTTP ${res.status}).`);
  }
  return res;
}

function parseTagAttributes(attrLine: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([A-Z0-9-]+)=("([^"]*)"|([^,]*))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrLine)) !== null) {
    attrs[m[1]] = (m[3] ?? m[4] ?? '').trim();
  }
  return attrs;
}

function pickBestVariantPlaylist(masterText: string, masterUrl: string): string | null {
  const lines = masterText.split(/\r?\n/).map((l) => l.trim());
  const variants: Array<{ url: string; bandwidth: number }> = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
    const attrs = parseTagAttributes(line.slice('#EXT-X-STREAM-INF:'.length));
    const bandwidth = Number(attrs.BANDWIDTH || attrs['AVERAGE-BANDWIDTH'] || '0') || 0;
    for (let j = i + 1; j < lines.length; j += 1) {
      const next = lines[j];
      if (!next || next.startsWith('#')) continue;
      variants.push({
        url: resolveUrlMaybeRelative(next, masterUrl),
        bandwidth,
      });
      break;
    }
  }

  if (variants.length === 0) return null;
  variants.sort((a, b) => b.bandwidth - a.bandwidth);
  return variants[0].url;
}

function parseHexIv(ivHex: string): Uint8Array<ArrayBuffer> {
  const clean = ivHex.replace(/^0x/i, '').padStart(32, '0').slice(-32);
  const iv = new Uint8Array(new ArrayBuffer(16));
  for (let i = 0; i < 16; i += 1) {
    iv[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return iv;
}

function buildSequenceIv(seq: number): Uint8Array<ArrayBuffer> {
  const iv = new Uint8Array(new ArrayBuffer(16));
  const view = new DataView(iv.buffer);
  view.setBigUint64(8, BigInt(Math.max(0, seq)), false);
  return iv;
}

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function transmuxTsSegmentsToMp4(segments: Uint8Array[]): Uint8Array | null {
  const transmuxer = new muxjs.mp4.Transmuxer({
    remux: true,
    keepOriginalTimestamps: false,
  });

  let initSegment: Uint8Array | null = null;
  const mediaFragments: Uint8Array[] = [];

  transmuxer.on('data', (seg) => {
    if (!initSegment && seg.initSegment && seg.initSegment.byteLength > 0) {
      initSegment = new Uint8Array(seg.initSegment);
    }
    if (seg.data && seg.data.byteLength > 0) {
      mediaFragments.push(new Uint8Array(seg.data));
    }
  });

  for (let i = 0; i < segments.length; i += 1) {
    if (segments[i].byteLength > 0) {
      transmuxer.push(segments[i]);
    }
  }
  transmuxer.flush();

  if (!initSegment || mediaFragments.length === 0) {
    return null;
  }
  return concatChunks([initSegment, ...mediaFragments]);
}

export async function downloadAndAssembleHlsToMp4(
  playlistUrl: string,
  options: HlsDownloadOptions = {}
): Promise<AssembledHlsMedia> {
  options.onProgress?.('Reading HLS playlist...');
  const initialRes = await fetchWithCorsProxyFallback(playlistUrl, options);
  let mediaText = await initialRes.text();
  let mediaPlaylistUrl = playlistUrl;

  if (mediaText.includes('#EXT-X-STREAM-INF')) {
    const bestVariant = pickBestVariantPlaylist(mediaText, playlistUrl);
    if (!bestVariant) {
      throw new Error('Could not find a valid video stream inside master HLS playlist.');
    }
    mediaPlaylistUrl = bestVariant;
    options.onProgress?.('Loading HD stream playlist...');
    const subRes = await fetchWithCorsProxyFallback(mediaPlaylistUrl, options);
    mediaText = await subRes.text();
  }

  const lines = mediaText.split(/\r?\n/).map((l) => l.trim());
  let mediaSequence = 0;
  let currentKeyMethod: 'NONE' | 'AES-128' = 'NONE';
  let currentKeyUri: string | undefined;
  let currentKeyIvHex: string | undefined;
  let initMapUrl: string | undefined;
  let pendingByteRange: { length: number; offset: number } | undefined;
  let lastRangeEnd = 0;

  const segments: ParsedHlsSegment[] = [];

  for (const line of lines) {
    if (!line) continue;

    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      const seqVal = parseInt(line.slice('#EXT-X-MEDIA-SEQUENCE:'.length), 10);
      if (Number.isFinite(seqVal)) mediaSequence = seqVal;
      continue;
    }

    if (line.startsWith('#EXT-X-KEY:')) {
      const attrs = parseTagAttributes(line.slice('#EXT-X-KEY:'.length));
      const method = (attrs.METHOD || 'NONE').toUpperCase();
      if (method === 'NONE') {
        currentKeyMethod = 'NONE';
        currentKeyUri = undefined;
        currentKeyIvHex = undefined;
      } else if (method === 'AES-128') {
        currentKeyMethod = 'AES-128';
        currentKeyUri = attrs.URI ? resolveUrlMaybeRelative(attrs.URI, mediaPlaylistUrl) : undefined;
        currentKeyIvHex = attrs.IV || undefined;
      } else {
        throw new Error(`HLS stream uses unsupported DRM key method (${method}).`);
      }
      continue;
    }

    if (line.startsWith('#EXT-X-MAP:')) {
      const attrs = parseTagAttributes(line.slice('#EXT-X-MAP:'.length));
      if (attrs.URI) {
        initMapUrl = resolveUrlMaybeRelative(attrs.URI, mediaPlaylistUrl);
      }
      continue;
    }

    if (line.startsWith('#EXT-X-BYTERANGE:')) {
      const spec = line.slice('#EXT-X-BYTERANGE:'.length);
      const [lenStr, offStr] = spec.split('@');
      const length = parseInt(lenStr, 10);
      const offset = offStr !== undefined ? parseInt(offStr, 10) : lastRangeEnd;
      if (Number.isFinite(length) && length > 0 && Number.isFinite(offset) && offset >= 0) {
        pendingByteRange = { length, offset };
        lastRangeEnd = offset + length;
      }
      continue;
    }

    if (line.startsWith('#')) continue;

    segments.push({
      url: resolveUrlMaybeRelative(line, mediaPlaylistUrl),
      seq: mediaSequence + segments.length,
      keyMethod: currentKeyMethod,
      keyUri: currentKeyUri,
      keyIvHex: currentKeyIvHex,
      byteRange: pendingByteRange,
    });
    pendingByteRange = undefined;
  }

  if (segments.length === 0) {
    throw new Error('HLS playlist contains 0 downloadable video segments.');
  }

  // Pre-fetch unique AES-128 decryption keys
  const keyCache = new Map<string, CryptoKey>();
  const uniqueKeyUris = Array.from(
    new Set(segments.filter((s) => s.keyMethod === 'AES-128' && s.keyUri).map((s) => s.keyUri!))
  );
  if (uniqueKeyUris.length > 0) {
    options.onProgress?.(`Fetching ${uniqueKeyUris.length} AES-128 stream key...`);
    await Promise.all(
      uniqueKeyUris.map(async (keyUri) => {
        const keyRes = await fetchWithCorsProxyFallback(keyUri, options);
        const keyBytes = await keyRes.arrayBuffer();
        if (keyBytes.byteLength !== 16) {
          throw new Error(`Unexpected AES-128 key length (${keyBytes.byteLength} bytes).`);
        }
        const cryptoKey = await globalThis.crypto.subtle.importKey(
          'raw',
          keyBytes,
          { name: 'AES-CBC' },
          false,
          ['decrypt']
        );
        keyCache.set(keyUri, cryptoKey);
      })
    );
  }

  let initMapBytes: Uint8Array | null = null;
  if (initMapUrl) {
    const mapRes = await fetchWithCorsProxyFallback(initMapUrl, options);
    initMapBytes = new Uint8Array(await mapRes.arrayBuffer());
  }

  // Parallel segment download + optional AES-128 decryption (concurrency = 5)
  const decryptedSegments: Uint8Array[] = new Array(segments.length);
  let nextIndex = 0;
  let completed = 0;
  const concurrency = Math.min(5, segments.length);

  options.onProgress?.(`Downloading HLS chunks (0 / ${segments.length})...`);

  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (true) {
        const idx = nextIndex;
        nextIndex += 1;
        if (idx >= segments.length) break;

        const seg = segments[idx];
        const extraHeaders = seg.byteRange
          ? { Range: `bytes=${seg.byteRange.offset}-${seg.byteRange.offset + seg.byteRange.length - 1}` }
          : undefined;
        const segRes = await fetchWithCorsProxyFallback(seg.url, options, extraHeaders);
        const rawSegBuffer = await segRes.arrayBuffer();

        if (seg.keyMethod === 'AES-128' && seg.keyUri) {
          const cryptoKey = keyCache.get(seg.keyUri);
          if (!cryptoKey) {
            throw new Error('Missing AES-128 decryption key for HLS segment.');
          }
          const iv = seg.keyIvHex ? parseHexIv(seg.keyIvHex) : buildSequenceIv(seg.seq);
          const plainBuffer = await globalThis.crypto.subtle.decrypt(
            { name: 'AES-CBC', iv },
            cryptoKey,
            rawSegBuffer
          );
          decryptedSegments[idx] = new Uint8Array(plainBuffer);
        } else {
          decryptedSegments[idx] = new Uint8Array(rawSegBuffer);
        }

        completed += 1;
        options.onProgress?.(`Downloading HLS chunks (${completed} / ${segments.length})...`);
      }
    })
  );

  // If playlist uses #EXT-X-MAP (fMP4 HLS), concatenate init + fragments directly as video/mp4
  if (initMapBytes) {
    options.onProgress?.('Finalizing MP4 container...');
    return {
      bytes: concatChunks([initMapBytes, ...decryptedSegments]),
      mimeType: 'video/mp4',
      extension: 'mp4',
      segmentCount: segments.length,
    };
  }

  // Check if segments are MPEG-TS (sync byte 0x47) and transmux cleanly to playable MP4
  const firstSeg = decryptedSegments.find((s) => s.byteLength > 0);
  const looksLikeMpegTs = firstSeg && firstSeg[0] === 0x47;
  if (looksLikeMpegTs) {
    options.onProgress?.('Converting HLS stream into playable MP4...');
    try {
      const mp4Bytes = transmuxTsSegmentsToMp4(decryptedSegments);
      if (mp4Bytes && mp4Bytes.byteLength > 0) {
        return {
          bytes: mp4Bytes,
          mimeType: 'video/mp4',
          extension: 'mp4',
          segmentCount: segments.length,
        };
      }
    } catch {
      // Fallback cleanly to concatenated TS below
    }
  }

  options.onProgress?.('Packaging video stream...');
  return {
    bytes: concatChunks(decryptedSegments),
    mimeType: 'video/mp2t',
    extension: 'ts',
    segmentCount: segments.length,
  };
}
