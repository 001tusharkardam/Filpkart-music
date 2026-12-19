import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { LOCAL_CATALOG } from '../services/localCatalog';
import {
  searchMusic,
  fetchRelatedMusic,
  getInstantRelatedTracks,
  deduplicateTracks,
  extractDedupKeys,
  getCanonicalTitle
} from '../services/musicApi';
import {
  computePersistedQueueWindow,
  resolveNextTrackCandidate,
  resolvePrevTrackCandidate,
  isTrackAlreadyInQueue
} from '../services/queueEngine';

const PlayerContext = createContext();

const STORAGE_KEYS = {
  HISTORY: 'fm_v2_history',
  LIKED: 'fm_v2_liked',
  PLAYLISTS: 'fm_v2_playlists',
  VOLUME: 'fm_v2_volume',
  LAST_SESSION: 'fm_v2_last_session'
};

const MAX_BAD_URLS = 50;
const MAX_WARMED_URLS = 80;
const SESSION_SAVE_THROTTLE_MS = 5000;

function readJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function getArtworkMimeType(url) {
  if (!url) return 'image/jpeg';
  const lower = url.toLowerCase();
  if (lower.includes('.webp')) return 'image/webp';
  if (lower.includes('.png')) return 'image/png';
  return 'image/jpeg';
}

function addToBoundedSet(setRef, value, limit) {
  if (!value) return;
  const set = setRef.current;
  if (set.has(value)) return;
  if (set.size >= limit) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) set.delete(oldest);
  }
  set.add(value);
}

export function PlayerProvider({ children }) {
  // Maintain a single shared HTML5 Audio instance across the entire app lifecycle
  const audioRef = useRef(typeof Audio !== 'undefined' ? new Audio() : null);

  const initialSession = useMemo(() => {
    const saved = readJsonStorage(STORAGE_KEYS.LAST_SESSION, null);
    if (saved && saved.track && saved.track.title) {
      return saved;
    }
    return null;
  }, []);

  const [currentTrack, setCurrentTrack] = useState(() => initialSession?.track || null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(() => Number(initialSession?.currentTime) || 0);
  const [duration, setDuration] = useState(() => {
    if (initialSession?.duration && initialSession.duration > 0) return initialSession.duration;
    if (initialSession?.track?.durationMs) return Math.floor(initialSession.track.durationMs / 1000);
    return 210;
  });
  const [volume, setVolume] = useState(() => {
    try {
      const v = parseFloat(localStorage.getItem(STORAGE_KEYS.VOLUME));
      if (!isNaN(v) && v >= 0 && v <= 1) return v;
    } catch {
      // ignore storage failure
    }
    return 0.85;
  });
  const [isMuted, setIsMuted] = useState(false);

  // Playback Speed, Audio Quality, Sleep Timer
  const [playbackRate, setPlaybackRateState] = useState(1.0);
  const [audioQuality, setAudioQuality] = useState('320kbps');
  const [sleepTimer, setSleepTimer] = useState(null);
  const sleepTimerIntervalRef = useRef(null);
  const lastSleepMinsRef = useRef(null);

  // Media mode ('song' | 'video')
  const [playerMediaMode, setPlayerMediaMode] = useState('song');
  const [isFullSongEngine] = useState(true);

  // Restore exact queue & position without resetting playlists on activity/tab recreation
  const [queue, setQueue] = useState(() => {
    if (Array.isArray(initialSession?.queue) && initialSession.queue.length > 0) {
      return initialSession.queue;
    }
    return [];
  });
  const [queueSource, setQueueSource] = useState(() => initialSession?.queueSource || 'Up Next');
  const [isPlaylistQueue, setIsPlaylistQueue] = useState(() => Boolean(initialSession?.isPlaylistQueue));

  // History starts cleanly empty unless user has actually listened to songs
  const [history, setHistory] = useState(() => {
    const saved = readJsonStorage(STORAGE_KEYS.HISTORY, null);
    return Array.isArray(saved) ? saved : [];
  });

  const [currentIndex, setCurrentIndex] = useState(() => {
    const qLen = Array.isArray(initialSession?.queue) ? initialSession.queue.length : 0;
    const savedIdx = Number(initialSession?.currentIndex) || 0;
    return qLen > 0 ? Math.max(0, Math.min(savedIdx, qLen - 1)) : 0;
  });

  const [isShuffle, setIsShuffleState] = useState(() => Boolean(initialSession?.isShuffle));
  const [repeatMode, setRepeatModeState] = useState(() => {
    const m = initialSession?.repeatMode;
    return m === 'one' || m === 'all' || m === 'off' ? m : 'off';
  });
  const [isAutoplay, setIsAutoplay] = useState(true);

  // Liked tracks start cleanly empty until user actually likes songs
  const [likedTracks, setLikedTracks] = useState(() => {
    const saved = readJsonStorage(STORAGE_KEYS.LIKED, null);
    return Array.isArray(saved) ? saved : [];
  });

  const likedTrackIds = useMemo(
    () => new Set(likedTracks.map(t => t.id)),
    [likedTracks]
  );

  // Custom User Playlists (persisted in localStorage)
  const [userPlaylists, setUserPlaylists] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.PLAYLISTS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });

  // Related Tracks and Radio metadata
  const [relatedData, setRelatedData] = useState({
    moreFromArtist: [],
    youMightLike: [],
    similarArtists: [],
    artistBio: ''
  });

  // UI Views & Toast
  const [isExpandedPlayerOpen, setIsExpandedPlayerOpen] = useState(false);
  const [expandedTab, setExpandedTab] = useState('upNext');
  const [toastMessage, setToastMessage] = useState(null);
  const toastTimeoutRef = useRef(null);

  // Search & Filter state
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState({
    topResult: null,
    songs: [],
    albums: [],
    artists: [],
    playlists: []
  });
  const [activeFilter, setActiveFilter] = useState('all');

  // Refs synced cleanly to eliminate stale closures inside audio/MediaSession callbacks
  const queueRef = useRef(queue);
  const currentIndexRef = useRef(currentIndex);
  const isShuffleRef = useRef(isShuffle);
  const repeatModeRef = useRef(repeatMode);
  const isAutoplayRef = useRef(isAutoplay);
  const currentTrackRef = useRef(currentTrack);
  const isPlayingRef = useRef(isPlaying);
  const sleepTimerRef = useRef(sleepTimer);
  const playbackRateRef = useRef(playbackRate);
  const volumeRef = useRef(volume);
  const isMutedRef = useRef(isMuted);
  const currentTimeRef = useRef(currentTime);
  const durationRef = useRef(duration);
  const isPlaylistQueueRef = useRef(isPlaylistQueue);
  const queueSourceRef = useRef(queueSource);
  const likedTrackIdsRef = useRef(likedTrackIds);

  useEffect(() => { queueRef.current = queue; }, [queue]);
  useEffect(() => { currentIndexRef.current = currentIndex; }, [currentIndex]);
  useEffect(() => { isShuffleRef.current = isShuffle; }, [isShuffle]);
  useEffect(() => { repeatModeRef.current = repeatMode; }, [repeatMode]);
  useEffect(() => { isAutoplayRef.current = isAutoplay; }, [isAutoplay]);
  useEffect(() => { currentTrackRef.current = currentTrack; }, [currentTrack]);
  useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);
  useEffect(() => { sleepTimerRef.current = sleepTimer; }, [sleepTimer]);
  useEffect(() => { playbackRateRef.current = playbackRate; }, [playbackRate]);
  useEffect(() => { volumeRef.current = volume; }, [volume]);
  useEffect(() => { isMutedRef.current = isMuted; }, [isMuted]);
  useEffect(() => { currentTimeRef.current = currentTime; }, [currentTime]);
  useEffect(() => { durationRef.current = duration; }, [duration]);
  useEffect(() => { isPlaylistQueueRef.current = isPlaylistQueue; }, [isPlaylistQueue]);
  useEffect(() => { queueSourceRef.current = queueSource; }, [queueSource]);
  useEffect(() => { likedTrackIdsRef.current = likedTrackIds; }, [likedTrackIds]);

  // Anti-repeat, shuffle navigation history, caching, and switch lifecycle refs
  const playedKeysRef = useRef(
    new Set(initialSession?.track ? extractDedupKeys(initialSession.track) : [])
  );
  const playedOrderRef = useRef(initialSession?.track ? [initialSession.track] : []);
  const visitedShuffleIndicesRef = useRef(
    new Set([Math.max(0, Number(initialSession?.currentIndex) || 0)])
  );
  const shuffleNavHistoryRef = useRef([]);
  const badUrlsRef = useRef(new Set());
  const warmedArtUrlsRef = useRef(new Set());
  const warmedHeadUrlsRef = useRef(new Set());
  const warmedSwAudioUrlsRef = useRef(new Set());
  const playRequestIdRef = useRef(0);
  const searchRequestIdRef = useRef(0);
  const searchAbortRef = useRef(null);
  const radioFetchSeedRef = useRef(null);
  const isSwitchingTrackRef = useRef(false);
  const switchGuardTimerRef = useRef(null);
  const audioPrefetchTimerRef = useRef(null);
  const audioPrefetchAbortRef = useRef(null);
  const consecutiveErrorCountRef = useRef(0);
  const lastPositionSyncAtRef = useRef(0);
  const pendingResumeTimeRef = useRef(
    initialSession?.track && Number(initialSession.currentTime) > 0
      ? Number(initialSession.currentTime)
      : null
  );
  const lastSessionSaveAtRef = useRef(0);

  const clearSwitchGuard = useCallback(() => {
    isSwitchingTrackRef.current = false;
    if (switchGuardTimerRef.current) {
      clearTimeout(switchGuardTimerRef.current);
      switchGuardTimerRef.current = null;
    }
  }, []);

  const persistLastSession = useCallback((override = {}) => {
    const track = 'track' in override ? override.track : currentTrackRef.current;
    if (!track) return;
    try {
      const rawQueue = override.queue !== undefined ? override.queue : queueRef.current;
      const rawIndex = override.currentIndex !== undefined ? override.currentIndex : currentIndexRef.current;
      const { queue: savedQueue, currentIndex: savedIdx } = computePersistedQueueWindow(rawQueue, rawIndex, 25);

      const payload = {
        track,
        currentTime: override.currentTime !== undefined ? override.currentTime : currentTimeRef.current,
        duration: override.duration !== undefined ? override.duration : durationRef.current,
        queue: savedQueue,
        currentIndex: savedIdx,
        queueSource: override.queueSource !== undefined ? override.queueSource : queueSourceRef.current,
        isPlaylistQueue: override.isPlaylistQueue !== undefined ? override.isPlaylistQueue : isPlaylistQueueRef.current,
        isShuffle: override.isShuffle !== undefined ? override.isShuffle : isShuffleRef.current,
        repeatMode: override.repeatMode !== undefined ? override.repeatMode : repeatModeRef.current,
        updatedAt: Date.now()
      };
      localStorage.setItem(STORAGE_KEYS.LAST_SESSION, JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const syncMediaSessionMetadata = useCallback((track, stateOverride = null) => {
    if (typeof window === 'undefined' || !('mediaSession' in navigator) || !track) return;
    try {
      const artUrl = track.artwork || LOCAL_CATALOG[0]?.artwork || '';
      const mimeType = getArtworkMimeType(artUrl);
      const artworkList = artUrl
        ? [
            { src: artUrl, sizes: '512x512', type: mimeType },
            { src: artUrl, sizes: '256x256', type: mimeType },
            { src: '/icon-192.png', sizes: '192x192', type: 'image/png' }
          ]
        : [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }];

      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title || 'Unknown Track',
        artist: track.artist || 'Flipkart Music',
        album: track.album || 'Flipkart Music',
        artwork: artworkList
      });
      if (stateOverride) {
        navigator.mediaSession.playbackState = stateOverride;
      }
    } catch {
      // ignore unsupported mediaSession browsers
    }
  }, []);

  const syncMediaSessionPosition = useCallback((posSeconds, durSeconds, rate = playbackRateRef.current) => {
    if (typeof window === 'undefined' || !('mediaSession' in navigator)) return;
    if (typeof navigator.mediaSession.setPositionState !== 'function') return;
    try {
      const safeDur = Number(durSeconds);
      if (!safeDur || !Number.isFinite(safeDur) || safeDur <= 0) return;
      const safePos = Math.max(0, Math.min(Number(posSeconds) || 0, safeDur));
      navigator.mediaSession.setPositionState({
        duration: safeDur,
        playbackRate: rate || 1,
        position: safePos
      });
    } catch {
      // ignore invalid range during transition
    }
  }, []);

  const requestSwAudioPrecache = useCallback((url) => {
    if (!url || warmedSwAudioUrlsRef.current.has(url)) return;
    if (typeof navigator === 'undefined' || !navigator.serviceWorker?.controller) return;
    addToBoundedSet(warmedSwAudioUrlsRef, url, MAX_WARMED_URLS);
    try {
      navigator.serviceWorker.controller.postMessage({ type: 'PRECACHE_AUDIO', url });
    } catch {
      // ignore postMessage failures
    }
  }, []);

  const scheduleAdjacentAudioPrefetch = useCallback((queueSnapshot, idx) => {
    if (audioPrefetchTimerRef.current) {
      clearTimeout(audioPrefetchTimerRef.current);
      audioPrefetchTimerRef.current = null;
    }
    if (audioPrefetchAbortRef.current) {
      audioPrefetchAbortRef.current.abort();
      audioPrefetchAbortRef.current = null;
    }
    if (!Array.isArray(queueSnapshot) || queueSnapshot.length === 0) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    const candidates = [queueSnapshot[idx + 1], queueSnapshot[idx - 1]]
      .map(t => t?.audioUrl)
      .filter(u => u && !badUrlsRef.current.has(u) && !warmedHeadUrlsRef.current.has(u));

    if (candidates.length === 0) return;

    audioPrefetchTimerRef.current = setTimeout(() => {
      const controller = new AbortController();
      audioPrefetchAbortRef.current = controller;
      candidates.forEach(url => {
        addToBoundedSet(warmedHeadUrlsRef, url, MAX_WARMED_URLS);
        fetch(url, {
          mode: 'cors',
          headers: { Range: 'bytes=0-262143' },
          signal: controller.signal
        }).catch(() => {});
      });
    }, 450);
  }, []);

  // Pre-warm nearby artworks once per URL so notification Next & Prev never flash empty artwork
  useEffect(() => {
    if (typeof Image === 'undefined' || !Array.isArray(queue) || queue.length === 0) return;
    const nearby = [
      queue[currentIndex - 1],
      queue[currentIndex],
      queue[currentIndex + 1],
      queue[currentIndex + 2]
    ].filter(Boolean);

    nearby.forEach(item => {
      if (item.artwork && !warmedArtUrlsRef.current.has(item.artwork)) {
        addToBoundedSet(warmedArtUrlsRef, item.artwork, MAX_WARMED_URLS);
        const img = new Image();
        img.decoding = 'async';
        img.src = item.artwork;
      }
    });
  }, [queue, currentIndex]);

  // Preload restored last-played track metadata + OS MediaSession on initial mount without autoplaying
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.preload = 'auto';
    if (initialSession?.track) {
      syncMediaSessionMetadata(initialSession.track, 'paused');
      syncMediaSessionPosition(Number(initialSession.currentTime) || 0, durationRef.current, 1);
      if (initialSession.track.audioUrl && (!audio.src || audio.src === '' || audio.src === 'about:blank')) {
        audio.src = initialSession.track.audioUrl;
        audio.preload = 'metadata';
        audio.load();
      }
    }
  }, [initialSession, syncMediaSessionMetadata, syncMediaSessionPosition]);

  const showToast = useCallback((msg) => {
    setToastMessage(msg);
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    toastTimeoutRef.current = setTimeout(() => {
      setToastMessage(null);
    }, 2800);
  }, []);

  const recordPlayedTrack = useCallback((track) => {
    if (!track) return;
    if (playedOrderRef.current.length >= 65) {
      const kept = playedOrderRef.current.slice(-30);
      playedOrderRef.current = kept;
      const freshSet = new Set();
      kept.forEach(t => extractDedupKeys(t).forEach(k => freshSet.add(k)));
      playedKeysRef.current = freshSet;
    }
    playedOrderRef.current.push(track);
    extractDedupKeys(track).forEach(k => playedKeysRef.current.add(k));
  }, []);

  // Core Play Function
  // Options:
  //   keepQueue: true when launching a playlist/mix/chart ("Play All" or Daily Mix)
  //   fromQueue: true when clicking inside Up Next or pressing Next/Prev
  //   queueIndex: exact index when navigating inside existing queue
  //   sourceName: label displayed in Up Next header
  //   recordShuffleHistory: internal boolean to track Shuffle Back stack accurately
  const playTrack = useCallback((track, newQueue = null, options = {}) => {
    if (!track) return;
    const audio = audioRef.current;
    if (!audio) return;
    const requestId = ++playRequestIdRef.current;

    // Keep OS AudioFocus & MediaSession alive across track transitions (never call audio.pause()/audio.load() here)
    isSwitchingTrackRef.current = true;
    if (switchGuardTimerRef.current) clearTimeout(switchGuardTimerRef.current);
    switchGuardTimerRef.current = setTimeout(() => {
      isSwitchingTrackRef.current = false;
    }, 5000);

    setPlayerMediaMode('song');
    pendingResumeTimeRef.current = null;
    setCurrentTime(0);
    currentTimeRef.current = 0;

    // Update OS lockscreen / notification metadata IMMEDIATELY before swapping stream
    const nextDur = track.durationMs ? Math.floor(track.durationMs / 1000) : durationRef.current;
    syncMediaSessionMetadata(track, 'playing');
    syncMediaSessionPosition(0, nextDur > 0 ? nextDur : 210, playbackRateRef.current);

    if (track.durationMs) {
      setDuration(nextDur);
      durationRef.current = nextDur;
    }

    const {
      keepQueue = false,
      fromQueue = false,
      queueIndex = null,
      sourceName = null
    } = options;

    let savedQueue = queueRef.current;
    let savedIndex = currentIndexRef.current;
    let savedSource = sourceName || queueSourceRef.current;
    let savedIsPlaylist = isPlaylistQueueRef.current;

    if (fromQueue && queueIndex !== null && queueRef.current[queueIndex]) {
      setCurrentIndex(queueIndex);
      currentIndexRef.current = queueIndex;
      savedIndex = queueIndex;
      visitedShuffleIndicesRef.current.add(queueIndex);
    } else if (keepQueue && Array.isArray(newQueue) && newQueue.length > 0) {
      // Deduplicated Curated Playlist / Album / Mix queue (preserved faithfully across Next/Prev!)
      const dedupedList = deduplicateTracks(newQueue);
      const foundIdx = dedupedList.findIndex(
        t => t.id === track.id || getCanonicalTitle(t.title) === getCanonicalTitle(track.title)
      );
      const assembled = foundIdx !== -1 ? dedupedList : [track, ...dedupedList];
      const targetIdx = foundIdx !== -1 ? foundIdx : 0;

      setQueue(assembled);
      queueRef.current = assembled;
      setCurrentIndex(targetIdx);
      currentIndexRef.current = targetIdx;
      setIsPlaylistQueue(true);
      isPlaylistQueueRef.current = true;
      savedSource = sourceName || track.album || 'Playlist';
      setQueueSource(savedSource);
      queueSourceRef.current = savedSource;
      radioFetchSeedRef.current = `playlist:${track.id}`;
      visitedShuffleIndicesRef.current = new Set([targetIdx]);
      shuffleNavHistoryRef.current = [];
      savedQueue = assembled;
      savedIndex = targetIdx;
      savedIsPlaylist = true;
    } else {
      // Playing ANY individual song (Home card, Spotlight, Search result, Related song, History)
      // Immediately build a fresh Song-Related Radio Queue synchronously so Next NEVER waits on network
      const instantRelated = getInstantRelatedTracks(track, playedKeysRef.current);
      const radioSeedQueue = [track, ...instantRelated.slice(0, 8)];

      setQueue(radioSeedQueue);
      queueRef.current = radioSeedQueue;
      setCurrentIndex(0);
      currentIndexRef.current = 0;
      setIsPlaylistQueue(false);
      isPlaylistQueueRef.current = false;
      savedSource = sourceName || `${track.title} Radio`;
      setQueueSource(savedSource);
      queueSourceRef.current = savedSource;
      radioFetchSeedRef.current = `song:${track.id}:${requestId}`;
      visitedShuffleIndicesRef.current = new Set([0]);
      shuffleNavHistoryRef.current = [];
      savedQueue = radioSeedQueue;
      savedIndex = 0;
      savedIsPlaylist = false;
    }

    setCurrentTrack(track);
    currentTrackRef.current = track;

    // Resolve valid audio stream immediately & start audio.play() BEFORE blocking localStorage serialization
    let src = track.audioUrl;
    if (!src || badUrlsRef.current.has(src)) {
      const fallbackRelated = getInstantRelatedTracks(track);
      src = fallbackRelated[0]?.audioUrl || LOCAL_CATALOG[0].audioUrl;
    }

    audio.preload = 'auto';
    audio.src = src;
    audio.playbackRate = playbackRateRef.current;
    setIsBuffering(true);
    setIsPlaying(true);
    isPlayingRef.current = true;

    const playPromise = audio.play();
    if (playPromise !== undefined) {
      playPromise
        .then(() => {
          if (playRequestIdRef.current !== requestId) return;
          clearSwitchGuard();
          consecutiveErrorCountRef.current = 0;
          setIsPlaying(true);
          isPlayingRef.current = true;
          setIsBuffering(false);
          syncMediaSessionMetadata(track, 'playing');
          const liveDur = (audio.duration && Number.isFinite(audio.duration) && audio.duration > 0)
            ? audio.duration
            : nextDur;
          syncMediaSessionPosition(audio.currentTime || 0, liveDur, playbackRateRef.current);
        })
        .catch(err => {
          if (playRequestIdRef.current !== requestId) return;
          if (err.name === 'AbortError') return;
          clearSwitchGuard();
          console.warn('Playback paused/blocked:', err.message);
          setIsPlaying(false);
          isPlayingRef.current = false;
          setIsBuffering(false);
          if (typeof window !== 'undefined' && 'mediaSession' in navigator) {
            try {
              navigator.mediaSession.playbackState = 'paused';
            } catch {
              // ignore
            }
          }
        });
    }

    // Non-blocking anti-repeat tracking, history & session persistence + adjacent pre-warming
    recordPlayedTrack(track);
    scheduleAdjacentAudioPrefetch(savedQueue, savedIndex);

    const scheduleDeferredSave = () => {
      setHistory(prev => {
        const targetCanon = getCanonicalTitle(track.title);
        const filtered = prev.filter(
          t => t.id !== track.id && getCanonicalTitle(t.title) !== targetCanon
        );
        const updated = [track, ...filtered].slice(0, 30);
        try {
          localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(updated));
        } catch {
          // ignore quota errors
        }
        return updated;
      });

      persistLastSession({
        track,
        currentTime: 0,
        duration: nextDur,
        queue: savedQueue,
        currentIndex: savedIndex,
        queueSource: savedSource,
        isPlaylistQueue: savedIsPlaylist
      });
    };

    if (typeof queueMicrotask === 'function') {
      queueMicrotask(scheduleDeferredSave);
    } else {
      scheduleDeferredSave();
    }
  }, [clearSwitchGuard, persistLastSession, recordPlayedTrack, scheduleAdjacentAudioPrefetch, syncMediaSessionMetadata, syncMediaSessionPosition]);

  // Background Related Info & Radio Tail Upgrader (NEVER mutates active Playlist queues!)
  useEffect(() => {
    if (!currentTrack) return;
    const controller = new AbortController();
    const activeTrack = currentTrack;
    const expectedSeedPrefix = `song:${activeTrack.id}:`;

    const curQueue = queueRef.current || [];
    const curIdx = currentIndexRef.current;
    const aheadCount = Math.max(0, curQueue.length - (curIdx + 1));

    const needsInitialRadioTail = Boolean(
      !isPlaylistQueueRef.current &&
      radioFetchSeedRef.current &&
      radioFetchSeedRef.current.startsWith(expectedSeedPrefix)
    );
    const needsRadioTopUp = !isPlaylistQueueRef.current && isAutoplayRef.current && aheadCount <= 3;

    // Fetch live related songs + artist metadata (cancelled automatically if user skips rapidly)
    fetchRelatedMusic(activeTrack, playedKeysRef.current, { signal: controller.signal }).then(res => {
      if (controller.signal.aborted || !res) return;
      setRelatedData(res);

      // Strictly preserve Playlists / Mixes / Albums without polluting them with random radio tracks
      if (isPlaylistQueueRef.current || (!needsInitialRadioTail && !needsRadioTopUp)) {
        return;
      }

      const freshRelated = deduplicateTracks(
        [...(res.youMightLike || []), ...(res.moreFromArtist || [])],
        playedKeysRef.current,
        { filterDerivatives: true, seedTrack: activeTrack }
      );

      if (needsInitialRadioTail) {
        radioFetchSeedRef.current = null;
      }

      setQueue(prevQueue => {
        if (isPlaylistQueueRef.current) return prevQueue;
        const idx = currentIndexRef.current;
        const head = prevQueue.slice(0, idx + 1);
        const ahead = prevQueue.slice(idx + 1);
        const userQueuedAhead = ahead.filter(t => t._userQueued);

        const qExclude = new Set(playedKeysRef.current);
        head.forEach(t => extractDedupKeys(t).forEach(k => qExclude.add(k)));
        userQueuedAhead.forEach(t => extractDedupKeys(t).forEach(k => qExclude.add(k)));

        let nextQueue = prevQueue;
        if (needsInitialRadioTail) {
          const cleanFresh = deduplicateTracks(freshRelated, qExclude).slice(0, 14);
          if (cleanFresh.length > 0) {
            nextQueue = [...head, ...userQueuedAhead, ...cleanFresh];
          }
        } else if (isAutoplayRef.current && ahead.length <= 3) {
          ahead.forEach(t => extractDedupKeys(t).forEach(k => qExclude.add(k)));
          const extra = deduplicateTracks(freshRelated, qExclude).slice(0, 10);
          if (extra.length > 0) {
            nextQueue = [...prevQueue, ...extra];
          }
        }

        if (nextQueue !== prevQueue) {
          queueRef.current = nextQueue;
          scheduleAdjacentAudioPrefetch(nextQueue, idx);
        }
        return nextQueue;
      });
    });

    return () => {
      controller.abort();
    };
  }, [currentTrack, scheduleAdjacentAudioPrefetch]);

  const startRadio = useCallback((track) => {
    if (!track) return;
    showToast(`Starting ${track.title} Radio...`);
    playTrack(track, null, { sourceName: `${track.title} Radio` });
  }, [playTrack, showToast]);

  const refreshRelatedQueue = useCallback(async () => {
    const track = currentTrackRef.current;
    if (!track) return;
    showToast('Refreshing related songs...');
    const res = await fetchRelatedMusic(track, playedKeysRef.current);
    if (!res) return;
    setRelatedData(res);

    setQueue(prevQueue => {
      const curIdx = currentIndexRef.current;
      const head = prevQueue.slice(0, curIdx + 1);
      const userQueued = prevQueue.slice(curIdx + 1).filter(t => t._userQueued);

      const exclude = new Set(playedKeysRef.current);
      head.forEach(t => extractDedupKeys(t).forEach(k => exclude.add(k)));
      userQueued.forEach(t => extractDedupKeys(t).forEach(k => exclude.add(k)));

      const fresh = deduplicateTracks(
        [...(res.youMightLike || []), ...(res.moreFromArtist || [])],
        exclude,
        { filterDerivatives: true, seedTrack: track }
      ).slice(0, 12);

      const nextQ = [...head, ...userQueued, ...fresh];
      queueRef.current = nextQ;
      persistLastSession({ queue: nextQ, currentIndex: curIdx });
      return nextQ;
    });
  }, [persistLastSession, showToast]);

  // Next Track Engine — 100% Synchronous inside lockscreen / notification / ended events!
  const handleNextTrack = useCallback((options = {}) => {
    const { fromEnded = false } = options;
    const audio = audioRef.current;
    const curQueue = queueRef.current || [];
    const curIdx = currentIndexRef.current;
    const activeTrack = currentTrackRef.current;

    const decision = resolveNextTrackCandidate({
      queue: curQueue,
      currentIndex: curIdx,
      fromEnded,
      isShuffle: isShuffleRef.current,
      repeatMode: repeatModeRef.current,
      isPlaylistQueue: isPlaylistQueueRef.current,
      isAutoplay: isAutoplayRef.current,
      playedKeys: playedKeysRef.current,
      badUrls: badUrlsRef.current,
      visitedShuffleIndices: visitedShuffleIndicesRef.current
    });

    if (decision.action === 'replay-current') {
      if (audio) {
        isSwitchingTrackRef.current = true;
        audio.currentTime = 0;
        setCurrentTime(0);
        currentTimeRef.current = 0;
        const liveDur = (audio.duration && Number.isFinite(audio.duration) && audio.duration > 0)
          ? audio.duration
          : durationRef.current;
        syncMediaSessionPosition(0, liveDur, playbackRateRef.current);
        audio.play()
          .then(() => {
            clearSwitchGuard();
            setIsPlaying(true);
            isPlayingRef.current = true;
            if (typeof window !== 'undefined' && 'mediaSession' in navigator) {
              try {
                navigator.mediaSession.playbackState = 'playing';
              } catch {
                // ignore
              }
            }
          })
          .catch(() => {
            clearSwitchGuard();
            setIsPlaying(false);
            isPlayingRef.current = false;
          });
      }
      return;
    }

    if (decision.action === 'play-index' && curQueue[decision.index]) {
      if (decision.shouldResetCycle) {
        visitedShuffleIndicesRef.current = new Set([decision.index]);
        if (repeatModeRef.current === 'all') {
          playedKeysRef.current = new Set();
        }
      }
      if (isShuffleRef.current) {
        shuffleNavHistoryRef.current = [...shuffleNavHistoryRef.current.slice(-29), curIdx];
      }
      playTrack(curQueue[decision.index], null, { fromQueue: true, queueIndex: decision.index });
      return;
    }

    if (decision.action === 'stop') {
      clearSwitchGuard();
      if (audio && !audio.paused) {
        audio.pause();
      }
      setIsPlaying(false);
      isPlayingRef.current = false;
      setIsBuffering(false);
      if (typeof window !== 'undefined' && 'mediaSession' in navigator) {
        try {
          navigator.mediaSession.playbackState = 'paused';
        } catch {
          // ignore
        }
      }
      persistLastSession({ currentTime: 0 });
      return;
    }

    // Synchronous continuous Autoplay fallback so locked-screen `ended` NEVER stalls waiting on fetch()
    if (activeTrack) {
      let additions = getInstantRelatedTracks(activeTrack, playedKeysRef.current)
        .filter(t => t.audioUrl && !badUrlsRef.current.has(t.audioUrl));

      if (additions.length === 0) {
        // Exhausted session unplayed pool (>25 songs): keep currentTrack excluded & reset cycle cleanly
        const currentKeys = new Set(extractDedupKeys(activeTrack));
        playedKeysRef.current = currentKeys;
        playedOrderRef.current = [activeTrack];
        additions = getInstantRelatedTracks(activeTrack, currentKeys)
          .filter(t => t.audioUrl && !badUrlsRef.current.has(t.audioUrl));
      }

      if (additions.length > 0) {
        const tailSlice = additions.slice(0, 8);
        const updatedQueue = [...curQueue, ...tailSlice];
        const nextIndex = curQueue.length;
        setQueue(updatedQueue);
        queueRef.current = updatedQueue;
        if (isShuffleRef.current) {
          shuffleNavHistoryRef.current = [...shuffleNavHistoryRef.current.slice(-29), curIdx];
        }
        playTrack(updatedQueue[nextIndex], null, { fromQueue: true, queueIndex: nextIndex });
        return;
      }
    }

    clearSwitchGuard();
  }, [clearSwitchGuard, persistLastSession, playTrack, syncMediaSessionPosition]);

  const seekTo = useCallback((seconds) => {
    const audio = audioRef.current;
    pendingResumeTimeRef.current = null;
    if (audio && !isNaN(seconds)) {
      const liveDuration = (audio.duration && !isNaN(audio.duration) && audio.duration > 0)
        ? audio.duration
        : durationRef.current;
      const safeTime = Math.max(0, Math.min(seconds, liveDuration));
      try {
        audio.currentTime = safeTime;
      } catch (err) {
        console.warn('Seek error:', err);
      }
      setCurrentTime(safeTime);
      currentTimeRef.current = safeTime;
      syncMediaSessionPosition(safeTime, liveDuration, playbackRateRef.current);
      persistLastSession({ currentTime: safeTime });
    }
  }, [persistLastSession, syncMediaSessionPosition]);

  const handlePrevTrack = useCallback(() => {
    const curQueue = queueRef.current || [];
    if (curQueue.length === 0) return;
    const audio = audioRef.current;
    const effectiveTime = audio && !isNaN(audio.currentTime) && audio.currentTime > 0
      ? audio.currentTime
      : currentTimeRef.current;

    const decision = resolvePrevTrackCandidate({
      queue: curQueue,
      currentIndex: currentIndexRef.current,
      currentTime: effectiveTime,
      repeatMode: repeatModeRef.current,
      isShuffle: isShuffleRef.current,
      navHistory: shuffleNavHistoryRef.current,
      badUrls: badUrlsRef.current
    });

    if (decision.action === 'restart-current') {
      seekTo(0);
      return;
    }

    if (decision.action === 'play-index' && curQueue[decision.index]) {
      if (typeof decision.trimHistoryTo === 'number') {
        shuffleNavHistoryRef.current = shuffleNavHistoryRef.current.slice(0, decision.trimHistoryTo);
      }
      playTrack(curQueue[decision.index], null, { fromQueue: true, queueIndex: decision.index });
    }
  }, [playTrack, seekTo]);

  const resumePlayback = useCallback(() => {
    const audio = audioRef.current;
    const track = currentTrackRef.current;
    if (!audio || !track) return;

    consecutiveErrorCountRef.current = 0;
    setPlayerMediaMode('song');
    syncMediaSessionMetadata(track, 'playing');

    if (!audio.src || audio.src === '' || audio.src === 'about:blank') {
      audio.src = track.audioUrl || LOCAL_CATALOG[0].audioUrl;
    }
    audio.playbackRate = playbackRateRef.current;

    const p = audio.play();
    if (p !== undefined) {
      p.then(() => {
        clearSwitchGuard();
        setIsPlaying(true);
        isPlayingRef.current = true;
        if (typeof window !== 'undefined' && 'mediaSession' in navigator) {
          try {
            navigator.mediaSession.playbackState = 'playing';
          } catch {
            // ignore
          }
        }
      }).catch(err => {
        if (err.name === 'AbortError') return;
        console.warn('Play error:', err);
        setIsPlaying(false);
        isPlayingRef.current = false;
      });
    }
  }, [clearSwitchGuard, syncMediaSessionMetadata]);

  const pausePlayback = useCallback(() => {
    const audio = audioRef.current;
    clearSwitchGuard();
    if (audio && !audio.paused) {
      audio.pause();
    }
    setIsPlaying(false);
    isPlayingRef.current = false;
    if (typeof window !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = 'paused';
      } catch {
        // ignore
      }
    }
    persistLastSession();
  }, [clearSwitchGuard, persistLastSession]);

  const stopPlayback = useCallback(() => {
    const audio = audioRef.current;
    clearSwitchGuard();
    if (audio) {
      audio.pause();
      try {
        audio.currentTime = 0;
      } catch {
        // ignore
      }
    }
    setCurrentTime(0);
    currentTimeRef.current = 0;
    setIsPlaying(false);
    isPlayingRef.current = false;
    if (typeof window !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = 'paused';
      } catch {
        // ignore
      }
    }
    persistLastSession({ currentTime: 0 });
  }, [clearSwitchGuard, persistLastSession]);

  const togglePlay = useCallback(() => {
    const track = currentTrackRef.current;
    if (!track) return;

    if (isPlayingRef.current) {
      pausePlayback();
    } else {
      resumePlayback();
    }
  }, [pausePlayback, resumePlayback]);

  const seekForward10 = useCallback(() => {
    const audio = audioRef.current;
    const cur = (audio && !isNaN(audio.currentTime) && audio.currentTime >= 0)
      ? audio.currentTime
      : currentTimeRef.current;
    seekTo(cur + 10);
  }, [seekTo]);

  const seekBackward10 = useCallback(() => {
    const audio = audioRef.current;
    const cur = (audio && !isNaN(audio.currentTime) && audio.currentTime >= 0)
      ? audio.currentTime
      : currentTimeRef.current;
    seekTo(cur - 10);
  }, [seekTo]);

  const setVolumeLevel = useCallback((val) => {
    const safeVol = Math.max(0, Math.min(1, val));
    const audio = audioRef.current;
    if (audio) audio.volume = safeVol;
    setVolume(safeVol);
    volumeRef.current = safeVol;
    setIsMuted(safeVol === 0);
    isMutedRef.current = safeVol === 0;
    try {
      localStorage.setItem(STORAGE_KEYS.VOLUME, String(safeVol));
    } catch {
      // ignore
    }
  }, []);

  const toggleMute = useCallback(() => {
    const audio = audioRef.current;
    if (isMutedRef.current) {
      const target = volumeRef.current > 0 ? volumeRef.current : 0.85;
      if (audio) audio.volume = target;
      setVolume(target);
      volumeRef.current = target;
      setIsMuted(false);
      isMutedRef.current = false;
    } else {
      if (audio) audio.volume = 0;
      setIsMuted(true);
      isMutedRef.current = true;
    }
  }, []);

  const setPlaybackRate = useCallback((rate) => {
    const audio = audioRef.current;
    if (audio) {
      audio.defaultPlaybackRate = rate;
      audio.playbackRate = rate;
      setPlaybackRateState(rate);
      playbackRateRef.current = rate;
      const liveDur = (audio.duration && Number.isFinite(audio.duration) && audio.duration > 0)
        ? audio.duration
        : durationRef.current;
      syncMediaSessionPosition(audio.currentTime || currentTimeRef.current, liveDur, rate);
      showToast(`Playback speed set to ${rate}x`);
    }
  }, [showToast, syncMediaSessionPosition]);

  const setTimerMinutes = useCallback((mins) => {
    if (sleepTimerIntervalRef.current) {
      clearInterval(sleepTimerIntervalRef.current);
      sleepTimerIntervalRef.current = null;
    }
    lastSleepMinsRef.current = null;

    if (!mins) {
      setSleepTimer(null);
      showToast('Sleep timer turned off');
      return;
    }

    if (mins === 'end') {
      setSleepTimer('end');
      showToast('Music will stop after this song');
      return;
    }

    lastSleepMinsRef.current = mins;
    setSleepTimer(mins);
    showToast(`Sleep timer set for ${mins} minutes`);
    let secondsLeft = mins * 60;
    sleepTimerIntervalRef.current = setInterval(() => {
      secondsLeft -= 1;
      if (secondsLeft <= 0) {
        clearInterval(sleepTimerIntervalRef.current);
        sleepTimerIntervalRef.current = null;
        lastSleepMinsRef.current = null;
        setSleepTimer(null);
        pausePlayback();
      } else {
        const nextMins = Math.ceil(secondsLeft / 60);
        if (nextMins !== lastSleepMinsRef.current) {
          lastSleepMinsRef.current = nextMins;
          setSleepTimer(nextMins);
        }
      }
    }, 1000);
  }, [pausePlayback, showToast]);

  const toggleLike = useCallback((trackInput) => {
    const trackObj = typeof trackInput === 'object'
      ? trackInput
      : (currentTrackRef.current?.id === trackInput
          ? currentTrackRef.current
          : queueRef.current.find(t => t.id === trackInput) ||
            LOCAL_CATALOG.find(t => t.id === trackInput));

    const targetId = typeof trackInput === 'string' ? trackInput : trackInput?.id;
    if (!targetId) return;

    const alreadyLiked = likedTrackIdsRef.current.has(targetId);
    showToast(alreadyLiked ? 'Removed from Liked Songs' : 'Added to Liked Songs');

    setLikedTracks(prev => {
      const exists = prev.some(t => t.id === targetId);
      let updated;
      if (exists) {
        updated = prev.filter(t => t.id !== targetId);
      } else {
        const toSave = trackObj || { id: targetId, title: 'Liked Track', artist: 'Artist', artwork: LOCAL_CATALOG[0].artwork };
        updated = [toSave, ...prev];
      }
      try {
        localStorage.setItem(STORAGE_KEYS.LIKED, JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
  }, [showToast]);

  // Direct HTML5 Audio Events & OS MediaSession Bindings (single persistent engine)
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volumeRef.current;

    const findOfflineCachedTrack = async (excludeSrc) => {
      if (typeof caches === 'undefined') return null;
      try {
        const cache = await caches.open('flipkart-music-audio-v1');
        const curQueue = queueRef.current || [];
        const pool = [...curQueue.slice(currentIndexRef.current + 1), ...curQueue, ...LOCAL_CATALOG];
        for (let i = 0; i < pool.length; i++) {
          const item = pool[i];
          if (!item?.audioUrl || item.audioUrl === excludeSrc) continue;
          const match = await cache.match(item.audioUrl);
          if (match) {
            const qIdx = curQueue.findIndex(q => q.id === item.id);
            return { track: item, qIdx };
          }
        }
      } catch {
        // ignore CacheStorage read failures
      }
      return null;
    };

    const onPlay = () => {
      clearSwitchGuard();
      setIsPlaying(true);
      isPlayingRef.current = true;
      setIsBuffering(false);
      if (typeof window !== 'undefined' && 'mediaSession' in navigator) {
        try {
          navigator.mediaSession.playbackState = 'playing';
        } catch {
          // ignore
        }
      }
    };

    // Handles explicit user pause AND OS interruptions (incoming calls, another app audio focus, headphone disconnect)
    const onPause = () => {
      if (isSwitchingTrackRef.current || audio.ended) return;
      setIsPlaying(false);
      isPlayingRef.current = false;
      setIsBuffering(false);
      if (typeof window !== 'undefined' && 'mediaSession' in navigator) {
        try {
          navigator.mediaSession.playbackState = 'paused';
        } catch {
          // ignore
        }
      }
      persistLastSession();
    };

    const onTimeUpdate = () => {
      const curPos = audio.currentTime;
      if (curPos !== undefined && Number.isFinite(curPos)) {
        setCurrentTime(curPos);
        currentTimeRef.current = curPos;
      }
      const liveDur = (audio.duration && !isNaN(audio.duration) && audio.duration > 0)
        ? audio.duration
        : durationRef.current;
      if (audio.duration && !isNaN(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
        durationRef.current = audio.duration;
      }

      const now = Date.now();
      if (now - lastPositionSyncAtRef.current >= 1000 && curPos !== undefined) {
        lastPositionSyncAtRef.current = now;
        syncMediaSessionPosition(curPos, liveDur, playbackRateRef.current);
      }

      // Throttle localStorage persistence during steady playback to avoid main-thread JSON thrashing
      if (now - lastSessionSaveAtRef.current >= SESSION_SAVE_THROTTLE_MS && currentTrackRef.current) {
        lastSessionSaveAtRef.current = now;
        persistLastSession({ currentTime: curPos });
      }

      // Pre-cache current track once played steadily (>3s), and pre-cache next track near end (<=22s left) for instant lockscreen transition
      const curTrack = currentTrackRef.current;
      if (curPos > 3 && curTrack?.audioUrl) {
        requestSwAudioPrecache(curTrack.audioUrl);
      }
      if (liveDur > 0 && curPos > 0 && (liveDur - curPos <= 22 || curPos / liveDur >= 0.75)) {
        const curQ = queueRef.current || [];
        const nextIdx = currentIndexRef.current + 1;
        const nextCandidate = nextIdx < curQ.length
          ? curQ[nextIdx]
          : (repeatModeRef.current === 'all' ? curQ[0] : null);
        if (nextCandidate?.audioUrl && !badUrlsRef.current.has(nextCandidate.audioUrl)) {
          requestSwAudioPrecache(nextCandidate.audioUrl);
        }
      }
    };

    const onLoadedMetadata = () => {
      if (playbackRateRef.current && audio.playbackRate !== playbackRateRef.current) {
        audio.playbackRate = playbackRateRef.current;
      }
      if (audio.duration && !isNaN(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
        durationRef.current = audio.duration;
        if (pendingResumeTimeRef.current !== null && pendingResumeTimeRef.current < audio.duration) {
          const resumeAt = pendingResumeTimeRef.current;
          pendingResumeTimeRef.current = null;
          try {
            audio.currentTime = resumeAt;
            setCurrentTime(resumeAt);
            currentTimeRef.current = resumeAt;
          } catch {
            // ignore seek error on initial load
          }
        }
        syncMediaSessionPosition(audio.currentTime || 0, audio.duration, playbackRateRef.current);
      }
    };

    const onWaiting = () => setIsBuffering(true);
    const onPlaying = () => {
      clearSwitchGuard();
      consecutiveErrorCountRef.current = 0;
      setIsBuffering(false);
      setIsPlaying(true);
      isPlayingRef.current = true;
      if (typeof window !== 'undefined' && 'mediaSession' in navigator) {
        try {
          navigator.mediaSession.playbackState = 'playing';
        } catch {
          // ignore
        }
      }
      const liveDur = (audio.duration && !isNaN(audio.duration) && audio.duration > 0)
        ? audio.duration
        : durationRef.current;
      syncMediaSessionPosition(audio.currentTime || 0, liveDur, playbackRateRef.current);
    };

    const onEnded = () => {
      if (sleepTimerRef.current === 'end') {
        clearSwitchGuard();
        setIsPlaying(false);
        isPlayingRef.current = false;
        if (typeof window !== 'undefined' && 'mediaSession' in navigator) {
          try {
            navigator.mediaSession.playbackState = 'paused';
          } catch {
            // ignore
          }
        }
        setSleepTimer(null);
        return;
      }
      isSwitchingTrackRef.current = true;
      handleNextTrack({ fromEnded: true });
    };

    const onError = async () => {
      const reqSnapshot = playRequestIdRef.current;
      const failedSrc = audio.src;
      clearSwitchGuard();
      setIsBuffering(false);

      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (!isOffline && failedSrc) {
        addToBoundedSet(badUrlsRef, failedSrc, MAX_BAD_URLS);
      }

      consecutiveErrorCountRef.current += 1;

      if (isOffline && consecutiveErrorCountRef.current <= 2) {
        const offlineHit = await findOfflineCachedTrack(failedSrc);
        if (playRequestIdRef.current !== reqSnapshot) return;
        if (offlineHit?.track) {
          if (offlineHit.qIdx !== -1) {
            playTrack(offlineHit.track, null, { fromQueue: true, queueIndex: offlineHit.qIdx });
          } else {
            playTrack(offlineHit.track);
          }
          showToast(`Offline mode: Playing cached "${offlineHit.track.title}"`);
          return;
        }
      }

      if (isOffline) {
        setIsPlaying(false);
        isPlayingRef.current = false;
        if (typeof window !== 'undefined' && 'mediaSession' in navigator) {
          try {
            navigator.mediaSession.playbackState = 'paused';
          } catch {
            // ignore
          }
        }
        showToast('Network unavailable — connect to stream or play cached songs');
        return;
      }

      if (consecutiveErrorCountRef.current >= 3) {
        setIsPlaying(false);
        isPlayingRef.current = false;
        if (typeof window !== 'undefined' && 'mediaSession' in navigator) {
          try {
            navigator.mediaSession.playbackState = 'paused';
          } catch {
            // ignore
          }
        }
        showToast('Playback interrupted — tap Play to retry');
        return;
      }

      if (playRequestIdRef.current === reqSnapshot) {
        handleNextTrack();
      }
    };

    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    const mediaActions = [
      ['play', resumePlayback],
      ['pause', pausePlayback],
      ['stop', stopPlayback],
      ['previoustrack', handlePrevTrack],
      ['nexttrack', () => handleNextTrack()],
      ['seekforward', seekForward10],
      ['seekbackward', seekBackward10],
      ['seekto', (details) => {
        if (details && typeof details.seekTime === 'number') {
          seekTo(details.seekTime);
        }
      }]
    ];

    if (typeof window !== 'undefined' && 'mediaSession' in navigator) {
      mediaActions.forEach(([action, handler]) => {
        try {
          navigator.mediaSession.setActionHandler(action, handler);
        } catch {
          // ignore unsupported handlers
        }
      });
    }

    return () => {
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);

      if (typeof window !== 'undefined' && 'mediaSession' in navigator) {
        mediaActions.forEach(([action]) => {
          try {
            navigator.mediaSession.setActionHandler(action, null);
          } catch {
            // ignore
          }
        });
      }
    };
  }, [clearSwitchGuard, handleNextTrack, handlePrevTrack, pausePlayback, persistLastSession, playTrack, requestSwAudioPrecache, resumePlayback, seekBackward10, seekForward10, seekTo, showToast, stopPlayback, syncMediaSessionPosition]);

  // Network Online/Offline recovery + cleanup on unmount
  useEffect(() => {
    const onOnline = () => {
      badUrlsRef.current.clear();
      consecutiveErrorCountRef.current = 0;
      showToast('Back online — high-speed 320kbps streaming ready');
    };
    const onOffline = () => {
      showToast('Offline mode — cached songs remain playable');
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [showToast]);

  // Global Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        const cur = audioRef.current && !isNaN(audioRef.current.currentTime)
          ? audioRef.current.currentTime
          : currentTimeRef.current;
        seekTo(cur + 5);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        const cur = audioRef.current && !isNaN(audioRef.current.currentTime)
          ? audioRef.current.currentTime
          : currentTimeRef.current;
        seekTo(cur - 5);
      } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        setVolumeLevel(Math.min(1, volumeRef.current + 0.05));
      } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        setVolumeLevel(Math.max(0, volumeRef.current - 0.05));
      } else if (e.code === 'KeyM') {
        e.preventDefault();
        toggleMute();
      } else if (e.code === 'KeyL') {
        if (currentTrackRef.current) {
          toggleLike(currentTrackRef.current);
        }
      } else if (e.code === 'KeyF') {
        setIsExpandedPlayerOpen(prev => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [seekTo, setVolumeLevel, toggleLike, toggleMute, togglePlay]);

  // Save exact playback state across tab hide / activity recreation / foreground return + release timers on unmount
  useEffect(() => {
    const audioInstance = audioRef.current;
    const saveNow = () => persistLastSession();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        persistLastSession();
      } else if (document.visibilityState === 'visible') {
        const audio = audioInstance;
        const track = currentTrackRef.current;
        if (audio && track) {
          const livePaused = audio.paused;
          setIsPlaying(!livePaused);
          isPlayingRef.current = !livePaused;
          if (!isNaN(audio.currentTime)) {
            setCurrentTime(audio.currentTime);
            currentTimeRef.current = audio.currentTime;
          }
          syncMediaSessionMetadata(track, livePaused ? 'paused' : 'playing');
          const liveDur = (audio.duration && Number.isFinite(audio.duration) && audio.duration > 0)
            ? audio.duration
            : durationRef.current;
          syncMediaSessionPosition(audio.currentTime || 0, liveDur, playbackRateRef.current);
        }
      }
    };

    window.addEventListener('beforeunload', saveNow);
    window.addEventListener('pagehide', saveNow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('beforeunload', saveNow);
      window.removeEventListener('pagehide', saveNow);
      document.removeEventListener('visibilitychange', onVisibility);
      if (sleepTimerIntervalRef.current) clearInterval(sleepTimerIntervalRef.current);
      if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
      if (switchGuardTimerRef.current) clearTimeout(switchGuardTimerRef.current);
      if (audioPrefetchTimerRef.current) clearTimeout(audioPrefetchTimerRef.current);
      if (audioPrefetchAbortRef.current) audioPrefetchAbortRef.current.abort();
      if (searchAbortRef.current) searchAbortRef.current.abort();
      if (audioInstance) {
        audioInstance.pause();
      }
    };
  }, [persistLastSession, syncMediaSessionMetadata, syncMediaSessionPosition]);

  const addToQueue = useCallback((track) => {
    if (!track) return;
    const flagged = { ...track, _userQueued: true };
    setQueue(prev => {
      const curIdx = currentIndexRef.current;
      const ahead = prev.slice(curIdx + 1);
      if (isTrackAlreadyInQueue(ahead, track)) {
        return prev;
      }
      const next = [...prev, flagged];
      queueRef.current = next;
      persistLastSession({ queue: next, currentIndex: curIdx });
      return next;
    });
    showToast(`Added "${track.title}" to queue`);
  }, [persistLastSession, showToast]);

  const playNextInQueue = useCallback((track) => {
    if (!track) return;
    const flagged = { ...track, _userQueued: true };
    setQueue(prev => {
      const curIdx = currentIndexRef.current;
      const insertPos = curIdx + 1;
      const before = prev.slice(0, insertPos);
      const trackCanon = getCanonicalTitle(track.title);
      const after = prev.slice(insertPos).filter(
        t => t.id !== track.id && (!trackCanon || getCanonicalTitle(t.title) !== trackCanon)
      );
      const next = [...before, flagged, ...after];
      queueRef.current = next;
      visitedShuffleIndicesRef.current.delete(insertPos);
      scheduleAdjacentAudioPrefetch(next, curIdx);
      persistLastSession({ queue: next, currentIndex: curIdx });
      return next;
    });
    showToast(`Playing "${track.title}" next`);
  }, [persistLastSession, scheduleAdjacentAudioPrefetch, showToast]);

  const removeFromQueue = useCallback((idx) => {
    const curIdx = currentIndexRef.current;
    if (idx === curIdx || idx < 0 || idx >= queueRef.current.length) return;
    const nextIdx = idx < curIdx ? curIdx - 1 : curIdx;

    setQueue(prev => {
      if (idx < 0 || idx >= prev.length) return prev;
      const copy = [...prev];
      copy.splice(idx, 1);
      queueRef.current = copy;

      // Re-index shuffle visited & back stack cleanly when an entry shifts
      const remappedVisited = new Set();
      visitedShuffleIndicesRef.current.forEach(v => {
        if (v < idx) remappedVisited.add(v);
        else if (v > idx) remappedVisited.add(v - 1);
      });
      visitedShuffleIndicesRef.current = remappedVisited;
      shuffleNavHistoryRef.current = shuffleNavHistoryRef.current
        .filter(h => h !== idx)
        .map(h => (h > idx ? h - 1 : h));

      persistLastSession({ queue: copy, currentIndex: nextIdx });
      return copy;
    });

    if (idx < curIdx) {
      setCurrentIndex(nextIdx);
      currentIndexRef.current = nextIdx;
    }
  }, [persistLastSession]);

  // Custom Playlist Operations
  const createPlaylist = useCallback((name) => {
    const clean = (name || '').trim();
    if (!clean) return null;
    const newPl = {
      id: `user-pl-${Date.now()}`,
      name: clean,
      songs: []
    };
    setUserPlaylists(prev => {
      const updated = [newPl, ...prev];
      try {
        localStorage.setItem(STORAGE_KEYS.PLAYLISTS, JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
    showToast(`Playlist "${clean}" created`);
    return newPl;
  }, [showToast]);

  const addTrackToPlaylist = useCallback((playlistId, track) => {
    if (!playlistId || !track) return;
    setUserPlaylists(prev => {
      const updated = prev.map(pl => {
        if (pl.id !== playlistId) return pl;
        if (pl.songs.some(s => s.id === track.id)) return pl;
        return { ...pl, songs: [...pl.songs, track] };
      });
      try {
        localStorage.setItem(STORAGE_KEYS.PLAYLISTS, JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
    showToast(`Added "${track.title}" to playlist`);
  }, [showToast]);

  const removeTrackFromPlaylist = useCallback((playlistId, trackId) => {
    setUserPlaylists(prev => {
      const updated = prev.map(pl => {
        if (pl.id !== playlistId) return pl;
        return { ...pl, songs: pl.songs.filter(s => s.id !== trackId) };
      });
      try {
        localStorage.setItem(STORAGE_KEYS.PLAYLISTS, JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
  }, []);

  const deletePlaylist = useCallback((playlistId) => {
    setUserPlaylists(prev => {
      const updated = prev.filter(pl => pl.id !== playlistId);
      try {
        localStorage.setItem(STORAGE_KEYS.PLAYLISTS, JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
    showToast('Playlist deleted');
  }, [showToast]);

  const handleSearch = useCallback(async (query, autoPlayTop = false) => {
    const reqId = ++searchRequestIdRef.current;
    if (searchAbortRef.current) {
      searchAbortRef.current.abort();
      searchAbortRef.current = null;
    }

    setSearchQuery(query);
    if (!query || !query.trim()) {
      setIsSearching(false);
      setSearchResults({
        topResult: null,
        songs: [],
        albums: [],
        artists: [],
        playlists: []
      });
      return;
    }

    const controller = new AbortController();
    searchAbortRef.current = controller;
    setIsSearching(true);

    const results = await searchMusic(query, { signal: controller.signal });
    if (searchRequestIdRef.current !== reqId || controller.signal.aborted || !results) return;
    setSearchResults(results);
    setIsSearching(false);

    if (autoPlayTop && results?.songs?.[0]) {
      playTrack(results.songs[0], null, { sourceName: `${results.songs[0].title} Radio` });
    }
  }, [playTrack]);

  const clearHistory = useCallback(() => {
    setHistory([]);
    try {
      localStorage.removeItem(STORAGE_KEYS.HISTORY);
    } catch {
      // ignore
    }
    showToast('Listening history cleared');
  }, [showToast]);

  const setIsShuffle = useCallback((val) => {
    setIsShuffleState(val);
    isShuffleRef.current = val;
    if (val) {
      visitedShuffleIndicesRef.current = new Set([currentIndexRef.current]);
      shuffleNavHistoryRef.current = [];
    } else {
      shuffleNavHistoryRef.current = [];
    }
    persistLastSession({ isShuffle: val });
    showToast(val ? 'Shuffle enabled (Zero-repeat smart shuffle)' : 'Shuffle turned off');
  }, [persistLastSession, showToast]);

  const setRepeatMode = useCallback((mode) => {
    setRepeatModeState(mode);
    repeatModeRef.current = mode;
    persistLastSession({ repeatMode: mode });
    const label = mode === 'one' ? 'Repeat: Current Song' : mode === 'all' ? 'Repeat: Queue' : 'Repeat: Off';
    showToast(label);
  }, [persistLastSession, showToast]);

  const contextValue = useMemo(() => ({
    audioRef,
    currentTrack,
    isPlaying,
    isBuffering,
    currentTime,
    duration,
    volume,
    isMuted,
    playbackRate,
    audioQuality,
    sleepTimer,
    playerMediaMode,
    isFullSongEngine,
    queue,
    queueSource,
    isPlaylistQueue,
    history,
    currentIndex,
    isShuffle,
    repeatMode,
    likedTracks,
    likedTrackIds,
    userPlaylists,
    isExpandedPlayerOpen,
    expandedTab,
    toastMessage,
    searchQuery,
    isSearching,
    searchResults,
    activeFilter,
    relatedData,
    isAutoplay,

    playTrack,
    startRadio,
    refreshRelatedQueue,
    togglePlay,
    handleNextTrack,
    handlePrevTrack,
    seekTo,
    seekForward10,
    seekBackward10,
    setVolumeLevel,
    toggleMute,
    toggleLike,
    setPlaybackRate,
    setAudioQuality,
    setTimerMinutes,
    setIsAutoplay,
    addToQueue,
    playNextInQueue,
    removeFromQueue,
    createPlaylist,
    addTrackToPlaylist,
    removeTrackFromPlaylist,
    deletePlaylist,
    clearHistory,
    showToast,
    setIsShuffle,
    setRepeatMode,
    setPlayerMediaMode,
    setIsExpandedPlayerOpen,
    setExpandedTab,
    handleSearch,
    setActiveFilter
  }), [
    activeFilter,
    addToQueue,
    addTrackToPlaylist,
    audioQuality,
    clearHistory,
    createPlaylist,
    currentIndex,
    currentTime,
    currentTrack,
    deletePlaylist,
    duration,
    expandedTab,
    handleNextTrack,
    handlePrevTrack,
    handleSearch,
    history,
    isAutoplay,
    isBuffering,
    isExpandedPlayerOpen,
    isFullSongEngine,
    isMuted,
    isPlaying,
    isPlaylistQueue,
    isShuffle,
    likedTrackIds,
    likedTracks,
    playNextInQueue,
    playTrack,
    playbackRate,
    playerMediaMode,
    queue,
    queueSource,
    refreshRelatedQueue,
    relatedData,
    removeFromQueue,
    removeTrackFromPlaylist,
    repeatMode,
    searchQuery,
    searchResults,
    isSearching,
    seekBackward10,
    seekForward10,
    seekTo,
    setAudioQuality,
    setIsAutoplay,
    setIsShuffle,
    setPlaybackRate,
    setRepeatMode,
    setTimerMinutes,
    setVolumeLevel,
    showToast,
    sleepTimer,
    startRadio,
    toastMessage,
    toggleLike,
    toggleMute,
    togglePlay,
    userPlaylists,
    volume
  ]);

  return (
    <PlayerContext.Provider value={contextValue}>
      {children}
    </PlayerContext.Provider>
  );
}

export function usePlayer() {
  return useContext(PlayerContext);
}
