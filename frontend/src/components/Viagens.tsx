// src/components/Viagens.tsx
import { useState, useEffect, useMemo, useRef, memo } from 'react';
import { RideCard, formatRideDateHeader, getCategoryIcon } from './RideCard';
import { RideDetailsModal } from './RideDetailsModal';
import { RidesCalendarView } from './RidesCalendarView';
import { RideFiltersModal, type DatePresetKey } from './RideFiltersModal';
import { TopBar } from './TopBar';
import {
  LoaderCircle,
  ChevronDown,
  ArrowDownUp,
  Search,
  SlidersHorizontal,
  X,
  RotateCcw,
  Calendar,
  CalendarDays,
  List,
  Tag,
  User,
  UserCheck,
  TrendingDown,
  TrendingUp,
  CheckCircle2,
  Clock,
  ThumbsUp,
  ThumbsDown,
  Plus,
} from 'lucide-react';
import type { Corrida, Amigo } from '../types';
import { dbService } from '../services/database';
import moneyConverter from '../utils/moneyConverter';
import { getRideStatusForUser } from '../utils/rideStatus';
import type { CorridaNettingInfo } from '../utils/netting';
import { getCustomTags } from '../utils/ridePresets';

function formatDateIso(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export type FiltroRachaStatus = 'tudo' | 'a_pagar' | 'a_receber' | 'quitados';

interface ViagensProps {
  onDataChange?: () => void;
  dataVersion?: number;
  filtroExterno?: FiltroRachaStatus;
  onFiltroExternoChange?: (f: FiltroRachaStatus) => void;
  onOpenAddRide?: (defaults?: { tag?: string; titulo?: string; data?: string }) => void;
  isActive?: boolean;
}

function getCreatorKey(c: Corrida): string {
  if (c.isCreator !== false) return 'me';
  const idPart = (c.created_by_user_id || '').trim();
  if (idPart) return `user:${idPart}`;
  const namePart = (c.createdByName || c.paidByName || 'Amigo').trim().toLowerCase();
  return `name:${namePart}`;
}

export const Viagens = memo(function Viagens({
  onDataChange,
  dataVersion,
  filtroExterno,
  onFiltroExternoChange,
  onOpenAddRide,
  isActive = true,
}: ViagensProps) {
  const [corridas, setCorridas] = useState<Corrida[]>([]);
  const [amigos, setAmigos] = useState<Amigo[]>([]);
  const [myAvatarUrl, setMyAvatarUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [corridaSelecionadaId, setCorridaSelecionadaId] = useState<string | null>(null);
  const [respondingInviteId, setRespondingInviteId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'lista' | 'calendario'>('lista');

  const nettingCache = useMemo(
    () => new Map<string, Map<string, CorridaNettingInfo>>(),
    [corridas, amigos]
  );

  // Estados de Busca e Filtros
  const [busca, setBusca] = useState('');
  const [filtroStatus, setFiltroStatus] = useState<FiltroRachaStatus>(filtroExterno || 'tudo');
  const [filtroCriador, setFiltroCriador] = useState('');
  const [filtroAmigoId, setFiltroAmigoId] = useState('');
  const [filtroTag, setFiltroTag] = useState('');
  const [dataInicio, setDataInicio] = useState('');
  const [dataFim, setDataFim] = useState('');
  const [activeDatePreset, setActiveDatePreset] = useState<DatePresetKey>('tudo');
  const [mostrarFiltros, setMostrarFiltros] = useState(false);

  useEffect(() => {
    if (filtroExterno) {
      setFiltroStatus(filtroExterno);
      setItensVisiveis(8);
    }
  }, [filtroExterno]);

  const handleSetFiltroStatus = (f: FiltroRachaStatus) => {
    setFiltroStatus(f);
    setItensVisiveis(8);
    if (onFiltroExternoChange) {
      onFiltroExternoChange(f);
    }
  };

  const convitesPendentes = useMemo(
    () =>
      corridas.filter(
        (c) => c.selfStatus === 'PENDING' && c.isCreator === false
      ),
    [corridas]
  );

  const contagens = useMemo(() => {
    let aPagar = 0;
    let aReceber = 0;
    let quitados = 0;

    for (const c of corridas) {
      const st = getRideStatusForUser(c, corridas, amigos, nettingCache);
      const hasRecusados = (c.recusados?.length || 0) > 0;
      const isInvitePending = c.selfStatus === 'PENDING' && c.isCreator === false;
      if (st.amountYouOwe > 0.005) {
        aPagar++;
      } else if (st.amountOwedToYou > 0.005) {
        aReceber++;
      } else if (!hasRecusados && !isInvitePending) {
        quitados++;
      }
    }

    return {
      tudo: corridas.length,
      aPagar,
      aReceber,
      quitados,
    };
  }, [corridas, amigos, nettingCache]);

  const botoesFiltro: {
    id: FiltroRachaStatus;
    label: string;
    count: number;
    icon?: any;
    color?: string;
  }[] = [
    { id: 'tudo', label: 'Tudo', count: contagens.tudo },
    {
      id: 'a_pagar',
      label: 'A Pagar',
      count: contagens.aPagar,
      icon: TrendingDown,
      color: 'text-[#F43F5E]',
    },
    {
      id: 'a_receber',
      label: 'A Receber',
      count: contagens.aReceber,
      icon: TrendingUp,
      color: 'text-[#10B981]',
    },
    {
      id: 'quitados',
      label: 'Quitados',
      count: contagens.quitados,
      icon: CheckCircle2,
      color: 'text-[#10B981]',
    },
  ];

  const [ordemCrescente, setOrdemCrescente] = useState(false);
  const [itensVisiveis, setItensVisiveis] = useState(8);

  const isFirstLoadRef = useRef(true);
  const hasLoadedOnceRef = useRef(false);
  const needsRefreshRef = useRef(false);
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;

  const carregarDados = async (showLoading = isFirstLoadRef.current) => {
    if (showLoading) setIsLoading(true);
    try {
      const [listaCorridas, listaAmigos, sessionUser] = await Promise.all([
        dbService.corridas.getAll(),
        dbService.amigos.getBasicList(),
        dbService.auth.getSessionUser(),
      ]);
      setCorridas(listaCorridas);
      setAmigos(listaAmigos);
      setMyAvatarUrl(sessionUser?.avatar_url || null);
    } catch (error) {
      console.error('Erro ao carregar viagens:', error);
    } finally {
      setIsLoading(false);
      isFirstLoadRef.current = false;
      hasLoadedOnceRef.current = true;
      needsRefreshRef.current = false;
    }
  };

  useEffect(() => {
    if (isActive && !hasLoadedOnceRef.current) {
      carregarDados(true);
    } else if (isActive && needsRefreshRef.current) {
      carregarDados(false);
    }
  }, [isActive]);

  useEffect(() => {
    if (dataVersion !== undefined && dataVersion > 0) {
      if (isActiveRef.current && hasLoadedOnceRef.current) {
        carregarDados(false);
      } else if (hasLoadedOnceRef.current) {
        needsRefreshRef.current = true;
      }
    }
  }, [dataVersion]);

  const getParticipantesCompletos = (ids: string[]): Amigo[] => {
    return ids.map((id) => {
      const found = amigos.find((a) => a.id === id);
      return (
        found || {
          id,
          nome: 'Amigo',
          name: 'Amigo',
          telefone: '',
          cor: '#0F766E',
          color: '#0F766E',
          favorito: false,
        }
      );
    });
  };

  const deletarCorrida = async (id: string) => {
    const corridaAlvo = corridas.find((c) => c.id === id);
    if (corridaAlvo && corridaAlvo.isCreator === false) {
      alert('Apenas o criador do racha pode excluí-lo.');
      return;
    }
    if (!window.confirm('Tem certeza que deseja excluir este racha?')) return;
    try {
      await dbService.corridas.delete(id);
      setCorridaSelecionadaId(null);
      await carregarDados();
      if (onDataChange) onDataChange();
    } catch (error) {
      console.error('Erro ao deletar o racha:', error);
      alert('Ocorreu um erro ao deletar o racha.');
    }
  };

  const handleAcceptInvite = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (respondingInviteId) return;
    setRespondingInviteId(id);
    try {
      await dbService.corridas.accept(id);
      await carregarDados(false);
      if (onDataChange) onDataChange();
    } catch (err: any) {
      alert(err?.message || 'Não foi possível aceitar o racha.');
    } finally {
      setRespondingInviteId(null);
    }
  };

  const handleRejectInvite = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (respondingInviteId) return;
    if (
      !window.confirm(
        'Deseja recusar este racha? Sua parte continuará sinalizada como pendente para os demais participantes (sem redistribuição).'
      )
    ) {
      return;
    }
    setRespondingInviteId(id);
    try {
      await dbService.corridas.reject(id);
      await carregarDados(false);
      if (onDataChange) onDataChange();
    } catch (err: any) {
      alert(err?.message || 'Não foi possível recusar o racha.');
    } finally {
      setRespondingInviteId(null);
    }
  };

  // Lista única de criadores presentes nos rachas (Você + amigos criadores)
  const criadoresDisponiveis = useMemo(() => {
    const map = new Map<string, { key: string; label: string; count: number }>();
    for (const c of corridas) {
      const key = getCreatorKey(c);
      const label =
        key === 'me'
          ? 'Você'
          : (c.createdByName || c.paidByName || 'Amigo').trim();
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(key, { key, label, count: 1 });
      }
    }
    const list = Array.from(map.values());
    list.sort((a, b) => {
      if (a.key === 'me') return -1;
      if (b.key === 'me') return 1;
      return b.count - a.count || a.label.localeCompare(b.label, 'pt-BR');
    });
    return list;
  }, [corridas]);

  // Extrai tags únicas disponíveis das tags personalizadas do usuário + rachas existentes
  const tagsDisponiveis = useMemo(() => {
    const userTags = getCustomTags().map((t) => t.name);
    const fromRides = corridas
      .map((c) => (c.tag || '').trim())
      .filter((t) => t.length > 0);
    const combined: string[] = [];
    const seen = new Set<string>();
    for (const item of [...userTags, ...fromRides]) {
      const lower = item.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        combined.push(item);
      }
    }
    return combined;
  }, [corridas, dataVersion]);

  // Aplicação dos Filtros
  const corridasFiltradas = useMemo(() => {
    return corridas.filter((c) => {
      // 0. Filtro de Status (Tudo, A Pagar, A Receber, Quitados)
      if (filtroStatus !== 'tudo') {
        const userStatus = getRideStatusForUser(c, corridas, amigos, nettingCache);
        const hasRecusados = (c.recusados?.length || 0) > 0;
        const isInvitePending = c.selfStatus === 'PENDING' && c.isCreator === false;
        if (filtroStatus === 'a_pagar' && !(userStatus.amountYouOwe > 0.005)) {
          return false;
        }
        if (filtroStatus === 'a_receber' && !(userStatus.amountOwedToYou > 0.005)) {
          return false;
        }
        if (
          filtroStatus === 'quitados' &&
          (hasRecusados ||
            isInvitePending ||
            !(
              userStatus.status === 'quitado' ||
              (userStatus.status === 'pagante' && userStatus.amountOwedToYou <= 0.005)
            ))
        ) {
          return false;
        }
      }

      // 1. Busca textual por nome, tag, criador ou participante
      if (busca.trim()) {
        const termo = busca.trim().toLowerCase();
        const matchTitulo = (c.titulo || c.title || '').toLowerCase().includes(termo);
        const matchTag = (c.tag || '').toLowerCase().includes(termo);
        const matchAmigoNome = (c.participantesIds || []).some((pId) => {
          const amigo = amigos.find((a) => a.id === pId);
          return (amigo?.nome || amigo?.name || '').toLowerCase().includes(termo);
        });
        const matchPayer = (c.paidByName || '').toLowerCase().includes(termo);
        const matchCreator = (c.createdByName || '').toLowerCase().includes(termo);
        if (!matchTitulo && !matchTag && !matchAmigoNome && !matchPayer && !matchCreator) {
          return false;
        }
      }

      // 2. Filtro de Criador do Racha
      if (filtroCriador) {
        if (getCreatorKey(c) !== filtroCriador) {
          return false;
        }
      }

      // 3. Filtro de Amigo
      if (filtroAmigoId) {
        const amigoParticipa = (c.participantesIds || []).includes(filtroAmigoId);
        const amigoPagou = c.paidByFriendId === filtroAmigoId;
        if (!amigoParticipa && !amigoPagou) {
          return false;
        }
      }

      // 4. Filtro de Tag
      if (filtroTag) {
        if ((c.tag || '').toLowerCase() !== filtroTag.toLowerCase()) {
          return false;
        }
      }

      // 5. Filtro por Data
      const dataCorrida = (c.data || '').slice(0, 10);
      if (dataInicio && dataCorrida < dataInicio) {
        return false;
      }
      if (dataFim && dataCorrida > dataFim) {
        return false;
      }

      return true;
    });
  }, [
    corridas,
    amigos,
    busca,
    filtroStatus,
    filtroCriador,
    filtroAmigoId,
    filtroTag,
    dataInicio,
    dataFim,
    nettingCache,
  ]);

  const corridasOrdenadas = useMemo(() => {
    return [...corridasFiltradas].sort((a, b) => {
      const tempoA = new Date(a.data).getTime();
      const tempoB = new Date(b.data).getTime();
      return ordemCrescente ? tempoA - tempoB : tempoB - tempoA;
    });
  }, [corridasFiltradas, ordemCrescente]);

  const corridasPaginadas = corridasOrdenadas.slice(0, itensVisiveis);
  const temMaisCorridas = itensVisiveis < corridasOrdenadas.length;

  const corridasAgrupadasPorData = useMemo(() => {
    return corridasPaginadas.reduce((grupos, corrida) => {
      const chaveData = (corrida.data || '').slice(0, 10) || 'sem-data';
      if (!grupos[chaveData]) {
        grupos[chaveData] = [];
      }
      grupos[chaveData].push(corrida);
      return grupos;
    }, {} as Record<string, Corrida[]>);
  }, [corridasPaginadas]);

  // Conta os filtros avançados do painel (Criador, Amigo, Tag e Período)
  const totalFiltrosAvancados =
    (filtroCriador ? 1 : 0) +
    (filtroAmigoId ? 1 : 0) +
    (filtroTag ? 1 : 0) +
    (dataInicio || dataFim ? 1 : 0);

  const temAlgumFiltroAtivo =
    filtroStatus !== 'tudo' || Boolean(busca.trim()) || totalFiltrosAvancados > 0;

  const limparFiltros = () => {
    handleSetFiltroStatus('tudo');
    setBusca('');
    setFiltroCriador('');
    setFiltroAmigoId('');
    setFiltroTag('');
    setDataInicio('');
    setDataFim('');
    setActiveDatePreset('tudo');
    setItensVisiveis(8);
  };

  const limparFiltrosAvancados = () => {
    setFiltroCriador('');
    setFiltroAmigoId('');
    setFiltroTag('');
    setDataInicio('');
    setDataFim('');
    setActiveDatePreset('tudo');
    setItensVisiveis(8);
  };

  const aplicarPredefinicaoData = (tipo: '7d' | '30d' | 'mes' | 'ano' | 'tudo') => {
    const now = new Date();
    setItensVisiveis(8);
    setActiveDatePreset(tipo);
    if (tipo === 'tudo') {
      setDataInicio('');
      setDataFim('');
    } else if (tipo === '7d') {
      const d7 = new Date();
      d7.setDate(now.getDate() - 7);
      setDataInicio(formatDateIso(d7));
      setDataFim(formatDateIso(now));
    } else if (tipo === '30d') {
      const d30 = new Date();
      d30.setDate(now.getDate() - 30);
      setDataInicio(formatDateIso(d30));
      setDataFim(formatDateIso(now));
    } else if (tipo === 'mes') {
      const inicioMes = new Date(now.getFullYear(), now.getMonth(), 1);
      const fimMes = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      setDataInicio(formatDateIso(inicioMes));
      setDataFim(formatDateIso(fimMes));
    } else if (tipo === 'ano') {
      const inicioAno = new Date(now.getFullYear(), 0, 1);
      const fimAno = new Date(now.getFullYear(), 11, 31);
      setDataInicio(formatDateIso(inicioAno));
      setDataFim(formatDateIso(fimAno));
    }
  };

  const criadorSelecionadoFiltro = criadoresDisponiveis.find((c) => c.key === filtroCriador);
  const amigoSelecionadoFiltro = amigos.find((a) => a.id === filtroAmigoId);
  const corridaSelecionada = corridas.find((c) => c.id === corridaSelecionadaId) || null;

  if (isLoading) {
    return (
      <div className="space-y-3.5">
        <TopBar title="Histórico de Rachas" subtitle="Carregando rachas..." />
        <div className="flex flex-col items-center justify-center h-64 text-[var(--primary)]">
          <LoaderCircle size={40} strokeWidth={2} className="animate-spin mb-4" />
          <p className="text-sm font-medium text-[var(--text-secondary)]">Carregando rachas...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3.5 relative">
      <TopBar
        title="Histórico de Rachas"
        subtitle={
          viewMode === 'calendario'
            ? `${corridas.length} ${corridas.length === 1 ? 'racha no total' : 'rachas no total'}`
            : `${corridasFiltradas.length} ${
                corridasFiltradas.length === 1 ? 'racha encontrado' : 'rachas encontrados'
              }`
        }
      />

      {/* Alternador de visualização: Lista | Calendário */}
      <div className="grid grid-cols-2 gap-1 bg-[var(--bg-surface)] p-1 rounded-2xl border border-[var(--border-color)] shadow-xs">
        <button
          type="button"
          onClick={() => setViewMode('lista')}
          className={`h-9 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
            viewMode === 'lista'
              ? 'bg-[var(--primary)] text-white shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <List size={15} strokeWidth={2.2} />
          <span>Lista</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setMostrarFiltros(false);
            setViewMode('calendario');
          }}
          className={`h-9 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
            viewMode === 'calendario'
              ? 'bg-[var(--primary)] text-white shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <CalendarDays size={15} strokeWidth={2.2} />
          <span>Calendário</span>
        </button>
      </div>

      {/* Controles de Busca e Filtros (apenas no modo Lista) */}
      {viewMode === 'lista' && (
        <>
          {/* Barra de Pesquisa + Botão de Filtros com rótulo + Ordenação */}
          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0 h-11 bg-[var(--bg-surface)] rounded-xl flex items-center px-3.5 text-[var(--text-secondary)] border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] transition-colors shadow-xs">
              <Search
                size={17}
                strokeWidth={2}
                className="mr-2 text-[var(--text-secondary)] shrink-0"
              />
              <input
                type="text"
                placeholder="Buscar título, tag, criador..."
                value={busca}
                onChange={(e) => {
                  setBusca(e.target.value);
                  setItensVisiveis(8);
                }}
                className="bg-transparent w-full min-w-0 outline-none text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] text-sm"
              />
              {busca && (
                <button
                  type="button"
                  onClick={() => {
                    setBusca('');
                    setItensVisiveis(8);
                  }}
                  aria-label="Limpar busca"
                  className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1 shrink-0"
                >
                  <X size={15} strokeWidth={2} />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setMostrarFiltros(true)}
              className={`h-11 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 border shadow-xs transition-colors active:scale-95 ${
                totalFiltrosAvancados > 0
                  ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                  : 'bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--primary)]/50 border-[var(--border-color)]'
              }`}
              title="Abrir filtros"
            >
              <SlidersHorizontal size={15} strokeWidth={2.2} />
              <span>Filtros</span>
              {totalFiltrosAvancados > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-white/20 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {totalFiltrosAvancados}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setOrdemCrescente(!ordemCrescente)}
              aria-label={ordemCrescente ? 'Mais antigos primeiro' : 'Mais recentes primeiro'}
              title={ordemCrescente ? 'Mais antigos primeiro' : 'Mais recentes primeiro'}
              className={`w-11 h-11 rounded-xl transition-colors flex items-center justify-center shrink-0 border shadow-xs active:scale-95 ${
                ordemCrescente
                  ? 'bg-[var(--primary-light)] text-[var(--primary)] border-[var(--primary)]/40'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-color)]'
              }`}
            >
              <ArrowDownUp size={16} strokeWidth={2} />
            </button>
          </div>

          {/* Botões de Filtros Rápidos de Status (Tudo, A Pagar, A Receber, Quitados) */}
          <div
            data-horizontal-scroll="true"
            className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-hide pt-0.5"
          >
            {botoesFiltro.map((btn) => {
              const isActive = filtroStatus === btn.id;
              const Icon = btn.icon;
              return (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => handleSetFiltroStatus(btn.id)}
                  className={`h-9 px-3 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors flex items-center gap-1.5 shrink-0 border ${
                    isActive
                      ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-color)]'
                  }`}
                >
                  {Icon && (
                    <Icon
                      size={14}
                      strokeWidth={2}
                      className={isActive ? 'text-white' : btn.color}
                    />
                  )}
                  <span>{btn.label}</span>
                  <span
                    className={`text-[11px] px-1.5 py-0.2 rounded-full font-bold tabular-nums ${
                      isActive
                        ? 'bg-white/20 text-white'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {btn.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Chips de Filtros Avançados Ativos (Criador, Amigo, Tag ou Período) */}
          {totalFiltrosAvancados > 0 && (
            <div
              data-horizontal-scroll="true"
              className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-hide text-xs"
            >
              {criadorSelecionadoFiltro && (
                <span className="bg-[var(--primary-light)] text-[var(--primary)] px-2.5 py-1 rounded-full flex items-center gap-1.5 font-semibold shrink-0">
                  <UserCheck size={12} strokeWidth={2.2} />
                  <span>
                    Criador:{' '}
                    {criadorSelecionadoFiltro.key === 'me'
                      ? 'Você'
                      : criadorSelecionadoFiltro.label}
                  </span>
                  <button type="button" onClick={() => setFiltroCriador('')} aria-label="Remover filtro de criador">
                    <X size={12} strokeWidth={2.2} />
                  </button>
                </span>
              )}

              {amigoSelecionadoFiltro && (
                <span className="bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-color)] px-2.5 py-1 rounded-full flex items-center gap-1.5 font-medium shrink-0">
                  <User size={12} strokeWidth={2} className="text-[var(--primary)]" />
                  <span>{amigoSelecionadoFiltro.nome || amigoSelecionadoFiltro.name}</span>
                  <button type="button" onClick={() => setFiltroAmigoId('')} aria-label="Remover filtro de participante">
                    <X size={12} strokeWidth={2.2} />
                  </button>
                </span>
              )}

              {filtroTag && (
                <span className="bg-[var(--primary-light)] text-[var(--primary)] px-2.5 py-1 rounded-full flex items-center gap-1.5 font-medium shrink-0">
                  <Tag size={12} strokeWidth={2} />
                  <span>{filtroTag}</span>
                  <button type="button" onClick={() => setFiltroTag('')} aria-label="Remover filtro de categoria">
                    <X size={12} strokeWidth={2.2} />
                  </button>
                </span>
              )}

              {(dataInicio || dataFim) && (
                <span className="bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-color)] px-2.5 py-1 rounded-full flex items-center gap-1.5 font-medium shrink-0">
                  <Calendar size={12} strokeWidth={2} className="text-[var(--primary)]" />
                  <span>
                    {dataInicio && dataFim
                      ? `${dataInicio.split('-').reverse().slice(0, 2).join('/')} - ${dataFim.split('-').reverse().slice(0, 2).join('/')}`
                      : dataInicio
                      ? `Desde ${dataInicio.split('-').reverse().slice(0, 2).join('/')}`
                      : `Até ${dataFim.split('-').reverse().slice(0, 2).join('/')}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => aplicarPredefinicaoData('tudo')}
                    aria-label="Remover filtro de período"
                  >
                    <X size={12} strokeWidth={2.2} />
                  </button>
                </span>
              )}

              <button
                type="button"
                onClick={limparFiltrosAvancados}
                className="text-[var(--text-secondary)] hover:text-[#F43F5E] px-2 py-1 rounded-full transition-colors flex items-center gap-1 shrink-0 ml-auto font-semibold"
              >
                <RotateCcw size={12} strokeWidth={2} />
                <span>Limpar</span>
              </button>
            </div>
          )}
        </>
      )}

      {/* Convites de Racha Pendentes */}
      {convitesPendentes.length > 0 && (
        <section className="ds-card p-4 border-[#F59E0B]/40 space-y-3 animate-fade-in">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Clock className="text-[#F59E0B] shrink-0" size={18} strokeWidth={2} />
              <h2 className="text-sm font-display font-bold text-[var(--text-primary)] uppercase tracking-wider truncate">
                Convites de Racha ({convitesPendentes.length})
              </h2>
            </div>
            <span className="text-xs text-[#F59E0B] font-semibold bg-[var(--amber-bg)] border border-[var(--amber-border)] px-2.5 py-0.5 rounded-full shrink-0">
              A aceitar
            </span>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            Aceite ou recuse os rachas em que você foi adicionado. Se recusar, sua parte ficará como pendência no racha sem redistribuição.
          </p>

          <div className="space-y-2.5 pt-0.5">
            {convitesPendentes.map((inv) => {
              const isResponding = respondingInviteId === inv.id;
              const InviteTagIcon = getCategoryIcon(inv.tag || inv.titulo || 'Uber');
              const totalPessoasInv = (inv.participantesIds?.length || 0) + 1;
              const minhaParteInv =
                inv.selfAmountOwed !== undefined && inv.selfAmountOwed !== null
                  ? Number(inv.selfAmountOwed)
                  : totalPessoasInv > 0
                  ? Number(inv.valorTotal || 0) / totalPessoasInv
                  : Number(inv.valorTotal || 0);
              const isPayerInv = !inv.paidByFriendId;
              const isSettledInv = !isPayerInv && Number(inv.selfAmountPaid || 0) >= minhaParteInv - 0.01;
              const payerFirstName = (inv.paidByName || 'Amigo').trim().split(/\s+/)[0];
              const creatorFirstName = (inv.createdByName || 'Amigo').trim().split(/\s+/)[0];

              return (
                <div
                  key={inv.id}
                  onClick={() => setCorridaSelecionadaId(inv.id)}
                  className="bg-[var(--bg-subtle)] p-3.5 rounded-xl border border-[var(--border-color)] hover:border-[var(--primary)]/40 transition-colors cursor-pointer space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div className="w-9 h-9 rounded-full bg-[var(--bg-surface)] text-[var(--primary)] border border-[var(--border-color)] flex items-center justify-center shrink-0">
                        <InviteTagIcon size={16} strokeWidth={2} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-display font-semibold text-[var(--text-primary)] truncate">
                          {inv.titulo || inv.tag || 'Racha'}
                        </p>
                        <p className="text-xs text-[var(--text-secondary)] truncate">
                          {isPayerInv ? (
                            <>
                              Criado por <strong className="text-[var(--text-primary)]">{creatorFirstName}</strong> • Você pagou
                            </>
                          ) : (
                            <>
                              Pago por <strong className="text-[var(--text-primary)]">{payerFirstName}</strong>
                            </>
                          )}
                          {inv.groupName ? ` • ${inv.groupName}` : ''} • {formatRideDateHeader(inv.data).split(',')[0]}
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="text-[10px] uppercase font-semibold text-[var(--text-secondary)] block">
                        Sua parte
                      </span>
                      <span className="font-display font-bold text-sm text-[#F59E0B] tabular-nums">
                        R$ {moneyConverter(minhaParteInv)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={Boolean(respondingInviteId) || isSettledInv}
                      onClick={(e) => handleRejectInvite(inv.id, e)}
                      title={
                        isSettledInv
                          ? 'Não é possível recusar um racha já quitado'
                          : 'Recusar racha'
                      }
                      className="flex-1 h-9 rounded-xl border border-[var(--rose-border)] bg-[var(--rose-bg)] text-[#F43F5E] text-xs font-semibold flex items-center justify-center gap-1.5 transition-all active:scale-95 disabled:opacity-50"
                    >
                      <ThumbsDown size={13} strokeWidth={2} />
                      <span>Recusar</span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(respondingInviteId)}
                      onClick={(e) => handleAcceptInvite(inv.id, e)}
                      className="flex-1 h-9 rounded-xl bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-sm transition-all active:scale-95 disabled:opacity-50"
                    >
                      {isResponding ? (
                        <LoaderCircle size={13} strokeWidth={2} className="animate-spin" />
                      ) : (
                        <ThumbsUp size={13} strokeWidth={2} />
                      )}
                      <span>Aceitar</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Visualização em Calendário (sem filtros) ou Lista */}
      {viewMode === 'calendario' ? (
        <div className="mt-2">
          <RidesCalendarView
            corridas={corridas}
            allCorridas={corridas}
            amigos={amigos}
            myAvatarUrl={myAvatarUrl}
            nettingCache={nettingCache}
            getParticipantesCompletos={getParticipantesCompletos}
            onSelectRide={(rideId) => setCorridaSelecionadaId(rideId)}
            onOpenAddRide={onOpenAddRide}
          />
        </div>
      ) : (
        <div className="mt-3 pb-28">
          {corridasPaginadas.length === 0 ? (
            <div className="text-center py-12 ds-card px-4">
              <p className="font-display font-semibold text-[var(--text-primary)] text-base mb-1">
                Nenhum racha encontrado
              </p>
              <p className="text-[var(--text-secondary)] text-sm mb-4">
                {temAlgumFiltroAtivo
                  ? 'Tente ajustar ou limpar os filtros aplicados.'
                  : 'Você ainda não cadastrou nenhum racha.'}
              </p>
              {temAlgumFiltroAtivo ? (
                <button
                  type="button"
                  onClick={limparFiltros}
                  className="bg-[var(--primary-light)] text-[var(--primary)] hover:opacity-90 px-4 py-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                >
                  <RotateCcw size={14} strokeWidth={2} />
                  <span>Limpar todos os filtros</span>
                </button>
              ) : (
                onOpenAddRide && (
                  <button
                    type="button"
                    onClick={() => onOpenAddRide()}
                    className="bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white px-5 py-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 shadow-sm transition-all active:scale-95"
                  >
                    <Plus size={15} strokeWidth={2.5} />
                    <span>Criar primeiro racha</span>
                  </button>
                )
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {Object.entries(corridasAgrupadasPorData).map(([dataKey, corridasDoDia]) => (
                <div key={dataKey}>
                  <div className="flex items-center gap-2.5 mb-2 px-0.5">
                    <h3 className="font-display text-xs font-bold tracking-wide text-[var(--primary)] whitespace-nowrap">
                      {formatRideDateHeader(dataKey)}
                    </h3>
                    <div className="h-px flex-1 bg-[var(--border-color)]" />
                  </div>

                  <div className="space-y-2.5">
                    {corridasDoDia.map((corrida) => {
                      const userStatus = getRideStatusForUser(corrida, corridas, amigos, nettingCache);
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
                          onClick={() => setCorridaSelecionadaId(corrida.id)}
                        />
                      );
                    })}
                  </div>
                </div>
              ))}

              {temMaisCorridas && (
                <button
                  type="button"
                  onClick={() => setItensVisiveis((prev) => prev + 5)}
                  className="w-full h-12 mt-5 bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--primary)]/40 transition-colors flex items-center justify-center gap-2 text-sm font-semibold active:scale-[0.99] shadow-sm"
                >
                  <span>Ver mais rachas ({corridasOrdenadas.length - itensVisiveis} restantes)</span>
                  <ChevronDown size={18} strokeWidth={2} />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Modal de Filtros Avançados (Modo Lista) */}
      <RideFiltersModal
        isOpen={mostrarFiltros}
        onClose={() => setMostrarFiltros(false)}
        totalCorridas={corridas.length}
        filteredCount={corridasFiltradas.length}
        criadoresDisponiveis={criadoresDisponiveis}
        filtroCriador={filtroCriador}
        onChangeCriador={(key) => {
          setFiltroCriador(key);
          setItensVisiveis(8);
        }}
        amigos={amigos}
        filtroAmigoId={filtroAmigoId}
        onChangeAmigoId={(id) => {
          setFiltroAmigoId(id);
          setItensVisiveis(8);
        }}
        tagsDisponiveis={tagsDisponiveis}
        filtroTag={filtroTag}
        onChangeTag={(tagVal) => {
          setFiltroTag(tagVal);
          setItensVisiveis(8);
        }}
        dataInicio={dataInicio}
        dataFim={dataFim}
        activeDatePreset={activeDatePreset}
        onApplyDatePreset={aplicarPredefinicaoData}
        onChangeDataInicio={(val) => {
          setDataInicio(val);
          setActiveDatePreset(val || dataFim ? 'custom' : 'tudo');
          setItensVisiveis(8);
        }}
        onChangeDataFim={(val) => {
          setDataFim(val);
          setActiveDatePreset(dataInicio || val ? 'custom' : 'tudo');
          setItensVisiveis(8);
        }}
        activeFilterCount={totalFiltrosAvancados}
        onClearAll={limparFiltrosAvancados}
      />

      <RideDetailsModal
        isOpen={!!corridaSelecionada}
        ride={corridaSelecionada || undefined}
        participantes={getParticipantesCompletos(corridaSelecionada?.participantesIds || [])}
        onClose={() => setCorridaSelecionadaId(null)}
        onDelete={deletarCorrida}
        onUpdated={async () => {
          await carregarDados(false);
          if (onDataChange) onDataChange();
        }}
      />
    </div>
  );
});
