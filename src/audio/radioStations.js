// Verified HTTPS FM/online radio stations (all HTTP 200 with Access-Control-Allow-Origin: *,
// supporting native Pioneer 5-band EQ, cabin acoustics & trunk subwoofer with zero tab capture)
// plus universal URL parser for SoundCloud, Spotify, Yandex Music, and direct audio streams.

export const PRESET_STATIONS = Object.freeze([
  {
    id: "fm-jazz",
    freq: "89.1",
    name: "Radio JAZZ",
    genre: "Ночной джаз",
    url: "https://nashe1.hostingradio.ru/jazz-128.mp3",
    accent: "#f6cb95"
  },
  {
    id: "fm-phonk",
    freq: "91.4",
    name: "Record Phonk",
    genre: "Фонк / Дрифт",
    url: "https://radiorecord.hostingradio.ru/phonk96.aacp",
    accent: "#ff6b57"
  },
  {
    id: "fm-synth",
    freq: "93.8",
    name: "Record Synthwave",
    genre: "Синтвейв 80-х",
    url: "https://radiorecord.hostingradio.ru/synth96.aacp",
    accent: "#e879f9"
  },
  {
    id: "fm-rock",
    freq: "95.2",
    name: "Rock FM",
    genre: "Классик-рок",
    url: "https://nashe1.hostingradio.ru/rock-128.mp3",
    accent: "#fb923c"
  },
  {
    id: "fm-lofi",
    freq: "97.6",
    name: "Record Lo-Fi",
    genre: "Lo-Fi / Ночь",
    url: "https://radiorecord.hostingradio.ru/lofi96.aacp",
    accent: "#60a5fa"
  },
  {
    id: "fm-ambient",
    freq: "99.4",
    name: "Record Ambient",
    genre: "Зимний эмбиент",
    url: "https://radiorecord.hostingradio.ru/ambient96.aacp",
    accent: "#72d6ff"
  },
  {
    id: "fm-nashe",
    freq: "101.7",
    name: "Наше Радио",
    genre: "Русский рок",
    url: "https://nashe1.hostingradio.ru/nashe-128.mp3",
    accent: "#f87171"
  },
  {
    id: "fm-sd90",
    freq: "103.5",
    name: "Супердискотека 90-х",
    genre: "Хиты 90-х",
    url: "https://radiorecord.hostingradio.ru/sd9096.aacp",
    accent: "#facc15"
  },
  {
    id: "fm-deep",
    freq: "105.1",
    name: "Record Deep",
    genre: "Deep House",
    url: "https://radiorecord.hostingradio.ru/deep96.aacp",
    accent: "#38bdf8"
  },
  {
    id: "fm-ultra",
    freq: "107.4",
    name: "Radio ULTRA",
    genre: "Альтернатива",
    url: "https://nashe1.hostingradio.ru/ultra-128.mp3",
    accent: "#a3e635"
  }
]);

/**
 * Parse a user-supplied URL into a normalized Pioneer media source descriptor.
 * Supports SoundCloud (tracks, playlists /sets/, shortlinks), Spotify (track/playlist/album/episode & URIs),
 * Yandex Music (track/album/playlist), and direct HTTPS audio streams.
 *
 * @param {string} raw
 * @returns {{ kind: "soundcloud"|"spotify"|"yandex"|"radio", url: string, embedUrl: string, spotifyUri?: string, name: string, isPlaylist: boolean, height: number } | null}
 */
export function parseMediaUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;

  // 1. Spotify URI syntax: spotify:track:ID / spotify:playlist:ID / spotify:album:ID / spotify:episode:ID
  const spUri = s.match(/^spotify:(track|playlist|album|episode):([A-Za-z0-9]+)$/i);
  if (spUri) {
    const type = spUri[1].toLowerCase();
    const id = spUri[2];
    const isPlaylist = type === "playlist" || type === "album";
    return {
      kind: "spotify",
      url: `https://open.spotify.com/${type}/${id}`,
      embedUrl: `https://open.spotify.com/embed/${type}/${id}?utm_source=generator&theme=0`,
      spotifyUri: `spotify:${type}:${id}`,
      name: `Spotify · ${isPlaylist ? (type === "album" ? "Альбом" : "Плейлист") : "Трек"}`,
      isPlaylist,
      height: isPlaylist ? 210 : 152
    };
  }

  let u;
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : "https://" + s);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase();
  const path = u.pathname || "/";

  // 2. SoundCloud (tracks, playlists /sets/, shortlinks, api URLs)
  if (/(^|\.)soundcloud\.com$/i.test(host) && path !== "/") {
    const normOrigin = host === "m.soundcloud.com" ? "https://soundcloud.com" : u.origin;
    const tok = u.searchParams.get("secret_token");
    const cleanUrl = normOrigin + path + (tok ? "?secret_token=" + encodeURIComponent(tok) : "");
    const isPlaylist = /\/sets\//i.test(path) || /\/playlists\//i.test(path);
    const tail = decodeURIComponent(path.split("/").filter(Boolean).slice(-2).join(" — ")).replace(/[-_]+/g, " ");
    return {
      kind: "soundcloud",
      url: cleanUrl,
      embedUrl: /^https:\/\/api\.soundcloud\.com\//i.test(cleanUrl) ? cleanUrl : cleanUrl,
      name: tail || "SoundCloud",
      isPlaylist,
      height: isPlaylist ? 152 : 108
    };
  }

  // 3. Spotify Web URLs (handles optional /intl-xx/ prefix)
  if (/(^|\.)open\.spotify\.com$/i.test(host)) {
    const m = path.match(/^\/(?:intl-[a-z-]+\/)?(track|playlist|album|episode)\/([A-Za-z0-9]+)/i);
    if (!m) return null;
    const type = m[1].toLowerCase();
    const id = m[2];
    const isPlaylist = type === "playlist" || type === "album";
    return {
      kind: "spotify",
      url: `https://open.spotify.com/${type}/${id}`,
      embedUrl: `https://open.spotify.com/embed/${type}/${id}?utm_source=generator&theme=0`,
      spotifyUri: `spotify:${type}:${id}`,
      name: `Spotify · ${type === "playlist" ? "Плейлист" : type === "album" ? "Альбом" : type === "episode" ? "Подкаст" : "Трек"}`,
      isPlaylist,
      height: isPlaylist ? 210 : 152
    };
  }

  // 4. Yandex Music (.ru / .com / .by / .kz)
  if (/(^|\.)music\.yandex\.(ru|com|by|kz)$/i.test(host)) {
    const trackM = path.match(/\/album\/(\d+)\/track\/(\d+)/i);
    if (trackM) {
      return {
        kind: "yandex",
        url: u.href,
        embedUrl: `https://music.yandex.ru/iframe/track/${trackM[2]}/${trackM[1]}`,
        name: `Яндекс Музыка · Трек #${trackM[2]}`,
        isPlaylist: false,
        height: 152
      };
    }
    const albumM = path.match(/\/album\/(\d+)/i);
    if (albumM) {
      return {
        kind: "yandex",
        url: u.href,
        embedUrl: `https://music.yandex.ru/iframe/album/${albumM[1]}`,
        name: `Яндекс Музыка · Альбом #${albumM[1]}`,
        isPlaylist: true,
        height: 220
      };
    }
    const plM = path.match(/\/users\/([^/]+)\/playlists\/(\d+)/i);
    if (plM) {
      const user = encodeURIComponent(plM[1]);
      return {
        kind: "yandex",
        url: u.href,
        embedUrl: `https://music.yandex.ru/iframe/playlist/${user}/${plM[2]}`,
        name: `Яндекс Музыка · Плейлист #${plM[2]}`,
        isPlaylist: true,
        height: 220
      };
    }
    return null;
  }

  // 5. Direct HTTPS/HTTP audio stream or custom radio URL
  const looksStream =
    /\.(mp3|aac|aacp|ogg|opus|m4a|flac|wav)(\?|$)/i.test(path + u.search) ||
    /(radio|stream|icecast|shoutcast|hostingradio)/i.test(host + path);
  if (looksStream) {
    const label = decodeURIComponent(path.split("/").filter(Boolean).pop() || host).replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
    return {
      kind: "radio",
      url: u.href,
      embedUrl: "",
      name: label ? `${label} · ${host}` : host,
      isPlaylist: false,
      height: 0
    };
  }

  return null;
}
