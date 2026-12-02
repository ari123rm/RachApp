// src/components/BottomNav.tsx
import { memo } from 'react';
import { Home, ListOrdered, Users, User, Plus, UserPlus } from 'lucide-react';

export type BottomNavActionMode = 'ride' | 'friend' | 'group';

interface BottomNavProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  primaryActionMode?: BottomNavActionMode;
  onPrimaryAction: () => void;
}

export const BottomNav = memo(function BottomNav({
  activeTab,
  setActiveTab,
  primaryActionMode = 'ride',
  onPrimaryAction,
}: BottomNavProps) {
  const leftItems = [
    { id: 'home', label: 'Início', icon: Home },
    { id: 'viagens', label: 'Rachas', icon: ListOrdered },
  ];

  const rightItems = [
    { id: 'amigos', label: 'Contatos', icon: Users },
    { id: 'perfil', label: 'Perfil', icon: User },
  ];

  const primaryActionLabel =
    primaryActionMode === 'friend'
      ? 'Adicionar Amigo'
      : primaryActionMode === 'group'
      ? 'Novo Grupo'
      : 'Novo Racha';

  const renderNavItem = (item: { id: string; label: string; icon: typeof Home }) => {
    const Icon = item.icon;
    const isActive = activeTab === item.id;

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => setActiveTab(item.id)}
        aria-current={isActive ? 'page' : undefined}
        className={`relative flex flex-col items-center justify-center flex-1 h-full gap-0.5 transition-all active:scale-95 ${
          isActive
            ? 'text-[var(--primary)]'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <div
          className={`flex items-center justify-center px-3 py-0.5 rounded-full transition-colors ${
            isActive ? 'bg-[var(--primary-light)]' : 'bg-transparent'
          }`}
        >
          <Icon size={20} strokeWidth={isActive ? 2.4 : 2} className="shrink-0" />
        </div>
        <span
          className={`text-[11px] leading-tight tracking-tight truncate max-w-full ${
            isActive ? 'font-bold' : 'font-medium'
          }`}
        >
          {item.label}
        </span>
      </button>
    );
  };

  return (
    <nav className="fixed bottom-0 left-0 w-full bg-[var(--bg-surface)] border-t border-[var(--border-color)] pt-2 pb-[calc(env(safe-area-inset-bottom,0px)+0.5rem)] z-30 select-none">
      <div className="flex justify-around items-center h-12 max-w-lg md:max-w-xl lg:max-w-2xl mx-auto px-2 sm:px-4">
        {leftItems.map(renderNavItem)}

        {/* Botão Central Contextual (Novo Racha / Adicionar Amigo / Novo Grupo) */}
        <div className="flex items-center justify-center flex-1 h-full relative">
          <button
            id="bottom-nav-add-ride"
            type="button"
            onClick={onPrimaryAction}
            title={primaryActionLabel}
            aria-label={primaryActionLabel}
            className="-mt-3 w-13 h-13 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white flex items-center justify-center shadow-lg ring-4 ring-[var(--bg-surface)] transition-all hover:scale-105 active:scale-95 cursor-pointer"
          >
            {primaryActionMode === 'friend' ? (
              <UserPlus size={22} strokeWidth={2.2} />
            ) : primaryActionMode === 'group' ? (
              <div className="relative flex items-center justify-center">
                <Users size={21} strokeWidth={2.1} />
                <Plus size={12} strokeWidth={2.8} className="-ml-1 -mt-3" />
              </div>
            ) : (
              <Plus size={25} strokeWidth={2.6} />
            )}
          </button>
        </div>

        {rightItems.map(renderNavItem)}
      </div>
    </nav>
  );
});
