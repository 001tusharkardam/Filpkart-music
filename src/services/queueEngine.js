import { getCanonicalTitle, isTrackExcluded } from './musicApi.js';

/**
 * Computes a persisted window of up to `maxLen` queue items centered around `currentIndex`
 * so restoring after tab/activity recreation never leaves `currentIndex` out of bounds.
 */
export function computePersistedQueueWindow(queue = [], currentIndex = 0, maxLen = 25) {
  if (!Array.isArray(queue) || queue.length === 0) {
    return { queue: [], currentIndex: 0 };
  }
  const clampedIdx = Math.max(0, Math.min(Number(currentIndex) || 0, queue.length - 1));
  if (queue.length <= maxLen) {
    return { queue, currentIndex: clampedIdx };
  }
  const halfBefore = 8;
  const start = Math.max(0, Math.min(clampedIdx - halfBefore, queue.length - maxLen));
  return {
    queue: queue.slice(start, start + maxLen),
    currentIndex: clampedIdx - start
  };
}

/**
 * Resolves the next action/track index cleanly without resetting playlists or breaking Previous->Next navigation.
 */
export function resolveNextTrackCandidate({
  queue = [],
  currentIndex = 0,
  fromEnded = false,
  isShuffle = false,
  repeatMode = 'off',
  isPlaylistQueue = false,
  isAutoplay = true,
  playedKeys = new Set(),
  badUrls = new Set(),
  visitedShuffleIndices = new Set(),
  randomFn = Math.random
}) {
  if (fromEnded && repeatMode === 'one') {
    return { action: 'replay-current', index: currentIndex };
  }

  if (!Array.isArray(queue) || queue.length === 0) {
    return isAutoplay ? { action: 'need-radio-append', index: -1 } : { action: 'stop', index: -1 };
  }

  const isBad = (t) => Boolean(t?.audioUrl && badUrls.has(t.audioUrl));

  // Shuffle mode: prioritize tracks not yet played in this shuffle pass
  if (isShuffle && queue.length > 1) {
    const candidates = [];
    for (let i = 0; i < queue.length; i++) {
      if (i === currentIndex) continue;
      const cand = queue[i];
      if (!cand || isBad(cand)) continue;
      if (visitedShuffleIndices.has(i)) continue;
      if (!isPlaylistQueue && isTrackExcluded(cand, playedKeys)) continue;
      candidates.push(i);
    }

    if (candidates.length > 0) {
      const picked = candidates[Math.floor(randomFn() * candidates.length)];
      return { action: 'play-index', index: picked, shouldResetCycle: false };
    }

    // All eligible tracks visited in current shuffle cycle
    if (repeatMode === 'all') {
      const cycleCandidates = [];
      for (let i = 0; i < queue.length; i++) {
        if (i === currentIndex) continue;
        if (queue[i] && !isBad(queue[i])) cycleCandidates.push(i);
      }
      if (cycleCandidates.length > 0) {
        const picked = cycleCandidates[Math.floor(randomFn() * cycleCandidates.length)];
        return { action: 'play-index', index: picked, shouldResetCycle: true };
      }
    }

    if (isAutoplay) {
      return { action: 'need-radio-append', index: -1 };
    }
    return { action: 'stop', index: currentIndex };
  }

  // Sequential mode: preserve existing queue order & never skip previously navigated items inside curQueue
  for (let i = currentIndex + 1; i < queue.length; i++) {
    const cand = queue[i];
    if (!cand || isBad(cand)) continue;
    return { action: 'play-index', index: i };
  }

  // Reached end of queue
  if (repeatMode === 'all') {
    for (let i = 0; i < queue.length; i++) {
      if (queue[i] && !isBad(queue[i])) {
        return { action: 'play-index', index: i, shouldResetCycle: true };
      }
    }
  }

  if (isAutoplay) {
    return { action: 'need-radio-append', index: -1 };
  }

  // Repeat is OFF and Autoplay is OFF -> stop cleanly at end of playlist without overwriting it
  return { action: 'stop', index: Math.max(0, Math.min(currentIndex, queue.length - 1)) };
}

/**
 * Resolves the Previous action cleanly (restart after 3s, shuffle back-stack, or sequential step backward).
 */
export function resolvePrevTrackCandidate({
  queue = [],
  currentIndex = 0,
  currentTime = 0,
  repeatMode = 'off',
  isShuffle = false,
  navHistory = [],
  badUrls = new Set()
}) {
  if (!Array.isArray(queue) || queue.length === 0) {
    return { action: 'none', index: -1 };
  }

  if (currentTime > 3) {
    return { action: 'restart-current', index: currentIndex };
  }

  const isBad = (t) => Boolean(t?.audioUrl && badUrls.has(t.audioUrl));

  // If Shuffle is ON (or user jumped non-linearly), honor explicit navigation stack first
  if (isShuffle && Array.isArray(navHistory) && navHistory.length > 0) {
    for (let h = navHistory.length - 1; h >= 0; h--) {
      const targetIdx = navHistory[h];
      if (targetIdx >= 0 && targetIdx < queue.length && targetIdx !== currentIndex && !isBad(queue[targetIdx])) {
        return { action: 'play-index', index: targetIdx, trimHistoryTo: h };
      }
    }
  }

  for (let i = currentIndex - 1; i >= 0; i--) {
    if (queue[i] && !isBad(queue[i])) {
      return { action: 'play-index', index: i };
    }
  }

  // Already at index 0
  if (repeatMode === 'all') {
    for (let i = queue.length - 1; i > 0; i--) {
      if (queue[i] && !isBad(queue[i])) {
        return { action: 'play-index', index: i };
      }
    }
  }

  return { action: 'restart-current', index: 0 };
}

export function isTrackAlreadyInQueue(ahead = [], track) {
  if (!track || !Array.isArray(ahead)) return false;
  const canon = getCanonicalTitle(track.title);
  return ahead.some(t => t.id === track.id || (canon && getCanonicalTitle(t.title) === canon));
}
