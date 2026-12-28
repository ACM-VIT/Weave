import { marked } from 'marked';
import {
  README_MEDIA_ALT_LIMIT as MAX_README_MEDIA_ALT_LENGTH,
  README_MEDIA_HASH_LIMIT as MAX_README_MEDIA_HASH_LENGTH,
  README_MEDIA_ITEM_LIMIT as MAX_README_MEDIA_ITEMS,
  README_MEDIA_MANIFEST_BYTE_LIMIT as MAX_README_MEDIA_MANIFEST_BYTES,
  README_MEDIA_SCHEMA_VERSION,
  README_MEDIA_URL_LIMIT as MAX_README_MEDIA_URL_LENGTH,
  isCanonicalReadmeMediaUrl,
  scanReadmeHtmlMediaCandidates,
  type ReadmeMediaImage,
  type ReadmeMediaManifest,
} from '../contracts/readmeMedia.v2.js';

export interface ReadmeMediaContext {
  fullName: string;
  githubUrl: string;
  sourcePath: string | null;
  defaultBranch: string | null;
  baseUrl: string | null;
}

const BADGE_PATTERN = /(?:^|[\s/_-])(?:badge|badges|build[\s_-]?status|ci|coverage|license|npm[\s_-]?version|pypi|quality[\s_-]?gate)(?:$|[\s/_.-])/i;
const BADGE_HOST_PATTERN = /(?:^|\.)(?:badge|badges|img\.shields|shields|codecov|coveralls)\./i;
const PREFERRED_PREVIEW_PATTERN = /(?:screenshot|preview|demo|hero|showcase|interface|dashboard|app[-_ ]?view)/i;
// Reuse the accepted source and metadata bounds: README ingestion is capped at
// 1,000,000 characters, repository URLs/base paths at 2,048, and descriptions at 10,000.
const MEDIA_IMAGE_KEYS = ['alt', 'url'] as const;
const MEDIA_MANIFEST_KEYS = [
  'schema_version', 'content_version', 'content_hash', 'readme_available', 'representation', 'poster', 'images', 'videos',
] as const;

function decodeBasicHtmlEntities(value: string): string {
  return value.replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>');
}

function isPublicHttpsUrl(url: URL): boolean {
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/g, '');
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')
    || hostname.endsWith('.internal') || !hostname.includes('.') || hostname.includes(':')) return false;
  const ipv4 = hostname.split('.').map(Number);
  if (ipv4.length === 4 && ipv4.every(part => Number.isInteger(part) && part >= 0 && part <= 255)) {
    const [first, second] = ipv4;
    if (first === 0 || first === 10 || first === 127 || first >= 224
      || (first === 100 && second >= 64 && second <= 127) || (first === 169 && second === 254)
      || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 0)
      || (first === 192 && second === 168) || (first === 198 && (second === 18 || second === 19))) return false;
  }
  return true;
}

function repositoryParts(context: ReadmeMediaContext): { owner: string; repo: string } | null {
  const match = /^([^/]+)\/([^/]+)$/.exec(context.fullName.trim());
  if (match) return { owner: match[1], repo: match[2].replace(/\.git$/i, '') };
  try {
    const url = new URL(context.githubUrl);
    if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'github.com') return null;
    const [owner, repo] = url.pathname.split('/').filter(Boolean);
    return owner && repo ? { owner, repo: repo.replace(/\.git$/i, '') } : null;
  } catch { return null; }
}

function encodePathSegments(value: string): string {
  return value.split('/').filter(segment => segment && segment !== '.')
    .map(segment => encodeURIComponent(segment)).join('/');
}

function rawRepositoryRoot(context: ReadmeMediaContext): URL | null {
  const parts = repositoryParts(context);
  if (!parts) return null;
  const root = new URL(`https://raw.githubusercontent.com/${encodeURIComponent(parts.owner)}/${encodeURIComponent(parts.repo)}/`);
  try {
    const pinned = new URL(context.baseUrl ?? '');
    const commit = pinned.pathname.slice(root.pathname.length).split('/')[0];
    if (isPublicHttpsUrl(pinned) && pinned.origin === root.origin && pinned.pathname.startsWith(root.pathname)
      && /^[a-f0-9]{40}$/.test(commit) && !pinned.search && !pinned.hash && pinned.pathname.endsWith('/')) {
      return new URL(`${commit}/`, root);
    }
  } catch { /* Use the validated branch when no pinned source is available. */ }
  const branch = context.defaultBranch?.trim();
  if (!branch || branch.split('/').some(segment => segment === '.' || segment === '..')) return null;
  return new URL(`https://raw.githubusercontent.com/${encodeURIComponent(parts.owner)}/${encodeURIComponent(parts.repo)}/refs/heads/${encodePathSegments(branch)}/`);
}

function readmeDirectoryBase(context: ReadmeMediaContext, root: URL): URL {
  const sourcePath = (context.sourcePath ?? 'README.md').replace(/\\/g, '/').replace(/^\/+/, '');
  const slash = sourcePath.lastIndexOf('/');
  const encoded = encodePathSegments(slash >= 0 ? sourcePath.slice(0, slash + 1) : '');
  return new URL(encoded ? `${encoded}/` : '', root);
}

function trustedMetadataBase(context: ReadmeMediaContext, root: URL): URL | null {
  if (!context.baseUrl) return null;
  try {
    const base = new URL(context.baseUrl);
    if (!isPublicHttpsUrl(base) || base.hostname.toLowerCase() !== 'raw.githubusercontent.com'
      || !base.pathname.startsWith(root.pathname)) return null;
    if (!base.pathname.endsWith('/')) base.pathname = `${base.pathname}/`;
    return base;
  } catch { return null; }
}

function safeAbsoluteUrl(value: string): string | null {
  try { const url = new URL(value); return isPublicHttpsUrl(url) ? url.toString() : null; }
  catch { return null; }
}

function resolveMediaUrl(source: string | null | undefined, context: ReadmeMediaContext): string | null {
  const value = decodeBasicHtmlEntities(source?.trim() ?? '');
  if (!value || value.startsWith('//')) return null;
  const absolute = safeAbsoluteUrl(value);
  if (absolute) return absolute;
  if (/^[a-z][a-z\d+.-]*:/i.test(value) || value.startsWith('#')) return null;
  const root = rawRepositoryRoot(context);
  if (!root) return null;
  const base = trustedMetadataBase(context, root) ?? readmeDirectoryBase(context, root);
  try {
    const relative = value.startsWith('/') ? value.slice(1) : value;
    const resolved = new URL(relative, value.startsWith('/') ? root : base);
    if (!isPublicHttpsUrl(resolved) || resolved.origin !== root.origin || !resolved.pathname.startsWith(root.pathname)) return null;
    return resolved.toString();
  } catch { return null; }
}

function isBadgeImage(source: string, alt: string): boolean {
  try { if (BADGE_HOST_PATTERN.test(`${new URL(source).hostname}.`)) return true; }
  catch { return true; }
  return BADGE_PATTERN.test(`${alt} ${source}`);
}

/** Prefer screenshots, then a useful illustration from the same validated README. */
export function excerptPoster(value: unknown, version: number, hash: string): ReadmeMediaImage | null {
  if (!isCurrentReadmeMediaManifest(value, version, hash) || !value.readme_available) return null;
  let fallback: ReadmeMediaImage | null = null;
  for (const image of [value.poster, ...value.images]) {
    if (!image) continue;
    const { url, alt } = image;
    const { hostname, pathname } = new URL(url);
    if (!['raw.githubusercontent.com', 'user-images.githubusercontent.com', 'github.com'].includes(hostname)) continue;
    if (hostname === 'github.com' && !pathname.startsWith('/user-attachments/assets/')) continue;
    const label = alt + ' ' + pathname.split('/').pop();
    if (isBadgeImage(url, alt) || /logo|avatar|badge|icon|sponsor|tracking|pixel|\.(svg|gif)$/i.test(label)) continue;
    const candidate = { url, alt: alt.slice(0, 160) };
    if (PREFERRED_PREVIEW_PATTERN.test(label)) return candidate;
    if (/\.(png|jpe?g|webp|avif)$/i.test(pathname) || pathname.startsWith('/user-attachments/assets/')) fallback ??= candidate;
  }
  return fallback;
}

function readmeMedia(markdown: string, context: ReadmeMediaContext) {
  const images: ReadmeMediaImage[] = [];
  const seen = new Set<string>();
  const videos = new Set<string>();
  let poster: ReadmeMediaImage | null = null;
  let preferred = false;

  const addImage = (source: string, text: string) => {
    if (preferred && images.length >= MAX_README_MEDIA_ITEMS) return;
    const url = resolveMediaUrl(source, context);
    const alt = decodeBasicHtmlEntities(text).trim();
    if (!url || isBadgeImage(url, alt)) return;
    // A later image can be the best poster even beyond the summary limit.
    if (!preferred) {
      preferred = PREFERRED_PREVIEW_PATTERN.test(`${alt} ${url}`);
      if (!poster || preferred) poster = { alt: alt || 'Repository preview', url };
    }
    if (images.length < MAX_README_MEDIA_ITEMS && !seen.has(url)) {
      seen.add(url);
      images.push({ alt: alt || 'Repository image', url });
    }
  };
  const addVideo = (source: string) => {
    if (videos.size >= MAX_README_MEDIA_ITEMS) return;
    const url = resolveMediaUrl(source, context);
    if (!url) return;
    const parsed = new URL(url);
    const githubDownload = parsed.hostname === 'github.com'
      && /^\/[^/]+\/[^/]+\/(?:raw\/[^/]+\/.+|releases\/download\/[^/]+\/[^/]+)$/.test(parsed.pathname);
    const direct = (parsed.hostname !== 'github.com' || githubDownload)
      && /\.(?:mp4|webm|mov|m4v|ogv)$/i.test(parsed.pathname);
    const attachment = parsed.hostname === 'github.com' && /^\/user-attachments\/assets\/[a-z0-9-]+\/?$/i.test(parsed.pathname);
    if (direct || attachment) videos.add(url);
  };
  marked.walkTokens(marked.lexer(markdown.slice(0, 1_000_000)), token => {
    if (token.type === 'image') addImage(token.href, token.text);
    if (token.type === 'link') addVideo(token.href);
    if (token.type === 'html') for (const candidate of scanReadmeHtmlMediaCandidates(token.raw)) {
      if (candidate.kind === 'image') addImage(candidate.source, candidate.alt);
      if (candidate.kind === 'video') addVideo(candidate.source);
    }
  });
  return { poster, images, videos: [...videos] };
}

export function deriveReadmeMediaManifest(input: {
  markdown: string | null;
  context: ReadmeMediaContext;
  contentVersion: number;
  contentHash: string;
}): ReadmeMediaManifest {
  const markdown = input.markdown ?? '';
  const manifest: ReadmeMediaManifest = {
    schema_version: README_MEDIA_SCHEMA_VERSION,
    content_version: input.contentVersion,
    content_hash: input.contentHash,
    readme_available: input.markdown !== null,
    representation: 'deferred',
    ...readmeMedia(markdown, input.context),
  };
  if (isCurrentReadmeMediaManifest(manifest, input.contentVersion, input.contentHash)) return manifest;
  return {
    schema_version: README_MEDIA_SCHEMA_VERSION,
    content_version: input.contentVersion,
    content_hash: input.contentHash,
    readme_available: input.markdown !== null,
    representation: 'inline_only',
    poster: null,
    images: [],
    videos: [],
  };
}

function isSafeMediaUrl(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_README_MEDIA_URL_LENGTH && isCanonicalReadmeMediaUrl(value);
}

function hasExactKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function isReadmeMediaImage(value: unknown): value is ReadmeMediaImage {
  return hasExactKeys(value, MEDIA_IMAGE_KEYS)
    && typeof value.alt === 'string' && value.alt.length <= MAX_README_MEDIA_ALT_LENGTH
    && isSafeMediaUrl(value.url);
}

export function isCurrentReadmeMediaManifest(value: unknown, contentVersion: number, contentHash: string): value is ReadmeMediaManifest {
  try {
    if (!hasExactKeys(value, MEDIA_MANIFEST_KEYS)) return false;
    const manifest = value as Partial<ReadmeMediaManifest>;
    if (manifest.schema_version !== README_MEDIA_SCHEMA_VERSION || manifest.representation !== 'deferred'
      || manifest.content_version !== contentVersion || manifest.content_hash !== contentHash
      || typeof manifest.content_hash !== 'string' || manifest.content_hash.length > MAX_README_MEDIA_HASH_LENGTH
      || typeof manifest.readme_available !== 'boolean'
      || !Array.isArray(manifest.images) || manifest.images.length > MAX_README_MEDIA_ITEMS
      || !manifest.images.every(isReadmeMediaImage)
      || !Array.isArray(manifest.videos) || manifest.videos.length > MAX_README_MEDIA_ITEMS
      || !manifest.videos.every(isSafeMediaUrl)
      || !(manifest.poster === null || isReadmeMediaImage(manifest.poster))) return false;
    const serialized = JSON.stringify(value);
    return typeof serialized === 'string'
      && Buffer.byteLength(serialized, 'utf8') <= MAX_README_MEDIA_MANIFEST_BYTES;
  } catch { return false; }
}
