import React, { useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { PlayerProvider, usePlayer } from './context/PlayerContext';
import AuthScreen from './components/AuthScreen';
import ProfileModal from './components/ProfileModal';
import EmailInboxModal from './components/EmailInboxModal';
import Navbar from './components/Navbar';
import Sidebar from './components/Sidebar';
import FilterPills from './components/FilterPills';
import TopResultCard from './components/TopResultCard';
import SongList from './components/SongList';
import GridSection from './components/GridSection';
import PlayerBar from './components/PlayerBar';
import ExpandedPlayer from './components/ExpandedPlayer';
import HomeFeed from './components/HomeFeed';
import { LOCAL_CATALOG, CURATED_PLAYLISTS, NEW_ALBUM_RELEASES } from './services/localCatalog';
import { Heart, History, Library, Compass, Disc, Play, Trash2, CheckCircle2 } from 'lucide-react';
import './App.css';

function MainContent() {
  const {
    searchQuery,
    isSearching,
    searchResults,
    activeFilter,
    likedTracks,
    history,
    queue,
    userPlaylists,
    toastMessage,
    playTrack,
    clearHistory
  } = usePlayer();

  const [currentNav, setCurrentNav] = useState('home');
  const [activePlaylistId, setActivePlaylistId] = useState(null);

  const { topResult, songs, albums, artists, playlists } = searchResults;
  const hasSearch = searchQuery && searchQuery.trim().length > 0;

  // Resolve selected playlist (custom user playlist OR curated playlist)
  const selectedPlaylist = [...userPlaylists, ...CURATED_PLAYLISTS].find(
    p => p.id === activePlaylistId
  );

  const openPlaylistView = (plId) => {
    setActivePlaylistId(plId);
    setCurrentNav('playlist');
  };

  return (
    <div className="app-layout">
      <Navbar />

      <div className="main-body">
        <Sidebar
          currentNav={currentNav}
          setCurrentNav={setCurrentNav}
          activePlaylistId={activePlaylistId}
          setActivePlaylistId={setActivePlaylistId}
        />

        <main className="content-area">
          {hasSearch ? (
            <div className="search-results-view">
              <FilterPills />

              {isSearching ? (
                <div className="searching-skeleton">
                  <div className="skeleton-title">Searching Flipkart Music for "{searchQuery}"...</div>
                  <div className="eq-container" style={{ margin: '20px 0' }}>
                    <div className="eq-bar" />
                    <div className="eq-bar" />
                    <div className="eq-bar" />
                    <div className="eq-bar" />
                  </div>
                </div>
              ) : (
                <>
                  {activeFilter === 'all' && (
                    <>
                      {topResult && <TopResultCard topResult={topResult} />}
                      <SongList songs={songs.slice(0, 10)} title="Songs" />
                      <GridSection items={albums} type="albums" title="Albums" />
                      <GridSection items={artists} type="artists" title="Artists" />
                      <GridSection items={playlists} type="playlists" title="Playlists" />
                    </>
                  )}

                  {activeFilter === 'songs' && (
                    <SongList songs={songs} title={`All Songs matching "${searchQuery}"`} />
                  )}

                  {activeFilter === 'albums' && (
                    <GridSection items={albums} type="albums" title={`Albums matching "${searchQuery}"`} />
                  )}

                  {activeFilter === 'artists' && (
                    <GridSection items={artists} type="artists" title={`Artists matching "${searchQuery}"`} />
                  )}

                  {activeFilter === 'playlists' && (
                    <GridSection items={playlists} type="playlists" title={`Playlists matching "${searchQuery}"`} />
                  )}
                </>
              )}
            </div>
          ) : (
            <>
              {currentNav === 'home' && <HomeFeed onOpenPlaylist={openPlaylistView} />}

              {currentNav === 'explore' && (
                <div className="nav-page-view">
                  <div className="page-header">
                    <Compass size={28} className="page-icon" />
                    <h1 className="page-title">Explore Trending Music</h1>
                  </div>
                  <GridSection items={NEW_ALBUM_RELEASES} type="albums" title="New Album Releases" />
                  <SongList songs={LOCAL_CATALOG} title="India & Global Top Studio Hits" />
                </div>
              )}

              {currentNav === 'library' && (
                <div className="nav-page-view">
                  <div className="page-header">
                    <Library size={28} className="page-icon" />
                    <h1 className="page-title">My Music Library</h1>
                  </div>
                  <GridSection
                    items={[...userPlaylists.map(p => ({
                      id: p.id,
                      title: p.name,
                      description: `${p.songs.length} custom tracks`,
                      artwork: p.songs[0]?.artwork,
                      songs: p.songs
                    })), ...CURATED_PLAYLISTS]}
                    type="playlists"
                    title="Your Playlists & Saved Collections"
                  />
                  {queue.length > 0 ? (
                    <SongList
                      songs={queue}
                      title="Active Up Next Queue"
                      keepQueue={true}
                      queueLabel="Library Queue"
                    />
                  ) : (
                    <div className="empty-state">
                      <p>No active queue yet. Play any song and your related tracks queue will build here automatically!</p>
                    </div>
                  )}
                </div>
              )}

              {currentNav === 'history' && (
                <div className="nav-page-view">
                  <div className="page-header" style={{ justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                      <History size={28} className="page-icon" />
                      <h1 className="page-title">Recently Played ({history.length})</h1>
                    </div>
                    {history.length > 0 && (
                      <button className="clear-history-btn" onClick={clearHistory}>
                        <Trash2 size={14} />
                        <span>Clear History</span>
                      </button>
                    )}
                  </div>
                  {history.length > 0 ? (
                    <SongList songs={history} title="Listening History" />
                  ) : (
                    <div className="empty-state">
                      <p>Your listening history is empty. Play any song to build your history!</p>
                    </div>
                  )}
                </div>
              )}

              {currentNav === 'liked' && (
                <div className="nav-page-view">
                  <div className="page-header" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                      <Heart size={28} className="page-icon" color="#ff4757" fill="#ff4757" />
                      <h1 className="page-title">Liked Songs ({likedTracks.length})</h1>
                    </div>
                    {likedTracks.length > 0 && (
                      <button
                        className="play-all-pill-btn"
                        onClick={() => playTrack(likedTracks[0], likedTracks, { keepQueue: true, sourceName: 'Liked Songs' })}
                      >
                        <Play size={14} fill="currentColor" />
                        <span>Play All Liked</span>
                      </button>
                    )}
                  </div>
                  {likedTracks.length > 0 ? (
                    <SongList
                      songs={likedTracks}
                      title="Your Favorite Melodies"
                      keepQueue={true}
                      queueLabel="Liked Songs"
                    />
                  ) : (
                    <div className="empty-state">
                      <p>No liked songs yet. Click the heart icon on any song to save it here!</p>
                    </div>
                  )}
                </div>
              )}

              {currentNav === 'playlist' && selectedPlaylist && (
                <div className="nav-page-view">
                  <div className="page-header" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                      <Disc size={28} className="page-icon" />
                      <div>
                        <h1 className="page-title">{selectedPlaylist.name || selectedPlaylist.title}</h1>
                        <span className="section-subtitle">
                          {selectedPlaylist.description || `${selectedPlaylist.songs?.length || 0} songs in playlist`}
                        </span>
                      </div>
                    </div>
                    {selectedPlaylist.songs?.length > 0 && (
                      <button
                        className="play-all-pill-btn"
                        onClick={() =>
                          playTrack(selectedPlaylist.songs[0], selectedPlaylist.songs, {
                            keepQueue: true,
                            sourceName: selectedPlaylist.name || selectedPlaylist.title
                          })
                        }
                      >
                        <Play size={14} fill="currentColor" />
                        <span>Play Playlist</span>
                      </button>
                    )}
                  </div>

                  {selectedPlaylist.songs && selectedPlaylist.songs.length > 0 ? (
                    <SongList
                      songs={selectedPlaylist.songs}
                      title="Playlist Tracks"
                      keepQueue={true}
                      queueLabel={selectedPlaylist.name || selectedPlaylist.title}
                    />
                  ) : (
                    <div className="empty-state">
                      <p>This playlist is empty. Click the ⋮ menu on any song to add tracks here!</p>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* Live Action Toast Banner */}
      {toastMessage && (
        <div className="app-toast-banner glass-panel">
          <CheckCircle2 size={16} color="var(--flipkart-yellow)" />
          <span>{toastMessage}</span>
        </div>
      )}

      <PlayerBar />
      <ExpandedPlayer />
      <ProfileModal />
      <EmailInboxModal />
    </div>
  );
}

function AppGate() {
  const { isAuthenticated } = useAuth();

  if (!isAuthenticated) {
    return <AuthScreen />;
  }

  return (
    <PlayerProvider>
      <MainContent />
    </PlayerProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppGate />
    </AuthProvider>
  );
}
