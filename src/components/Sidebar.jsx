import React, { useState } from 'react';
import { Home, Compass, Library, History, Heart, PlusCircle, Radio, Disc, Trash2 } from 'lucide-react';
import { usePlayer } from '../context/PlayerContext';
import { CURATED_PLAYLISTS } from '../services/localCatalog';

export default function Sidebar({ currentNav, setCurrentNav, activePlaylistId, setActivePlaylistId }) {
  const { searchQuery, handleSearch, userPlaylists, createPlaylist, deletePlaylist } = usePlayer();
  const [isCreating, setIsCreating] = useState(false);
  const [newPlName, setNewPlName] = useState('');

  const handleNavClick = (navId) => {
    setCurrentNav(navId);
    if (searchQuery) {
      handleSearch('');
    }
  };

  const handleCreateSubmit = (e) => {
    e.preventDefault();
    if (!newPlName.trim()) return;
    const created = createPlaylist(newPlName.trim());
    setNewPlName('');
    setIsCreating(false);
    if (created && setActivePlaylistId) {
      setActivePlaylistId(created.id);
      setCurrentNav('playlist');
      if (searchQuery) handleSearch('');
    }
  };

  const navItems = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'explore', label: 'Explore', icon: Compass },
    { id: 'library', label: 'Library', icon: Library },
    { id: 'history', label: 'History', icon: History },
    { id: 'liked', label: 'Liked', icon: Heart }
  ];

  return (
    <aside className="sidebar">
      <div className="sidebar-section">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = currentNav === item.id && !searchQuery;
          return (
            <button
              key={item.id}
              className={`sidebar-link ${isActive ? 'active' : ''}`}
              onClick={() => handleNavClick(item.id)}
            >
              <Icon size={20} className="nav-icon" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      <div className="sidebar-divider" />

      <div className="sidebar-section">
        <div className="section-title">
          <span>My Playlists</span>
          <button
            className="add-playlist-btn"
            onClick={() => setIsCreating(!isCreating)}
            title="Create New Playlist"
          >
            <PlusCircle size={18} />
          </button>
        </div>

        {isCreating && (
          <form onSubmit={handleCreateSubmit} className="sidebar-create-form">
            <input
              type="text"
              className="sidebar-create-input"
              placeholder="Playlist name..."
              value={newPlName}
              onChange={(e) => setNewPlName(e.target.value)}
              autoFocus
            />
            <button type="submit" className="sidebar-create-go">Add</button>
          </form>
        )}

        {/* Custom User Playlists */}
        {userPlaylists.map((pl) => (
          <div
            key={pl.id}
            className={`playlist-item ${currentNav === 'playlist' && activePlaylistId === pl.id && !searchQuery ? 'active-pl-item' : ''}`}
            onClick={() => {
              if (setActivePlaylistId) setActivePlaylistId(pl.id);
              setCurrentNav('playlist');
              if (searchQuery) handleSearch('');
            }}
          >
            <Disc size={16} className="playlist-icon" color="var(--flipkart-yellow)" />
            <div className="playlist-info" style={{ flex: 1, minWidth: 0 }}>
              <span className="playlist-name">{pl.name}</span>
              <span className="playlist-count">{pl.songs.length} songs</span>
            </div>
            <button
              className="playlist-del-btn"
              onClick={(e) => {
                e.stopPropagation();
                deletePlaylist(pl.id);
                if (activePlaylistId === pl.id) setCurrentNav('home');
              }}
              title="Delete Playlist"
            >
              <Trash2 size={13} />
            </button>
          </div>
        ))}

        {/* Curated Featured Playlists */}
        {CURATED_PLAYLISTS.map((pl) => (
          <button
            key={pl.id}
            className={`playlist-item ${currentNav === 'playlist' && activePlaylistId === pl.id && !searchQuery ? 'active-pl-item' : ''}`}
            onClick={() => {
              if (setActivePlaylistId) setActivePlaylistId(pl.id);
              setCurrentNav('playlist');
              if (searchQuery) handleSearch('');
            }}
          >
            <Disc size={16} className="playlist-icon" />
            <div className="playlist-info">
              <span className="playlist-name">{pl.title}</span>
              <span className="playlist-count">{pl.songs.length} VIP tracks</span>
            </div>
          </button>
        ))}
      </div>

      <div className="sidebar-footer glass-panel">
        <Radio size={24} className="radio-icon" />
        <div className="footer-text">
          <span className="footer-title">Flipkart SuperCoins</span>
          <span className="footer-sub">Earn 5 coins per hour streaming</span>
        </div>
      </div>
    </aside>
  );
}
