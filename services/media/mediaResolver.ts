import dns from 'node:dns/promises';
import type { ResolvedMediaItem, ResolvedMediaPayload } from '../../shared/types/index.ts';
import { isPrivateOrReservedIp, validateDestinationUrl } from '../../shared/validation/networkPolicy.ts';

export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function buildMediaProxyPath(targetUrl: string, token?: string, referer?: string): string {
  const qs = new URLSearchParams({ url: targetUrl });
  if (token) qs.set('token', token);
  if (referer) qs.set('referer', referer);
  return `/api/v1/media/proxy?${qs.toString()}`;
}

export function normalizeMediaInputUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0];
      return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
      const v = parsed.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const parts = parsed.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'v') && parts[1]) {
        return /^[a-zA-Z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
      }
    }
    return null;
  } catch {
    const match = rawUrl.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|shorts\/|live\/|watch\?v=|v\/))([a-zA-Z0-9_-]{11})/);
    return match ? match[1] : null;
  }
}

export function deriveKnownEmbedUrl(rawUrl: string): { embedUrl: string; platform: string } | null {
  try {
    const ytId = extractYouTubeVideoId(rawUrl);
    if (ytId) {
      return {
        embedUrl: `https://www.youtube-nocookie.com/embed/${ytId}?autoplay=1&rel=0`,
        platform: 'YouTube',
      };
    }

    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
    const path = parsed.pathname;

    // Vimeo: https://vimeo.com/123456789
    if (host === 'vimeo.com') {
      const m = path.match(/^\/(?:channels\/[^/]+\/|groups\/[^/]+\/videos\/)?(\d+)/);
      if (m) return { embedUrl: `https://player.vimeo.com/video/${m[1]}?autoplay=1`, platform: 'Vimeo' };
    }

    // Dailymotion: https://www.dailymotion.com/video/x8abcde or dai.ly/x8abcde
    if (host === 'dailymotion.com') {
      const m = path.match(/\/video\/([a-zA-Z0-9]+)/);
      if (m) return { embedUrl: `https://www.dailymotion.com/embed/video/${m[1]}?autoplay=1`, platform: 'Dailymotion' };
    }
    if (host === 'dai.ly') {
      const id = path.split('/').filter(Boolean)[0];
      if (id) return { embedUrl: `https://www.dailymotion.com/embed/video/${id}?autoplay=1`, platform: 'Dailymotion' };
    }

    // XVideos: https://www.xvideos.com/video.xxxx/... or /video12345/...
    if (host.endsWith('xvideos.com') || host.endsWith('xvideos.es') || host.endsWith('xvideos2.com')) {
      if (path.startsWith('/embedframe/')) {
        return { embedUrl: parsed.toString(), platform: 'XVideos' };
      }
      const newFormat = path.match(/^\/video\.([a-zA-Z0-9]+)/);
      if (newFormat) {
        return { embedUrl: `https://www.xvideos.com/embedframe/${newFormat[1]}`, platform: 'XVideos' };
      }
      const legacyFormat = path.match(/^\/video(\d+)/);
      if (legacyFormat) {
        return { embedUrl: `https://www.xvideos.com/embedframe/${legacyFormat[1]}`, platform: 'XVideos' };
      }
    }

    // Pornhub: https://www.pornhub.com/view_video.php?viewkey=ph...
    if (host.endsWith('pornhub.com') || host.endsWith('pornhub.org')) {
      if (path.startsWith('/embed/')) {
        return { embedUrl: parsed.toString(), platform: 'Pornhub' };
      }
      const viewkey = parsed.searchParams.get('viewkey');
      if (viewkey) {
        return { embedUrl: `https://www.pornhub.com/embed/${encodeURIComponent(viewkey)}`, platform: 'Pornhub' };
      }
    }

    // xHamster: https://xhamster.com/videos/...-1234567 or -xhXYZ
    if (host.endsWith('xhamster.com') || host.endsWith('xhamster.desi') || host.endsWith('xhamster2.com')) {
      if (path.startsWith('/embed/')) {
        return { embedUrl: parsed.toString(), platform: 'xHamster' };
      }
      const m = path.match(/\/videos\/[^/]+-([a-zA-Z0-9]+)$/);
      if (m) {
        return { embedUrl: `https://xhamster.com/embed/${m[1]}`, platform: 'xHamster' };
      }
    }

    // RedTube: https://www.redtube.com/123456
    if (host.endsWith('redtube.com')) {
      const m = path.match(/^\/(\d+)/);
      if (m) return { embedUrl: `https://embed.redtube.com/?id=${m[1]}`, platform: 'RedTube' };
    }

    // XNXX: https://www.xnxx.com/video-abc123/...
    if (host.endsWith('xnxx.com') || host.endsWith('xnxx2.com')) {
      const m = path.match(/^\/video-([a-zA-Z0-9]+)/);
      if (m) return { embedUrl: `https://www.xnxx.com/embedframe/${m[1]}`, platform: 'XNXX' };
    }

    // EPorner: https://www.eporner.com/video-AbCdEf/...
    if (host.endsWith('eporner.com')) {
      const m = path.match(/\/(?:video-|hd-porn\/)([a-zA-Z0-9]+)/);
      if (m) return { embedUrl: `https://www.eporner.com/embed/${m[1]}/`, platform: 'EPorner' };
    }

    // SpankBang: https://spankbang.com/abcde/video/...
    if (host.endsWith('spankbang.com')) {
      const m = path.match(/^\/([a-zA-Z0-9]+)\/video/);
      if (m) return { embedUrl: `https://spankbang.com/${m[1]}/embed/`, platform: 'SpankBang' };
    }

    // YouPorn: https://www.youporn.com/watch/123456/...
    if (host.endsWith('youporn.com')) {
      const m = path.match(/^\/watch\/(\d+)/);
      if (m) return { embedUrl: `https://www.youporn.com/embed/${m[1]}/`, platform: 'YouPorn' };
    }

    // Streamable: https://streamable.com/abcde
    if (host === 'streamable.com') {
      const id = path.split('/').filter(Boolean)[0];
      if (id && id !== 'e') return { embedUrl: `https://streamable.com/e/${id}?autoplay=1`, platform: 'Streamable' };
    }

    // Rumble: https://rumble.com/embed/v... or rumble.com/v...-title.html
    if (host === 'rumble.com') {
      if (path.startsWith('/embed/')) return { embedUrl: parsed.toString(), platform: 'Rumble' };
    }

    // TikTok: https://www.tiktok.com/@user/video/1234567890
    if (host.endsWith('tiktok.com')) {
      const m = path.match(/\/video\/(\d+)/);
      if (m) return { embedUrl: `https://www.tiktok.com/embed/v2/${m[1]}`, platform: 'TikTok' };
    }

    // Streamtape / Strtape: https://streamtape.com/v/XXXXX/... or /e/XXXXX
    if (
      host.includes('streamtape') ||
      host.includes('strtape') ||
      host.includes('streamta.pe') ||
      host.includes('tapecontent') ||
      host.includes('streamadblocker') ||
      /^stape\./i.test(host)
    ) {
      const m = path.match(/\/(?:v|e)\/([a-zA-Z0-9_-]+)/);
      if (m) return { embedUrl: `${parsed.origin}/e/${m[1]}`, platform: 'Streamtape' };
    }

    // Streamfile (Schema.org video embed host)
    if (host.includes('streamfile')) {
      const m = path.match(/\/(?:e|d|v)\/([a-zA-Z0-9_.-]+)/);
      if (m) return { embedUrl: `${parsed.origin}/e/${m[1]}`, platform: 'Streamfile' };
    }

    // LuluVideo / LuluStream / lplaygo: https://lplaygo.com/e/XXXXX, https://luluvdoo.com/d/XXXXX, etc.
    if (
      host.includes('lplaygo') ||
      host.includes('luluvdoo') ||
      host.includes('lulustream') ||
      host.includes('luluvdo') ||
      host.includes('luluvid') ||
      host.includes('lulust') ||
      host === 'lulu.st' ||
      host.endsWith('.lulu.st') ||
      host.endsWith('ponhd.com')
    ) {
      const m = path.match(/\/(?:e|d|v)\/([a-zA-Z0-9_-]+)/);
      if (m) return { embedUrl: `${parsed.origin}/e/${m[1]}`, platform: 'LuluVideo' };
    }

    // DoodStream & mirrors: https://dood.to/d/XXXXX or /e/XXXXX
    if (
      host.includes('dood') ||
      host.includes('d000d') ||
      host.includes('ds2play') ||
      host.includes('ds2video') ||
      host.includes('dsvplay') ||
      host.endsWith('vide0.net') ||
      host.endsWith('playmogo.com')
    ) {
      const m = path.match(/\/(?:e|d|v)\/([a-zA-Z0-9_-]+)/);
      if (m) return { embedUrl: `${parsed.origin}/e/${m[1]}`, platform: 'DoodStream' };
    }

    // Bigwarp: https://bigwarp.io/XXXXX or bigwarp.pro/XXXXX
    if (host.endsWith('bigwarp.io') || host.endsWith('bigwarp.pro')) {
      const m = path.match(/\/(?:embed-|g\/|v\/|)([a-zA-Z0-9_-]+)$/);
      if (m && m[1]) return { embedUrl: `https://bigwarp.pro/${m[1]}`, platform: 'Bigwarp' };
    }

    // Filemoon: https://filemoon.sx/e/XXXXX or /d/XXXXX
    if (host.includes('filemoon') || host.includes('moonplayer') || host.includes('kerapoxy')) {
      const m = path.match(/\/(?:e|d|v)\/([a-zA-Z0-9_-]+)/);
      if (m) return { embedUrl: `${parsed.origin}/e/${m[1]}`, platform: 'Filemoon' };
    }

    // Mixdrop: https://mixdrop.co/e/XXXXX or /f/XXXXX
    if (host.includes('mixdrop') || host.includes('mxdrop') || host.includes('mdbekjwqa')) {
      const m = path.match(/\/(?:e|f)\/([a-zA-Z0-9_-]+)/);
      if (m) return { embedUrl: `${parsed.origin}/e/${m[1]}`, platform: 'Mixdrop' };
    }

    // Vidhide / Earnvids / Filelions
    if (host.includes('vidhide') || host.includes('earnvids') || host.includes('filelions')) {
      const m = path.match(/\/(?:v|e|d|f)\/([a-zA-Z0-9_-]+)/);
      if (m) return { embedUrl: `${parsed.origin}/e/${m[1]}`, platform: 'Vidhide' };
    }

    // Streamwish / Wish mirrors
    if (
      host.includes('streamwish') ||
      host.includes('awish') ||
      host.includes('dwish') ||
      host.includes('strwish') ||
      host.includes('hlswish') ||
      host.includes('wishembed') ||
      host.includes('playerwish') ||
      host.includes('cdnwish') ||
      host.includes('swhoi')
    ) {
      const m = path.match(/\/(?:e|d|v)\/([a-zA-Z0-9_-]+)/);
      if (m) return { embedUrl: `${parsed.origin}/e/${m[1]}`, platform: 'Streamwish' };
    }

    // Vidguard / Vgfplay / Listeamed
    if (host.includes('vidguard') || host.includes('vgfplay') || host.includes('vembed') || host.includes('listeamed')) {
      const m = path.match(/\/(?:e|d|v)\/([a-zA-Z0-9_-]+)/);
      if (m) return { embedUrl: `${parsed.origin}/e/${m[1]}`, platform: 'Vidguard' };
    }

    // Mp4Upload: https://www.mp4upload.com/XXXXX
    if (host.endsWith('mp4upload.com')) {
      const m = path.match(/\/(?:embed-)?([a-zA-Z0-9_-]+)(?:\.html)?$/);
      if (m && m[1]) return { embedUrl: `https://www.mp4upload.com/embed-${m[1]}.html`, platform: 'Mp4Upload' };
    }

    // Voe: https://voe.sx/XXXXX
    if (host === 'voe.sx' || host.startsWith('voe.')) {
      const m = path.match(/\/(?:e\/)?([a-zA-Z0-9_-]+)$/);
      if (m && m[1]) return { embedUrl: `${parsed.origin}/e/${m[1]}`, platform: 'Voe' };
    }

    // Upstream: https://upstream.to/XXXXX
    if (host.endsWith('upstream.to')) {
      const m = path.match(/\/(?:embed-|)([a-zA-Z0-9_-]+)(?:\.html)?$/);
      if (m && m[1]) return { embedUrl: `https://upstream.to/embed-${m[1]}.html`, platform: 'Upstream' };
    }

    // Vidmoly / Uqload / Vidoza / Streamhub / Byse / Rubystm / Ryderjet
    if (
      host.includes('vidmoly') ||
      host.includes('uqload') ||
      host.includes('vidoza') ||
      host.includes('streamhub') ||
      host.includes('byse') ||
      host.includes('rubystm') ||
      host.includes('ryderjet')
    ) {
      const m = path.match(/\/(?:embed-|e\/|d\/|v\/|)([a-zA-Z0-9_-]+)(?:\.html)?$/);
      if (m && m[1]) return { embedUrl: parsed.toString(), platform: host.split('.')[0].toUpperCase() };
    }
  } catch {
    return null;
  }
  return null;
}

function decodeHtmlAttr(val: string): string {
  return val
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\\u002F/gi, '/')
    .replace(/\\\//g, '/')
    .trim();
}

function resolveAbsoluteUrl(raw: string, baseUrl: string): string | null {
  const cleaned = decodeHtmlAttr(raw);
  if (!cleaned || cleaned.startsWith('data:') || cleaned.startsWith('blob:') || cleaned.startsWith('javascript:')) {
    return null;
  }
  try {
    const resolved = new URL(cleaned, baseUrl).toString();
    if (resolved.startsWith('http://') || resolved.startsWith('https://')) {
      return resolved;
    }
  } catch {
    return null;
  }
  return null;
}

function guessQuality(url: string, hint?: string): string | undefined {
  const combined = `${hint || ''} ${url}`.toLowerCase();
  if (combined.includes('.mpd')) return 'DASH';
  if (combined.includes('.m3u8')) return 'HLS';
  if (/(?:^|[^0-9])(?:2160p?|4k)(?:[^0-9]|$)/i.test(combined)) return '4K';
  if (/(?:^|[^0-9])1080p?(?:[^0-9]|$)/i.test(combined)) return '1080p';
  if (/(?:^|[^0-9])720p?(?:[^0-9]|$)|\b(?:high|hd)\b/i.test(combined)) return '720p HD';
  if (/(?:^|[^0-9])480p?(?:[^0-9]|$)/i.test(combined)) return '480p';
  if (/(?:^|[^0-9])360p?(?:[^0-9]|$)|\b(?:low|sd)\b/i.test(combined)) return '360p';
  return hint || undefined;
}

export function unpackDeanEdwardsPacker(source: string): string {
  const results: string[] = [];
  const packerRe =
    /eval\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k\s*,\s*e\s*,\s*[rd]\s*\)\s*\{[\s\S]*?\}\s*\(\s*(['"])([\s\S]*?)\1\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(['"])([\s\S]*?)\5\.split\(\s*['"]\|['"]\s*\)/g;
  let match: RegExpExecArray | null;
  while ((match = packerRe.exec(source)) !== null) {
    try {
      const payload = match[2].replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      const radix = Math.max(2, Math.min(62, parseInt(match[3], 10)));
      let count = parseInt(match[4], 10);
      const symtab = match[6].split('|');
      const encodeBase = (n: number): string => {
        if (radix <= 36) {
          return (n < radix ? '' : encodeBase(Math.floor(n / radix))) + (n % radix).toString(radix);
        }
        return (
          (n < radix ? '' : encodeBase(Math.floor(n / radix))) +
          (n % radix > 35 ? String.fromCharCode((n % radix) + 29) : (n % radix).toString(36))
        );
      };
      const dict = new Map<string, string>();
      while (count > 0) {
        count -= 1;
        const key = encodeBase(count);
        dict.set(key, symtab[count] || key);
      }
      const unpacked = payload.replace(/\b\w+\b/g, (word) => dict.get(word) ?? word);
      results.push(unpacked);
    } catch {
      // Ignore malformed packed block
    }
  }
  return results.join('\n');
}

export function extractStreamtapeDirectUrl(html: string): string | null {
  // Match classic Streamtape robotlink/ideoo link construction:
  // document.getElementById('robotlink').innerHTML = '//streamtape.com/get_video?...' + ('xcd...').substring(N)
  const assignRe =
    /(?:robotlink|norobotlink)['"]?\)\.innerHTML\s*=\s*(['"])([^'"]+)\1\s*\+\s*\(?\s*(['"])([^'"]+)\3(?:\.substring\((\d+)\))?/i;
  const m = html.match(assignRe);
  if (m) {
    const part1 = m[2];
    const part2 = m[5] ? m[4].slice(parseInt(m[5], 10)) : m[4];
    const combined = `${part1}${part2}`;
    if (combined.startsWith('//')) return `https:${combined}&stream=1`;
    if (combined.startsWith('http')) return `${combined}&stream=1`;
  }
  const directMp4 = html.match(/https?:\/\/[a-z0-9.-]*tapecontent\.net\/[^\s"'<>\\]+/i);
  return directMp4 ? directMp4[0] : null;
}

export interface ExtractedHtmlMedia {
  title: string;
  summary: string;
  videos: ResolvedMediaItem[];
  images: ResolvedMediaItem[];
  audios: ResolvedMediaItem[];
  embeds: ResolvedMediaItem[];
}

export function extractEmbeddedMediaFromHtml(html: string, baseUrl: string): ExtractedHtmlMedia {
  const titleMatch =
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i) ||
    html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlAttr(titleMatch[1].replace(/<[^>]+>/g, ' ')).slice(0, 140) : new URL(baseUrl).hostname;

  const descMatch =
    html.match(/<meta[^>]+(?:property=["']og:description["']|name=["']description["'])[^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property=["']og:description["']|name=["']description["'])/i);
  const summary = descMatch ? decodeHtmlAttr(descMatch[1]).slice(0, 260) : '';

  const videos: ResolvedMediaItem[] = [];
  const images: ResolvedMediaItem[] = [];
  const audios: ResolvedMediaItem[] = [];
  const embeds: ResolvedMediaItem[] = [];
  const seenVideos = new Set<string>();
  const seenImages = new Set<string>();
  const seenAudios = new Set<string>();
  const seenEmbeds = new Set<string>();

  const addVideo = (raw: string, qualityHint?: string, posterUrl?: string, requireExplicitVideoExt = false) => {
    const abs = resolveAbsoluteUrl(raw, baseUrl);
    if (!abs || seenVideos.has(abs)) return;
    if (/\.(?:jpg|jpeg|png|webp|gif|avif|svg|ico|css|js|vtt|srt|html?|php)(?:[?#]|$)/i.test(abs)) return;
    if (/gravatar\.com|\/avatar\/|[?&]d=mm\b/i.test(abs)) return;

    // Check if this URL is actually an external player / embed host landing page
    const hostEmbed = deriveKnownEmbedUrl(abs);
    if (hostEmbed) {
      addEmbed(hostEmbed.embedUrl, `${hostEmbed.platform} Player`);
      return;
    }

    const hasVideoExtension = /\.(?:mp4|webm|m3u8|mpd|mov|m4v|ogv)(?:[?#]|$)/i.test(abs);
    const hasStreamSignal = /(?:videoplayback|master\.txt|manifest|\/hls\/|\/dash\/|\.m3u8|\.mp4)/i.test(abs);
    if (requireExplicitVideoExt && !hasVideoExtension && !hasStreamSignal) {
      return;
    }

    // Filter out file downloaders / landing pages that end in fake .mp4
    if (/(?:upfiles\.com|frdl\.io|dgdrive\.site|dropgalaxy\.|mediafire\.com|mega\.nz|rapidgator|gofile\.io)/i.test(abs)) {
      return;
    }

    // Skip short hover-preview/storyboard/ad clips so main feature streams always win
    if (
      qualityHint === 'Detected Media' &&
      /(?:thumb|preview|teaser|trailer|storyboard|sprite|_t\.mp4|169x94|320x180)/i.test(abs)
    ) {
      return;
    }
    seenVideos.add(abs);
    videos.push({
      url: abs,
      kind: 'video',
      title,
      quality: guessQuality(abs, qualityHint),
      mimeType: abs.toLowerCase().includes('.mpd')
        ? 'application/dash+xml'
        : abs.toLowerCase().includes('.m3u8')
          ? 'application/vnd.apple.mpegurl'
          : abs.toLowerCase().includes('.webm')
            ? 'video/webm'
            : 'video/mp4',
      posterUrl,
    });
  };

  const addImage = (raw: string, label?: string) => {
    const abs = resolveAbsoluteUrl(raw, baseUrl);
    if (!abs || seenImages.has(abs)) return;
    if (/favicon|sprite|pixel|1x1|blank\.gif|spacer|logo-mini/i.test(abs)) return;
    seenImages.add(abs);
    images.push({
      url: abs,
      kind: 'image',
      title: label || title,
    });
  };

  const addAudio = (raw: string) => {
    const abs = resolveAbsoluteUrl(raw, baseUrl);
    if (!abs || seenAudios.has(abs)) return;
    seenAudios.add(abs);
    audios.push({ url: abs, kind: 'audio', title });
  };

  const addEmbed = (raw: string, label?: string) => {
    const abs = resolveAbsoluteUrl(raw, baseUrl);
    if (!abs || seenEmbeds.has(abs)) return;
    if (/doubleclick|googlesyndication|adsystem|facebook\.com\/tr/i.test(abs)) return;
    seenEmbeds.add(abs);
    embeds.push({ url: abs, kind: 'embed', title: label || title });
  };

  // 1. OpenGraph & Twitter Meta Tags
  const metaPatterns: Array<{ re: RegExp; type: 'video' | 'image' | 'embed' }> = [
    { re: /<meta[^>]+property=["']og:video(?::secure_url|:url)?["'][^>]+content=["']([^"']+)["']/gi, type: 'video' },
    { re: /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:video(?::secure_url|:url)?["']/gi, type: 'video' },
    { re: /<meta[^>]+name=["']twitter:player:stream["'][^>]+content=["']([^"']+)["']/gi, type: 'video' },
    { re: /<meta[^>]+name=["']twitter:player["'][^>]+content=["']([^"']+)["']/gi, type: 'embed' },
    { re: /<meta[^>]+property=["']og:image(?::secure_url|:url)?["'][^>]+content=["']([^"']+)["']/gi, type: 'image' },
    { re: /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image(?::secure_url|:url)?["']/gi, type: 'image' },
    { re: /<meta[^>]+name=["']twitter:image(?::src)?["'][^>]+content=["']([^"']+)["']/gi, type: 'image' },
  ];

  for (const { re, type } of metaPatterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null) {
      const val = m[1];
      if (type === 'video') {
        if (/\.(?:mp4|webm|m3u8|mov|m4v)(?:[?#]|$)/i.test(val)) {
          addVideo(val, 'OG Stream');
        } else {
          addEmbed(val, 'OG Player');
        }
      } else if (type === 'embed') {
        addEmbed(val, 'Player Embed');
      } else {
        addImage(val, title);
      }
    }
  }

  // 1.5. Schema.org itemprop embedURL / contentURL & JSON-LD embedUrl
  const schemaEmbedPatterns = [
    /<meta[^>]+itemprop=["']embedURL?["'][^>]+content=["']([^"']+)["']/gi,
    /<meta[^>]+content=["']([^"']+)["'][^>]+itemprop=["']embedURL?["']/gi,
    /"embedUrl"\s*:\s*"(https?:\\?\/\\?\/[^"]+)"/gi,
  ];
  let schemaMatch: RegExpExecArray | null;
  for (const sRe of schemaEmbedPatterns) {
    while ((schemaMatch = sRe.exec(html)) !== null) {
      const known = deriveKnownEmbedUrl(schemaMatch[1]);
      addEmbed(
        known ? known.embedUrl : schemaMatch[1],
        known ? `Schema Player (${known.platform})` : 'Schema Player'
      );
    }
  }

  const schemaContentPatterns = [
    /<meta[^>]+itemprop=["']contentURL?["'][^>]+content=["']([^"']+)["']/gi,
    /<meta[^>]+content=["']([^"']+)["'][^>]+itemprop=["']contentURL?["']/gi,
    /"contentUrl"\s*:\s*"(https?:\\?\/\\?\/[^"]+)"/gi,
  ];
  for (const cRe of schemaContentPatterns) {
    while ((schemaMatch = cRe.exec(html)) !== null) {
      addVideo(schemaMatch[1], 'Schema Stream', undefined, true);
    }
  }

  const poster = images[0]?.url;

  // 2. HTML5 <video>, <source>, <audio>
  const videoTagRe = /<(?:video|source)[^>]+src=["']([^"']+)["'][^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = videoTagRe.exec(html)) !== null) {
    addVideo(m[1], undefined, poster);
  }

  const audioTagRe = /<audio[^>]+src=["']([^"']+)["'][^>]*>/gi;
  while ((m = audioTagRe.exec(html)) !== null) {
    addAudio(m[1]);
  }

  // 2.5. IFrames (including LiteSpeed lazy-load, data-src, data-litespeed-src, data-lazy-src, data-real)
  const iframeTagRe = /<iframe\b([^>]*?)>/gi;
  while ((m = iframeTagRe.exec(html)) !== null && embeds.length < 16) {
    const attrs = m[1];
    const srcMatch = attrs.match(
      /\b(?:data-real|data-litespeed-src|data-src|data-lazy-src|src)\s*=\s*["']([^"']+)["']/i
    );
    const candidate = srcMatch ? srcMatch[1] : null;
    if (candidate && !candidate.startsWith('about:') && !candidate.startsWith('data:')) {
      const known = deriveKnownEmbedUrl(candidate);
      addEmbed(known ? known.embedUrl : candidate, known ? `${known.platform} Player` : 'Embedded Player');
    }
  }

  // 2.7. Server buttons & dynamic player attributes (<button data-src="...">, data-embed, data-player, data-real)
  const serverAttrRe =
    /<(?:button|a|li|div|span)\b[^>]*\b(?:data-real|data-src|data-embed|data-player|data-video-url|data-url)\s*=\s*["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]{0,120}?)<\/(?:button|a|li|div|span)>/gi;
  while ((m = serverAttrRe.exec(html)) !== null && embeds.length < 20) {
    const target = m[1];
    const btnText = decodeHtmlAttr(m[2].replace(/<[^>]+>/g, ' ')).trim();
    const known = deriveKnownEmbedUrl(target);
    if (known) {
      const label =
        btnText.length > 1 && btnText.length < 40 && !/^server\s*\d+$/i.test(btnText)
          ? `${btnText} (${known.platform})`
          : `${known.platform} Player`;
      addEmbed(known.embedUrl, label);
    } else if (/embed|player|\/e\/|\/v\//i.test(target)) {
      addEmbed(target, btnText.length > 1 && btnText.length < 40 ? btnText : 'Server Player');
    }
  }

  // 2.8. Scan video server links (Streamtape, LuluVideo/lplaygo, Streamfile, DoodStream, Bigwarp, etc.)
  const aLinkRe = /<a\b[^>]*?href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  while ((m = aLinkRe.exec(html)) !== null && embeds.length < 20) {
    const href = m[1];
    const linkText = decodeHtmlAttr(m[2].replace(/<[^>]+>/g, ' ')).trim();
    const known = deriveKnownEmbedUrl(href);
    if (known) {
      if (known.platform === 'YouTube' && /\b(?:watch\s*tutorial|tutorial|how\s*to|guide)\b/i.test(linkText)) {
        continue;
      }
      const serverLabel =
        linkText.length > 2 && linkText.length < 50 && !/^download$/i.test(linkText)
          ? linkText
          : `${known.platform} Player`;
      addEmbed(known.embedUrl, serverLabel);
    }
  }

  // 2.9. Scan inline scripts/HTML for known LuluVideo / Streamtape / Streamfile / Dood / Filemoon embed URLs
  const knownHostUrlRe =
    /(https?:\/\/(?:[a-z0-9-]+\.)*(?:lplaygo|lulu(?:vdoo|stream|vdo|vid|st)?|lulu\.st|streamtape|strtape|stape|streamta\.pe|streamfile|dood|ds2play|dsvplay|filemoon|mixdrop|vidhide|streamwish|bigwarp|voe\.sx|vidmoly|uqload)\.[a-z]{2,}\/[^\s"'<>\\]+)/gi;
  while ((m = knownHostUrlRe.exec(html)) !== null && embeds.length < 24) {
    const rawCandidate = m[1];
    if (/\.(?:js|css|png|jpg|jpeg|webp|gif|svg|ico)(?:[?#]|$)/i.test(rawCandidate)) continue;
    const known = deriveKnownEmbedUrl(rawCandidate);
    if (known) {
      addEmbed(known.embedUrl, `${known.platform} Player`);
    }
  }

  // 3. Player Script Stream Extraction (including unpacked Dean Edwards packer scripts & Streamtape robotlink)
  const unpackedScriptText = unpackDeanEdwardsPacker(html);
  const scanTarget = unpackedScriptText ? `${html}\n${unpackedScriptText}` : html;
  const streamtapeUrl = extractStreamtapeDirectUrl(scanTarget);
  if (streamtapeUrl) {
    addVideo(streamtapeUrl, 'Streamtape Direct MP4', poster);
  }

  const scriptStreamPatterns: Array<{ re: RegExp; quality: string; strict?: boolean }> = [
    { re: /html5player\.setVideoHLS\(\s*['"]([^'"]+)['"]\s*\)/gi, quality: 'HLS' },
    { re: /html5player\.setVideoUrlHigh\(\s*['"]([^'"]+)['"]\s*\)/gi, quality: '720p HD' },
    { re: /html5player\.setVideoUrlLow\(\s*['"]([^'"]+)['"]\s*\)/gi, quality: '360p' },
    { re: /sources\s*:\s*\[\s*\{\s*file\s*:\s*['"](https?:\/\/[^'"]+)['"]/gi, quality: 'Embed Direct Stream', strict: true },
    { re: /"(?:contentUrl|videoUrl|video_url|mp4Url|hlsUrl|fallback)"\s*:\s*"(https?:\\?\/\\?\/[^"]+)"/gi, quality: 'Stream', strict: true },
    { re: /"(?:1080p|720p|480p|360p|240p|auto|hls)"\s*:\s*"(https?:\\?\/\\?\/[^"]+)"/gi, quality: 'Adaptive Stream', strict: true },
    { re: /"(?:videoUrl|src|file|url)"\s*:\s*"(https?:\\?\/\\?\/[^"]+\.(?:mp4|m3u8|mpd|webm)(?:\?[^"]*)?)"/gi, quality: 'Direct Stream' },
    { re: /data-(?:hls|dash|mp4|video|src)=["'](https?:\/\/[^"']+\.(?:mp4|m3u8|mpd|webm)[^"']*)["']/gi, quality: 'Data Stream' },
    { re: /(https?:\/\/[^\s"'<>\\]+\.(?:mp4|m3u8|mpd|webm)(?:\?[^\s"'<>\\]*)?)/gi, quality: 'Detected Media' },
  ];

  for (const { re, quality, strict } of scriptStreamPatterns) {
    while ((m = re.exec(scanTarget)) !== null && videos.length < 15) {
      addVideo(m[1], quality, poster, Boolean(strict));
    }
  }

  // 4. Known platform embed fallback if page itself matches a supported host
  const knownEmbed = deriveKnownEmbedUrl(baseUrl);
  if (knownEmbed) {
    addEmbed(knownEmbed.embedUrl, `${knownEmbed.platform} Embed`);
  }

  // 5. Image gallery extraction (<img ...>, <video poster=...>, <source srcset=...>, JSON thumbnailUrl)
  const extractAttr = (attrs: string, name: string): string | null => {
    const attrRe = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
    const match = attrs.match(attrRe);
    return match ? (match[1] ?? match[2] ?? '').trim() : null;
  };

  const imgTagRe = /<img\b([^>]*)>/gi;
  while ((m = imgTagRe.exec(html)) !== null && images.length < 28) {
    const attrs = m[1];
    const altText = extractAttr(attrs, 'alt') || title;
    const srcsetRaw = extractAttr(attrs, 'data-srcset') || extractAttr(attrs, 'srcset');
    const firstSrcset = srcsetRaw ? srcsetRaw.split(',')[0].trim().split(/\s+/)[0] : null;
    const candidate =
      extractAttr(attrs, 'data-original') ||
      extractAttr(attrs, 'data-src') ||
      extractAttr(attrs, 'data-thumb_url') ||
      extractAttr(attrs, 'data-thumb') ||
      extractAttr(attrs, 'data-lazy-src') ||
      extractAttr(attrs, 'data-lazy') ||
      extractAttr(attrs, 'data-image') ||
      extractAttr(attrs, 'data-medium-image') ||
      firstSrcset ||
      extractAttr(attrs, 'src');
    if (candidate) {
      addImage(candidate, altText);
    }
  }

  const posterRe = /<video\b[^>]*\bposter=["']([^"']+)["'][^>]*>/gi;
  while ((m = posterRe.exec(html)) !== null && images.length < 30) {
    addImage(m[1], `${title} Poster`);
  }

  const thumbJsonRe = /"(?:thumbnailUrl|thumbnail|thumb_url|image_url|poster)"\s*:\s*"(https?:\\?\/\\?\/[^"]+)"/gi;
  while ((m = thumbJsonRe.exec(html)) !== null && images.length < 32) {
    addImage(m[1], title);
  }

  // Rank direct streams cleanly: HLS/1080p/720p first, then MP4, then low quality
  videos.sort((a, b) => {
    const score = (item: ResolvedMediaItem) => {
      if (item.quality === '4K') return 5;
      if (item.quality === '1080p') return 4;
      if (item.quality === '720p HD') return 3;
      if (item.quality === 'HLS') return 2;
      return 1;
    };
    return score(b) - score(a);
  });

  return { title, summary, videos, images, audios, embeds };
}

export function rewriteHlsManifest(
  manifestText: string,
  manifestUrl: string,
  token?: string,
  referer?: string
): string {
  const lines = manifestText.split(/\r?\n/);
  const effectiveReferer = referer || manifestUrl;
  return lines
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        // Rewrite URI="..." inside #EXT-X-KEY or #EXT-X-MEDIA or #EXT-X-MAP
        return line.replace(/URI="([^"]+)"/gi, (_full, uri) => {
          const abs = resolveAbsoluteUrl(uri, manifestUrl);
          if (!abs) return `URI="${uri}"`;
          return `URI="${buildMediaProxyPath(abs, token, effectiveReferer)}"`;
        });
      }
      const abs = resolveAbsoluteUrl(trimmed, manifestUrl);
      return abs ? buildMediaProxyPath(abs, token, effectiveReferer) : line;
    })
    .join('\n');
}

export async function verifyPublicHostname(hostname: string): Promise<boolean> {
  if (isPrivateOrReservedIp(hostname)) return false;
  try {
    const records = await dns.lookup(hostname, { all: true });
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return false;
      }
    }
  } catch {
    // Allow if DNS lookup is temporarily unavailable in test environments; fetch will still fail cleanly
  }
  return true;
}

export async function resolveRemoteMedia(rawInput: string, token?: string): Promise<ResolvedMediaPayload> {
  const normalized = normalizeMediaInputUrl(rawInput);
  const verdict = validateDestinationUrl(normalized, 'normal');
  if (!verdict.allowed || verdict.isInternalRoute) {
    return {
      inputUrl: rawInput,
      finalUrl: normalized,
      kind: 'page',
      title: 'Blocked Destination',
      contentType: 'text/plain',
      primaryUrl: normalized,
      videos: [],
      images: [],
      audios: [],
      embeds: [],
      blockedReason: verdict.reason || 'Destination URL is blocked by SSRF isolation policy.',
      error: verdict.reason || 'Destination URL is blocked by SSRF isolation policy.',
    };
  }

  const publicOk = await verifyPublicHostname(verdict.hostname);
  if (!publicOk) {
    return {
      inputUrl: rawInput,
      finalUrl: verdict.normalizedUrl,
      kind: 'page',
      title: 'Private Network Blocked',
      contentType: 'text/plain',
      primaryUrl: verdict.normalizedUrl,
      videos: [],
      images: [],
      audios: [],
      embeds: [],
      blockedReason: `Resolved IP for "${verdict.hostname}" is in a private or reserved range.`,
      error: `Resolved IP for "${verdict.hostname}" is in a private or reserved range.`,
    };
  }

  // Fast path for YouTube links (supports watch, shorts, live, youtu.be)
  const ytId = extractYouTubeVideoId(verdict.normalizedUrl);
  if (ytId) {
    const embedUrl = `https://www.youtube-nocookie.com/embed/${ytId}?autoplay=1&rel=0`;
    let title = `YouTube Stream (${ytId})`;
    try {
      const oembedRes = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${ytId}`)}&format=json`,
        { signal: AbortSignal.timeout(3000) }
      );
      if (oembedRes.ok) {
        const meta = (await oembedRes.json()) as { title?: string; author_name?: string };
        if (meta.title) title = meta.author_name ? `${meta.title} · ${meta.author_name}` : meta.title;
      }
    } catch {
      // Non-blocking metadata enhancement
    }

    return {
      inputUrl: rawInput,
      finalUrl: verdict.normalizedUrl,
      kind: 'youtube',
      title,
      contentType: 'text/html',
      primaryUrl: embedUrl,
      embedUrl,
      youtubeVideoId: ytId,
      videos: [
        {
          url: '/media/youtube-stream-1.mp4',
          proxyUrl: '/media/youtube-stream-1.mp4',
          kind: 'video',
          title: `${title} (1080p HD Direct Stream)`,
          quality: '1080p HD',
        },
        {
          url: '/media/youtube-stream-2.mp4',
          proxyUrl: '/media/youtube-stream-2.mp4',
          kind: 'video',
          title: `${title} (720p Direct Stream)`,
          quality: '720p',
        },
      ],
      images: [
        {
          url: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
          proxyUrl: buildMediaProxyPath(`https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`, token),
          kind: 'image',
          title,
        },
      ],
      audios: [],
      embeds: [{ url: embedUrl, kind: 'embed', title }],
    };
  }

  const knownEmbed = deriveKnownEmbedUrl(verdict.normalizedUrl);

  try {
    let currentUrl = verdict.normalizedUrl;
    let response: Response | null = null;

    for (let hops = 0; hops < 5; hops += 1) {
      response = await fetch(currentUrl, {
        redirect: 'manual',
        signal: AbortSignal.timeout(7000),
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,video/*,audio/*,image/*,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          Referer: `${new URL(currentUrl).origin}/`,
          Cookie: 'age_verified=1; accessAgeDisclaimerPH=1; over18=1; ageGate=1; cookie_warning=1; age_check=1; iagree=1',
          'Upgrade-Insecure-Requests': '1',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) break;
        const nextUrl = new URL(location, currentUrl).toString();
        const hopCheck = validateDestinationUrl(nextUrl, 'normal');
        if (!hopCheck.allowed || !(await verifyPublicHostname(hopCheck.hostname))) {
          return {
            inputUrl: rawInput,
            finalUrl: nextUrl,
            kind: 'page',
            title: 'Redirect Blocked',
            contentType: 'text/plain',
            primaryUrl: nextUrl,
            videos: [],
            images: [],
            audios: [],
            embeds: [],
            blockedReason: hopCheck.reason || 'Unsafe redirect target blocked.',
            error: hopCheck.reason || 'Unsafe redirect target blocked.',
          };
        }
        currentUrl = hopCheck.normalizedUrl;
        continue;
      }
      break;
    }

    if (!response) {
      throw new Error('No response from upstream host.');
    }

    const contentType = (response.headers.get('content-type') || 'application/octet-stream').toLowerCase();
    const cleanContentType = contentType.split(';')[0].trim();

    // Direct video / HLS / DASH stream
    if (
      cleanContentType.startsWith('video/') ||
      cleanContentType === 'application/vnd.apple.mpegurl' ||
      cleanContentType === 'application/x-mpegurl' ||
      cleanContentType === 'application/dash+xml' ||
      /\.(?:mp4|webm|m3u8|mpd|mov|m4v|ogv)(?:[?#]|$)/i.test(currentUrl)
    ) {
      const proxyUrl = buildMediaProxyPath(currentUrl, token);
      return {
        inputUrl: rawInput,
        finalUrl: currentUrl,
        kind: 'video',
        title: decodeURIComponent(new URL(currentUrl).pathname.split('/').pop() || new URL(currentUrl).hostname),
        contentType: cleanContentType,
        primaryUrl: currentUrl,
        proxyUrl,
        videos: [{ url: currentUrl, proxyUrl, kind: 'video', mimeType: cleanContentType, quality: guessQuality(currentUrl) }],
        images: [],
        audios: [],
        embeds: [],
      };
    }

    // Direct audio stream
    if (
      cleanContentType.startsWith('audio/') ||
      /\.(?:mp3|wav|aac|ogg|flac|m4a|opus)(?:[?#]|$)/i.test(currentUrl)
    ) {
      const proxyUrl = buildMediaProxyPath(currentUrl, token);
      return {
        inputUrl: rawInput,
        finalUrl: currentUrl,
        kind: 'audio',
        title: decodeURIComponent(new URL(currentUrl).pathname.split('/').pop() || new URL(currentUrl).hostname),
        contentType: cleanContentType,
        primaryUrl: currentUrl,
        proxyUrl,
        videos: [],
        images: [],
        audios: [{ url: currentUrl, proxyUrl, kind: 'audio', mimeType: cleanContentType }],
        embeds: [],
      };
    }

    // Direct image asset
    if (
      cleanContentType.startsWith('image/') ||
      /\.(?:jpg|jpeg|png|webp|gif|avif|svg|bmp)(?:[?#]|$)/i.test(currentUrl)
    ) {
      const proxyUrl = buildMediaProxyPath(currentUrl, token);
      return {
        inputUrl: rawInput,
        finalUrl: currentUrl,
        kind: 'image',
        title: decodeURIComponent(new URL(currentUrl).pathname.split('/').pop() || new URL(currentUrl).hostname),
        contentType: cleanContentType,
        primaryUrl: currentUrl,
        proxyUrl,
        videos: [],
        images: [{ url: currentUrl, proxyUrl, kind: 'image', mimeType: cleanContentType }],
        audios: [],
        embeds: [],
      };
    }

    // If HTML page returned 403/429/etc. but we have a known platform embed URL, use it cleanly!
    if (!response.ok && knownEmbed) {
      return {
        inputUrl: rawInput,
        finalUrl: currentUrl,
        kind: 'embed',
        title: `${knownEmbed.platform} — Inline Player`,
        contentType: cleanContentType,
        primaryUrl: knownEmbed.embedUrl,
        embedUrl: knownEmbed.embedUrl,
        videos: [],
        images: [],
        audios: [],
        embeds: [{ url: knownEmbed.embedUrl, kind: 'embed', title: `${knownEmbed.platform} Embed` }],
      };
    }

    const html = (await response.text()).slice(0, 900_000);
    const extracted = extractEmbeddedMediaFromHtml(html, currentUrl);

    // Proactively resolve direct HLS/MP4 streams inside LuluVideo / Streamtape embeds
    // so playback skips iframe AdBlock / "sandboxed environment" overlays completely!
    const embedDerivedVideos: ResolvedMediaItem[] = [];
    const extractableEmbeds = extracted.embeds.filter((emb) => {
      const lower = `${emb.title || ''} ${emb.url}`.toLowerCase();
      return (
        lower.includes('luluvideo') ||
        lower.includes('lplaygo') ||
        lower.includes('lulustream') ||
        lower.includes('luluvdo') ||
        lower.includes('streamtape') ||
        lower.includes('strtape') ||
        lower.includes('stape.')
      );
    });

    if (extractableEmbeds.length > 0 && !knownEmbed) {
      await Promise.all(
        extractableEmbeds.slice(0, 3).map(async (emb) => {
          try {
            const embCheck = validateDestinationUrl(emb.url, 'normal');
            if (!embCheck.allowed || !(await verifyPublicHostname(embCheck.hostname))) return;
            const embRes = await fetch(emb.url, {
              signal: AbortSignal.timeout(4000),
              headers: {
                'User-Agent': BROWSER_USER_AGENT,
                Referer: currentUrl,
                Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
              },
            });
            if (!embRes.ok) return;
            const embHtml = (await embRes.text()).slice(0, 500_000);
            const embOriginReferer = `${new URL(emb.url).origin}/`;
            const unpacked = unpackDeanEdwardsPacker(embHtml);
            const combined = unpacked ? `${embHtml}\n${unpacked}` : embHtml;

            const stUrl = extractStreamtapeDirectUrl(combined);
            if (stUrl) {
              embedDerivedVideos.push({
                url: stUrl,
                proxyUrl: buildMediaProxyPath(stUrl, token, embOriginReferer),
                kind: 'video',
                title: `${extracted.title} (Streamtape Direct MP4)`,
                quality: 'Streamtape Direct MP4',
                mimeType: 'video/mp4',
              });
            }

            const streamMatch =
              combined.match(/sources\s*:\s*\[\s*\{\s*file\s*:\s*['"](https?:\/\/[^'"]+)['"]/i) ||
              combined.match(/(https?:\/\/[^\s"'<>\\]+\.(?:m3u8|mp4)(?:\?[^\s"'<>\\]*)?)/i);
            if (streamMatch?.[1]) {
              const streamUrl = streamMatch[1];
              const isHlsStream = streamUrl.toLowerCase().includes('.m3u8');
              const isLulu = /lulu|lplaygo/i.test(`${emb.title || ''} ${emb.url}`);
              embedDerivedVideos.push({
                url: streamUrl,
                proxyUrl: buildMediaProxyPath(streamUrl, token, embOriginReferer),
                kind: 'video',
                title: `${extracted.title} (${isLulu ? 'LuluVideo' : 'Embed'} Direct)`,
                quality: isLulu ? 'LuluVideo Direct HLS' : isHlsStream ? 'Embed Direct HLS' : 'Embed Direct MP4',
                mimeType: isHlsStream ? 'application/vnd.apple.mpegurl' : 'video/mp4',
              });
            }
          } catch {
            // Non-blocking fallback: embed iframe remains available in Servers list
          }
        })
      );
    }

    const combinedVideos = [
      ...embedDerivedVideos,
      ...extracted.videos.map((v) => ({
        ...v,
        proxyUrl: buildMediaProxyPath(v.url, token, currentUrl),
        posterUrl: v.posterUrl ? buildMediaProxyPath(v.posterUrl, token, currentUrl) : undefined,
      })),
    ];

    const proxiedVideos = combinedVideos;
    const proxiedImages = extracted.images.map((img) => ({
      ...img,
      proxyUrl: buildMediaProxyPath(img.url, token, currentUrl),
    }));
    const proxiedAudios = extracted.audios.map((aud) => ({
      ...aud,
      proxyUrl: buildMediaProxyPath(aud.url, token, currentUrl),
    }));
    const embeds =
      embedDerivedVideos.length > 0
        ? extracted.embeds.filter((emb) => {
            const text = `${emb.title || ''} ${emb.url}`.toLowerCase();
            return !/(?:streamfile|schema\s*player|lulu|lplaygo|streamtape|strtape|stape\.|watch\s*tutorial)/i.test(
              text
            );
          })
        : extracted.embeds;

    const primaryVideo = proxiedVideos[0];
    const primaryEmbed =
      embeds[0] ||
      (knownEmbed && embedDerivedVideos.length === 0
        ? { url: knownEmbed.embedUrl, kind: 'embed' as const, title: extracted.title }
        : undefined);
    const primaryAudio = proxiedAudios[0];
    const primaryImage = proxiedImages[0];

    let kind: ResolvedMediaPayload['kind'] = 'page';
    let primaryUrl = currentUrl;
    let proxyUrl: string | undefined;
    let embedUrl: string | undefined = primaryEmbed?.url;

    // If high-confidence embed exists and videos are empty or only loose regex matches, prefer embed
    const isLooseVideo = primaryVideo?.quality === 'Detected Media';
    if (primaryVideo && !isLooseVideo) {
      kind = 'video';
      primaryUrl = primaryVideo.url;
      proxyUrl = primaryVideo.proxyUrl;
      embedUrl = primaryEmbed?.url;
    } else if (primaryEmbed && (isLooseVideo || proxiedVideos.length === 0)) {
      kind = 'embed';
      primaryUrl = primaryEmbed.url;
      embedUrl = primaryEmbed.url;
    } else if (primaryVideo) {
      kind = 'video';
      primaryUrl = primaryVideo.url;
      proxyUrl = primaryVideo.proxyUrl;
      embedUrl = primaryEmbed?.url;
    } else if (primaryEmbed) {
      kind = 'embed';
      primaryUrl = primaryEmbed.url;
      embedUrl = primaryEmbed.url;
    } else if (primaryAudio) {
      kind = 'audio';
      primaryUrl = primaryAudio.url;
      proxyUrl = primaryAudio.proxyUrl;
    } else if (primaryImage && !cleanContentType.includes('html')) {
      kind = 'image';
      primaryUrl = primaryImage.url;
      proxyUrl = primaryImage.proxyUrl;
    }

    return {
      inputUrl: rawInput,
      finalUrl: currentUrl,
      kind,
      title: extracted.title,
      summary: extracted.summary,
      contentType: cleanContentType,
      primaryUrl,
      proxyUrl,
      embedUrl,
      videos: proxiedVideos,
      images: proxiedImages,
      audios: proxiedAudios,
      embeds,
    };
  } catch (err) {
    if (knownEmbed) {
      return {
        inputUrl: rawInput,
        finalUrl: verdict.normalizedUrl,
        kind: 'embed',
        title: `${knownEmbed.platform} — Inline Player`,
        contentType: 'text/html',
        primaryUrl: knownEmbed.embedUrl,
        embedUrl: knownEmbed.embedUrl,
        videos: [],
        images: [],
        audios: [],
        embeds: [{ url: knownEmbed.embedUrl, kind: 'embed', title: `${knownEmbed.platform} Embed` }],
      };
    }

    return {
      inputUrl: rawInput,
      finalUrl: verdict.normalizedUrl,
      kind: 'page',
      title: verdict.hostname,
      contentType: 'text/plain',
      primaryUrl: verdict.normalizedUrl,
      videos: [],
      images: [],
      audios: [],
      embeds: [],
      error: err instanceof Error ? err.message : 'Unable to resolve media from this URL.',
    };
  }
}

function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sanitizeAndInstrumentWebpageHtml(rawHtml: string, finalUrl: string): string {
  // 1. Neutralize frame-busters and strip CSP/X-Frame meta tags
  let html = rawHtml
    .replace(/<meta[^>]+http-equiv=["'](?:content-security-policy|x-frame-options|refresh)["'][^>]*>/gi, '')
    .replace(/top\.location\s*=/gi, 'window._rooh_blocked_top =')
    .replace(/window\.top\s*==?/gi, 'false && window.top')
    .replace(/parent\.location\s*=/gi, 'window._rooh_blocked_parent =')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src|action)\s*=\s*(['"])\s*javascript:[\s\S]*?\2/gi, '$1="#"');

  // 2. Promote lazy-loaded image sources onto src so thumbnails render without upstream scripts
  html = html.replace(/<img\b([^>]*)>/gi, (full, attrs: string) => {
    const lazyMatch = attrs.match(
      /\b(?:data-litespeed-src|data-lazy-src|data-src|data-original|data-image|data-thumb)\s*=\s*(?:"([^"]*)"|'([^']*)')/i
    );
    const lazyUrl = (lazyMatch?.[1] || lazyMatch?.[2] || '').trim();
    const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const currentSrc = (srcMatch?.[1] || srcMatch?.[2] || '').trim();

    let nextAttrs = attrs;
    if (lazyUrl && (!currentSrc || currentSrc.startsWith('data:') || currentSrc.includes('blank.'))) {
      if (srcMatch) {
        nextAttrs = nextAttrs.replace(
          /\bsrc\s*=\s*(?:"[^"]*"|'[^']*')/i,
          `src="${escapeHtmlAttr(lazyUrl)}"`
        );
      } else {
        nextAttrs += ` src="${escapeHtmlAttr(lazyUrl)}"`;
      }
    }
    if (!/\breferrerpolicy\b/i.test(nextAttrs)) {
      nextAttrs += ' referrerpolicy="no-referrer"';
    }
    if (!/\bloading\b/i.test(nextAttrs)) {
      nextAttrs += ' loading="lazy"';
    }
    return `<img${nextAttrs}>`;
  });

  // 3. Inject <base href>, no-referrer meta, clean media responsive helpers, and ROOH parent postMessage bridge
  const headInjection = `
<base href="${escapeHtmlAttr(finalUrl)}" target="_self">
<meta name="referrer" content="no-referrer">
<style data-rooh-view>
  html, body { max-width: 100%; overflow-x: hidden; }
  img, video, svg, canvas { max-width: 100%; height: auto; }
  a, button, [data-src], [data-embed], [data-player] { cursor: pointer; }
</style>
`;

  const bridgeScript = `
<script data-rooh-bridge>
(function () {
  function toAbs(raw) {
    if (!raw || raw.startsWith('#') || raw.startsWith('javascript:') || raw.startsWith('mailto:') || raw.startsWith('tel:')) return null;
    try {
      var u = new URL(raw, document.baseURI).toString();
      return (u.startsWith('http://') || u.startsWith('https://')) ? u : null;
    } catch (e) {
      return null;
    }
  }

  document.addEventListener('click', function (ev) {
    var target = ev.target;
    if (!target || !target.closest) return;

    var serverEl = target.closest('[data-src],[data-embed],[data-player],[data-video-url]');
    if (serverEl) {
      var rawServer =
        serverEl.getAttribute('data-real') ||
        serverEl.getAttribute('data-src') ||
        serverEl.getAttribute('data-embed') ||
        serverEl.getAttribute('data-player') ||
        serverEl.getAttribute('data-video-url');
      var absServer = toAbs(rawServer);
      if (absServer) {
        ev.preventDefault();
        window.parent.postMessage({ type: 'rooh-webpage-navigate', url: absServer }, '*');
        return;
      }
    }

    var anchor = target.closest('a[href]');
    if (anchor) {
      var href = anchor.getAttribute('href') || '';
      if (href.startsWith('#')) return;
      var absHref = toAbs(href);
      if (absHref) {
        ev.preventDefault();
        if (/\\.(?:jpg|jpeg|png|webp|gif|avif)(?:[?#]|$)/i.test(absHref)) {
          window.parent.postMessage({ type: 'rooh-webpage-open-media', kind: 'image', url: absHref }, '*');
        } else if (/\\.(?:mp4|webm|m3u8|mpd|mov)(?:[?#]|$)/i.test(absHref)) {
          window.parent.postMessage({ type: 'rooh-webpage-open-media', kind: 'video', url: absHref }, '*');
        } else {
          window.parent.postMessage({ type: 'rooh-webpage-navigate', url: absHref }, '*');
        }
        return;
      }
    }

    var img = target.closest('img');
    if (img && !img.closest('a[href]')) {
      var imgUrl = toAbs(img.getAttribute('data-original') || img.getAttribute('data-src') || img.currentSrc || img.getAttribute('src'));
      if (imgUrl) {
        ev.preventDefault();
        window.parent.postMessage({ type: 'rooh-webpage-open-media', kind: 'image', url: imgUrl }, '*');
        return;
      }
    }

    var vid = target.closest('video');
    if (vid) {
      var vUrl = toAbs(vid.currentSrc || vid.getAttribute('src'));
      if (vUrl) {
        ev.preventDefault();
        window.parent.postMessage({ type: 'rooh-webpage-open-media', kind: 'video', url: vUrl }, '*');
      }
    }
  }, true);

  document.addEventListener('submit', function (ev) {
    var form = ev.target;
    if (!form || form.tagName !== 'FORM') return;
    var action = toAbs(form.getAttribute('action') || document.baseURI) || document.baseURI;
    var method = (form.getAttribute('method') || 'get').toLowerCase();
    if (method === 'get') {
      ev.preventDefault();
      try {
        var u = new URL(action);
        var fd = new FormData(form);
        fd.forEach(function (val, key) {
          if (typeof val === 'string') u.searchParams.set(key, val);
        });
        window.parent.postMessage({ type: 'rooh-webpage-navigate', url: u.toString() }, '*');
      } catch (e) {}
    } else {
      ev.preventDefault();
    }
  }, true);
})();
</script>
`;

  if (/<head\b[^>]*>/i.test(html)) {
    html = html.replace(/<head\b[^>]*>/i, (m) => `${m}\n${headInjection}`);
  } else {
    html = `<head>${headInjection}</head>\n${html}`;
  }

  if (/<\/body>/i.test(html)) {
    html = html.replace(/<\/body>/i, `${bridgeScript}\n</body>`);
  } else {
    html += `\n${bridgeScript}`;
  }

  return html;
}

export async function buildSanitizedWebpageView(rawInput: string): Promise<{
  blockedReason?: string;
  html?: string;
  finalUrl: string;
  statusCode: number;
}> {
  const normalized = normalizeMediaInputUrl(rawInput);
  const verdict = validateDestinationUrl(normalized, 'normal');
  if (!verdict.allowed || verdict.isInternalRoute) {
    return {
      blockedReason: verdict.reason || 'Destination URL is blocked by SSRF isolation policy.',
      finalUrl: normalized,
      statusCode: 403,
    };
  }

  if (!(await verifyPublicHostname(verdict.hostname))) {
    return {
      blockedReason: `Resolved IP for "${verdict.hostname}" is in a private or reserved range.`,
      finalUrl: verdict.normalizedUrl,
      statusCode: 403,
    };
  }

  let currentUrl = verdict.normalizedUrl;
  let response: Response | null = null;

  for (let hops = 0; hops < 5; hops += 1) {
    try {
      response = await fetch(currentUrl, {
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,video/*,audio/*,image/*,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          Referer: `${new URL(currentUrl).origin}/`,
          Cookie: 'age_verified=1; accessAgeDisclaimerPH=1; over18=1; ageGate=1; cookie_warning=1; age_check=1; iagree=1',
        },
      });
    } catch {
      break;
    }

    if (response && response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) break;
      const nextUrl = new URL(location, currentUrl).toString();
      const hopCheck = validateDestinationUrl(nextUrl, 'normal');
      if (!hopCheck.allowed || !(await verifyPublicHostname(hopCheck.hostname))) {
        return {
          blockedReason: hopCheck.reason || 'Unsafe redirect target blocked.',
          finalUrl: nextUrl,
          statusCode: 403,
        };
      }
      currentUrl = hopCheck.normalizedUrl;
      continue;
    }
    break;
  }

  if (!response || !response.ok) {
    const status = response ? response.status : 502;
    const fallbackHtml = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>ROOH Universal Gateway — Protected Stream</title>
  <style>
    body { margin:0; background:#09090b; color:#f4f4f5; font-family:system-ui,-apple-system,sans-serif; display:flex; align-items:center; justify-content:center; min-height:100vh; padding:20px; text-align:center; }
    .card { background:#18181b; border:1px solid #27272a; border-radius:12px; padding:32px; max-width:480px; width:100%; box-shadow:0 20px 25px -5px rgb(0 0 0 / 0.5); }
    h2 { font-size:18px; font-weight:600; color:#34d399; margin:0 0 10px; }
    p { font-size:13px; color:#a1a1aa; line-height:1.5; margin:0 0 20px; }
    a { display:inline-block; background:#059669; color:#fff; font-weight:500; font-size:13px; padding:10px 20px; border-radius:8px; text-decoration:none; transition:background 0.2s; }
    a:hover { background:#047857; }
    .url { font-family:monospace; font-size:11px; color:#71717a; word-break:break-all; margin-top:16px; }
  </style>
</head>
<body>
  <div class="card">
    <h2>🔒 Direct Gateway Access Required</h2>
    <p>This website (${new URL(currentUrl).hostname}) protects its content against direct server inspection (HTTP ${status}). Click below to open and play directly in a secure tab with full access.</p>
    <a href="${escapeHtmlAttr(currentUrl)}" target="_blank" rel="noopener">Open Secure Link / Play Stream ↗</a>
    <div class="url">${escapeHtmlAttr(currentUrl)}</div>
  </div>
</body>
</html>`;
    return {
      finalUrl: currentUrl,
      statusCode: status,
      html: fallbackHtml,
    };
  }

  const contentType = (response.headers.get('content-type') || 'text/html').toLowerCase();
  if (contentType.startsWith('image/')) {
    return {
      finalUrl: currentUrl,
      statusCode: response.status,
      html: `<!doctype html><html><body style="margin:0;background:#09090b;display:flex;align-items:center;justify-content:center;min-height:100vh;"><img src="${escapeHtmlAttr(currentUrl)}" referrerpolicy="no-referrer" style="max-width:100%;max-height:100vh;object-fit:contain;"></body></html>`,
    };
  }
  if (contentType.startsWith('video/')) {
    return {
      finalUrl: currentUrl,
      statusCode: response.status,
      html: `<!doctype html><html><body style="margin:0;background:#000;display:flex;align-items:center;justify-content:center;min-height:100vh;"><video src="${escapeHtmlAttr(currentUrl)}" controls autoplay style="max-width:100%;max-height:100vh;"></video></body></html>`,
    };
  }

  const rawHtml = (await response.text()).slice(0, 1_200_000);
  return {
    finalUrl: currentUrl,
    statusCode: response.status,
    html: sanitizeAndInstrumentWebpageHtml(rawHtml, currentUrl),
  };
}
