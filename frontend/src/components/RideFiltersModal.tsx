// src/components/RideFiltersModal.tsx
import { createElement, useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  SlidersHorizontal,
  UserCheck,
  User,
  Tag,
  Calendar,
  RotateCcw,
  Search,
  Check,
} from 'lucide-react';
import type { Amigo } from '../types';
import { useModalBackHandler } from '../utils/modalBackHandler';
import { getAvatarColor } from '../utils/avatarColor';
import { getCategoryIcon } from './RideCard';

export type DatePresetKey = 'tudo' | '7d' | '30d' | 'mes' | 'ano' | 'custom';

export interface CreatorFilterOption {
  key: string;
  label: string;
  count: number;
}

interface RideFiltersModalProps {
  isOpen: boolean;
  onClose: () => void;
  totalCorridas: number;
  filteredCount: number;
  criadoresDisponiveis: CreatorFilterOption[];
  filtroCriador: string;
  onChangeCriador: (key: string) => void;
  amigos: Amigo[];
  filtroAmigoId: string;
  onChangeAmigoId: (id: string) => void;
  tagsDisponiveis: string[];
  filtroTag: string;
  onChangeTag: (tag: string) => void;
  dataInicio: string;
  dataFim: string;
  activeDatePreset: DatePresetKey;
  onApplyDatePreset: (preset: 'tudo' | '7d' | '30d' | 'mes' | 'ano') => void;
  onChangeDataInicio: (val: string) => void;
  onChangeDataFim: (val: string) => void;
  activeFilterCount: number;
  onClearAll: () => void;
}

const DATE_PRESETS: Array<{ id: 'tudo' | '7d' | '30d' | 'mes' | 'ano'; label: string }> = [
  { id: 'tudo', label: 'Qualquer data' },
  { id: '7d', label: 'Últimos 7 dias' },
  { id: '30d', label: 'Últimos 30 dias' },
  { id: 'mes', label: 'Este mês' },
  { id: 'ano', label: 'Este ano' },
];

export function RideFiltersModal({
  isOpen,
  onClose,
  totalCorridas,
  filteredCount,
  criadoresDisponiveis,
  filtroCriador,
  onChangeCriador,
  amigos,
  filtroAmigoId,
  onChangeAmigoId,
  tagsDisponiveis,
  filtroTag,
  onChangeTag,
  dataInicio,
  dataFim,
  activeDatePreset,
  onApplyDatePreset,
  onChangeDataInicio,
  onChangeDataFim,
  activeFilterCount,
  onClearAll,
}: RideFiltersModalProps) {
  const [buscaAmigo, setBuscaAmigo] = useState('');
  const sheetRef = useModalBackHandler(isOpen, onClose);

  const amigosFiltrados = useMemo(() => {
    const q = buscaAmigo.trim().toLowerCase();
    const sorted = [...amigos].sort((a, b) => {
      if (a.id === filtroAmigoId) return -1;
      if (b.id === filtroAmigoId) return 1;
      return (a.nome || a.name || '').localeCompare(b.nome || b.name || '', 'pt-BR', {
        sensitivity: 'base',
      });
    });
    if (!q) return sorted;
    return sorted.filter((a) => (a.nome || a.name || '').toLowerCase().includes(q));
  }, [amigos, buscaAmigo, filtroAmigoId]);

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
        aria-labelledby="ride-filters-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="bg-[var(--bg-surface)] w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl border border-[var(--border-color)] shadow-2xl flex flex-col max-h-[90dvh] sm:max-h-[86vh] overflow-hidden animate-sheet-responsive"
      >
        {/* 1. Cabeçalho Fixo com Handle */}
        <div
          data-sheet-handle="true"
          className="px-5 pt-2.5 pb-3.5 border-b border-[var(--border-color)] bg-[var(--bg-surface)] shrink-0 cursor-grab active:cursor-grabbing select-none"
        >
          <div className="w-11 h-1.5 bg-[var(--border-color)] rounded-full mx-auto mb-3" />

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div className="w-9 h-9 rounded-2xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center shrink-0">
                <SlidersHorizontal size={17} strokeWidth={2.2} />
              </div>
              <div className="min-w-0">
                <h2
                  id="ride-filters-modal-title"
                  className="font-display font-bold text-base sm:text-lg text-[var(--text-primary)] leading-tight"
                >
                  Filtrar rachas
                </h2>
                <p className="text-xs text-[var(--text-secondary)] leading-snug mt-0.5 tabular-nums">
                  {filteredCount} de {totalCorridas}{' '}
                  {totalCorridas === 1 ? 'racha' : 'rachas'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={onClearAll}
                  className="h-9 px-3 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)] text-xs font-semibold text-[#F43F5E] inline-flex items-center gap-1 transition-colors active:scale-95"
                >
                  <RotateCcw size={12} strokeWidth={2.2} />
                  <span>Limpar</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Fechar filtros"
                className="w-9 h-9 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors active:scale-95"
              >
                <X size={18} strokeWidth={2} />
              </button>
            </div>
          </div>
        </div>

        {/* 2. Corpo Rolável Agrupado por Heurística */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 scrollbar-hide">
          {/* Grupo 1: Criador do Racha */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                <UserCheck size={13} strokeWidth={2.2} className="text-[var(--primary)]" />
                <span>Criado por</span>
              </span>
              {filtroCriador && (
                <button
                  type="button"
                  onClick={() => onChangeCriador('')}
                  className="text-[11px] font-semibold text-[var(--primary)] hover:underline"
                >
                  Mostrar todos
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => onChangeCriador('')}
                className={`h-9 px-3 rounded-xl text-xs font-semibold border transition-colors inline-flex items-center gap-1.5 active:scale-95 ${
                  filtroCriador === ''
                    ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>Todos</span>
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold tabular-nums ${
                    filtroCriador === ''
                      ? 'bg-white/20 text-white'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                  }`}
                >
                  {totalCorridas}
                </span>
              </button>

              {criadoresDisponiveis.map((criador) => {
                const isSelected = filtroCriador === criador.key;
                return (
                  <button
                    key={criador.key}
                    type="button"
                    onClick={() => onChangeCriador(isSelected ? '' : criador.key)}
                    className={`h-9 px-3 rounded-xl text-xs font-semibold border transition-colors inline-flex items-center gap-1.5 active:scale-95 ${
                      isSelected
                        ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span>{criador.key === 'me' ? 'Criados por mim' : criador.label}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold tabular-nums ${
                        isSelected
                          ? 'bg-white/20 text-white'
                          : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {criador.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Grupo 2: Participante / Amigo (Chips com avatar em vez de <select>) */}
          {amigos.length > 0 && (
            <section className="space-y-2.5 pt-4 border-t border-[var(--border-color)]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                  <User size={13} strokeWidth={2.2} className="text-[var(--primary)]" />
                  <span>Participante</span>
                </span>
                {filtroAmigoId && (
                  <button
                    type="button"
                    onClick={() => onChangeAmigoId('')}
                    className="text-[11px] font-semibold text-[var(--primary)] hover:underline"
                  >
                    Limpar
                  </button>
                )}
              </div>

              {amigos.length > 6 && (
                <div className="h-9 bg-[var(--bg-subtle)] border border-[var(--border-color)] focus-within:border-[var(--primary)] rounded-xl px-3 flex items-center gap-2 transition-colors">
                  <Search size={14} strokeWidth={2} className="text-[var(--text-secondary)] shrink-0" />
                  <input
                    type="text"
                    placeholder="Buscar participante..."
                    value={buscaAmigo}
                    onChange={(e) => setBuscaAmigo(e.target.value)}
                    className="bg-transparent w-full text-xs text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] outline-none"
                  />
                  {buscaAmigo && (
                    <button
                      type="button"
                      onClick={() => setBuscaAmigo('')}
                      className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-0.5 shrink-0"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto pr-0.5">
                <button
                  type="button"
                  onClick={() => onChangeAmigoId('')}
                  className={`h-9 px-3 rounded-full text-xs font-semibold border transition-colors active:scale-95 ${
                    filtroAmigoId === ''
                      ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                      : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Qualquer amigo
                </button>

                {amigosFiltrados.map((amigo) => {
                  const isSelected = filtroAmigoId === amigo.id;
                  const nomeAmigo = amigo.nome || amigo.name || 'Amigo';
                  const corAmigo = amigo.cor || amigo.color || 'bg-teal-600';
                  return (
                    <button
                      key={amigo.id}
                      type="button"
                      onClick={() => onChangeAmigoId(isSelected ? '' : amigo.id)}
                      className={`h-9 pl-1.5 pr-3 rounded-full text-xs font-semibold border transition-colors inline-flex items-center gap-1.5 active:scale-95 ${
                        isSelected
                          ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                          : 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-color)] hover:border-[var(--primary)]/50'
                      }`}
                    >
                      <div
                        style={
                          amigo.avatar_url
                            ? undefined
                            : { backgroundColor: getAvatarColor(corAmigo) }
                        }
                        className="w-6 h-6 rounded-full overflow-hidden flex items-center justify-center text-[10px] font-bold text-white shrink-0"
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
                      <span>{nomeAmigo.split(' ')[0]}</span>
                      {isSelected && <Check size={12} strokeWidth={2.8} className="shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Grupo 3: Categoria / Tag */}
          <section className="space-y-2.5 pt-4 border-t border-[var(--border-color)]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                <Tag size={13} strokeWidth={2.2} className="text-[var(--primary)]" />
                <span>Categoria</span>
              </span>
              {filtroTag && (
                <button
                  type="button"
                  onClick={() => onChangeTag('')}
                  className="text-[11px] font-semibold text-[var(--primary)] hover:underline"
                >
                  Limpar
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => onChangeTag('')}
                className={`h-9 px-3 rounded-xl text-xs font-semibold border transition-colors active:scale-95 ${
                  filtroTag === ''
                    ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                }`}
              >
                Todas
              </button>

              {tagsDisponiveis.map((t) => {
                const isSelected = filtroTag.toLowerCase() === t.toLowerCase();
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => onChangeTag(isSelected ? '' : t)}
                    className={`h-9 px-3 rounded-xl text-xs font-semibold border transition-colors inline-flex items-center gap-1.5 active:scale-95 ${
                      isSelected
                        ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {createElement(getCategoryIcon(t), {
                      size: 13,
                      strokeWidth: 2,
                      className: isSelected ? 'text-white' : 'text-[var(--primary)]',
                    })}
                    <span>{t}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Grupo 4: Período */}
          <section className="space-y-2.5 pt-4 border-t border-[var(--border-color)]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                <Calendar size={13} strokeWidth={2.2} className="text-[var(--primary)]" />
                <span>Período</span>
              </span>
              {(dataInicio || dataFim) && (
                <button
                  type="button"
                  onClick={() => onApplyDatePreset('tudo')}
                  className="text-[11px] font-semibold text-[var(--primary)] hover:underline"
                >
                  Limpar datas
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {DATE_PRESETS.map((preset) => {
                const isSelected = activeDatePreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onApplyDatePreset(preset.id)}
                    className={`h-9 px-3 rounded-xl text-xs font-semibold border transition-colors active:scale-95 ${
                      isSelected
                        ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <div className="space-y-1 min-w-0">
                <label
                  htmlFor="filter-date-start"
                  className="text-[11px] font-semibold text-[var(--text-secondary)] block"
                >
                  De
                </label>
                <input
                  id="filter-date-start"
                  type="date"
                  value={dataInicio}
                  onChange={(e) => onChangeDataInicio(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)] focus:border-[var(--primary)] text-xs font-medium text-[var(--text-primary)] outline-none"
                />
              </div>
              <div className="space-y-1 min-w-0">
                <label
                  htmlFor="filter-date-end"
                  className="text-[11px] font-semibold text-[var(--text-secondary)] block"
                >
                  Até
                </label>
                <input
                  id="filter-date-end"
                  type="date"
                  value={dataFim}
                  onChange={(e) => onChangeDataFim(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)] focus:border-[var(--primary)] text-xs font-medium text-[var(--text-primary)] outline-none"
                />
              </div>
            </div>
          </section>
        </div>

        {/* 3. Rodapé Fixo com espaçamento inferior confortável */}
        <div className="px-5 pt-3 pb-[max(2rem,calc(env(safe-area-inset-bottom,0px)+1.25rem))] sm:pb-5 border-t border-[var(--border-color)] bg-[var(--bg-surface)] shrink-0">
          <div className="flex items-center gap-2.5">
            {filteredCount === 0 && activeFilterCount > 0 && (
              <button
                type="button"
                onClick={onClearAll}
                className="h-12 px-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-color)] text-[var(--text-primary)] text-sm font-semibold shrink-0 whitespace-nowrap active:scale-[0.98]"
              >
                Limpar filtros
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex-1 h-12 px-4 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white font-display font-bold text-sm sm:text-base inline-flex items-center justify-center gap-2 shadow-sm transition-colors active:scale-[0.98]"
            >
              <span>
                {filteredCount === 0
                  ? 'Nenhum racha encontrado'
                  : filteredCount === 1
                  ? 'Ver 1 racha'
                  : `Ver ${filteredCount} rachas`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
