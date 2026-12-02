// src/components/ParticipantsPickerModal.tsx
import { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Search,
  Check,
  Star,
  BadgeCheck,
  UserPlus,
  UserCheck,
  UsersRound,
} from 'lucide-react';
import type { Amigo, Grupo } from '../types';
import moneyConverter from '../utils/moneyConverter';
import { useModalBackHandler } from '../utils/modalBackHandler';
import { getAvatarColor, getGroupAvatarColor } from '../utils/avatarColor';

interface ParticipantsPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  amigos: Amigo[];
  grupos: Grupo[];
  isLoading: boolean;
  selecionados: string[];
  groupId: string;
  includeSelf?: boolean;
  canExcludeSelf?: boolean;
  onToggleIncludeSelf?: () => void;
  myAvatarUrl?: string | null;
  onToggleAmigo: (id: string) => void;
  onSelectGroup: (groupId: string) => void;
  onToggleSelectAll: () => void;
  onOpenAddFriend: () => void;
  splitMode: 'equal' | 'percent' | 'amount';
  valorPorPessoaIgual: number;
  hasValor: boolean;
  isSubModalOpen?: boolean;
}

export function ParticipantsPickerModal({
  isOpen,
  onClose,
  amigos,
  grupos,
  isLoading,
  selecionados,
  groupId,
  includeSelf = true,
  canExcludeSelf = false,
  onToggleIncludeSelf,
  myAvatarUrl = null,
  onToggleAmigo,
  onSelectGroup,
  onToggleSelectAll,
  onOpenAddFriend,
  splitMode,
  valorPorPessoaIgual,
  hasValor,
  isSubModalOpen = false,
}: ParticipantsPickerModalProps) {
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<'todos' | 'favoritos' | 'selecionados'>('todos');

  const sheetRef = useModalBackHandler(isOpen && !isSubModalOpen, onClose);

  const selecionadosSet = useMemo(() => new Set(selecionados), [selecionados]);
  const totalParticipantesSelecionados = selecionados.length + (includeSelf ? 1 : 0);

  const totalFavoritos = useMemo(
    () => amigos.filter((a) => a.favorito || a.is_favorite).length,
    [amigos]
  );

  const amigosFiltrados = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return amigos.filter((amigo) => {
      if (termo) {
        const nome = (amigo.nome || amigo.name || '').toLowerCase();
        const fone = (amigo.telefone || amigo.phone || '').toLowerCase();
        if (!nome.includes(termo) && !fone.includes(termo)) {
          return false;
        }
      }
      if (filtro === 'favoritos' && !(amigo.favorito || amigo.is_favorite)) {
        return false;
      }
      if (filtro === 'selecionados' && !selecionadosSet.has(amigo.id)) {
        return false;
      }
      return true;
    });
  }, [amigos, busca, filtro, selecionadosSet]);

  if (!isOpen) return null;

  return createPortal(
    <div
      className="fixed inset-0 bg-slate-950/60 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in"
      onClick={onClose}
    >
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="participants-picker-title"
        onClick={(e) => e.stopPropagation()}
        className="bg-[var(--bg-surface)] w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl border border-[var(--border-color)] shadow-2xl flex flex-col max-h-[88dvh] sm:max-h-[84vh] overflow-hidden animate-sheet-responsive"
      >
        {/* Cabeçalho com drag handle */}
        <div
          data-sheet-handle="true"
          className="px-5 pt-2.5 pb-3.5 border-b border-[var(--border-color)] bg-[var(--bg-surface)] shrink-0 cursor-grab active:cursor-grabbing select-none"
        >
          <div className="w-11 h-1.5 bg-[var(--border-color)] rounded-full mx-auto mb-3" />

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center shrink-0">
                <UsersRound size={18} strokeWidth={2.2} />
              </div>
              <div className="min-w-0">
                <h3
                  id="participants-picker-title"
                  className="font-display font-bold text-base text-[var(--text-primary)] leading-tight truncate"
                >
                  Participantes
                </h3>
                {(selecionados.length > 0 || (canExcludeSelf && !includeSelf)) && (
                  <p className="text-xs text-[var(--primary)] font-semibold">
                    {canExcludeSelf
                      ? `${totalParticipantesSelecionados} ${
                          totalParticipantesSelecionados === 1 ? 'participante' : 'participantes'
                        }${!includeSelf ? ' · sem Você' : ''}`
                      : `${selecionados.length} ${
                          selecionados.length === 1 ? 'amigo selecionado' : 'amigos selecionados'
                        }`}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onOpenAddFriend}
                className="h-9 px-3 rounded-xl bg-[var(--primary-light)] text-[var(--primary)] hover:opacity-90 text-xs font-semibold inline-flex items-center gap-1.5 transition-opacity active:scale-95"
              >
                <UserPlus size={14} strokeWidth={2.2} />
                <span>Novo</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Fechar"
                className="w-9 h-9 rounded-xl bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors active:scale-95"
              >
                <X size={18} strokeWidth={2.2} />
              </button>
            </div>
          </div>
        </div>

        {/* Busca, Grupos e Filtros fixos acima da lista */}
        <div className="px-5 pt-3.5 pb-2.5 space-y-3 bg-[var(--bg-surface)] border-b border-[var(--border-color)]/60 shrink-0">
          {/* Busca grande */}
          <div className="h-12 bg-[var(--bg-subtle)] border border-[var(--border-color)] rounded-2xl px-3.5 flex items-center gap-2.5 focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] transition-colors">
            <Search size={17} strokeWidth={2} className="text-[var(--text-secondary)] shrink-0" />
            <input
              type="text"
              placeholder="Buscar amigo..."
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              className="bg-transparent w-full text-sm font-medium text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]"
            />
            {busca && (
              <button
                type="button"
                onClick={() => setBusca('')}
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1 shrink-0"
              >
                <X size={15} strokeWidth={2.2} />
              </button>
            )}
          </div>

          {/* Grupos (opcional) */}
          {grupos.length > 0 && (
            <div
              data-horizontal-scroll="true"
              className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-hide"
            >
              <button
                type="button"
                onClick={() => onSelectGroup('')}
                className={`h-8 px-3 rounded-full text-xs font-semibold border transition-colors shrink-0 active:scale-95 ${
                  groupId === ''
                    ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                }`}
              >
                Racha avulso
              </button>
              {grupos.map((g) => {
                const isSelectedGroup = groupId === g.id;
                const groupColor = getGroupAvatarColor(g.name || g.id);
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => onSelectGroup(g.id)}
                    className={`h-8 pl-1.5 pr-3 rounded-full text-xs font-semibold border transition-colors shrink-0 inline-flex items-center gap-1.5 active:scale-95 ${
                      isSelectedGroup
                        ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <div
                      style={g.avatar_url ? undefined : { backgroundColor: groupColor }}
                      className="w-5 h-5 rounded-full overflow-hidden flex items-center justify-center text-[10px] font-bold text-white shrink-0"
                    >
                      {g.avatar_url ? (
                        <img
                          src={g.avatar_url}
                          alt={g.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        g.name[0]?.toUpperCase()
                      )}
                    </div>
                    <span className="max-w-[130px] truncate">{g.name}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Filtros rápidos + Todos/Limpar */}
          {amigos.length > 0 && (
            <div className="flex items-center justify-between gap-2">
              <div
                data-horizontal-scroll="true"
                className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide min-w-0"
              >
                <button
                  type="button"
                  onClick={() => setFiltro('todos')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors shrink-0 ${
                    filtro === 'todos'
                      ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                      : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)]'
                  }`}
                >
                  Todos ({amigos.length})
                </button>
                {totalFavoritos > 0 && (
                  <button
                    type="button"
                    onClick={() => setFiltro('favoritos')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors shrink-0 inline-flex items-center gap-1 ${
                      filtro === 'favoritos'
                        ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)]'
                    }`}
                  >
                    <Star
                      size={11}
                      className={
                        filtro === 'favoritos'
                          ? 'fill-white text-white'
                          : 'fill-[#F59E0B] text-[#F59E0B]'
                      }
                    />
                    <span>Favoritos</span>
                  </button>
                )}
                {selecionados.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setFiltro('selecionados')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors shrink-0 ${
                      filtro === 'selecionados'
                        ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)]'
                    }`}
                  >
                    Selecionados ({selecionados.length})
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={onToggleSelectAll}
                className="text-xs font-semibold text-[var(--primary)] hover:underline shrink-0 whitespace-nowrap"
              >
                {selecionados.length === amigos.length ? 'Limpar' : 'Todos'}
              </button>
            </div>
          )}
        </div>

        {/* Lista rolável de amigos */}
        <div className="flex-1 overflow-y-auto px-5 py-3 space-y-2">
          {/* Opção de incluir/remover Você quando o racha está vinculado a um grupo */}
          {canExcludeSelf &&
            onToggleIncludeSelf &&
            (!busca.trim() ||
              'você'.includes(busca.trim().toLowerCase()) ||
              'voce'.includes(busca.trim().toLowerCase())) &&
            (filtro === 'todos' || (filtro === 'selecionados' && includeSelf)) && (
              <button
                type="button"
                onClick={onToggleIncludeSelf}
                className={`w-full flex items-center justify-between gap-3 p-3 rounded-2xl border text-left transition-colors active:scale-[0.99] ${
                  includeSelf
                    ? 'bg-[var(--primary-light)] border-[var(--primary)]'
                    : 'bg-[var(--bg-subtle)] border-[var(--border-color)] hover:border-[var(--primary)]/40'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-full overflow-hidden bg-[var(--primary)] flex items-center justify-center font-display font-bold text-white text-sm shrink-0">
                    {myAvatarUrl ? (
                      <img src={myAvatarUrl} alt="Você" className="w-full h-full object-cover" />
                    ) : (
                      'V'
                    )}
                  </div>
                  <div className="min-w-0">
                    <span className="font-display font-semibold text-sm text-[var(--text-primary)] block truncate">
                      Você
                    </span>
                    {includeSelf && splitMode === 'equal' && hasValor ? (
                      <span className="text-xs font-semibold text-[var(--primary)] tabular-nums">
                        R$ {moneyConverter(valorPorPessoaIgual)}
                      </span>
                    ) : (
                      <span className="text-xs text-[var(--text-secondary)] block truncate">
                        {includeSelf
                          ? 'Toque para registrar sem você (grupo)'
                          : 'Fora da divisão · participantes confirmarão via aceite'}
                      </span>
                    )}
                  </div>
                </div>

                <div
                  className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                    includeSelf
                      ? 'bg-[var(--primary)] text-white'
                      : 'border-2 border-[var(--border-color)] bg-[var(--bg-surface)]'
                  }`}
                >
                  {includeSelf && <Check size={13} strokeWidth={2.8} />}
                </div>
              </button>
            )}
          {isLoading ? (
            <div className="py-10 text-center text-xs text-[var(--text-secondary)]">
              Carregando amigos...
            </div>
          ) : amigos.length === 0 ? (
            <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-color)] p-6 text-center space-y-3">
              <UserCheck size={24} className="mx-auto text-[var(--text-secondary)]" />
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                Nenhum amigo cadastrado
              </p>
              <button
                type="button"
                onClick={onOpenAddFriend}
                className="h-10 px-4 rounded-xl bg-[var(--primary)] text-white text-xs font-semibold inline-flex items-center gap-1.5 active:scale-95"
              >
                <UserPlus size={15} strokeWidth={2.2} />
                <span>Adicionar amigo</span>
              </button>
            </div>
          ) : amigosFiltrados.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-secondary)]">
              Nenhum amigo encontrado.
            </div>
          ) : (
            amigosFiltrados.map((amigo) => {
              const isSelected = selecionadosSet.has(amigo.id);
              const nomeAmigo = amigo.nome || amigo.name || 'Amigo';
              const corAmigo = amigo.cor || amigo.color || 'bg-teal-600';
              const isFav = Boolean(amigo.favorito || amigo.is_favorite);

              return (
                <button
                  key={amigo.id}
                  type="button"
                  onClick={() => onToggleAmigo(amigo.id)}
                  className={`w-full flex items-center justify-between gap-3 p-3 rounded-2xl border text-left transition-colors active:scale-[0.99] ${
                    isSelected
                      ? 'bg-[var(--primary-light)] border-[var(--primary)]'
                      : 'bg-[var(--bg-subtle)] border-[var(--border-color)] hover:border-[var(--primary)]/40'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      style={
                        amigo.avatar_url
                          ? undefined
                          : { backgroundColor: getAvatarColor(corAmigo) }
                      }
                      className="w-10 h-10 rounded-full overflow-hidden flex items-center justify-center font-display font-bold text-white text-sm shrink-0"
                    >
                      {amigo.avatar_url ? (
                        <img
                          src={amigo.avatar_url}
                          alt={nomeAmigo}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        nomeAmigo[0]?.toUpperCase()
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-display font-semibold text-sm text-[var(--text-primary)] truncate">
                          {nomeAmigo}
                        </span>
                        {(amigo.has_account || amigo.is_registered) && (
                          <BadgeCheck
                            size={14}
                            strokeWidth={2}
                            className="text-[var(--primary)] fill-[var(--primary-light)] shrink-0"
                          />
                        )}
                        {isFav && (
                          <Star
                            size={12}
                            className="fill-[#F59E0B] text-[#F59E0B] shrink-0"
                          />
                        )}
                      </div>
                      {isSelected && splitMode === 'equal' && hasValor && (
                        <span className="text-xs font-semibold text-[var(--primary)] tabular-nums">
                          R$ {moneyConverter(valorPorPessoaIgual)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div
                    className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                      isSelected
                        ? 'bg-[var(--primary)] text-white'
                        : 'border-2 border-[var(--border-color)] bg-[var(--bg-surface)]'
                    }`}
                  >
                    {isSelected && <Check size={13} strokeWidth={2.8} />}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Rodapé fixo */}
        <div className="px-5 pt-3 pb-[max(2rem,calc(env(safe-area-inset-bottom,0px)+1.25rem))] sm:pb-5 border-t border-[var(--border-color)] bg-[var(--bg-surface)] shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full h-12 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white font-display font-bold text-sm sm:text-base flex items-center justify-center gap-2 shadow-sm transition-colors active:scale-[0.98]"
          >
            <Check size={18} strokeWidth={2.5} />
            <span>
              Confirmar
              {selecionados.length > 0 ? ` (${selecionados.length})` : ''}
            </span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
