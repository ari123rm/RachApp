// src/components/RidesCalendarView.tsx
import { useState, useMemo } from 'react';
import { ChevronLeft, ChevronRight, CalendarDays, Plus } from 'lucide-react';
import type { Amigo, Corrida } from '../types';
import type { CorridaNettingInfo } from '../utils/netting';
import { getRideStatusForUser } from '../utils/rideStatus';
import moneyConverter from '../utils/moneyConverter';
import { RideCard, formatRideDateHeader } from './RideCard';

interface RidesCalendarViewProps {
  corridas: Corrida[];
  allCorridas: Corrida[];
  amigos: Amigo[];
  myAvatarUrl: string | null;
  nettingCache: Map<string, Map<string, CorridaNettingInfo>>;
  getParticipantesCompletos: (ids: string[]) => Amigo[];
  onSelectRide: (rideId: string) => void;
  onOpenAddRide?: (defaults?: { data?: string }) => void;
}

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

const MONTHS_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

function toIsoDate(year: number, monthIndex: number, day: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getTodayIso(): string {
  const now = new Date();
  return toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
}

interface DaySummary {
  rides: Corrida[];
  hasOwe: boolean; // Vermelho: devendo
  hasOwedToYou: boolean; // Verde: te devem
  hasPending: boolean; // Amarelo: pendente de aceite
  hasSettled: boolean; // Azul: quitado
}

export function RidesCalendarView({
  corridas,
  allCorridas,
  amigos,
  myAvatarUrl,
  nettingCache,
  getParticipantesCompletos,
  onSelectRide,
  onOpenAddRide,
}: RidesCalendarViewProps) {
  const todayIso = useMemo(() => getTodayIso(), []);
  const now = useMemo(() => new Date(), []);

  const [viewYear, setViewYear] = useState(now.getFullYear());
  const [viewMonth, setViewMonth] = useState(now.getMonth());
  const [selectedDate, setSelectedDate] = useState(todayIso);

  const ridesByDate = useMemo(() => {
    const map = new Map<string, DaySummary>();
    for (const c of corridas) {
      const key = (c.data || '').slice(0, 10);
      if (!key) continue;
      const st = getRideStatusForUser(c, allCorridas, amigos, nettingCache);
      const hasRecusados = (c.recusados?.length || 0) > 0;
      const isInvitePending = c.selfStatus === 'PENDING' && c.isCreator === false;

      const existing = map.get(key) || {
        rides: [],
        hasOwe: false,
        hasOwedToYou: false,
        hasPending: false,
        hasSettled: false,
      };
      existing.rides.push(c);

      if (hasRecusados || isInvitePending) {
        existing.hasPending = true;
      } else if (st.amountYouOwe > 0.005) {
        existing.hasOwe = true;
      } else if (st.amountOwedToYou > 0.005) {
        existing.hasOwedToYou = true;
      } else {
        existing.hasSettled = true;
      }

      map.set(key, existing);
    }
    return map;
  }, [corridas, allCorridas, amigos, nettingCache]);

  const monthPrefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;

  const monthStats = useMemo(() => {
    let count = 0;
    const activeDates: string[] = [];

    for (const [dateKey, summary] of ridesByDate.entries()) {
      if (dateKey.startsWith(monthPrefix)) {
        count += summary.rides.length;
        activeDates.push(dateKey);
      }
    }
    activeDates.sort((a, b) => b.localeCompare(a));
    return { count, activeDates };
  }, [ridesByDate, monthPrefix]);

  // Último mês com rachas (para oferecer atalho caso o mês atual esteja vazio)
  const latestRideDate = useMemo(() => {
    let latest = '';
    for (const key of ridesByDate.keys()) {
      if (key > latest) latest = key;
    }
    return latest;
  }, [ridesByDate]);

  const calendarCells = useMemo(() => {
    const firstDayWeekday = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<{ iso: string | null; day: number | null }> = [];

    for (let i = 0; i < firstDayWeekday; i++) {
      cells.push({ iso: null, day: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ iso: toIsoDate(viewYear, viewMonth, d), day: d });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ iso: null, day: null });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleGoToday = () => {
    setViewYear(now.getFullYear());
    setViewMonth(now.getMonth());
    setSelectedDate(todayIso);
  };

  const handleJumpToDate = (iso: string) => {
    const [yStr, mStr] = iso.split('-');
    const y = Number(yStr);
    const m = Number(mStr) - 1;
    if (!Number.isNaN(y) && !Number.isNaN(m)) {
      setViewYear(y);
      setViewMonth(m);
      setSelectedDate(iso);
    }
  };

  const isViewingCurrentMonth =
    viewYear === now.getFullYear() && viewMonth === now.getMonth();
  const selectedDaySummary = ridesByDate.get(selectedDate);
  const selectedDayRides = selectedDaySummary?.rides || [];

  return (
    <div className="space-y-4 pb-28 animate-fade-in">
      {/* Card do Calendário Mensal */}
      <section className="ds-card p-4 space-y-3.5">
        {/* Navegação de mês */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handlePrevMonth}
            aria-label="Mês anterior"
            className="w-9 h-9 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)] hover:border-[var(--primary)]/50 text-[var(--text-primary)] flex items-center justify-center transition-colors active:scale-95 shrink-0"
          >
            <ChevronLeft size={18} strokeWidth={2.2} />
          </button>

          <div className="text-center min-w-0 flex-1">
            <h3 className="font-display font-bold text-base sm:text-lg text-[var(--text-primary)] leading-tight">
              {MONTHS_PT[viewMonth]} {viewYear}
            </h3>
            <p className="text-[11px] font-medium text-[var(--text-secondary)] mt-0.5 tabular-nums">
              {monthStats.count === 0
                ? 'Sem rachas neste mês'
                : `${monthStats.count} ${monthStats.count === 1 ? 'racha no mês' : 'rachas no mês'}`}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {(!isViewingCurrentMonth || selectedDate !== todayIso) && (
              <button
                type="button"
                onClick={handleGoToday}
                className="h-9 px-2.5 rounded-xl bg-[var(--primary-light)] text-[var(--primary)] text-xs font-semibold hover:opacity-90 transition-opacity active:scale-95"
              >
                Hoje
              </button>
            )}
            <button
              type="button"
              onClick={handleNextMonth}
              aria-label="Próximo mês"
              className="w-9 h-9 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)] hover:border-[var(--primary)]/50 text-[var(--text-primary)] flex items-center justify-center transition-colors active:scale-95 shrink-0"
            >
              <ChevronRight size={18} strokeWidth={2.2} />
            </button>
          </div>
        </div>

        {/* Cabeçalho dos dias da semana */}
        <div className="grid grid-cols-7 gap-1 text-center pt-1">
          {WEEKDAYS.map((wd) => (
            <span
              key={wd}
              className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] py-1"
            >
              {wd}
            </span>
          ))}
        </div>

        {/* Grade de dias */}
        <div className="grid grid-cols-7 gap-1">
          {calendarCells.map((cell, idx) => {
            if (!cell.iso || cell.day === null) {
              return <div key={`empty-${idx}`} className="h-12" />;
            }

            const summary = ridesByDate.get(cell.iso);
            const hasRides = Boolean(summary && summary.rides.length > 0);
            const isSelected = cell.iso === selectedDate;
            const isToday = cell.iso === todayIso;

            return (
              <button
                key={cell.iso}
                type="button"
                onClick={() => setSelectedDate(cell.iso!)}
                className={`relative h-12 rounded-xl flex flex-col items-center justify-center gap-1 transition-colors active:scale-95 border ${
                  isSelected
                    ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs'
                    : isToday
                    ? 'bg-[var(--primary-light)] text-[var(--primary)] border-[var(--primary)]/40 font-bold'
                    : hasRides
                    ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-color)] hover:border-[var(--primary)]/50'
                    : 'bg-transparent text-[var(--text-secondary)] border-transparent hover:bg-[var(--bg-subtle)]/70'
                }`}
              >
                <span
                  className={`text-xs sm:text-sm leading-none tabular-nums ${
                    isSelected || isToday || hasRides ? 'font-bold' : 'font-medium'
                  }`}
                >
                  {cell.day}
                </span>

                {/* Indicadores de status dos rachas do dia (4 cores distintas) */}
                {hasRides ? (
                  <div
                    className={`flex items-center justify-center gap-0.5 px-1 py-0.5 rounded-full ${
                      isSelected ? 'bg-white/90' : ''
                    }`}
                  >
                    {summary?.hasOwe && (
                      <span className="w-1.5 h-1.5 rounded-full bg-[#F43F5E]" />
                    )}
                    {summary?.hasOwedToYou && (
                      <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                    )}
                    {summary?.hasPending && (
                      <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B]" />
                    )}
                    {summary?.hasSettled && (
                      <span className="w-1.5 h-1.5 rounded-full bg-[#3B82F6]" />
                    )}
                  </div>
                ) : (
                  <div className="h-2.5" />
                )}

                {summary && summary.rides.length > 1 && (
                  <span
                    className={`absolute top-0.5 right-1 text-[9px] font-bold leading-none tabular-nums ${
                      isSelected ? 'text-white/90' : 'text-[var(--primary)]'
                    }`}
                  >
                    {summary.rides.length}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Legenda das 4 cores */}
        <div className="pt-2.5 border-t border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#F43F5E]" />
              <span>Devendo</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#10B981]" />
              <span>Te devem</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#F59E0B]" />
              <span>Pendente de aceite</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#3B82F6]" />
              <span>Quitado</span>
            </span>
          </div>

          {monthStats.count === 0 && latestRideDate && !latestRideDate.startsWith(monthPrefix) && (
            <button
              type="button"
              onClick={() => handleJumpToDate(latestRideDate)}
              className="text-xs font-semibold text-[var(--primary)] hover:underline whitespace-nowrap"
            >
              Ir para último racha
            </button>
          )}
        </div>
      </section>

      {/* Detalhes do Dia Selecionado */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <div className="flex items-center gap-2 min-w-0">
            <CalendarDays size={15} strokeWidth={2.2} className="text-[var(--primary)] shrink-0" />
            <h4 className="font-display text-xs sm:text-sm font-bold text-[var(--text-primary)]">
              {formatRideDateHeader(selectedDate)}
            </h4>
            {selectedDayRides.length > 0 && (
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-color)] text-[var(--text-secondary)] tabular-nums shrink-0">
                {selectedDayRides.length}
              </span>
            )}
          </div>

          {onOpenAddRide && (
            <button
              type="button"
              onClick={() => onOpenAddRide({ data: selectedDate })}
              className="h-8 px-2.5 rounded-xl bg-[var(--primary-light)] text-[var(--primary)] text-xs font-semibold inline-flex items-center gap-1 hover:opacity-90 transition-opacity active:scale-95 whitespace-nowrap shrink-0"
            >
              <Plus size={13} strokeWidth={2.4} />
              <span>Novo racha</span>
            </button>
          )}
        </div>

        {selectedDayRides.length > 0 ? (
          <div className="space-y-2.5">
            {selectedDayRides.map((corrida) => {
              const userStatus = getRideStatusForUser(corrida, allCorridas, amigos, nettingCache);
              return (
                <RideCard
                  key={corrida.id}
                  data={corrida.data}
                  tag={corrida.tag}
                  titulo={corrida.titulo}
                  valorTotal={moneyConverter(corrida.valorTotal)}
                  userStatus={userStatus}
                  paidByName={corrida.paidByName}
                  createdByName={corrida.createdByName}
                  isCreator={corrida.isCreator}
                  selfStatus={corrida.selfStatus}
                  recusados={corrida.recusados}
                  participantes={[
                    ...(!userStatus.isNonParticipant
                      ? [{ id: 0, nome: 'Você', cor: '#0F766E', avatar_url: myAvatarUrl }]
                      : []),
                    ...getParticipantesCompletos(corrida.participantesIds).map((a, idx) => ({
                      id: a.id || idx + 1,
                      nome: a.nome || 'Amigo',
                      cor: a.cor || '#0F766E',
                      avatar_url: a.avatar_url || null,
                    })),
                  ]}
                  onClick={() => onSelectRide(corrida.id)}
                />
              );
            })}
          </div>
        ) : (
          <div className="ds-card p-5 text-center space-y-3">
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              Nenhum racha nesta data
            </p>
            <p className="text-xs text-[var(--text-secondary)]">
              Toque em um dia marcado no calendário para ver os rachas ou cadastre um novo nesta data.
            </p>

            {monthStats.activeDates.length > 0 && (
              <div className="pt-1 space-y-1.5">
                <span className="text-[11px] font-semibold text-[var(--text-secondary)] block">
                  Dias com rachas em {MONTHS_PT[viewMonth]}
                </span>
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  {monthStats.activeDates.slice(0, 6).map((iso) => {
                    const dayNum = Number(iso.slice(8, 10));
                    const count = ridesByDate.get(iso)?.rides.length || 0;
                    return (
                      <button
                        key={iso}
                        type="button"
                        onClick={() => setSelectedDate(iso)}
                        className="h-8 px-2.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-color)] hover:border-[var(--primary)] text-xs font-semibold text-[var(--text-primary)] tabular-nums transition-colors"
                      >
                        Dia {dayNum} ({count})
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
