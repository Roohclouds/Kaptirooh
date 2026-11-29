import React, { useEffect, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Archive, BookOpen, Command, Compass, Film, Lock, LogOut, Search, Shield } from 'lucide-react';
import type { DeviceRecord, UserAccount } from '../shared/types/index.ts';
import { AuthModal } from './auth/AuthModal.tsx';
import { RoohExplorerHub } from './browser/RoohExplorerHub.tsx';
import { RoohUniversalPlayer } from './browser/RoohUniversalPlayer.tsx';
import { RoohVaultView } from './cloud/RoohVaultView.tsx';
import { RoohZipView } from './cloud/RoohZipView.tsx';
import { RoohGuardView } from './guard/RoohGuardView.tsx';
import { LandingPage } from './pages/LandingPage.tsx';
import { PoliciesView } from './pages/PoliciesView.tsx';
import { RoohSearchView } from './search/RoohSearchView.tsx';
import { apiClient, type AuthResponse } from './services/apiClient.ts';
import { CommandPalette, type WorkspaceTab } from './components/CommandPalette.tsx';

const WORKSPACE_TABS: Array<{ id: WorkspaceTab; label: string; short: string; icon: LucideIcon; mobile: boolean }> = [
  { id: 'player', label: 'Universal Player', short: 'Player', icon: Film, mobile: true },
  { id: 'vault', label: 'Cloud Vault', short: 'Vault', icon: Lock, mobile: true },
  { id: 'zip-engine', label: 'ROOH ZIP', short: 'ZIP', icon: Archive, mobile: true },
  { id: 'lab', label: 'Explorer Lab', short: 'Lab', icon: Compass, mobile: true },
  { id: 'search', label: 'Search', short: 'Search', icon: Search, mobile: true },
  { id: 'guard', label: 'Guard', short: 'Guard', icon: Shield, mobile: true },
  { id: 'policies', label: 'Policies', short: 'Policies', icon: BookOpen, mobile: false },
];

const MOBILE_TABS = WORKSPACE_TABS.filter((tab) => tab.mobile);

const INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes idle lock per privacy spec

export default function App() {
  // Access token & decrypted Vault Master Key are kept strictly in React memory (never localStorage)
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserAccount | null>(null);
  const [device, setDevice] = useState<DeviceRecord | null>(null);
  const [vaultMasterKey, setVaultMasterKey] = useState<Uint8Array | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('vault');
  const [pendingMediaUrl, setPendingMediaUrl] = useState<string | null>(null);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register' | null>(null);
  const [postAuthTab, setPostAuthTab] = useState<WorkspaceTab>('vault');
  const [guestBusy, setGuestBusy] = useState(false);
  const [guestError, setGuestError] = useState<string | null>(null);
  const [guardRefreshSignal, setGuardRefreshSignal] = useState(0);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [idleLockedNotice, setIdleLockedNotice] = useState<string | null>(null);

  const lockVaultInMemory = () => {
    setVaultMasterKey((prev) => {
      if (prev) prev.fill(0);
      return null;
    });
  };

  const handleLogout = async () => {
    if (token) {
      try {
        await apiClient.logout(token);
      } catch {
        // Ignore network errors on sign out
      }
    }
    lockVaultInMemory();
    setToken(null);
    setUser(null);
    setDevice(null);
    setActiveTab('vault');
  };

  // 30-minute idle inactivity timeout to purge memory and lock session (throttled + passive for smooth 60fps scroll)
  useEffect(() => {
    if (!token) return;
    let timer: number;
    let lastResetAt = 0;

    const scheduleTimeout = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setIdleLockedNotice('Session locked automatically after 30 minutes of inactivity (zero-trace privacy policy).');
        handleLogout();
      }, INACTIVITY_TIMEOUT_MS);
    };

    const resetTimer = () => {
      const now = Date.now();
      if (now - lastResetAt < 10_000) return;
      lastResetAt = now;
      scheduleTimeout();
    };

    const passiveEvents = ['mousemove', 'touchstart', 'scroll'] as const;
    const activeEvents = ['keydown', 'click'] as const;
    passiveEvents.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }));
    activeEvents.forEach((ev) => window.addEventListener(ev, resetTimer));
    lastResetAt = Date.now();
    scheduleTimeout();

    return () => {
      window.clearTimeout(timer);
      passiveEvents.forEach((ev) => window.removeEventListener(ev, resetTimer));
      activeEvents.forEach((ev) => window.removeEventListener(ev, resetTimer));
    };
  }, [token]);

  // Global Cmd+K / Ctrl+K keyboard shortcut
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  const applyAuthenticatedState = async (auth: AuthResponse, targetTab: WorkspaceTab = postAuthTab) => {
    setToken(auth.accessToken);
    setUser(auth.user);
    setDevice(auth.device);
    setAuthModalMode(null);
    setIdleLockedNotice(null);
    setGuestError(null);
    setActiveTab(targetTab);
  };

  const handleGuestSession = async () => {
    setGuestBusy(true);
    setGuestError(null);
    try {
      const res = await apiClient.guestSession({
        deviceLabel:
          typeof navigator !== 'undefined' && /Android|iPhone|iPad/i.test(navigator.userAgent)
            ? 'Mobile Web Client'
            : 'Guest Web Session',
        platform: typeof navigator !== 'undefined' ? navigator.platform : 'Web',
      });
      await applyAuthenticatedState(res, 'vault');
    } catch (err) {
      setGuestError(err instanceof Error ? err.message : 'Could not open a guest session. Please try again.');
    } finally {
      setGuestBusy(false);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1' && !token) {
      handleGuestSession();
    }
  }, []);

  if (!token || !user) {
    return (
      <>
        {idleLockedNotice && (
          <div
            role="status"
            className="fixed top-20 inset-x-4 z-50 max-w-md mx-auto flex items-start gap-3 p-4 rounded-xl border border-amber-500/40 bg-amber-950/90 backdrop-blur text-sm text-amber-100 shadow-2xl"
          >
            <span className="flex-1">{idleLockedNotice}</span>
            <button
              type="button"
              onClick={() => setIdleLockedNotice(null)}
              className="text-amber-300 hover:text-white text-xs font-medium"
            >
              Dismiss
            </button>
          </div>
        )}
        <LandingPage
          onOpenAuth={(mode = 'login', target = 'vault') => {
            setPostAuthTab(target);
            setAuthModalMode(mode);
          }}
          onGuestSession={handleGuestSession}
          guestBusy={guestBusy}
          guestError={guestError}
        />
        {authModalMode && (
          <AuthModal
            initialMode={authModalMode}
            onClose={() => setAuthModalMode(null)}
            onAuthenticated={(auth) => applyAuthenticatedState(auth, postAuthTab)}
          />
        )}
      </>
    );
  }

  return (
    <div className="min-h-screen bg-canvas text-zinc-100 flex flex-col overflow-x-hidden">
      <header className="w-full border-b border-line bg-canvas/85 backdrop-blur-md sticky top-0 z-30 pt-[env(safe-area-inset-top)]">
        <div className="px-3 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 shrink-0">
            <span className="size-8 rounded-lg bg-brand/10 ring-1 ring-brand/30 flex items-center justify-center text-brand">
              <Shield className="size-4" aria-hidden="true" />
            </span>
            <span className="font-display font-bold tracking-tight text-white text-sm sm:text-base whitespace-nowrap">
              ROOH CLOUD
            </span>
          </div>

          <nav
            className="hidden md:flex items-center gap-0.5 p-1 rounded-xl border border-line bg-surface min-w-0 overflow-x-auto"
            aria-label="Workspace sections"
          >
            {WORKSPACE_TABS.map(({ id, label, icon: Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  aria-current={active ? 'page' : undefined}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-surface-raised text-white shadow-[inset_0_0_0_1px_var(--color-line-strong)]'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <Icon className={`size-3.5 ${active ? 'text-brand' : ''}`} aria-hidden="true" />
                  <span className="lg:inline md:hidden">{label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              aria-label="Open command palette"
              className="h-8 px-2.5 rounded-lg border border-line bg-surface hover:bg-surface-raised text-xs font-mono text-zinc-400 flex items-center gap-1.5 transition-colors"
            >
              <Command className="size-3.5 text-brand" aria-hidden="true" />
              <kbd className="hidden sm:inline font-mono">K</kbd>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('policies')}
              aria-label="Open security policies"
              className="md:hidden size-8 flex items-center justify-center rounded-lg border border-line bg-surface text-zinc-300"
            >
              <BookOpen className="size-3.5" aria-hidden="true" />
            </button>
            <div className="hidden xl:flex items-center gap-2 pl-2 ml-1 border-l border-line">
              <span className="size-6 rounded-full bg-brand/15 text-brand text-[11px] font-semibold flex items-center justify-center uppercase">
                {user.username.slice(0, 1)}
              </span>
              <span className="text-xs font-mono text-zinc-400 max-w-[140px] truncate">{user.username}</span>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              aria-label="Sign out"
              className="h-8 px-2.5 sm:px-3 rounded-lg border border-line bg-surface hover:bg-surface-raised text-xs font-medium text-zinc-200 flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <LogOut className="size-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0">
        {activeTab === 'player' && (
          <RoohUniversalPlayer
            token={token}
            pendingMediaUrl={pendingMediaUrl}
            onClearPendingMediaUrl={() => setPendingMediaUrl(null)}
          />
        )}

        {activeTab === 'vault' && (
          <RoohVaultView
            token={token}
            username={user.username}
            masterKey={vaultMasterKey}
            onUnlockMasterKey={(key) => setVaultMasterKey(key)}
            onLockVault={lockVaultInMemory}
            onOpenZipEngine={() => setActiveTab('zip-engine')}
            onForceLogout={handleLogout}
          />
        )}

        {activeTab === 'zip-engine' && (
          <RoohZipView
            token={token}
            masterKey={vaultMasterKey}
            onUnlockMasterKey={(key) => setVaultMasterKey(key)}
            onGoToVault={() => setActiveTab('vault')}
          />
        )}

        {activeTab === 'search' && (
          <RoohSearchView
            token={token}
            onPlayInline={(url) => {
              setPendingMediaUrl(url);
              setActiveTab('player');
            }}
          />
        )}

        {activeTab === 'guard' && (
          <RoohGuardView
            token={token}
            refreshSignal={guardRefreshSignal}
            onSessionTerminated={() => {}}
            onForceLogout={handleLogout}
          />
        )}

        {activeTab === 'lab' && (
          <RoohExplorerHub token={token} />
        )}

        {activeTab === 'policies' && <PoliciesView />}
      </main>

      <nav
        aria-label="Mobile workspace navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-canvas/95 backdrop-blur-md border-t border-line pb-safe"
      >
        <div className="h-14 grid grid-cols-6">
          {MOBILE_TABS.map(({ id, short, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                aria-current={active ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                  active ? 'text-brand' : 'text-zinc-500'
                }`}
              >
                {active && <span className="absolute top-0 h-0.5 w-6 rounded-full bg-brand" aria-hidden="true" />}
                <Icon className="size-4" aria-hidden="true" />
                <span>{short}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <CommandPalette
        isOpen={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          setCommandPaletteOpen(false);
        }}
      />
    </div>
  );
}
