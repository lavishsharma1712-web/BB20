/**
 * Video link parsing for the VIDEOS / 24x7 room.
 *
 * An admin pastes a normal watch/share link (or a direct video file URL). This
 * module keeps only the provider and the video key, then builds the player URL
 * itself, so a stored row can never contain arbitrary HTML, scripts or a
 * third-party origin we did not pick.
 *
 * Providers whose players work inside an iframe get an embed URL; direct media
 * files get `provider: 'file'` and are played by the browser's own <video>
 * element on our page.
 */
import { createHash } from 'node:crypto';

export const VIDEO_PROVIDERS = [
  'youtube',
  'dailymotion',
  'vimeo',
  'facebook',
  'instagram',
  'x',
  'twitch',
  'streamable',
  'file',
];

/** Providers whose player is an iframe (everything except direct media files). */
export const EMBED_PROVIDERS = VIDEO_PROVIDERS.filter((p) => p !== 'file');

const YOUTUBE_KEY = /^[A-Za-z0-9_-]{11}$/;
const DAILYMOTION_KEY = /^[A-Za-z0-9]{5,12}$/;
const VIMEO_KEY = /^\d{6,12}$/;
const INSTAGRAM_CODE = /^[A-Za-z0-9_-]{5,20}$/;
const TWITTER_ID = /^\d{5,25}$/;
const TWITCH_VIDEO = /^\d{5,15}$/;
const TWITCH_CHANNEL = /^[A-Za-z0-9_]{3,25}$/;
const STREAMABLE_KEY = /^[A-Za-z0-9]{4,20}$/;
const FILE_PATH = /\.(mp4|webm|ogv|ogg|m4v|mov|m3u8)$/i;

function hostOf(url) {
  return url.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
}

function youtube(key) {
  return {
    provider: 'youtube',
    videoKey: key,
    // youtube.com/embed is the only form that plays in a frame; the watch page never does.
    embedUrl: `https://www.youtube.com/embed/${key}?playsinline=1&rel=0`,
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

function facebook(canonical) {
  return {
    provider: 'facebook',
    videoKey: createHash('sha256').update(canonical).digest('hex').slice(0, 16),
    embedUrl: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(canonical)}&show_text=false&width=734`,
    thumbnailUrl: null,
  };
}

function instagram(kind, code) {
  return {
    provider: 'instagram',
    videoKey: code,
    embedUrl: `https://www.instagram.com/${kind}/${code}/embed/`,
    thumbnailUrl: null,
  };
}

function xPost(id) {
  return {
    provider: 'x',
    videoKey: id,
    embedUrl: `https://platform.twitter.com/embed/Tweet.html?id=${id}&dnt=true`,
    thumbnailUrl: null,
  };
}

// Twitch requires a `parent` parameter that matches the page hosting the frame,
// so the real host name is filled in by the browser at render time.
function twitch(param, value) {
  return {
    provider: 'twitch',
    videoKey: `${param}-${value}`,
    embedUrl: `https://player.twitch.tv/?${param}=${value}&parent=__HOST__`,
    thumbnailUrl: null,
  };
}

function streamable(key) {
  return {
    provider: 'streamable',
    videoKey: key,
    embedUrl: `https://streamable.com/e/${key}`,
    thumbnailUrl: null,
  };
}

function file(url) {
  return {
    provider: 'file',
    videoKey: createHash('sha256').update(url).digest('hex').slice(0, 16),
    embedUrl: url,
    thumbnailUrl: null,
  };
}

/**
 * @param {unknown} raw link pasted by an admin
 * @returns {{provider:string,videoKey:string,embedUrl:string,thumbnailUrl:string|null}|{error:string}}
 */
export function parseEmbed(raw) {
  const input = String(raw ?? '').trim();
  if (!input) return { error: 'Paste a video link.' };
  if (input.length > 1000) return { error: 'That link is too long.' };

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

  /* ------------------------------- YouTube -------------------------------- */
  if (host === 'youtu.be' && YOUTUBE_KEY.test(parts[0] || '')) return youtube(parts[0]);

  if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtube-nocookie.com') {
    const fromQuery = url.searchParams.get('v') || '';
    if (YOUTUBE_KEY.test(fromQuery)) return youtube(fromQuery);
    if (['embed', 'live', 'shorts', 'v'].includes(parts[0]) && YOUTUBE_KEY.test(parts[1] || '')) {
      return youtube(parts[1]);
    }
  }

  /* ----------------------------- Dailymotion ------------------------------ */
  if (host === 'dai.ly' && DAILYMOTION_KEY.test(parts[0] || '')) return dailymotion(parts[0]);

  if (host === 'dailymotion.com' || host.endsWith('.dailymotion.com')) {
    const marker = parts.indexOf('video');
    const key = marker >= 0 ? parts[marker + 1] : parts.find((part) => DAILYMOTION_KEY.test(part));
    if (key && DAILYMOTION_KEY.test(key)) return dailymotion(key);
  }

  /* -------------------------------- Vimeo --------------------------------- */
  if (host === 'vimeo.com' || host.endsWith('.vimeo.com')) {
    const key = parts.find((part) => VIMEO_KEY.test(part));
    if (key) return vimeo(key);
  }

  /* ------------------------------- Facebook ------------------------------- */
  if (host === 'facebook.com' || host.endsWith('.facebook.com') || host === 'fb.watch' || host === 'fb.me') {
    const isVideoPath = parts.includes('videos') || parts.includes('video.php') || host === 'fb.watch';
    if (isVideoPath) {
      const canonical = `https://www.facebook.com${url.pathname}${url.search}`;
      return facebook(canonical);
    }
  }

  /* ------------------------------- Instagram ------------------------------ */
  if (host === 'instagram.com' || host.endsWith('.instagram.com')) {
    const kindIndex = parts.findIndex((part) => ['p', 'reel', 'reels', 'tv'].includes(part));
    const code = kindIndex >= 0 ? parts[kindIndex + 1] : '';
    if (code && INSTAGRAM_CODE.test(code)) {
      const kind = parts[kindIndex] === 'reels' ? 'reel' : parts[kindIndex];
      return instagram(kind, code);
    }
  }

  /* ------------------------------ X / Twitter ----------------------------- */
  if (host === 'twitter.com' || host.endsWith('.twitter.com') || host === 'x.com' || host.endsWith('.x.com')) {
    const statusIndex = parts.findIndex((part) => part === 'status' || part === 'statuses');
    const id = statusIndex >= 0 ? parts[statusIndex + 1] : '';
    if (id && TWITTER_ID.test(id)) return xPost(id);
  }

  /* --------------------------------- Twitch ------------------------------- */
  if (host === 'twitch.tv' || host.endsWith('.twitch.tv')) {
    const videosIndex = parts.findIndex((part) => part === 'videos' || part === 'video');
    const videoId = videosIndex >= 0 ? parts[videosIndex + 1] : '';
    if (videoId && TWITCH_VIDEO.test(videoId)) return twitch('video', `v${videoId}`);
    if (parts[0] && TWITCH_CHANNEL.test(parts[0]) && !['directory', 'videos', 'search'].includes(parts[0])) {
      return twitch('channel', parts[0]);
    }
    if (host.startsWith('clips.')) {
      const slug = parts[0] || '';
      if (STREAMABLE_KEY.test(slug)) {
        return {
          provider: 'twitch',
          videoKey: `clip-${slug}`,
          embedUrl: `https://clips.twitch.tv/embed?clip=${slug}&parent=__HOST__`,
          thumbnailUrl: null,
        };
      }
    }
  }

  if (host === 'clips.twitch.tv') {
    const slug = parts[0] || '';
    if (STREAMABLE_KEY.test(slug)) {
      return {
        provider: 'twitch',
        videoKey: `clip-${slug}`,
        embedUrl: `https://clips.twitch.tv/embed?clip=${slug}&parent=__HOST__`,
        thumbnailUrl: null,
      };
    }
  }

  /* ------------------------------- Streamable ----------------------------- */
  if (host === 'streamable.com' || host.endsWith('.streamable.com')) {
    const key = parts[0] === 'e' ? parts[1] : parts[0];
    if (key && STREAMABLE_KEY.test(key)) return streamable(key);
  }

  /* --------------------------- Direct video file -------------------------- */
  // A plain .mp4/.webm/... URL is played by our own <video> element, so it works
  // even for hosts that refuse to be framed.
  if (FILE_PATH.test(url.pathname)) {
    return file(url.toString());
  }

  return {
    error:
      'Yeh link in-page play nahi ho sakta. Supported: YouTube, Dailymotion, Vimeo, Facebook, Instagram, X, Twitch, Streamable — ya kisi bhi host ka direct video file link (.mp4 / .webm / .m3u8).',
  };
}
