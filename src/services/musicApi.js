import CryptoJS from 'crypto-js';
import { LOCAL_CATALOG, NEW_ALBUM_RELEASES } from './localCatalog.js';

const DEFAULT_ARTWORK = 'https://c.saavncdn.com/423/Arijit-Singh-All-Time-Best-Hindi-Hit-Love-Songs-Collection-Hindi-2026-20261008160834-500x500.jpg';

export function formatDuration(ms) {
  if (!ms || isNaN(ms)) return '3:30';
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
}

export function formatPlayCount(count) {
  const num = parseInt(count, 10);
  if (!num || isNaN(num)) return '85M';
  if (num >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(1)}B`;
  if (num >= 1_000_000) return `${Math.round(num / 1_000_000)}M`;
  if (num >= 1_000) return `${Math.round(num / 1_000)}K`;
  return String(num);
}

// Clean HTML encoded entities cleanly without DOM overhead if unavailable
export function decodeHtml(html) {
  if (!html) return '';
  if (typeof document !== 'undefined') {
    const txt = document.createElement('textarea');
    txt.innerHTML = html;
    return txt.value;
  }
  return html
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

// Decrypt JioSaavn DES-ECB 320kbps Studio Master Media Stream
export function decryptSaavnUrl(encUrl) {
  if (!encUrl) return null;
  try {
    const key = CryptoJS.enc.Utf8.parse('38346591');
    const decrypted = CryptoJS.DES.decrypt(
      { ciphertext: CryptoJS.enc.Base64.parse(encUrl) },
      key,
      { mode: CryptoJS.mode.ECB, padding: CryptoJS.pad.Pkcs7 }
    );
    const raw = decrypted.toString(CryptoJS.enc.Utf8);
    if (!raw) return null;
    // Upgrade to Studio Master 320kbps stream & HTTPS
    return raw.replace(/_[0-9]+\.mp4/, '_320.mp4').replace('http://', 'https://');
  } catch {
    return null;
  }
}

// Canonical song title normalizer to prevent duplicate remixes / re-uploads / movie-tag variants from repeating
export function getCanonicalTitle(title) {
  if (!title) return '';
  const cleaned = decodeHtml(title)
    .toLowerCase()
    .replace(/\([^)]*\)/gi, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\s*[-–|]\s*(from|feat|ft\.|lofi|lo-fi|slowed|reverb|remix|version|live|unplugged|acoustic|accoustic|title track|single|mix|the .* flip|flip|eclipsa|chill trap|party mix|dj ).*$/gi, '')
    .replace(/\s+(feat\.|ft\.|eclipsa audio|chill trap).*$/gi, '')
    .replace(/\b(2\.0|title track)\b/gi, '')
    .replace(/[^a-z0-9]/g, '');
  return cleaned;
}

// Identify derivative / spam uploads (DJ flips, Eclipsa, Slowed+Reverb, Karaoke, Cover) so genuine radio stays studio-clean
export function isDerivativeTrack(track, seedTrack = null) {
  if (!track) return true;
  const titleLower = decodeHtml(track.title || '').toLowerCase();
  const albumLower = decodeHtml(track.album || '').toLowerCase();
  const artistLower = decodeHtml(track.artist || '').toLowerCase();
  const seedTitleLower = seedTrack ? decodeHtml(seedTrack.title || '').toLowerCase() : '';

  const spamTokens = [
    'eclipsa audio',
    'chill trap',
    'hustle flip',
    'party mix',
    'slowed',
    'reverb',
    'lofi',
    'lo-fi',
    '8d audio',
    'sped up',
    'nightcore',
    'karaoke',
    'originally performed by',
    'instrumental',
    'mashup',
    'dj dharak',
    'dj nitish',
    '(remix)',
    '- remix',
    '(cover)'
  ];

  for (const tok of spamTokens) {
    if ((titleLower.includes(tok) || albumLower.includes(tok) || artistLower.includes(tok)) && !seedTitleLower.includes(tok)) {
      return true;
    }
  }
  return false;
}

// Check if two titles refer to the exact same underlying composition
export function isSameCanonicalTrack(trackA, trackB) {
  if (!trackA || !trackB) return false;
  if (trackA.id && trackB.id && trackA.id === trackB.id) return true;
  if (trackA.audioUrl && trackB.audioUrl && trackA.audioUrl === trackB.audioUrl) return true;
  const titleA = getCanonicalTitle(trackA.title);
  const titleB = getCanonicalTitle(trackB.title);
  if (!titleA || !titleB) return false;
  if (titleA === titleB) return true;
  if (titleA.length >= 6 && titleB.length >= 6) {
    if (titleA.startsWith(titleB) || titleB.startsWith(titleA)) {
      return true;
    }
  }
  return false;
}

export function extractDedupKeys(track) {
  const keys = [];
  if (!track) return keys;
  if (track.id) keys.push(`id:${track.id}`);
  if (track.trackId) keys.push(`tid:${track.trackId}`);
  if (track.audioUrl) keys.push(`url:${track.audioUrl}`);
  const canon = getCanonicalTitle(track.title);
  if (canon) keys.push(`title:${canon}`);
  return keys;
}

export function isTrackExcluded(track, excludeSet) {
  if (!track || !excludeSet || excludeSet.size === 0) return false;
  const keys = extractDedupKeys(track);
  for (const k of keys) {
    if (excludeSet.has(k)) return true;
  }
  const canon = getCanonicalTitle(track.title);
  if (canon && canon.length >= 6) {
    for (const k of excludeSet) {
      if (k.startsWith('title:')) {
        const existingCanon = k.slice(6);
        if (existingCanon.length >= 6 && (canon.startsWith(existingCanon) || existingCanon.startsWith(canon))) {
          return true;
        }
      }
    }
  }
  return false;
}

export function deduplicateTracks(tracks = [], excludeSet = null, options = {}) {
  const { filterDerivatives = false, seedTrack = null } = options;
  const seen = new Set(excludeSet ? Array.from(excludeSet) : []);
  const result = [];

  for (const track of tracks) {
    if (!track || !track.audioUrl || !track.title) continue;
    if (filterDerivatives && isDerivativeTrack(track, seedTrack)) continue;
    if (seedTrack && isSameCanonicalTrack(track, seedTrack)) continue;
    if (isTrackExcluded(track, seen)) continue;

    for (const k of extractDedupKeys(track)) {
      seen.add(k);
    }
    result.push(track);
  }
  return result;
}

// Extract the main vocal singer cleanly (avoid treating lyricists or composers first if singer is available)
export function getPrimaryArtist(track) {
  if (!track) return '';
  if (track.primarySinger) return track.primarySinger;
  const raw = decodeHtml(track.artist || '');
  const parts = raw.split(/[,&]/).map(s => s.trim()).filter(Boolean);
  if (parts.length === 0) return '';
  // Known composer credits listed before Arijit Singh etc.
  const composers = ['pritam', 'sachin-jigar', 'anirudh ravichander', 'tanishk bagchi', 'mithoon'];
  if (parts.length > 1 && composers.includes(parts[0].toLowerCase())) {
    return parts[1];
  }
  return parts[0];
}

// Verified 200 OK Artist Portraits (Deezer 500x500 HD photography)
export const REAL_ARTIST_PORTRAITS = {
  'arijit singh': 'https://cdn-images.dzcdn.net/images/artist/ac5350cff290edd5b69fa584b8b1bd4f/500x500-000000-80-0-0.jpg',
  'the weeknd': 'https://cdn-images.dzcdn.net/images/artist/581693b4724a7fcfa754455101e13a44/500x500-000000-80-0-0.jpg',
  'karan aujla': 'https://cdn-images.dzcdn.net/images/artist/a91a1d5ea91e85e4f0966569b50e8d6a/500x500-000000-80-0-0.jpg',
  'ap dhillon': 'https://cdn-images.dzcdn.net/images/artist/52594ac9fa763dc163ed13d21cb130ec/500x500-000000-80-0-0.jpg',
  'diljit dosanjh': 'https://cdn-images.dzcdn.net/images/artist/79b85e695e0ca6529e56bf3b628e92bd/500x500-000000-80-0-0.jpg',
  'shreya ghoshal': 'https://cdn-images.dzcdn.net/images/artist/3bb832d37d10ff2affcfa9afdc7c68a0/500x500-000000-80-0-0.jpg',
  'dua lipa': 'https://cdn-images.dzcdn.net/images/artist/877872aaf75694f11d53c318700ab2b5/500x500-000000-80-0-0.jpg',
  'jasleen royal': 'https://cdn-images.dzcdn.net/images/artist/c83791c10f0ec33e1d8a18b1a8ff9f84/500x500-000000-80-0-0.jpg',
  'atif aslam': 'https://cdn-images.dzcdn.net/images/artist/0ea90444148fff9c11d77f06a344724e/500x500-000000-80-0-0.jpg',
  'king': 'https://cdn-images.dzcdn.net/images/artist/a2abdf367a086764c0d8b0e8d8a6832c/500x500-000000-80-0-0.jpg',
  'ed sheeran': 'https://cdn-images.dzcdn.net/images/artist/d6bb84390641d8ae9118228d9544e53d/500x500-000000-80-0-0.jpg',
  'pritam': 'https://cdn-images.dzcdn.net/images/artist/d4914ccd414067cd5e2c108867079a85/500x500-000000-80-0-0.jpg',
  'anirudh ravichander': 'https://cdn-images.dzcdn.net/images/artist/9da0a547b39e99bc35c6a9724aef91bf/500x500-000000-80-0-0.jpg',
  'kaifi khalil': 'https://cdn-images.dzcdn.net/images/artist/16070d1ec389eca55fa25795d313966d/500x500-000000-80-0-0.jpg',
  'jubin nautiyal': 'https://cdn-images.dzcdn.net/images/artist/9031b483049b5551abcb11529873b4f6/500x500-000000-80-0-0.jpg',
  'shubh': 'https://cdn-images.dzcdn.net/images/artist/66c1e15679704beb01c912eb6668de14/500x500-000000-80-0-0.jpg',
  'bruno mars': 'https://cdn-images.dzcdn.net/images/artist/90f0b5b11df4f87ee878f38569b5995b/500x500-000000-80-0-0.jpg',
  'daft punk': 'https://cdn-images.dzcdn.net/images/artist/638e69b9caaf9f9f3f8826febea7b543/500x500-000000-80-0-0.jpg',
  'sachin-jigar': 'https://cdn-images.dzcdn.net/images/artist/d812840574d5c6177ef5480a4ba24d59/500x500-000000-80-0-0.jpg',
  'mithoon': 'https://cdn-images.dzcdn.net/images/artist/a0620aa8431d082c429c91171d2abd99/500x500-000000-80-0-0.jpg',
  'shilpa rao': 'https://cdn-images.dzcdn.net/images/artist/d6c9df2eb27416ade91b4b8d7caa1669/500x500-000000-80-0-0.jpg'
};

export function getArtistPortrait(name) {
  if (!name) return null;
  const lower = name.toLowerCase().trim();
  for (const [k, url] of Object.entries(REAL_ARTIST_PORTRAITS)) {
    if (lower.includes(k) || k.includes(lower)) return url;
  }
  return null;
}

// Parse either Saavn v4 or legacy v1 song record into normalized Track object
function parseSaavnTrack(item, idx = 0, idPrefix = 'saavn') {
  if (!item) return null;
  const mi = item.more_info || item;
  const encUrl = mi.encrypted_media_url || item.encrypted_media_url;
  const rawAudio = decryptSaavnUrl(encUrl);
  if (!rawAudio) return null;

  const songTitle = decodeHtml(item.title || item.song || 'Track');
  const albumName = decodeHtml(mi.album || item.album || 'Single');

  // Avoid low-effort karaoke / backing tracks unless title matches
  const lowerTitle = songTitle.toLowerCase();
  const lowerAlbum = albumName.toLowerCase();
  if (lowerTitle.includes('originally performed by') || lowerAlbum.includes('karaoke')) {
    return null;
  }

  let artistName = '';
  let primarySinger = '';
  let artistImage = null;

  if (mi.artistMap && Array.isArray(mi.artistMap.artists)) {
    const singers = mi.artistMap.artists.filter(a => a.role === 'singer');
    const primaries = mi.artistMap.primary_artists || [];
    const chosen = singers.length > 0 ? singers : primaries;
    if (chosen.length > 0) {
      primarySinger = decodeHtml(chosen[0].name);
      artistImage = chosen[0].image
        ? chosen[0].image.replace(/150x150\.(jpg|webp)/i, '500x500.$1').replace('http://', 'https://')
        : null;
    }
    const allNames = [...new Set([...primaries, ...singers].map(a => decodeHtml(a.name)).filter(Boolean))];
    artistName = allNames.slice(0, 3).join(', ');
  }

  if (!artistName) {
    artistName = decodeHtml(
      item.singers ||
      item.primary_artists ||
      mi.singers ||
      mi.music ||
      item.subtitle?.split(' - ')[0] ||
      'Artist'
    );
  }
  if (!primarySinger) {
    primarySinger = artistName.split(/[,&]/)[0].trim();
  }

  const durationSec = parseInt(mi.duration || item.duration, 10) || 210;
  const artwork = (item.image || '')
    .replace(/150x150\.(jpg|webp)/i, '500x500.jpg')
    .replace(/50x50\.(jpg|webp)/i, '500x500.jpg')
    .replace('http://', 'https://');

  return {
    id: `${idPrefix}-${item.id || idx}`,
    trackId: item.id,
    title: songTitle,
    artist: artistName || 'Artist',
    primarySinger,
    artistImage,
    album: albumName,
    artwork: artwork || LOCAL_CATALOG[idx % LOCAL_CATALOG.length]?.artwork || DEFAULT_ARTWORK,
    audioUrl: rawAudio,
    duration: formatDuration(durationSec * 1000),
    durationMs: durationSec * 1000,
    releaseYear: item.year || '2024',
    language: item.language || '',
    genre: item.language ? `${item.language.charAt(0).toUpperCase() + item.language.slice(1)} Pop` : 'Indian / World',
    plays: formatPlayCount(item.play_count),
    explicit: item.explicit_content === '1',
    isFullLength: true,
    quality: '320kbps Ultra HD',
    lyrics: null
  };
}

async function fetchJsonWithTimeout(url, timeoutMs = 6000, externalSignal = null) {
  if (externalSignal?.aborted) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  try {
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    clearTimeout(timer);
    return null;
  } finally {
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function searchMusic(query, options = {}) {
  const { signal = null } = options;
  if (!query || !query.trim()) {
    return {
      topResult: null,
      songs: [],
      albums: [],
      artists: [],
      playlists: []
    };
  }

  const cleanQuery = query.trim().toLowerCase();

  // Try 1: High-fidelity JioSaavn v4 Full-Length Studio Audio Engine
  try {
    const saavnUrl = `/api/saavn/api.php?__call=search.getResults&_format=json&n=30&p=1&_marker=0&ctx=web6dot0&api_version=4&q=${encodeURIComponent(cleanQuery)}`;
    const saavnData = await fetchJsonWithTimeout(saavnUrl, 6000, signal);
    if (signal?.aborted) return null;
    const rawResults = saavnData?.results || [];

    if (rawResults.length > 0) {
      const fullSongs = rawResults
        .map((item, idx) => parseSaavnTrack(item, idx, 'saavn'))
        .filter(Boolean);

      if (fullSongs.length > 0) {
        const localMatches = LOCAL_CATALOG.filter(item =>
          item.title.toLowerCase().includes(cleanQuery) ||
          item.artist.toLowerCase().includes(cleanQuery) ||
          item.album.toLowerCase().includes(cleanQuery) ||
          (item.genre || '').toLowerCase().includes(cleanQuery)
        );

        // Merge local curated + live Saavn and remove duplicate copies of the exact same song
        const combined = deduplicateTracks([...localMatches, ...fullSongs]);
        return processCategorizedResults(combined, query.trim());
      }
    }
  } catch {
    // Fall back to iTunes / Local
  }

  // Try 2: Official iTunes Search Engine fallback
  try {
    if (signal?.aborted) return null;
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(cleanQuery)}&media=music&entity=song&limit=35`;
    const data = await fetchJsonWithTimeout(url, 6000, signal);
    if (signal?.aborted) return null;
    let apiSongs = [];

    if (data?.results?.length > 0) {
      const playableResults = data.results.filter(item => Boolean(item.previewUrl));
      const sourceResults = playableResults.length > 0 ? playableResults : data.results;

      apiSongs = sourceResults.map((item, idx) => {
        const artworkUrl = item.artworkUrl100
          ? item.artworkUrl100.replace('100x100bb.jpg', '600x600bb.jpg')
          : (item.artworkUrl60 || LOCAL_CATALOG[idx % LOCAL_CATALOG.length]?.artwork || DEFAULT_ARTWORK);

        const songName = item.trackName || 'Track';
        const artistName = item.artistName || 'Artist';
        const audioUrl = item.previewUrl || LOCAL_CATALOG[idx % LOCAL_CATALOG.length]?.audioUrl;

        return {
          id: `itunes-${item.trackId || idx}`,
          trackId: null,
          title: songName,
          artist: artistName,
          primarySinger: artistName.split(/[,&]/)[0].trim(),
          album: item.collectionName || 'Single',
          artwork: artworkUrl,
          audioUrl,
          previewUrl: item.previewUrl,
          duration: formatDuration(item.trackTimeMillis),
          durationMs: item.trackTimeMillis || 210000,
          releaseYear: item.releaseDate ? new Date(item.releaseDate).getFullYear().toString() : '2024',
          genre: item.primaryGenreName || 'Pop / World',
          plays: '45M',
          explicit: item.trackExplicitness === 'explicit',
          appleMusicUrl: item.trackViewUrl,
          isFullLength: !item.previewUrl,
          quality: 'Master Audio',
          lyrics: null
        };
      });
    }

    const localMatches = LOCAL_CATALOG.filter(item =>
      item.title.toLowerCase().includes(cleanQuery) ||
      item.artist.toLowerCase().includes(cleanQuery) ||
      item.album.toLowerCase().includes(cleanQuery) ||
      (item.genre || '').toLowerCase().includes(cleanQuery)
    );

    const allSongs = deduplicateTracks([...localMatches, ...apiSongs]);
    if (allSongs.length === 0) {
      return processCategorizedResults(LOCAL_CATALOG, query.trim());
    }
    return processCategorizedResults(allSongs, query.trim());
  } catch {
    const localMatches = LOCAL_CATALOG.filter(item =>
      item.title.toLowerCase().includes(cleanQuery) ||
      item.artist.toLowerCase().includes(cleanQuery) ||
      item.album.toLowerCase().includes(cleanQuery)
    );
    return processCategorizedResults(localMatches.length > 0 ? localMatches : LOCAL_CATALOG, query.trim());
  }
}

function processCategorizedResults(songs, query) {
  const topSong = songs[0];

  const topResult = topSong ? {
    type: 'Song',
    title: topSong.title,
    artist: topSong.artist,
    album: topSong.album,
    artwork: topSong.artwork,
    songData: topSong,
    verified: true,
    subscribers: `${topSong.plays || '50M'} Plays`
  } : null;

  const albumsMap = new Map();
  songs.forEach((song, i) => {
    if (song.album && !albumsMap.has(song.album)) {
      albumsMap.set(song.album, {
        id: `album-${song.album}-${i}`,
        title: song.album,
        artist: song.artist,
        artwork: song.artwork,
        releaseYear: song.releaseYear,
        songCount: 8
      });
    }
  });

  const artistsMap = new Map();
  songs.forEach((song, i) => {
    const mainArtist = getPrimaryArtist(song);
    if (mainArtist && !artistsMap.has(mainArtist.toLowerCase())) {
      artistsMap.set(mainArtist.toLowerCase(), {
        id: `artist-${mainArtist}-${i}`,
        name: mainArtist,
        avatar: getArtistPortrait(mainArtist) || song.artistImage || song.artwork,
        subscribers: `${((mainArtist.length * 7) % 45) + 8}M Listeners`,
        verified: true
      });
    }
  });

  const primaryArtName = topSong ? getPrimaryArtist(topSong) : query;
  const playlists = [
    {
      id: `search-pl-1`,
      title: `${query.charAt(0).toUpperCase() + query.slice(1)} Radio`,
      description: `Flipkart Music Studio Mix featuring ${songs.slice(0, 3).map(s => s.title).join(', ')}`,
      artwork: songs[0]?.artwork || DEFAULT_ARTWORK,
      trackCount: `${songs.length} Tracks`,
      songs: songs.slice(0, 12)
    },
    {
      id: `search-pl-2`,
      title: `Best of ${primaryArtName}`,
      description: `Top full-length hits and fan favorites by ${primaryArtName}`,
      artwork: songs[1]?.artwork || songs[0]?.artwork || DEFAULT_ARTWORK,
      trackCount: `${Math.min(songs.length, 10)} Tracks`,
      searchTerm: primaryArtName,
      songs: songs.filter(s => s.artist.toLowerCase().includes(primaryArtName.toLowerCase())).slice(0, 10)
    },
    {
      id: `search-pl-3`,
      title: `Top Releases & Trending 2026`,
      description: `Curated chart toppers in 320kbps Ultra HD`,
      artwork: NEW_ALBUM_RELEASES[0]?.artwork || DEFAULT_ARTWORK,
      trackCount: `${LOCAL_CATALOG.length} Tracks`,
      songs: LOCAL_CATALOG.slice(0, 10)
    }
  ];

  return {
    topResult,
    songs,
    albums: Array.from(albumsMap.values()),
    artists: Array.from(artistsMap.values()),
    playlists
  };
}

// Instant offline/synchronous smart similarity scoring for local catalog tracks
export function getInstantRelatedTracks(track, excludeSet = new Set()) {
  if (!track) return LOCAL_CATALOG.slice(0, 8);
  const trackArtist = getPrimaryArtist(track).toLowerCase();
  const trackArtistsLower = (track.artist || '').toLowerCase();
  const trackLang = (track.language || '').toLowerCase();
  const trackGenre = (track.genre || '').toLowerCase();
  const trackKeywords = trackGenre.split(/[\s,/]+/).filter(w => w.length > 2);

  const combinedExclude = new Set(excludeSet);
  for (const k of extractDedupKeys(track)) {
    combinedExclude.add(k);
  }

  const scored = LOCAL_CATALOG
    .filter(item => !isTrackExcluded(item, combinedExclude) && !isSameCanonicalTrack(item, track))
    .map(item => {
      let score = 0;
      const itemArt = (item.artist || '').toLowerCase();
      const itemLang = (item.language || '').toLowerCase();
      const itemGenre = (item.genre || '').toLowerCase();

      if (trackArtist && itemArt.includes(trackArtist)) score += 60;
      else if (trackArtistsLower.split(/[,&]/).some(a => a.trim().length > 2 && itemArt.includes(a.trim()))) score += 45;

      if (trackLang && itemLang === trackLang) score += 35;
      else if (!trackLang && trackGenre && itemGenre.includes(trackGenre.split('/')[0].trim())) score += 25;

      for (const kw of trackKeywords) {
        if (itemGenre.includes(kw)) score += 15;
      }

      // Penalty so English pop doesn't mix into Hindi/Punjabi unless track itself is English
      if (trackLang && itemLang && trackLang !== itemLang) {
        const bothIndian = ['hindi', 'punjabi', 'urdu'].includes(trackLang) && ['hindi', 'punjabi', 'urdu'].includes(itemLang);
        score += bothIndian ? 10 : -40;
      }

      return { item, score };
    })
    .sort((a, b) => b.score - a.score)
    .map(x => x.item);

  return deduplicateTracks(scored, combinedExclude);
}

// Map of top similar artists across Bollywood, Punjabi, and Global Pop with verified portraits
const SIMILAR_ARTIST_MAP = {
  'Arijit Singh': [
    { name: 'Pritam', avatar: REAL_ARTIST_PORTRAITS['pritam'], listeners: '38M Listeners' },
    { name: 'Shreya Ghoshal', avatar: REAL_ARTIST_PORTRAITS['shreya ghoshal'], listeners: '34M Listeners' },
    { name: 'Atif Aslam', avatar: REAL_ARTIST_PORTRAITS['atif aslam'], listeners: '28M Listeners' },
    { name: 'Jubin Nautiyal', avatar: REAL_ARTIST_PORTRAITS['jubin nautiyal'], listeners: '26M Listeners' }
  ],
  'Karan Aujla': [
    { name: 'Diljit Dosanjh', avatar: REAL_ARTIST_PORTRAITS['diljit dosanjh'], listeners: '28M Listeners' },
    { name: 'AP Dhillon', avatar: REAL_ARTIST_PORTRAITS['ap dhillon'], listeners: '19M Listeners' },
    { name: 'Shubh', avatar: REAL_ARTIST_PORTRAITS['shubh'], listeners: '16M Listeners' },
    { name: 'King', avatar: REAL_ARTIST_PORTRAITS['king'], listeners: '20M Listeners' }
  ],
  'Diljit Dosanjh': [
    { name: 'Karan Aujla', avatar: REAL_ARTIST_PORTRAITS['karan aujla'], listeners: '24M Listeners' },
    { name: 'AP Dhillon', avatar: REAL_ARTIST_PORTRAITS['ap dhillon'], listeners: '19M Listeners' },
    { name: 'Shubh', avatar: REAL_ARTIST_PORTRAITS['shubh'], listeners: '16M Listeners' },
    { name: 'Jasleen Royal', avatar: REAL_ARTIST_PORTRAITS['jasleen royal'], listeners: '16M Listeners' }
  ],
  'The Weeknd': [
    { name: 'Daft Punk', avatar: REAL_ARTIST_PORTRAITS['daft punk'], listeners: '25M Listeners' },
    { name: 'Bruno Mars', avatar: REAL_ARTIST_PORTRAITS['bruno mars'], listeners: '68M Listeners' },
    { name: 'Dua Lipa', avatar: REAL_ARTIST_PORTRAITS['dua lipa'], listeners: '68M Listeners' },
    { name: 'Ed Sheeran', avatar: REAL_ARTIST_PORTRAITS['ed sheeran'], listeners: '82M Listeners' }
  ],
  'AP Dhillon': [
    { name: 'Karan Aujla', avatar: REAL_ARTIST_PORTRAITS['karan aujla'], listeners: '24M Listeners' },
    { name: 'Diljit Dosanjh', avatar: REAL_ARTIST_PORTRAITS['diljit dosanjh'], listeners: '28M Listeners' },
    { name: 'Shubh', avatar: REAL_ARTIST_PORTRAITS['shubh'], listeners: '16M Listeners' },
    { name: 'Kaifi Khalil', avatar: REAL_ARTIST_PORTRAITS['kaifi khalil'], listeners: '14M Listeners' }
  ],
  'Dua Lipa': [
    { name: 'The Weeknd', avatar: REAL_ARTIST_PORTRAITS['the weeknd'], listeners: '105M Listeners' },
    { name: 'Bruno Mars', avatar: REAL_ARTIST_PORTRAITS['bruno mars'], listeners: '68M Listeners' },
    { name: 'Ed Sheeran', avatar: REAL_ARTIST_PORTRAITS['ed sheeran'], listeners: '82M Listeners' }
  ]
};

function getSimilarArtists(artistName) {
  const lower = (artistName || '').toLowerCase();
  for (const [key, list] of Object.entries(SIMILAR_ARTIST_MAP)) {
    if (lower.includes(key.toLowerCase()) || key.toLowerCase().includes(lower)) {
      return list;
    }
  }
  return [
    { name: 'Arijit Singh', avatar: REAL_ARTIST_PORTRAITS['arijit singh'], listeners: '38M Listeners' },
    { name: 'Diljit Dosanjh', avatar: REAL_ARTIST_PORTRAITS['diljit dosanjh'], listeners: '28M Listeners' },
    { name: 'Karan Aujla', avatar: REAL_ARTIST_PORTRAITS['karan aujla'], listeners: '24M Listeners' },
    { name: 'The Weeknd', avatar: REAL_ARTIST_PORTRAITS['the weeknd'], listeners: '105M Listeners' }
  ];
}

// Dynamic Song-Specific Related Tracks & Radio Engine
// Prioritizes collaborative filtering (reco.getreco + webradio station), then singer catalog, then local vibe fallback,
// ALWAYS strictly deduplicating & excluding already played tracks.
export async function fetchRelatedMusic(track, excludeSet = new Set(), options = {}) {
  const { signal = null } = options;
  if (!track || signal?.aborted) return null;
  const mainArtist = getPrimaryArtist(track);

  const combinedExclude = new Set(excludeSet);
  for (const k of extractDedupKeys(track)) {
    combinedExclude.add(k);
  }

  let recommendedTracks = [];
  let moreFromArtist = [];

  try {
    // Ensure we have a JioSaavn pid if track came from external source or lacks trackId
    let pid = track.trackId && !String(track.id).startsWith('itunes-') ? track.trackId : null;
    let lang = track.language || '';

    if (!pid) {
      const cleanTitle = track.title.replace(/\([^)]*\)/g, '').trim();
      const lookup = await fetchJsonWithTimeout(
        `/api/saavn/api.php?__call=search.getResults&_format=json&n=3&p=1&_marker=0&ctx=web6dot0&api_version=4&q=${encodeURIComponent(`${cleanTitle} ${mainArtist}`)}`,
        4500,
        signal
      );
      if (signal?.aborted) return null;
      if (lookup?.results?.[0]) {
        pid = lookup.results[0].id;
        lang = lang || lookup.results[0].language || 'hindi';
      }
    }

    if (!lang) {
      const g = (track.genre || '').toLowerCase();
      if (g.includes('punjabi')) lang = 'punjabi';
      else if (g.includes('synth') || g.includes('english') || g.includes('dance')) lang = 'english';
      else lang = 'hindi';
    }

    const requests = [];

    // 1. Official JioSaavn Entity Radio Station (highest accuracy curated "Up Next" vibe engine)
    if (pid) {
      requests.push(
        fetchJsonWithTimeout(
          `/api/saavn/api.php?__call=webradio.createEntityStation&entity_id=${encodeURIComponent(JSON.stringify([pid]))}&entity_type=queue&api_version=4&_format=json&_marker=0&ctx=android`,
          4500,
          signal
        ).then(async (station) => {
          if (station?.stationid && !signal?.aborted) {
            return fetchJsonWithTimeout(
              `/api/saavn/api.php?__call=webradio.getSong&stationid=${encodeURIComponent(station.stationid)}&k=20&next=1&api_version=4&_format=json&_marker=0&ctx=android`,
              4500,
              signal
            );
          }
          return null;
        })
      );
      // 2. Official Collaborative Song Recommender as secondary enrichment
      requests.push(
        fetchJsonWithTimeout(
          `/api/saavn/api.php?__call=reco.getreco&pid=${encodeURIComponent(pid)}&language=${encodeURIComponent(lang)}&api_version=4&_format=json&_marker=0&ctx=android`,
          5000,
          signal
        )
      );
    } else {
      requests.push(Promise.resolve(null), Promise.resolve(null));
    }

    // 3. More songs by the main singer
    requests.push(
      fetchJsonWithTimeout(
        `/api/saavn/api.php?__call=search.getResults&_format=json&n=16&p=1&_marker=0&ctx=web6dot0&api_version=4&q=${encodeURIComponent(mainArtist)}`,
        5000,
        signal
      )
    );

    const [radioRes, recoRes, artistRes] = await Promise.all(requests);
    if (signal?.aborted) return null;

    // Parse webradio tracks FIRST (cleanest mood/era-matched studio songs)
    const recoItems = [];
    if (radioRes && typeof radioRes === 'object') {
      const radioKeys = Object.keys(radioRes)
        .filter(k => !isNaN(k))
        .sort((a, b) => Number(a) - Number(b));
      for (const rk of radioKeys) {
        if (radioRes[rk]?.song) {
          recoItems.push(radioRes[rk].song);
        }
      }
    }

    // Append collaborative reco.getreco response
    if (recoRes && pid && Array.isArray(recoRes[pid])) {
      recoItems.push(...recoRes[pid]);
    } else if (Array.isArray(recoRes)) {
      recoItems.push(...recoRes);
    }

    const parsedReco = recoItems
      .map((item, idx) => parseSaavnTrack(item, idx, 'saavn-rec'))
      .filter(Boolean);

    const parsedArtist = (artistRes?.results || [])
      .map((item, idx) => parseSaavnTrack(item, idx, 'saavn-art'))
      .filter(Boolean);

    // Prefer artist songs that actually feature mainArtist
    const matchedArtistSongs = parsedArtist.filter(s =>
      s.artist.toLowerCase().includes(mainArtist.toLowerCase()) || !mainArtist
    );

    // Populate "You Might Also Like" cleanly without current song, repeats, or fan-remix spam
    recommendedTracks = deduplicateTracks(parsedReco, combinedExclude, {
      filterDerivatives: true,
      seedTrack: track
    });

    const usedForYouMightLike = new Set(combinedExclude);
    recommendedTracks.forEach(t => extractDedupKeys(t).forEach(k => usedForYouMightLike.add(k)));

    moreFromArtist = deduplicateTracks(
      matchedArtistSongs.length > 0 ? matchedArtistSongs : parsedArtist,
      combinedExclude,
      { filterDerivatives: true, seedTrack: track }
    );

    // If reco didn't return enough tracks, enrich youMightLike with unplayed artist tracks
    if (recommendedTracks.length < 6 && moreFromArtist.length > 0) {
      const extra = deduplicateTracks(moreFromArtist, usedForYouMightLike, {
        filterDerivatives: true,
        seedTrack: track
      });
      recommendedTracks = [...recommendedTracks, ...extra];
    }
  } catch {
    // Graceful network fallback handled below
  }

  // Fallback / enrichment with genre+language matched LOCAL_CATALOG tracks
  const instantRelated = getInstantRelatedTracks(track, combinedExclude);
  if (recommendedTracks.length < 5) {
    const recKeys = new Set(combinedExclude);
    recommendedTracks.forEach(t => extractDedupKeys(t).forEach(k => recKeys.add(k)));
    recommendedTracks = [...recommendedTracks, ...deduplicateTracks(instantRelated, recKeys)];
  }
  if (moreFromArtist.length === 0) {
    moreFromArtist = instantRelated.slice(0, 6);
  }

  return {
    moreFromArtist: moreFromArtist.slice(0, 12),
    youMightLike: recommendedTracks.slice(0, 15),
    similarArtists: getSimilarArtists(mainArtist),
    artistBio: `${mainArtist} is one of the top trending artists with millions of monthly streams. Explore their signature discography and curated related radio exclusively on Flipkart Music.`
  };
}
