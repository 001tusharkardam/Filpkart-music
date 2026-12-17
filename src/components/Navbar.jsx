import React, { useState, useEffect, useRef } from 'react';
import {
  Search,
  Mic,
  MicOff,
  X,
  Cast,
  Bell,
  Music,
  Sparkles,
  LogOut,
  ShieldCheck,
  User,
  Sliders,
  Radio,
  Volume2,
  CheckCircle2,
  Play
} from 'lucide-react';
import { usePlayer } from '../context/PlayerContext';
import { useAuth } from '../context/AuthContext';
import { LOCAL_CATALOG } from '../services/localCatalog';

const DEFAULT_AVATAR = 'https://images.pexels.com/photos/220453/pexels-photo-220453.jpeg?auto=compress&cs=tinysrgb&w=300';

export default function Navbar() {
  const { searchQuery, handleSearch, playTrack, audioQuality, setAudioQuality, showToast } = usePlayer();
  const { currentUser, logout, openProfileModal } = useAuth();
  const [localQuery, setLocalQuery] = useState(searchQuery);
  const [isFocused, setIsFocused] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [speechTranscript, setSpeechTranscript] = useState('');
  const [voiceNotice, setVoiceNotice] = useState('');
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showCastMenu, setShowCastMenu] = useState(false);
  const [showBellMenu, setShowBellMenu] = useState(false);
  const [hasUnreadBell, setHasUnreadBell] = useState(true);

  const searchInputRef = useRef(null);
  const navRightRef = useRef(null);
  const recognitionRef = useRef(null);
  const searchDebounceRef = useRef(null);
  const transcriptRef = useRef('');

  useEffect(() => {
    setLocalQuery(searchQuery);
  }, [searchQuery]);

  // Close dropdown popovers on outside click
  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (navRightRef.current && !navRightRef.current.contains(e.target)) {
        setShowProfileMenu(false);
        setShowCastMenu(false);
        setShowBellMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  const onChangeInput = (e) => {
    const val = e.target.value;
    setLocalQuery(val);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    if (!val.trim()) {
      handleSearch('');
      return;
    }
    searchDebounceRef.current = setTimeout(() => {
      handleSearch(val);
    }, 280);
  };

  const handleSearchKeyDown = (e) => {
    if (e.key === 'Enter' && localQuery.trim()) {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
      handleSearch(localQuery);
      setIsFocused(false);
    }
  };

  const handleClear = () => {
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    setLocalQuery('');
    handleSearch('');
    if (searchInputRef.current) {
      searchInputRef.current.focus();
    }
  };

  // Process spoken voice transcript intelligently
  const executeVoiceQuery = (rawTranscript) => {
    const text = (rawTranscript || '').trim();
    if (!text) return;

    const wantsDirectPlay = /^(play|bajao|chalao|suno)\b|\b(bajao|chalao|chala do|suna do)$/i.test(text);
    const cleanText = text
      .replace(/^(play|bajao|chalao|search for|listen to|suno|gana)\s+/i, '')
      .replace(/\s+(bajao|chalao|chala do|suna do|song|gana)$/i, '')
      .trim();

    const finalQuery = cleanText || text;
    setLocalQuery(finalQuery);
    handleSearch(finalQuery, wantsDirectPlay);
    setIsListening(false);
  };

  // Real Web Speech API Microphone Activation
  const startVoiceSearch = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setVoiceNotice('Voice search is not supported in this browser. Please type your search.');
      setTimeout(() => setVoiceNotice(''), 4000);
      return;
    }

    try {
      if (recognitionRef.current) {
        recognitionRef.current.abort();
      }

      const recognition = new SpeechRecognition();
      recognitionRef.current = recognition;
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = 'hi-IN';

      recognition.onstart = () => {
        transcriptRef.current = '';
        setIsListening(true);
        setSpeechTranscript('');
        setVoiceNotice('');
      };

      recognition.onresult = (event) => {
        let interim = '';
        let finalText = '';

        for (let i = 0; i < event.results.length; i++) {
          const piece = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            finalText += piece + ' ';
          } else {
            interim += piece;
          }
        }

        const display = (finalText || interim).trim();
        transcriptRef.current = display;
        setSpeechTranscript(display);

        if (finalText.trim().length > 0) {
          executeVoiceQuery(finalText.trim());
          try {
            recognition.stop();
          } catch {
            // ignore
          }
        }
      };

      recognition.onerror = (event) => {
        if (event.error === 'not-allowed') {
          setVoiceNotice('Microphone permission denied. Please allow microphone access in browser settings.');
        } else if (event.error === 'no-speech') {
          setVoiceNotice('No speech detected. Please speak clearly and tap mic again.');
        } else if (event.error !== 'aborted') {
          setVoiceNotice(`Voice recognition error: ${event.error}`);
        }
        setIsListening(false);
        setTimeout(() => setVoiceNotice(''), 3500);
      };

      recognition.onend = () => {
        // If user stopped speaking while interim transcript existed, still execute search cleanly
        if (transcriptRef.current && isListening) {
          executeVoiceQuery(transcriptRef.current);
        } else {
          setIsListening(false);
        }
      };

      recognition.start();
    } catch {
      setVoiceNotice('Could not open microphone. Please check browser permissions.');
      setIsListening(false);
      setTimeout(() => setVoiceNotice(''), 3500);
    }
  };

  const stopVoiceSearch = () => {
    const pending = transcriptRef.current;
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
    }
    setIsListening(false);
    if (pending && pending.trim().length > 1) {
      executeVoiceQuery(pending);
    }
  };

  const toggleVoiceSearch = () => {
    if (isListening) {
      stopVoiceSearch();
    } else {
      startVoiceSearch();
    }
  };

  const suggestions = [
    'Kesariya Arijit Singh',
    'Tauba Tauba Karan Aujla',
    'O Maahi Dunki',
    '52 Bars Karan Aujla',
    'AP Dhillon Excuses',
    'Starboy The Weeknd',
    'Chaleya Arijit Singh',
    'Heeriye Arijit Singh',
    'Blinding Lights The Weeknd',
    'Shayad Arijit Singh',
    'Save Your Tears The Weeknd'
  ].filter(s => s.toLowerCase().includes(localQuery.toLowerCase()) && localQuery.trim().length > 0);

  const newReleaseAlerts = [
    LOCAL_CATALOG[20], // O Maahi
    LOCAL_CATALOG[22], // Admirin You
    LOCAL_CATALOG[2],  // Tauba Tauba
    LOCAL_CATALOG[1]   // Chaleya
  ].filter(Boolean);

  return (
    <nav className="navbar">
      {/* Left: Brand Logo */}
      <div className="nav-left">
        <div className="brand-logo" onClick={() => handleClear()}>
          <div className="logo-icon">
            <Music size={22} className="logo-music" />
            <span className="logo-sparkle">★</span>
          </div>
          <div className="logo-text">
            <span className="brand-flipkart">Flipkart</span>
            <span className="brand-music">Music</span>
          </div>
          <span className="plus-badge">PLUS</span>
        </div>
      </div>

      {/* Center: YT Music Style Search Bar */}
      <div className="nav-center">
        <div className={`search-container ${isFocused ? 'focused' : ''}`}>
          <Search size={18} className="search-icon" />
          <input
            ref={searchInputRef}
            type="text"
            className="search-input"
            placeholder="Search songs, artists, albums, playlists..."
            value={localQuery}
            onChange={onChangeInput}
            onKeyDown={handleSearchKeyDown}
            onFocus={() => setIsFocused(true)}
            onBlur={() => setTimeout(() => setIsFocused(false), 200)}
          />
          {localQuery && (
            <button className="clear-btn" onClick={handleClear} title="Clear search">
              <X size={16} />
            </button>
          )}
          <button
            className={`voice-btn ${isListening ? 'listening' : ''}`}
            onClick={toggleVoiceSearch}
            title="Search with voice"
          >
            <Mic size={18} />
          </button>

          {/* Autocomplete Dropdown */}
          {isFocused && suggestions.length > 0 && (
            <div className="suggestions-dropdown glass-panel">
              {suggestions.map((item, idx) => (
                <div
                  key={idx}
                  className="suggestion-item"
                  onMouseDown={() => {
                    setLocalQuery(item);
                    handleSearch(item);
                  }}
                >
                  <Search size={14} className="sug-icon" />
                  <span>{item}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right: Actions & Profile */}
      <div className="nav-right" ref={navRightRef}>
        {/* Audio Output / Cast Popover */}
        <div className="nav-action-wrap">
          <button
            className={`icon-btn ${showCastMenu ? 'active-nav-btn' : ''}`}
            onClick={() => {
              setShowCastMenu(!showCastMenu);
              setShowBellMenu(false);
              setShowProfileMenu(false);
            }}
            title="Connect & Audio Quality"
          >
            <Cast size={20} />
          </button>

          {showCastMenu && (
            <div className="nav-popover-menu glass-panel">
              <div className="popover-head">
                <Volume2 size={16} color="var(--flipkart-yellow)" />
                <span>Audio Output & Quality</span>
              </div>
              <div className="device-active-row">
                <CheckCircle2 size={15} color="#2ed573" />
                <div>
                  <span className="dev-title">This Device (Browser HD Audio)</span>
                  <span className="dev-sub">{audioQuality} Studio Stream Ready</span>
                </div>
              </div>
              <div className="dropdown-divider" />
              <span className="popover-label">Streaming Bitrate</span>
              {['320kbps', '160kbps', '96kbps'].map(q => (
                <button
                  key={q}
                  className={`popover-opt-btn ${audioQuality === q ? 'selected' : ''}`}
                  onClick={() => {
                    setAudioQuality(q);
                    showToast(`Streaming quality set to ${q}`);
                    setShowCastMenu(false);
                  }}
                >
                  <span>{q === '320kbps' ? '320kbps Ultra HD' : q === '160kbps' ? '160kbps High' : '96kbps Data Saver'}</span>
                  {audioQuality === q && <CheckCircle2 size={14} color="var(--flipkart-yellow)" />}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Notifications / New Releases */}
        <div className="nav-action-wrap">
          <button
            className={`icon-btn notification-btn ${showBellMenu ? 'active-nav-btn' : ''}`}
            onClick={() => {
              setShowBellMenu(!showBellMenu);
              setHasUnreadBell(false);
              setShowCastMenu(false);
              setShowProfileMenu(false);
            }}
            title="New Releases & Notifications"
          >
            <Bell size={20} />
            {hasUnreadBell && <span className="badge-dot" />}
          </button>

          {showBellMenu && (
            <div className="nav-popover-menu nav-bell-popover glass-panel">
              <div className="popover-head">
                <Sparkles size={16} color="var(--flipkart-yellow)" />
                <span>Trending & New Releases</span>
              </div>
              <div className="bell-releases-list">
                {newReleaseAlerts.map(track => (
                  <div
                    key={track.id}
                    className="bell-release-row"
                    onClick={() => {
                      playTrack(track);
                      setShowBellMenu(false);
                    }}
                  >
                    <img src={track.artwork} alt={track.title} className="bell-thumb" />
                    <div className="bell-meta">
                      <span className="bell-title">{track.title}</span>
                      <span className="bell-artist">{track.artist}</span>
                    </div>
                    <Play size={15} fill="currentColor" color="var(--flipkart-yellow)" />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Profile Pill & Dropdown */}
        <div className="profile-container">
          <div
            className="user-profile-badge"
            onClick={() => {
              setShowProfileMenu(!showProfileMenu);
              setShowCastMenu(false);
              setShowBellMenu(false);
            }}
            title="Click to view Profile & Settings"
          >
            <img
              src={currentUser?.avatar || DEFAULT_AVATAR}
              onError={(e) => { e.currentTarget.src = DEFAULT_AVATAR; }}
              alt={currentUser?.name || 'User'}
              className="user-avatar-img"
            />
            <span className="user-name-abbr">
              {currentUser?.name ? currentUser.name.split(' ')[0] : 'Profile'}
            </span>
          </div>

          {showProfileMenu && (
            <div className="profile-dropdown glass-panel">
              <div className="dropdown-user-header">
                <img
                  src={currentUser?.avatar || DEFAULT_AVATAR}
                  onError={(e) => { e.currentTarget.src = DEFAULT_AVATAR; }}
                  alt="avatar"
                  className="dropdown-avatar"
                />
                <div className="dropdown-meta">
                  <span className="dropdown-name">{currentUser?.name || 'User Profile'}</span>
                  <span className="dropdown-email">{currentUser?.email || 'user@example.com'}</span>
                  <div className="verified-badge-row">
                    <ShieldCheck size={12} color="#2ed573" />
                    <span>OTP Verified Member</span>
                  </div>
                </div>
              </div>

              <div className="dropdown-divider" />

              <div className="dropdown-menu-links">
                <button
                  className="dropdown-link-btn"
                  onClick={() => {
                    setShowProfileMenu(false);
                    openProfileModal('profile');
                  }}
                >
                  <User size={15} />
                  <span>My Profile & Settings</span>
                </button>

                <button
                  className="dropdown-link-btn"
                  onClick={() => {
                    setShowProfileMenu(false);
                    openProfileModal('authorization');
                  }}
                >
                  <Sliders size={15} />
                  <span>Audio Quality ({audioQuality} HD)</span>
                </button>

                <button
                  className="dropdown-link-btn"
                  onClick={() => {
                    setShowProfileMenu(false);
                    openProfileModal('privacy');
                  }}
                >
                  <Radio size={15} />
                  <span>Privacy & Security</span>
                </button>
              </div>

              <div className="dropdown-divider" />

              <button
                className="dropdown-logout-btn"
                onClick={() => {
                  setShowProfileMenu(false);
                  logout();
                }}
              >
                <LogOut size={16} />
                <span>Log Out of Flipkart Music</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Real Web Speech Voice Search Active Modal */}
      {isListening && (
        <div className="voice-modal-overlay" onClick={() => {
          transcriptRef.current = '';
          stopVoiceSearch();
        }}>
          <div className="voice-modal-card glass-panel" onClick={e => e.stopPropagation()}>
            <button
              className="voice-modal-close"
              onClick={() => {
                transcriptRef.current = '';
                stopVoiceSearch();
              }}
              title="Cancel"
            >
              <X size={20} />
            </button>

            <div className="voice-pulse-ring">
              <div className="voice-mic-active glow-yellow">
                <Mic size={36} />
              </div>
            </div>

            <div className="voice-modal-text">
              <h3 className="voice-status-title">Listening to your voice...</h3>
              <p className="voice-live-transcript">
                {speechTranscript
                  ? `"${speechTranscript}"`
                  : "Speak any song or say 'Play Kesariya' / 'Tauba Tauba bajao'"}
              </p>
            </div>

            <div className="voice-eq-bars">
              <span className="v-bar" />
              <span className="v-bar" />
              <span className="v-bar" />
              <span className="v-bar" />
              <span className="v-bar" />
            </div>

            {speechTranscript && (
              <button
                type="button"
                className="voice-chip-btn active-voice-go"
                onClick={() => executeVoiceQuery(speechTranscript)}
              >
                Search "{speechTranscript}"
              </button>
            )}

            <div className="voice-quick-chips">
              <span className="voice-try-label">Try speaking:</span>
              <button
                type="button"
                className="voice-chip-btn"
                onClick={() => executeVoiceQuery('play Arijit Singh Kesariya')}
              >
                Play Kesariya
              </button>
              <button
                type="button"
                className="voice-chip-btn"
                onClick={() => executeVoiceQuery('play Tauba Tauba')}
              >
                Play Tauba Tauba
              </button>
              <button
                type="button"
                className="voice-chip-btn"
                onClick={() => executeVoiceQuery('Diljit Dosanjh')}
              >
                Diljit Dosanjh
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Voice Warning / Permission Notice Toast */}
      {voiceNotice && (
        <div className="voice-notice-toast glass-panel">
          <MicOff size={18} color="#ff4757" />
          <span>{voiceNotice}</span>
        </div>
      )}
    </nav>
  );
}
