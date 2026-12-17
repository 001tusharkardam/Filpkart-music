import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { LOCAL_CATALOG } from '../services/localCatalog';
import {
  searchMusic,
  fetchRelatedMusic,
  getInstantRelatedTracks,
  deduplicateTracks,
  extractDedupKeys,
  isTrackExcluded,
  getCanonicalTitle
} from '../services/musicApi';

const PlayerContext = createContext();

const STORAGE_KEYS = {
  HISTORY: 'fm_v2_history',
  LIKED: 'fm_v2_liked',
  PLAYLISTS: 'fm_v2_playlists',
  VOLUME: 'fm_v2_volume',
  LAST_SESSION: 'fm_v2_last_session'
};

function readJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore storage errors
  }
  return fallback;
}

export function PlayerProvider({ children }) {
  const audioRef = useRef(new Audio());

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

  // Media mode ('song' | 'video')
  const [playerMediaMode, setPlayerMediaMode] = useState('song');
  const [isFullSongEngine] = useState(true);

  // Restore last queue if present, otherwise empty until user picks a song (zero pre-saved clutter)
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

  const [currentIndex, setCurrentIndex] = useState(() => Number(initialSession?.currentIndex) || 0);
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState('off'); // 'off' | 'all' | 'one'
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

  // Refs synced via effect to eliminate stale closures & satisfy React rules cleanly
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

  // Anti-repeat & Bad Stream tracking across current listening session
  const playedKeysRef = useRef(
    new Set(initialSession?.track ? extractDedupKeys(initialSession.track) : [])
  );
  const playedOrderRef = useRef(initialSession?.track ? [initialSession.track] : []);
  const badUrlsRef = useRef(new Set());
  const playRequestIdRef = useRef(0);
  const searchRequestIdRef = useRef(0);
  const radioFetchSeedRef = useRef(null);
  const isSwitchingTrackRef = useRef(false);
  const lastPositionSyncAtRef = useRef(0);
  const pendingResumeTimeRef = useRef(
    initialSession?.track && Number(initialSession.currentTime) > 0
      ? Number(initialSession.currentTime)
      : null
  );
  const lastSessionSaveAtRef = useRef(0);
  const queueSourceRef = useRef(queueSource);
  useEffect(() => { queueSourceRef.current = queueSource; }, [queueSource]);
  const likedTrackIdsRef = useRef(likedTrackIds);
  useEffect(() => { likedTrackIdsRef.current = likedTrackIds; }, [likedTrackIds]);

  const persistLastSession = useCallback((override = {}) => {
    const track = 'track' in override ? override.track : currentTrackRef.current;
    if (!track) return;
    try {
      const payload = {
        track,
        currentTime: override.currentTime !== undefined ? override.currentTime : currentTimeRef.current,
        duration: override.duration !== undefined ? override.duration : durationRef.current,
        queue: (override.queue || queueRef.current || []).slice(0, 25),
        currentIndex: override.currentIndex !== undefined ? override.currentIndex : currentIndexRef.current,
        queueSource: override.queueSource || queueSourceRef.current,
        isPlaylistQueue: override.isPlaylistQueue !== undefined ? override.isPlaylistQueue : isPlaylistQueueRef.current,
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
      const artworkList = artUrl
        ? [
            { src: artUrl, sizes: '512x512' },
            { src: artUrl, sizes: '256x256' },
            { src: artUrl, sizes: '128x128' }
          ]
        : [];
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

  // Pre-warm upcoming track artworks in browser image cache so notification switches are instant without white flashes
  useEffect(() => {
    if (typeof Image === 'undefined' || !Array.isArray(queue) || queue.length === 0) return;
    const upcoming = [queue[currentIndex], queue[currentIndex + 1], queue[currentIndex + 2]].filter(Boolean);
    upcoming.forEach(item => {
      if (item.artwork) {
        const img = new Image();
        img.decoding = 'async';
        img.src = item.artwork;
      }
    });
  }, [queue, currentIndex]);

  // Preload restored last-played track metadata + OS MediaSession on initial mount without autoplaying
  useEffect(() => {
    const audio = audioRef.current;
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
    // Keep anti-repeat history bounded to last ~65 songs so endless sessions never stall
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
  //   fromQueue: true when clicking directly inside Up Next or pressing Next/Prev
  //   queueIndex: exact index when navigating inside existing queue
  //   sourceName: label displayed in Up Next header
  const playTrack = useCallback((track, newQueue = null, options = {}) => {
    if (!track) return;
    const audio = audioRef.current;
    const requestId = ++playRequestIdRef.current;

    // Keep OS AudioFocus & MediaSession alive across track transitions (never call audio.pause()/audio.load() here)
    isSwitchingTrackRef.current = true;

    // Switching to audio playback cleanly exits broken/silent video overlay state
    setPlayerMediaMode('song');
    pendingResumeTimeRef.current = null;

    setCurrentTime(0);
    currentTimeRef.current = 0;

    // Update OS lockscreen / notification metadata IMMEDIATELY before swapping stream
    const nextDur = track.durationMs ? Math.floor(track.durationMs / 1000) : durationRef.current;
    syncMediaSessionMetadata(track, 'playing');
    syncMediaSessionPosition(0, nextDur > 0 ? nextDur : 210, playbackRateRef.current);

    // Record track in session anti-repeat memory
    recordPlayedTrack(track);

    const { keepQueue = false, fromQueue = false, queueIndex = null, sourceName = null } = options;

    let savedQueue = queueRef.current;
    let savedIndex = currentIndexRef.current;
    let savedSource = sourceName || queueSourceRef.current;
    let savedIsPlaylist = isPlaylistQueueRef.current;

    if (fromQueue && queueIndex !== null && queueRef.current[queueIndex]) {
      setCurrentIndex(queueIndex);
      currentIndexRef.current = queueIndex;
      savedIndex = queueIndex;
    } else if (keepQueue && Array.isArray(newQueue) && newQueue.length > 0) {
      // Deduplicated Curated Playlist / Album / Mix queue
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
      savedQueue = assembled;
      savedIndex = targetIdx;
      savedIsPlaylist = true;
    } else {
      // Playing ANY individual song (Home card, Spotlight, Search result, Related song, History)
      // Immediately build a fresh Song-Related Radio Queue so Next ALWAYS plays related tracks!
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
      // Mark that live JioSaavn related tracks should upgrade the tail once fetched
      radioFetchSeedRef.current = `song:${track.id}:${requestId}`;
      savedQueue = radioSeedQueue;
      savedIndex = 0;
      savedIsPlaylist = false;
    }

    // Add to listening history & persist in localStorage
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

    setCurrentTrack(track);
    currentTrackRef.current = track;

    // Resolve valid audio stream
    let src = track.audioUrl;
    if (!src || badUrlsRef.current.has(src)) {
      const fallbackRelated = getInstantRelatedTracks(track);
      src = fallbackRelated[0]?.audioUrl || LOCAL_CATALOG[0].audioUrl;
    }

    if (track.durationMs) {
      setDuration(nextDur);
      durationRef.current = nextDur;
    }

    persistLastSession({
      track,
      currentTime: 0,
      duration: nextDur,
      queue: savedQueue,
      currentIndex: savedIndex,
      queueSource: savedSource,
      isPlaylistQueue: savedIsPlaylist
    });

    // Swap src directly without audio.pause() or audio.load() so Chrome Android keeps notification active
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
          isSwitchingTrackRef.current = false;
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
          isSwitchingTrackRef.current = false;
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
  }, [persistLastSession, recordPlayedTrack, syncMediaSessionMetadata, syncMediaSessionPosition]);

  // Helper to fetch & upgrade queue with live JioSaavn Related Songs (without repeating!)
  useEffect(() => {
    if (!currentTrack) return;
    let isCancelled = false;
    const activeTrack = currentTrack;
    const expectedSeedPrefix = `song:${activeTrack.id}:`;

    fetchRelatedMusic(activeTrack, playedKeysRef.current).then(res => {
      if (isCancelled || !res) return;
      setRelatedData(res);

      // Build merged pool of genuinely related & unplayed songs
      const freshRelated = deduplicateTracks(
        [...(res.youMightLike || []), ...(res.moreFromArtist || [])],
        playedKeysRef.current,
        { filterDerivatives: true, seedTrack: activeTrack }
      );

      // Compute mode outside state updater so React StrictMode double-invocation never drops Mode A
      const shouldReplaceAutoTail = Boolean(
        !isPlaylistQueueRef.current &&
        radioFetchSeedRef.current &&
        radioFetchSeedRef.current.startsWith(expectedSeedPrefix)
      );
      if (shouldReplaceAutoTail) {
        radioFetchSeedRef.current = null;
      }

      setQueue(prevQueue => {
        const curIdx = currentIndexRef.current;
        const ahead = prevQueue.slice(curIdx + 1);
        const userQueuedAhead = ahead.filter(t => t._userQueued);

        // Build exclusion set containing past + current + user-queued tracks
        const qExclude = new Set(playedKeysRef.current);
        prevQueue.slice(0, curIdx + 1).forEach(t => extractDedupKeys(t).forEach(k => qExclude.add(k)));
        userQueuedAhead.forEach(t => extractDedupKeys(t).forEach(k => qExclude.add(k)));

        const cleanFresh = deduplicateTracks(freshRelated, qExclude).slice(0, 12);
        if (cleanFresh.length === 0) return prevQueue;

        // Mode A: User clicked an individual song -> replace auto-seeded local tail with REAL live JioSaavn related songs
        if (shouldReplaceAutoTail) {
          const base = prevQueue.slice(0, curIdx + 1);
          return [...base, ...userQueuedAhead, ...cleanFresh];
        }

        // Mode B: Playlist or active Radio is running low ahead (<= 3 songs remaining)
        if (isAutoplayRef.current && ahead.length <= 3) {
          ahead.forEach(t => extractDedupKeys(t).forEach(k => qExclude.add(k)));
          const extra = deduplicateTracks(freshRelated, qExclude).slice(0, 8);
          if (extra.length > 0) {
            return [...prevQueue, ...extra];
          }
        }

        return prevQueue;
      });
    });

    return () => {
      isCancelled = true;
    };
  }, [currentTrack]);

  // Explicit "Start Radio" button
  const startRadio = useCallback(async (track) => {
    if (!track) return;
    showToast(`Starting ${track.title} Radio...`);
    playTrack(track, null, { sourceName: `${track.title} Radio` });
  }, [playTrack, showToast]);

  // Refresh upcoming auto-tracks in queue without interrupting current song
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
      return nextQ;
    });
  }, [showToast]);

  // Next Track Engine (Strictly avoids repeating already-played songs!)
  const handleNextTrack = useCallback(async (options = {}) => {
    const { fromEnded = false } = options;

    if (fromEnded && repeatModeRef.current === 'one') {
      const audio = audioRef.current;
      audio.currentTime = 0;
      audio.play().catch(() => {});
      return;
    }

    const curQueue = queueRef.current || [];
    const curIdx = currentIndexRef.current;
    const activeTrack = currentTrackRef.current;

    // Candidate indices strictly after currentIndex (for normal) or anywhere unplayed (for shuffle)
    let chosenIdx = -1;

    if (isShuffleRef.current && curQueue.length > 1) {
      // Pick randomly ONLY among tracks not yet played in this session and not broken
      const unplayedIndices = [];
      for (let i = 0; i < curQueue.length; i++) {
        const cand = curQueue[i];
        if (i === curIdx) continue;
        if (cand.audioUrl && badUrlsRef.current.has(cand.audioUrl)) continue;
        if (!isTrackExcluded(cand, playedKeysRef.current)) {
          unplayedIndices.push(i);
        }
      }

      if (unplayedIndices.length > 0) {
        chosenIdx = unplayedIndices[Math.floor(Math.random() * unplayedIndices.length)];
      }
    } else {
      // Advance sequentially, skipping any track already played in session (unless user queued it or Repeat All is ON)
      for (let i = curIdx + 1; i < curQueue.length; i++) {
        const cand = curQueue[i];
        if (cand.audioUrl && badUrlsRef.current.has(cand.audioUrl)) continue;
        if (cand._userQueued || repeatModeRef.current === 'all' || !isTrackExcluded(cand, playedKeysRef.current)) {
          chosenIdx = i;
          break;
        }
      }
    }

    if (chosenIdx !== -1 && curQueue[chosenIdx]) {
      playTrack(curQueue[chosenIdx], null, { fromQueue: true, queueIndex: chosenIdx });
      return;
    }

    // Queue exhausted!
    if (repeatModeRef.current === 'all' && curQueue.length > 0) {
      // Clear played keys for queue cycle when user explicitly requested Repeat All
      playedKeysRef.current = new Set();
      playTrack(curQueue[0], null, { fromQueue: true, queueIndex: 0 });
      return;
    }

    // Autoplay continuous discovery: fetch MORE unplayed related tracks for the current song!
    if (isAutoplayRef.current && activeTrack) {
      const reqSnapshot = playRequestIdRef.current;
      const liveRel = await fetchRelatedMusic(activeTrack, playedKeysRef.current);
      if (playRequestIdRef.current !== reqSnapshot) return;

      const latestQueue = queueRef.current || [];
      const livePool = deduplicateTracks(
        [...(liveRel?.youMightLike || []), ...(liveRel?.moreFromArtist || [])],
        playedKeysRef.current,
        { filterDerivatives: true, seedTrack: activeTrack }
      ).filter(t => !badUrlsRef.current.has(t.audioUrl));

      if (livePool.length > 0) {
        const updatedQueue = [...latestQueue, ...livePool.slice(0, 10)];
        setQueue(updatedQueue);
        queueRef.current = updatedQueue;
        const nextIndex = latestQueue.length;
        playTrack(updatedQueue[nextIndex], null, { fromQueue: true, queueIndex: nextIndex });
        return;
      }

      // Local similarity fallback for offline edge case
      const localUnplayed = getInstantRelatedTracks(activeTrack, playedKeysRef.current);
      if (localUnplayed.length > 0) {
        const updatedQueue = [...latestQueue, ...localUnplayed];
        setQueue(updatedQueue);
        queueRef.current = updatedQueue;
        const nextIndex = latestQueue.length;
        playTrack(updatedQueue[nextIndex], null, { fromQueue: true, queueIndex: nextIndex });
        return;
      }
    }

    // Absolute last resort if every single online + offline track was heard (>30+ songs): reset session played history EXCEPT currentTrack so a different song plays cleanly
    const currentKeys = new Set(extractDedupKeys(activeTrack));
    playedKeysRef.current = currentKeys;
    playedOrderRef.current = activeTrack ? [activeTrack] : [];
    const freshStart = getInstantRelatedTracks(activeTrack, currentKeys);
    if (freshStart.length > 0) {
      const resetQ = [...curQueue, ...freshStart.slice(0, 6)];
      setQueue(resetQ);
      queueRef.current = resetQ;
      playTrack(resetQ[curQueue.length], null, { fromQueue: true, queueIndex: curQueue.length });
    }
  }, [playTrack]);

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
    const curQueue = queueRef.current;
    if (!curQueue || curQueue.length === 0) return;
    const audio = audioRef.current;
    // Spotify/Apple convention: if >3s into song, restart current song first
    if (audio && audio.currentTime > 3) {
      seekTo(0);
      return;
    }
    const prevIdx = currentIndexRef.current > 0
      ? currentIndexRef.current - 1
      : curQueue.length - 1;
    playTrack(curQueue[prevIdx], null, { fromQueue: true, queueIndex: prevIdx });
  }, [playTrack, seekTo]);

  const resumePlayback = useCallback(() => {
    const audio = audioRef.current;
    const track = currentTrackRef.current;
    if (!track) return;

    setPlayerMediaMode('song');
    syncMediaSessionMetadata(track, 'playing');

    if (!audio.src || audio.src === '' || audio.src === 'about:blank') {
      audio.src = track.audioUrl || LOCAL_CATALOG[0].audioUrl;
    }
    const p = audio.play();
    if (p !== undefined) {
      p.then(() => {
        isSwitchingTrackRef.current = false;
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
  }, [syncMediaSessionMetadata]);

  const pausePlayback = useCallback(() => {
    const audio = audioRef.current;
    isSwitchingTrackRef.current = false;
    audio.pause();
    setIsPlaying(false);
    isPlayingRef.current = false;
    if (typeof window !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = 'paused';
      } catch {
        // ignore
      }
    }
  }, []);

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
    audio.volume = safeVol;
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
      audio.volume = target;
      setVolume(target);
      volumeRef.current = target;
      setIsMuted(false);
      isMutedRef.current = false;
    } else {
      audio.volume = 0;
      setIsMuted(true);
      isMutedRef.current = true;
    }
  }, []);

  const setPlaybackRate = useCallback((rate) => {
    const audio = audioRef.current;
    if (audio) {
      audio.playbackRate = rate;
      setPlaybackRateState(rate);
      playbackRateRef.current = rate;
      showToast(`Playback speed set to ${rate}x`);
    }
  }, [showToast]);

  const setTimerMinutes = useCallback((mins) => {
    if (sleepTimerIntervalRef.current) {
      clearInterval(sleepTimerIntervalRef.current);
      sleepTimerIntervalRef.current = null;
    }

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

    setSleepTimer(mins);
    showToast(`Sleep timer set for ${mins} minutes`);
    let secondsLeft = mins * 60;
    sleepTimerIntervalRef.current = setInterval(() => {
      secondsLeft -= 1;
      if (secondsLeft <= 0) {
        clearInterval(sleepTimerIntervalRef.current);
        sleepTimerIntervalRef.current = null;
        setSleepTimer(null);
        if (audioRef.current) {
          audioRef.current.pause();
          setIsPlaying(false);
        }
      } else {
        setSleepTimer(Math.ceil(secondsLeft / 60));
      }
    }, 1000);
  }, [showToast]);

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

  // Direct HTML5 Audio Events (mounted ONCE cleanly with stable refs)
  useEffect(() => {
    const audio = audioRef.current;
    audio.volume = volumeRef.current;

    const onPlay = () => {
      isSwitchingTrackRef.current = false;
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

    const onPause = () => {
      if (isSwitchingTrackRef.current || audio.ended) return;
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
    };

    const onTimeUpdate = () => {
      if (audio.currentTime !== undefined) {
        setCurrentTime(audio.currentTime);
        currentTimeRef.current = audio.currentTime;
      }
      const liveDur = (audio.duration && !isNaN(audio.duration) && audio.duration > 0)
        ? audio.duration
        : durationRef.current;
      if (audio.duration && !isNaN(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
        durationRef.current = audio.duration;
      }
      const now = Date.now();
      if (now - lastPositionSyncAtRef.current >= 1000 && audio.currentTime !== undefined) {
        lastPositionSyncAtRef.current = now;
        syncMediaSessionPosition(audio.currentTime, liveDur, playbackRateRef.current);
      }
      if (now - lastSessionSaveAtRef.current >= 1500 && currentTrackRef.current) {
        lastSessionSaveAtRef.current = now;
        persistLastSession({ currentTime: audio.currentTime });
      }
    };

    const onLoadedMetadata = () => {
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
      isSwitchingTrackRef.current = false;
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
        isSwitchingTrackRef.current = false;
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

    const onError = () => {
      // Mark failed stream & recover smoothly without skipping intentional switch
      const reqSnapshot = playRequestIdRef.current;
      if (audio.src) {
        badUrlsRef.current.add(audio.src);
      }
      setIsBuffering(false);

      setTimeout(() => {
        if (playRequestIdRef.current === reqSnapshot) {
          handleNextTrack();
        }
      }, 700);
    };

    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    if (typeof window !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.setActionHandler('play', resumePlayback);
        navigator.mediaSession.setActionHandler('pause', pausePlayback);
        navigator.mediaSession.setActionHandler('previoustrack', handlePrevTrack);
        navigator.mediaSession.setActionHandler('nexttrack', () => handleNextTrack());
        navigator.mediaSession.setActionHandler('seekforward', seekForward10);
        navigator.mediaSession.setActionHandler('seekbackward', seekBackward10);
        navigator.mediaSession.setActionHandler('seekto', (details) => {
          if (details && typeof details.seekTime === 'number') {
            seekTo(details.seekTime);
          }
        });
      } catch {
        // ignore unsupported handlers
      }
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
    };
  }, [handleNextTrack, handlePrevTrack, pausePlayback, persistLastSession, resumePlayback, seekBackward10, seekForward10, seekTo, syncMediaSessionPosition]);

  // Global Keyboard Shortcuts (mounted cleanly without tearing down every 250ms)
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

  // Save exact playback state before tab close / background / reload
  useEffect(() => {
    const saveNow = () => persistLastSession();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') persistLastSession();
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
    };
  }, [persistLastSession]);

  const addToQueue = useCallback((track) => {
    if (!track) return;
    const flagged = { ...track, _userQueued: true };
    setQueue(prev => {
      // Avoid putting exact duplicate adjacent/already upcoming
      const ahead = prev.slice(currentIndexRef.current + 1);
      if (ahead.some(t => t.id === track.id)) {
        return prev;
      }
      const next = [...prev, flagged];
      queueRef.current = next;
      return next;
    });
    showToast(`Added "${track.title}" to queue`);
  }, [showToast]);

  const playNextInQueue = useCallback((track) => {
    if (!track) return;
    const flagged = { ...track, _userQueued: true };
    setQueue(prev => {
      const insertPos = currentIndexRef.current + 1;
      const before = prev.slice(0, insertPos);
      // Remove if it appeared later in upcoming tail so it cleanly moves up
      const after = prev.slice(insertPos).filter(t => t.id !== track.id);
      const next = [...before, flagged, ...after];
      queueRef.current = next;
      return next;
    });
    showToast(`Playing "${track.title}" next`);
  }, [showToast]);

  const removeFromQueue = useCallback((idx) => {
    const curIdx = currentIndexRef.current;
    if (idx === curIdx || idx < 0 || idx >= queueRef.current.length) return;
    setQueue(prev => {
      if (idx < 0 || idx >= prev.length) return prev;
      const copy = [...prev];
      copy.splice(idx, 1);
      return copy;
    });
    if (idx < curIdx) {
      const shifted = curIdx - 1;
      setCurrentIndex(shifted);
      currentIndexRef.current = shifted;
    }
  }, []);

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

    setIsSearching(true);
    const results = await searchMusic(query);
    if (searchRequestIdRef.current !== reqId) return;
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

  return (
    <PlayerContext.Provider
      value={{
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
        setIsShuffle: (val) => {
          setIsShuffle(val);
          isShuffleRef.current = val;
          showToast(val ? 'Shuffle enabled (Zero-repeat smart shuffle)' : 'Shuffle turned off');
        },
        setRepeatMode: (mode) => {
          setRepeatMode(mode);
          repeatModeRef.current = mode;
          const label = mode === 'one' ? 'Repeat: Current Song' : mode === 'all' ? 'Repeat: Queue' : 'Repeat: Off';
          showToast(label);
        },
        setPlayerMediaMode,
        setIsExpandedPlayerOpen,
        setExpandedTab,
        handleSearch,
        setActiveFilter
      }}
    >
      {children}
    </PlayerContext.Provider>
  );
}

export function usePlayer() {
  return useContext(PlayerContext);
}
