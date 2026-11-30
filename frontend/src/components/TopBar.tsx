// src/components/TopBar.tsx
import { useState, useEffect, useRef, type ReactNode } from 'react';
import { Bell } from 'lucide-react';
import { dbService } from '../services/database';

interface TopBarProps {
  title: string;
  subtitle?: ReactNode;
  rightContent?: ReactNode;
  showNotificationButton?: boolean;
  onOpenNotifications?: () => void;
  showProfileButton?: boolean;
  onNavigateToProfile?: () => void;
}

interface HeaderSnapshot {
  userName: string;
  avatarUrl: string | null;
  unreadNotifCount: number;
}

let cachedHeaderSnapshot: HeaderSnapshot | null = null;
let cachedHeaderTimestamp = 0;
let inflightHeaderPromise: Promise<HeaderSnapshot> | null = null;

function loadSharedHeaderSnapshot(force = false): Promise<HeaderSnapshot> {
  const now = Date.now();
  if (!force && cachedHeaderSnapshot && now - cachedHeaderTimestamp < 400) {
    return Promise.resolve(cachedHeaderSnapshot);
  }
  if (inflightHeaderPromise) {
    return inflightHeaderPromise;
  }
  inflightHeaderPromise = Promise.all([
    dbService.auth.getSessionUser().catch(() => null),
    dbService.notifications.getUnreadCount().catch(() => 0),
  ])
    .then(([u, count]) => {
      const snap: HeaderSnapshot = {
        userName: u?.name || cachedHeaderSnapshot?.userName || 'U',
        avatarUrl: u ? u.avatar_url || null : cachedHeaderSnapshot?.avatarUrl || null,
        unreadNotifCount: Number(count || 0),
      };
      cachedHeaderSnapshot = snap;
      cachedHeaderTimestamp = Date.now();
      return snap;
    })
    .finally(() => {
      inflightHeaderPromise = null;
    });
  return inflightHeaderPromise;
}

export function TopBar({
  title,
  subtitle,
  rightContent,
  showNotificationButton = true,
  onOpenNotifications,
  showProfileButton = true,
  onNavigateToProfile,
}: TopBarProps) {
  const headerRef = useRef<HTMLElement | null>(null);
  const [isScrolled, setIsScrolled] = useState(false);
  const [userName, setUserName] = useState(() => cachedHeaderSnapshot?.userName || 'U');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(
    () => cachedHeaderSnapshot?.avatarUrl || null
  );
  const [unreadNotifCount, setUnreadNotifCount] = useState(
    () => cachedHeaderSnapshot?.unreadNotifCount || 0
  );

  useEffect(() => {
    if (!showProfileButton && !showNotificationButton) return;
    let mounted = true;

    const applySnapshot = (snap: HeaderSnapshot) => {
      if (!mounted) return;
      if (showProfileButton) {
        setUserName((prev) => (prev !== snap.userName ? snap.userName : prev));
        setAvatarUrl((prev) => (prev !== snap.avatarUrl ? snap.avatarUrl : prev));
      }
      if (showNotificationButton) {
        setUnreadNotifCount((prev) =>
          prev !== snap.unreadNotifCount ? snap.unreadNotifCount : prev
        );
      }
    };

    loadSharedHeaderSnapshot(false).then(applySnapshot).catch(() => {});

    let lastSeenSync: string | null = null;
    const unsub = dbService.sync.subscribe((st) => {
      if (st.state === 'synced' && st.lastSyncedAt && st.lastSyncedAt !== lastSeenSync) {
        lastSeenSync = st.lastSyncedAt;
        loadSharedHeaderSnapshot(false).then(applySnapshot).catch(() => {});
      }
    });

    const onNotifUpdated = () => {
      loadSharedHeaderSnapshot(true).then(applySnapshot).catch(() => {});
    };
    window.addEventListener('rachapp:notifications-updated', onNotifUpdated);

    return () => {
      mounted = false;
      unsub();
      window.removeEventListener('rachapp:notifications-updated', onNotifUpdated);
    };
  }, [showProfileButton, showNotificationButton]);

  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;

    let scrollParent: HTMLElement | null = el.parentElement;
    while (scrollParent && scrollParent !== document.body) {
      if (
        scrollParent.classList.contains('overflow-y-auto') ||
        scrollParent.getAttribute('data-tab-scroll') === 'true'
      ) {
        break;
      }
      scrollParent = scrollParent.parentElement;
    }

    if (!scrollParent) return;

    const handleScroll = () => {
      const nextScrolled = (scrollParent?.scrollTop || 0) > 6;
      setIsScrolled((prev) => (prev !== nextScrolled ? nextScrolled : prev));
    };

    handleScroll();
    scrollParent.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      scrollParent?.removeEventListener('scroll', handleScroll);
    };
  }, []);

  const handleNotificationsClick = () => {
    if (onOpenNotifications) {
      onOpenNotifications();
    } else {
      window.dispatchEvent(new CustomEvent('rachapp:open-notifications'));
    }
  };

  const handleProfileClick = () => {
    if (onNavigateToProfile) {
      onNavigateToProfile();
    } else {
      window.dispatchEvent(new CustomEvent('rachapp:navigate-tab', { detail: 'perfil' }));
    }
  };

  return (
    <header
      ref={headerRef}
      className={`sticky top-0 z-30 -mx-4 sm:-mx-6 px-4 sm:px-6 pt-[max(2rem,calc(env(safe-area-inset-top,0px)+0.65rem))] pb-3 bg-[var(--bg-app)] transition-colors duration-150 border-b ${
        isScrolled
          ? 'border-[var(--border-color)] shadow-[var(--shadow-sm)]'
          : 'border-transparent'
      }`}
    >
      <div className="flex items-center justify-between gap-3 min-w-0 min-h-[44px]">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl sm:text-2xl font-display font-bold text-[var(--text-primary)] tracking-tight truncate leading-tight">
            {title}
          </h1>
          {subtitle && (
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] truncate mt-0.5 leading-snug">
              {subtitle}
            </p>
          )}
        </div>

        {(showNotificationButton || rightContent || showProfileButton) && (
          <div className="flex items-center gap-2 shrink-0">
            {showNotificationButton && (
              <button
                type="button"
                onClick={handleNotificationsClick}
                title="Notificações"
                className="relative w-10 h-10 rounded-full bg-[var(--bg-surface)] border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors shadow-sm shrink-0 active:scale-95"
              >
                <Bell size={18} strokeWidth={2} />
                {unreadNotifCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#F43F5E] text-white text-xs font-bold flex items-center justify-center border-2 border-[var(--bg-app)]">
                    {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
                  </span>
                )}
              </button>
            )}
            {rightContent}
            {showProfileButton && (
              <button
                type="button"
                onClick={handleProfileClick}
                title="Ir para o meu perfil"
                className="w-10 h-10 bg-[var(--primary)] text-white rounded-full overflow-hidden flex items-center justify-center font-display font-bold shadow-sm border border-[var(--primary)]/20 shrink-0 cursor-pointer hover:ring-2 hover:ring-[var(--primary)]/40 transition-all active:scale-95"
              >
                {avatarUrl ? (
                  <img
                    src={avatarUrl}
                    alt={userName}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-sm uppercase font-bold">{(userName || 'U')[0]}</span>
                )}
              </button>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
