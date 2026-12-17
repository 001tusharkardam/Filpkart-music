import React, { useState, useEffect, useRef } from 'react';
import { Play, Pause, Heart, MoreVertical, Plus, ListPlus, Share2, Radio, FolderPlus } from 'lucide-react';
import { usePlayer } from '../context/PlayerContext';

const FALLBACK_ART = 'https://c.saavncdn.com/423/Arijit-Singh-All-Time-Best-Hindi-Hit-Love-Songs-Collection-Hindi-2026-20261008160834-500x500.jpg';

export default function SongList({ songs, title = "Songs", keepQueue = false, queueLabel = null }) {
  const {
    currentTrack,
    isPlaying,
    playTrack,
    startRadio,
    togglePlay,
    likedTrackIds,
    toggleLike,
    addToQueue,
    playNextInQueue,
    userPlaylists,
    addTrackToPlaylist,
    showToast
  } = usePlayer();

  const [activeMenuId, setActiveMenuId] = useState(null);
  const tableRef = useRef(null);

  useEffect(() => {
    const closeMenu = (e) => {
      if (tableRef.current && !tableRef.current.contains(e.target)) {
        setActiveMenuId(null);
      }
    };
    document.addEventListener('mousedown', closeMenu);
    return () => document.removeEventListener('mousedown', closeMenu);
  }, []);

  if (!songs || songs.length === 0) return null;

  const toggleMenu = (e, id) => {
    e.stopPropagation();
    setActiveMenuId(activeMenuId === id ? null : id);
  };

  const handlePlayRow = (song) => {
    if (currentTrack?.id === song.id) {
      togglePlay();
    } else if (keepQueue) {
      playTrack(song, songs, { keepQueue: true, sourceName: queueLabel || title });
    } else {
      // Individual song click launches a genuine Related Song Radio queue
      playTrack(song);
    }
  };

  const handleShare = async (song) => {
    const shareText = `Listening to "${song.title}" by ${song.artist} on Flipkart Music`;
    try {
      if (navigator.share) {
        await navigator.share({ title: song.title, text: shareText, url: window.location.href });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(`${shareText} - ${window.location.href}`);
        showToast(`Copied "${song.title}" share link`);
      }
    } catch {
      // User dismissed native share dialog
    }
    setActiveMenuId(null);
  };

  return (
    <div className="song-list-container" ref={tableRef}>
      {title && <h3 className="section-heading">{title}</h3>}

      <div className="song-table">
        {songs.map((song, index) => {
          const isCurrent = currentTrack?.id === song.id;
          const isCurrentAndPlaying = isCurrent && isPlaying;
          const isLiked = likedTrackIds.has(song.id);

          return (
            <div
              key={`${song.id || index}-${index}`}
              className={`song-row ${isCurrent ? 'playing-row' : ''}`}
              onClick={() => handlePlayRow(song)}
            >
              {/* Left Column: Index or Equalizer or Play Button */}
              <div className="col-index">
                {isCurrentAndPlaying ? (
                  <div className="eq-container">
                    <div className="eq-bar" />
                    <div className="eq-bar" />
                    <div className="eq-bar" />
                  </div>
                ) : (
                  <span className={`row-number ${isCurrent ? 'active-num' : ''}`}>{index + 1}</span>
                )}
                <button
                  className="row-play-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    handlePlayRow(song);
                  }}
                >
                  {isCurrentAndPlaying ? (
                    <Pause size={16} fill="currentColor" />
                  ) : (
                    <Play size={16} fill="currentColor" />
                  )}
                </button>
              </div>

              {/* Artwork & Song Title */}
              <div className="col-title">
                <img
                  src={song.artwork || FALLBACK_ART}
                  onError={(e) => { e.currentTarget.src = FALLBACK_ART; }}
                  alt={song.title}
                  className="song-thumb"
                />
                <div className="song-meta">
                  <div className="title-wrap">
                    <span className="song-name">{song.title}</span>
                    {song.explicit && <span className="explicit-tag">E</span>}
                  </div>
                  <span className="song-artist-mobile">{song.artist}</span>
                </div>
              </div>

              {/* Artist Name */}
              <div className="col-artist">
                <span>{song.artist}</span>
              </div>

              {/* Album Name */}
              <div className="col-album">
                <span>{song.album}</span>
              </div>

              {/* Like Button */}
              <div className="col-like">
                <button
                  className={`like-icon-btn ${isLiked ? 'liked' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleLike(song);
                  }}
                  title={isLiked ? 'Liked' : 'Like'}
                >
                  <Heart size={16} fill={isLiked ? '#ff4757' : 'none'} color={isLiked ? '#ff4757' : 'currentColor'} />
                </button>
              </div>

              {/* Duration */}
              <div className="col-duration">
                <span>{song.duration}</span>
              </div>

              {/* Menu Column */}
              <div className="col-menu">
                <button
                  className="menu-icon-btn"
                  onClick={(e) => toggleMenu(e, song.id)}
                  title="More options"
                >
                  <MoreVertical size={18} />
                </button>

                {activeMenuId === song.id && (
                  <div className="context-menu glass-panel" onClick={(e) => e.stopPropagation()}>
                    <button
                      className="menu-item"
                      onClick={() => {
                        playNextInQueue(song);
                        setActiveMenuId(null);
                      }}
                    >
                      <Plus size={16} />
                      <span>Play next</span>
                    </button>
                    <button
                      className="menu-item"
                      onClick={() => {
                        addToQueue(song);
                        setActiveMenuId(null);
                      }}
                    >
                      <ListPlus size={16} />
                      <span>Add to queue</span>
                    </button>
                    <button
                      className="menu-item"
                      onClick={() => {
                        startRadio(song);
                        setActiveMenuId(null);
                      }}
                    >
                      <Radio size={16} />
                      <span>Start song radio</span>
                    </button>
                    {userPlaylists && userPlaylists.length > 0 && userPlaylists.map(pl => (
                      <button
                        key={pl.id}
                        className="menu-item"
                        onClick={() => {
                          addTrackToPlaylist(pl.id, song);
                          setActiveMenuId(null);
                        }}
                      >
                        <FolderPlus size={16} />
                        <span>Add to {pl.name}</span>
                      </button>
                    ))}
                    <button
                      className="menu-item"
                      onClick={() => handleShare(song)}
                    >
                      <Share2 size={16} />
                      <span>Share song</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
