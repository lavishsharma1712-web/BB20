/**
 * Video embed parsing.
 *
 * An admin pastes a normal watch/share link. This module keeps only the provider
 * and the video key, then builds the embed URL itself, so the stored value can
 * never contain arbitrary HTML, scripts or a third-party origin we did not pick.
 */

export const VIDEO_PROVIDERS = ['youtube', 'dailymotion', 'vimeo'];

const YOUTUBE_KEY = /^[A-Za-z0-9_-]{11}$/;
const DAILYMOTION_KEY = /^[A-Za-z0-9]{5,12}$/;
const VIMEO_KEY = /^\d{6,12}$/;

function hostOf(url) {
  return url.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
}

function youtube(key) {
  return {
    provider: 'youtube',
    videoKey: key,
    embedUrl: `https://www.youtube-nocookie.com/embed/${key}`,
    thumbnailUrl: `https://i.ytimg.com/vi/${key}/hqdefault.jpg`,
  };
}

function dailymotion(key) {
  return {
    provider: 'dailymotion',
    videoKey: key,
    embedUrl: `https://www.dailymotion.com/embed/video/${key}`,
    thumbnailUrl: `https://www.dailymotion.com/thumbnail/video/${key}`,
  };
}

function vimeo(key) {
  return {
    provider: 'vimeo',
    videoKey: key,
    embedUrl: `https://player.vimeo.com/video/${key}`,
    thumbnailUrl: null,
  };
}

/**
 * @param {unknown} raw link pasted by an admin
 * @returns {{provider:string,videoKey:string,embedUrl:string,thumbnailUrl:string|null}|{error:string}}
 */
export function parseEmbed(raw) {
  const input = String(raw ?? '').trim();
  if (!input) return { error: 'Paste a YouTube, Dailymotion or Vimeo link.' };
  if (input.length > 500) return { error: 'That link is too long.' };

  let url;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return { error: 'That does not look like a valid link.' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { error: 'Only http(s) links are supported.' };
  }

  const host = hostOf(url);
  const parts = url.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be' && YOUTUBE_KEY.test(parts[0] || '')) return youtube(parts[0]);

  if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtube-nocookie.com') {
    const fromQuery = url.searchParams.get('v') || '';
    if (YOUTUBE_KEY.test(fromQuery)) return youtube(fromQuery);
    if (['embed', 'live', 'shorts', 'v'].includes(parts[0]) && YOUTUBE_KEY.test(parts[1] || '')) {
      return youtube(parts[1]);
    }
  }

  if (host === 'dai.ly' && DAILYMOTION_KEY.test(parts[0] || '')) return dailymotion(parts[0]);

  if (host === 'dailymotion.com' || host.endsWith('.dailymotion.com')) {
    const marker = parts.indexOf('video');
    const key = marker >= 0 ? parts[marker + 1] : parts.find((part) => DAILYMOTION_KEY.test(part));
    if (key && DAILYMOTION_KEY.test(key)) return dailymotion(key);
  }

  if (host === 'vimeo.com' || host.endsWith('.vimeo.com')) {
    const key = parts.find((part) => VIMEO_KEY.test(part));
    if (key) return vimeo(key);
  }

  return { error: 'Supported links: YouTube, Dailymotion and Vimeo (normal, share or live links).' };
}
