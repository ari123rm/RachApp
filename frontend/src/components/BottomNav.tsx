// src/components/BottomNav.tsx
import { memo } from 'react';
import { Home, ListOrdered, Users, User, Plus } from 'lucide-react';

interface BottomNavProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  onAddRide: () => void;
}

export const BottomNav = memo(function BottomNav({ activeTab, setActiveTab, onAddRide }: BottomNavProps) {
  const leftItems = [
    { id: 'home', label: 'Início', icon: Home },
    { id: 'viagens', label: 'Rachas', icon: ListOrdered },
  ];

  const rightItems = [
    { id: 'amigos', label: 'Contatos', icon: Users },
    { id: 'perfil', label: 'Perfil', icon: User },
  ];

  const renderNavItem = (item: { id: string; label: string; icon: typeof Home }) => {
    const Icon = item.icon;
    const isActive = activeTab === item.id;

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => setActiveTab(item.id)}
        aria-current={isActive ? 'page' : undefined}
        className={`relative flex flex-col items-center justify-center flex-1 h-full py-1 min-h-[48px] gap-0.5 transition-all active:scale-95 ${
          isActive
            ? 'text-[var(--primary)]'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <div
          className={`flex items-center justify-center px-3 py-1 rounded-full transition-colors ${
            isActive ? 'bg-[var(--primary-light)]' : 'bg-transparent'
          }`}
        >
          <Icon size={20} strokeWidth={isActive ? 2.4 : 2} className="shrink-0" />
        </div>
        <span
          className={`text-[11px] tracking-tight truncate max-w-full ${
            isActive ? 'font-bold' : 'font-medium'
          }`}
        >
          {item.label}
        </span>
      </button>
    );
  };

  return (
    <nav className="fixed bottom-0 left-0 w-full bg-[var(--bg-surface)] border-t border-[var(--border-color)] pb-[max(env(safe-area-inset-bottom,0px),12px)] z-30 select-none">
      <div className="flex justify-around items-center h-16 max-w-lg md:max-w-xl lg:max-w-2xl mx-auto px-2 sm:px-4">
        {leftItems.map(renderNavItem)}

        {/* Botão Central de Acesso Rápido ao Novo Racha (1 toque de qualquer tela) */}
        <div className="flex flex-col items-center justify-center flex-1 h-full relative">
          <button
            id="bottom-nav-add-ride"
            type="button"
            onClick={onAddRide}
            title="Adicionar novo racha (Atalho: N)"
            aria-label="Adicionar novo racha"
            className="-mt-6 w-14 h-14 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white flex items-center justify-center shadow-lg ring-4 ring-[var(--bg-surface)] transition-all hover:scale-105 active:scale-95 cursor-pointer"
          >
            <Plus size={26} strokeWidth={2.6} />
          </button>
          <span className="text-[10px] font-bold text-[var(--primary)] tracking-tight mt-0.5 leading-none">
            Rachar
          </span>
        </div>

        {rightItems.map(renderNavItem)}
      </div>
    </nav>
  );
});
