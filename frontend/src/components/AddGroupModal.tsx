// src/components/AddGroupModal.tsx
import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  ArrowLeft,
  ArrowRight,
  Users,
  LoaderCircle,
  Search,
  Check,
  UserPlus,
  BadgeCheck,
  Pencil,
  Camera,
  Trash2,
  Hash,
  LogIn,
  AlertCircle,
  Info,
} from 'lucide-react';
import { dbService } from '../services/database';
import { AddFriendModal } from './AddFriendModal';
import { formatPhoneBR } from '../utils/phoneFormatter';
import { useModalBackHandler } from '../utils/modalBackHandler';
import { AvatarEditModal } from './AvatarEditModal';
import { getAvatarColor, getGroupAvatarColor } from '../utils/avatarColor';
import type { Amigo, Grupo } from '../types';

export type AddGroupMode = 'create' | 'join';
type GroupStep = 0 | 1 | 2;

const GROUP_STEPS: Array<{ index: GroupStep; label: string; title: string }> = [
  { index: 0, label: 'Pessoas', title: 'Quem vai entrar no grupo?' },
  { index: 1, label: 'Identidade', title: 'Imagem e nome do grupo' },
  { index: 2, label: 'Prévia', title: 'Revise antes de criar' },
];

const QUICK_GROUP_NAMES = ['Viagem', 'Churrasco', 'República', 'Rolê', 'Casa', 'Trabalho'];

interface AddGroupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (grupo?: Grupo) => void;
  groupToEdit?: Grupo | null;
  initialMode?: AddGroupMode;
}

export function AddGroupModal({
  isOpen,
  onClose,
  onSuccess,
  groupToEdit,
  initialMode = 'create',
}: AddGroupModalProps) {
  if (!isOpen) return null;

  const sessionKey = groupToEdit ? `edit:${groupToEdit.id}` : `new:${initialMode}`;

  return (
    <AddGroupFlowContent
      key={sessionKey}
      onClose={onClose}
      onSuccess={onSuccess}
      groupToEdit={groupToEdit}
      initialMode={initialMode}
    />
  );
}

interface AddGroupFlowContentProps {
  onClose: () => void;
  onSuccess?: (grupo?: Grupo) => void;
  groupToEdit?: Grupo | null;
  initialMode: AddGroupMode;
}

function AddGroupFlowContent({
  onClose,
  onSuccess,
  groupToEdit,
  initialMode,
}: AddGroupFlowContentProps) {
  const isEditing = !!groupToEdit;

  const [mode, setMode] = useState<AddGroupMode>(isEditing ? 'create' : initialMode);
  const [step, setStep] = useState<GroupStep>(0);

  const [nome, setNome] = useState(groupToEdit?.name || '');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(groupToEdit?.avatar_url || null);
  const [selecionados, setSelecionados] = useState<string[]>(() =>
    (groupToEdit?.members || []).filter((m) => m.friend?.id).map((m) => m.friend!.id)
  );

  const [currentUserId, setCurrentUserId] = useState<string>('');
  const [myAvatarUrl, setMyAvatarUrl] = useState<string | null>(null);
  const [myName, setMyName] = useState<string>('Você');
  const [buscaAmigo, setBuscaAmigo] = useState('');
  const [amigos, setAmigos] = useState<Amigo[]>([]);
  const [isLoadingAmigos, setIsLoadingAmigos] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const [groupCodeInput, setGroupCodeInput] = useState('');
  const [isJoiningByCode, setIsJoiningByCode] = useState(false);
  const [erro, setErro] = useState('');
  const [shakeKey, setShakeKey] = useState(0);

  const [isAvatarModalOpen, setIsAvatarModalOpen] = useState(false);
  const [isAddFriendOpen, setIsAddFriendOpen] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const codeInputRef = useRef<HTMLInputElement | null>(null);

  const canEditIcon =
    !isEditing ||
    !groupToEdit?.created_by ||
    !currentUserId ||
    groupToEdit.created_by === currentUserId ||
    groupToEdit.created_by === 'me';

  const carregarAmigos = useCallback(async () => {
    try {
      const [lista, sessionUser] = await Promise.all([
        dbService.amigos.getBasicList(),
        dbService.auth.getSessionUser(),
      ]);
      setAmigos(lista);
      if (sessionUser) {
        setCurrentUserId(sessionUser.id || '');
        setMyAvatarUrl(sessionUser.avatar_url || null);
        if (sessionUser.name) {
          setMyName(sessionUser.name.split(' ')[0]);
        }
      }
    } finally {
      setIsLoadingAmigos(false);
    }
  }, []);

  useEffect(() => {
    carregarAmigos();
  }, [carregarAmigos]);

  useEffect(() => {
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    if (mode === 'join') {
      const timer = setTimeout(() => codeInputRef.current?.focus(), 80);
      return () => clearTimeout(timer);
    }
    if (mode === 'create' && step === 1 && !nome.trim()) {
      const timer = setTimeout(() => nameInputRef.current?.focus(), 80);
      return () => clearTimeout(timer);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, step]);

  const handleHardwareBack = useCallback(() => {
    if (mode === 'create' && step > 0) {
      setErro('');
      setStep((prev) => (prev > 0 ? ((prev - 1) as GroupStep) : 0));
    } else {
      onClose();
    }
  }, [mode, step, onClose]);

  useModalBackHandler(!isAvatarModalOpen && !isAddFriendOpen, handleHardwareBack);

  const showError = (msg: string) => {
    setErro(msg);
    setShakeKey((k) => k + 1);
  };

  const selecionadosSet = useMemo(() => new Set(selecionados), [selecionados]);

  const amigosOrdenados = useMemo(() => {
    return [...amigos].sort((a, b) => {
      const nomeA = a.nome || a.name || '';
      const nomeB = b.nome || b.name || '';
      return nomeA.localeCompare(nomeB, 'pt-BR', { sensitivity: 'base' });
    });
  }, [amigos]);

  const amigosFiltrados = useMemo(() => {
    const q = buscaAmigo.trim().toLowerCase();
    if (!q) return amigosOrdenados;
    return amigosOrdenados.filter((a) => {
      const n = (a.nome || a.name || '').toLowerCase();
      const f = (a.telefone || a.phone || '').toLowerCase();
      return n.includes(q) || f.includes(q);
    });
  }, [amigosOrdenados, buscaAmigo]);

  const amigosSelecionadosObjetos = useMemo(
    () => amigosOrdenados.filter((a) => selecionadosSet.has(a.id)),
    [amigosOrdenados, selecionadosSet]
  );

  const toggleAmigo = (id: string) => {
    if (selecionadosSet.has(id)) {
      setSelecionados(selecionados.filter((i) => i !== id));
    } else {
      setSelecionados([...selecionados, id]);
    }
  };

  const handleJoinByCode = async () => {
    const clean = groupCodeInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!clean) {
      showError('Digite o código do grupo para entrar.');
      return;
    }
    setErro('');
    setIsJoiningByCode(true);
    try {
      const joinedGroup = await dbService.grupos.joinByCode(clean);
      if (onSuccess) onSuccess(joinedGroup);
      onClose();
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { error?: string } }; message?: string };
      showError(
        apiErr?.response?.data?.error || apiErr?.message || 'Não foi possível entrar no grupo.'
      );
    } finally {
      setIsJoiningByCode(false);
    }
  };

  const validateStep = (targetStep: GroupStep): boolean => {
    if (targetStep === 1 && !nome.trim()) {
      showError('Informe um nome para o grupo antes de continuar.');
      return false;
    }
    return true;
  };

  const handleGoNext = () => {
    setErro('');
    if (!validateStep(step)) return;
    if (step < 2) {
      setStep((prev) => (prev + 1) as GroupStep);
    }
  };

  const handleGoToStep = (target: GroupStep) => {
    setErro('');
    if (target <= step) {
      setStep(target);
      return;
    }
    for (let s = 0; s < target; s++) {
      if (!validateStep(s as GroupStep)) {
        setStep(s as GroupStep);
        return;
      }
    }
    setStep(target);
  };

  const handleSalvar = async () => {
    setErro('');
    if (!nome.trim()) {
      setStep(1);
      showError('Informe um nome para o grupo.');
      return;
    }
    setIsSaving(true);
    try {
      let savedGroup: Grupo;
      if (isEditing && groupToEdit) {
        savedGroup = await dbService.grupos.update(groupToEdit.id, {
          name: nome.trim(),
          friendIds: selecionados,
          ...(canEditIcon ? { avatar_url: avatarUrl } : {}),
        });
      } else {
        savedGroup = await dbService.grupos.create({
          name: nome.trim(),
          friendIds: selecionados,
          avatar_url: avatarUrl,
        });
      }
      if (onSuccess) onSuccess(savedGroup);
      onClose();
    } catch {
      showError('Não foi possível salvar o grupo agora.');
    } finally {
      setIsSaving(false);
    }
  };

  const totalPessoas = selecionados.length + 1;
  const hasNome = nome.trim().length > 0;
  const previewColor = getGroupAvatarColor(nome.trim() || 'grupo');

  const headerTitle =
    mode === 'join'
      ? 'Entrar com código'
      : isEditing && step === 2
      ? 'Revise antes de salvar'
      : GROUP_STEPS[step].title;

  const headerKicker =
    mode === 'join'
      ? 'Código de convite'
      : `${isEditing ? 'Editar grupo' : 'Novo grupo'} · Etapa ${step + 1} de 3`;

  return createPortal(
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-group-flow-title"
        onClick={(e) => e.stopPropagation()}
        className="fixed inset-0 z-[70] bg-[var(--bg-app)] flex flex-col animate-fade-in"
      >
        {/* ==============================================================
            1. CABEÇALHO FIXO FULL-SCREEN
           ============================================================== */}
        <header className="bg-[var(--bg-surface)] border-b border-[var(--border-color)] pt-[calc(env(safe-area-inset-top,0px)+0.75rem)] pb-3 px-4 sm:px-6 shrink-0">
          <div className="max-w-xl mx-auto w-full space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={handleHardwareBack}
                  aria-label={mode === 'create' && step > 0 ? 'Voltar etapa' : 'Fechar'}
                  className="w-9 h-9 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)] text-[var(--text-primary)] hover:border-[var(--primary)]/50 flex items-center justify-center transition-colors active:scale-95 shrink-0"
                >
                  {mode === 'create' && step > 0 ? (
                    <ArrowLeft size={18} strokeWidth={2.2} />
                  ) : (
                    <X size={18} strokeWidth={2.2} />
                  )}
                </button>

                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--primary)] leading-snug">
                    {headerKicker}
                  </p>
                  <h2
                    id="add-group-flow-title"
                    className="font-display font-bold text-base sm:text-lg text-[var(--text-primary)] leading-tight mt-0.5 break-words"
                  >
                    {headerTitle}
                  </h2>
                </div>
              </div>

              {mode === 'create' && step > 0 && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Cancelar"
                  className="w-9 h-9 rounded-xl bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors active:scale-95 shrink-0"
                >
                  <X size={18} strokeWidth={2} />
                </button>
              )}
            </div>

            {/* Alternador Criar grupo / Entrar por código (apenas na criação, etapa inicial ou modo código) */}
            {!isEditing && (step === 0 || mode === 'join') && (
              <div className="grid grid-cols-2 gap-1 bg-[var(--bg-subtle)] p-1 rounded-xl border border-[var(--border-color)]">
                <button
                  type="button"
                  onClick={() => {
                    setErro('');
                    setMode('create');
                  }}
                  className={`h-9 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                    mode === 'create'
                      ? 'bg-[var(--primary)] text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Users size={13} strokeWidth={2.2} className="shrink-0" />
                  <span>Criar grupo</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setErro('');
                    setMode('join');
                  }}
                  className={`h-9 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                    mode === 'join'
                      ? 'bg-[var(--primary)] text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Hash size={13} strokeWidth={2.2} className="shrink-0" />
                  <span>Entrar por código</span>
                </button>
              </div>
            )}

            {/* Trilha de etapas do modo criar/editar */}
            {mode === 'create' && (
              <div className="grid grid-cols-3 gap-2">
                {GROUP_STEPS.map((s) => {
                  const isActive = step === s.index;
                  const isCompleted =
                    (s.index === 0 && step > 0) || (s.index === 1 && hasNome && step > 1);
                  const canJump =
                    isEditing ||
                    s.index <= step ||
                    s.index === 1 ||
                    (s.index === 2 && hasNome);

                  return (
                    <button
                      key={s.index}
                      type="button"
                      disabled={!canJump}
                      onClick={() => handleGoToStep(s.index)}
                      className={`flex flex-col items-start gap-1.5 rounded-xl px-1.5 py-1.5 text-left transition-colors ${
                        canJump ? 'cursor-pointer' : 'cursor-default opacity-50'
                      }`}
                    >
                      <div
                        className={`h-1.5 w-full rounded-full transition-colors ${
                          isActive
                            ? 'bg-[var(--primary)]'
                            : isCompleted
                            ? 'bg-[var(--emerald-text)]'
                            : 'bg-[var(--border-color)]'
                        }`}
                      />
                      <span
                        className={`text-[11px] font-semibold leading-none flex items-center gap-1 whitespace-nowrap ${
                          isActive
                            ? 'text-[var(--primary)]'
                            : isCompleted
                            ? 'text-[var(--text-primary)]'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        {isCompleted && (
                          <Check
                            size={11}
                            strokeWidth={2.8}
                            className="text-[var(--emerald-text)] shrink-0"
                          />
                        )}
                        <span>{s.label}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </header>

        {/* ==============================================================
            2. CORPO PRINCIPAL
           ============================================================== */}
        <main
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 sm:py-6"
        >
          <div className="max-w-xl mx-auto w-full">
            {/* MODO ENTRAR POR CÓDIGO */}
            {!isEditing && mode === 'join' ? (
              <div className="space-y-5 animate-fade-in py-4 sm:py-8">
                <div className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-3xl p-6 sm:p-8 text-center space-y-5 shadow-xs">
                  <div className="w-14 h-14 rounded-2xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center mx-auto">
                    <Hash size={26} strokeWidth={2.2} />
                  </div>

                  <div className="space-y-1.5">
                    <h3 className="font-display font-bold text-lg text-[var(--text-primary)]">
                      Digite o código do grupo
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed max-w-xs mx-auto">
                      Peça o código ao criador ou a qualquer membro do grupo para participar na hora.
                    </p>
                  </div>

                  <div className="h-16 bg-[var(--bg-subtle)] rounded-2xl px-4 flex items-center justify-center gap-2 border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] transition-colors">
                    <Hash size={20} strokeWidth={2.2} className="text-[var(--primary)] shrink-0" />
                    <input
                      ref={codeInputRef}
                      type="text"
                      placeholder="G4P8X2"
                      value={groupCodeInput}
                      onChange={(e) => {
                        setErro('');
                        setGroupCodeInput(e.target.value.toUpperCase());
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && groupCodeInput.trim()) {
                          e.preventDefault();
                          handleJoinByCode();
                        }
                      }}
                      maxLength={10}
                      className="input-display bg-transparent w-full text-center outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)] text-2xl font-mono font-bold uppercase tracking-[0.24em]"
                    />
                    {groupCodeInput && (
                      <button
                        type="button"
                        onClick={() => setGroupCodeInput('')}
                        aria-label="Limpar código"
                        className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1 shrink-0"
                      >
                        <X size={16} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : step === 0 ? (
              /* ------------------------------------------------------------
                 ETAPA 1: PESSOAS
                 ------------------------------------------------------------ */
              <div className="space-y-4 animate-fade-in">
                <section className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-2xl p-4 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] whitespace-nowrap">
                        Participantes
                      </span>
                      <span className="text-[11px] bg-[var(--primary-light)] text-[var(--primary)] font-bold px-2 py-0.5 rounded-full whitespace-nowrap">
                        {totalPessoas} {totalPessoas === 1 ? 'pessoa' : 'pessoas'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setIsAddFriendOpen(true)}
                        className="h-8 px-2.5 rounded-xl bg-[var(--primary-light)] text-[var(--primary)] hover:opacity-90 text-xs font-semibold inline-flex items-center gap-1 transition-opacity whitespace-nowrap"
                      >
                        <UserPlus size={13} strokeWidth={2.2} className="shrink-0" />
                        <span>Novo amigo</span>
                      </button>
                      {selecionados.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelecionados([])}
                          className="text-xs font-semibold text-[#F43F5E] hover:underline whitespace-nowrap"
                        >
                          Limpar
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Chips dos selecionados */}
                  <div
                    data-horizontal-scroll="true"
                    className="flex gap-1.5 overflow-x-auto pb-0.5 scrollbar-hide"
                  >
                    <div className="flex items-center gap-1.5 bg-[var(--primary-light)] border border-[var(--primary)]/25 px-2.5 py-1 rounded-full shrink-0">
                      <div className="w-5 h-5 rounded-full overflow-hidden bg-[var(--primary)] text-white text-[10px] font-bold flex items-center justify-center">
                        {myAvatarUrl ? (
                          <img src={myAvatarUrl} alt="Você" className="w-full h-full object-cover" />
                        ) : (
                          'V'
                        )}
                      </div>
                      <span className="text-xs text-[var(--primary)] font-semibold">Você</span>
                    </div>

                    {amigosSelecionadosObjetos.map((amigo) => {
                      const nomeAmigo = amigo.nome || amigo.name || 'Amigo';
                      const corAmigo = amigo.cor || amigo.color || 'bg-teal-600';
                      return (
                        <button
                          key={amigo.id}
                          type="button"
                          onClick={() => toggleAmigo(amigo.id)}
                          className="flex items-center gap-1.5 bg-[var(--bg-subtle)] border border-[var(--border-color)] hover:border-[#F43F5E]/50 px-2.5 py-1 rounded-full shrink-0 transition-colors"
                        >
                          <div
                            style={
                              amigo.avatar_url
                                ? undefined
                                : { backgroundColor: getAvatarColor(corAmigo) }
                            }
                            className="w-5 h-5 rounded-full overflow-hidden text-white text-[10px] font-bold flex items-center justify-center"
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
                          <span className="text-xs text-[var(--text-primary)] font-medium">
                            {nomeAmigo.split(' ')[0]}
                          </span>
                          <X size={12} strokeWidth={2.2} className="text-[var(--text-secondary)]" />
                        </button>
                      );
                    })}
                  </div>

                  {/* Busca */}
                  <div className="h-11 bg-[var(--bg-subtle)] rounded-xl px-3.5 flex items-center gap-2 text-[var(--text-secondary)] border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] transition-colors">
                    <Search size={16} strokeWidth={2} className="shrink-0" />
                    <input
                      type="text"
                      placeholder="Buscar amigo por nome ou telefone..."
                      value={buscaAmigo}
                      onChange={(e) => setBuscaAmigo(e.target.value)}
                      className="bg-transparent w-full outline-none text-xs sm:text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]"
                    />
                    {buscaAmigo && (
                      <button
                        type="button"
                        onClick={() => setBuscaAmigo('')}
                        className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1 shrink-0"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>

                  {/* Lista de amigos */}
                  {isLoadingAmigos ? (
                    <div className="flex justify-center py-8">
                      <LoaderCircle className="animate-spin text-[var(--primary)]" size={24} />
                    </div>
                  ) : amigosFiltrados.length === 0 ? (
                    <div className="text-center py-8 bg-[var(--bg-subtle)] rounded-2xl border border-dashed border-[var(--border-color)] space-y-2">
                      <p className="text-[var(--text-secondary)] text-xs">
                        {buscaAmigo.trim()
                          ? 'Nenhum amigo encontrado para essa busca.'
                          : 'Você ainda não cadastrou amigos.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => setIsAddFriendOpen(true)}
                        className="h-9 px-4 rounded-xl bg-[var(--primary)] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <UserPlus size={14} strokeWidth={2.2} />
                        <span>Cadastrar novo amigo</span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {amigosFiltrados.map((amigo) => {
                        const isSelected = selecionadosSet.has(amigo.id);
                        const nomeAmigo = amigo.nome || amigo.name || 'Amigo';
                        const corAmigo = amigo.cor || amigo.color || 'bg-teal-600';
                        const telFormatado = formatPhoneBR(amigo.telefone || amigo.phone || '');
                        return (
                          <button
                            key={amigo.id}
                            type="button"
                            onClick={() => toggleAmigo(amigo.id)}
                            className={`w-full flex items-center justify-between gap-2.5 p-3 rounded-xl border text-left transition-colors ${
                              isSelected
                                ? 'bg-[var(--primary-light)] border-[var(--primary)]'
                                : 'bg-[var(--bg-subtle)] border-[var(--border-color)] hover:border-[var(--primary)]/40'
                            }`}
                          >
                            <div className="flex items-center gap-3 flex-1 min-w-0">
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
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 min-w-0">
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
                                </div>
                                {telFormatado && (
                                  <span className="text-[11px] text-[var(--text-secondary)] block truncate">
                                    {telFormatado}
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
                      })}
                    </div>
                  )}
                </section>

                <p className="text-center text-xs text-[var(--text-secondary)] px-2 leading-relaxed">
                  Você pode avançar agora e adicionar ou convidar mais pessoas depois.
                </p>
              </div>
            ) : step === 1 ? (
              /* ------------------------------------------------------------
                 ETAPA 2: IDENTIDADE (IMAGEM E NOME DO GRUPO)
                 ------------------------------------------------------------ */
              <div className="space-y-4 animate-fade-in">
                {/* Bloco Imagem do Grupo */}
                <section className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-3xl p-6 flex flex-col items-center text-center space-y-3">
                  <div className="relative">
                    <button
                      type="button"
                      disabled={!canEditIcon}
                      onClick={() => {
                        if (canEditIcon) setIsAvatarModalOpen(true);
                      }}
                      className={`w-24 h-24 rounded-full overflow-hidden border-2 flex items-center justify-center relative transition-colors shadow-sm ${
                        avatarUrl
                          ? 'border-[var(--primary)]'
                          : 'bg-[var(--primary-light)] border-[var(--primary)]/30'
                      } ${canEditIcon ? 'cursor-pointer hover:border-[var(--primary)]' : 'cursor-default'}`}
                    >
                      {avatarUrl ? (
                        <img
                          src={avatarUrl}
                          alt={nome || 'Imagem do grupo'}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Users size={36} strokeWidth={2} className="text-[var(--primary)]" />
                      )}
                    </button>

                    {canEditIcon && (
                      <button
                        type="button"
                        onClick={() => setIsAvatarModalOpen(true)}
                        title="Alterar imagem do grupo"
                        className="absolute bottom-0 right-0 w-9 h-9 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white shadow-sm flex items-center justify-center border-2 border-[var(--bg-surface)] transition-transform active:scale-90"
                      >
                        <Pencil size={14} strokeWidth={2.2} />
                      </button>
                    )}
                  </div>

                  {canEditIcon ? (
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setIsAvatarModalOpen(true)}
                        className="h-9 px-3.5 rounded-xl bg-[var(--primary-light)] text-[var(--primary)] text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity whitespace-nowrap"
                      >
                        <Camera size={14} strokeWidth={2} />
                        <span>{avatarUrl ? 'Alterar imagem' : 'Escolher imagem'}</span>
                      </button>
                      {avatarUrl && (
                        <button
                          type="button"
                          onClick={() => setAvatarUrl(null)}
                          className="h-9 px-3 rounded-xl bg-[var(--rose-bg)] text-[var(--rose-text)] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Trash2 size={14} strokeWidth={2} />
                          <span>Remover</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-[var(--text-secondary)]">
                      Apenas quem criou o grupo pode alterar a imagem.
                    </p>
                  )}
                </section>

                {/* Bloco Nome do Grupo */}
                <section className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-2xl p-4 space-y-3">
                  <div className="flex justify-between items-center gap-2">
                    <label
                      htmlFor="add-group-name-input"
                      className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]"
                    >
                      Nome do grupo
                    </label>
                    <span className="text-[11px] text-[var(--text-secondary)] tabular-nums shrink-0">
                      {nome.length}/30
                    </span>
                  </div>

                  <div className="h-12 bg-[var(--bg-subtle)] rounded-xl px-3.5 flex items-center gap-2 border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] transition-colors">
                    <Users size={17} strokeWidth={2} className="text-[var(--primary)] shrink-0" />
                    <input
                      ref={nameInputRef}
                      id="add-group-name-input"
                      type="text"
                      placeholder="Ex: Viagem, República, Churrasco..."
                      value={nome}
                      onChange={(e) => {
                        setErro('');
                        setNome(e.target.value);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && nome.trim()) {
                          e.preventDefault();
                          handleGoNext();
                        }
                      }}
                      maxLength={30}
                      className="bg-transparent w-full outline-none text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] text-sm font-medium"
                    />
                    {nome && (
                      <button
                        type="button"
                        onClick={() => setNome('')}
                        aria-label="Limpar nome"
                        className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1 shrink-0"
                      >
                        <X size={15} />
                      </button>
                    )}
                  </div>

                  {!isEditing && (
                    <div className="space-y-1.5 pt-0.5">
                      <span className="text-[11px] font-semibold text-[var(--text-secondary)] block">
                        Sugestões rápidas
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {QUICK_GROUP_NAMES.map((sugestao) => {
                          const isSelected = nome.trim().toLowerCase() === sugestao.toLowerCase();
                          return (
                            <button
                              key={sugestao}
                              type="button"
                              onClick={() => {
                                setErro('');
                                setNome(sugestao);
                              }}
                              className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors active:scale-95 ${
                                isSelected
                                  ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                                  : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              {sugestao}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </section>
              </div>
            ) : (
              /* ------------------------------------------------------------
                 ETAPA 3: PRÉVIA DO GRUPO
                 ------------------------------------------------------------ */
              <div className="space-y-4 animate-fade-in">
                <section className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-3xl overflow-hidden shadow-xs">
                  {/* Topo com identidade do grupo */}
                  <div className="p-5 flex items-start justify-between gap-3 border-b border-[var(--border-color)]">
                    <div className="flex items-center gap-3.5 flex-1 min-w-0">
                      <div
                        style={avatarUrl ? undefined : { backgroundColor: previewColor }}
                        className="w-16 h-16 rounded-full overflow-hidden flex items-center justify-center font-display font-bold text-white text-2xl shrink-0 border-2 border-[var(--bg-subtle)] shadow-xs"
                      >
                        {avatarUrl ? (
                          <img
                            src={avatarUrl}
                            alt={nome.trim()}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          nome.trim()[0]?.toUpperCase() || <Users size={26} />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="font-display font-bold text-xl text-[var(--text-primary)] leading-tight break-words">
                          {nome.trim()}
                        </h3>
                        <p className="text-xs text-[var(--text-secondary)] mt-1">
                          {totalPessoas} {totalPessoas === 1 ? 'participante' : 'participantes'}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="text-xs font-semibold text-[var(--primary)] hover:underline shrink-0 whitespace-nowrap"
                    >
                      Editar
                    </button>
                  </div>

                  {/* Lista de participantes */}
                  <div className="p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] whitespace-nowrap">
                        Participantes ({totalPessoas})
                      </span>
                      <button
                        type="button"
                        onClick={() => setStep(0)}
                        className="text-xs font-semibold text-[var(--primary)] hover:underline whitespace-nowrap"
                      >
                        Alterar pessoas
                      </button>
                    </div>

                    <div className="space-y-2">
                      {/* Você */}
                      <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)]">
                        <div className="flex items-center gap-2.5 flex-1 min-w-0">
                          <div className="w-9 h-9 rounded-full overflow-hidden bg-[var(--primary)] text-white text-xs font-bold flex items-center justify-center shrink-0">
                            {myAvatarUrl ? (
                              <img
                                src={myAvatarUrl}
                                alt={myName}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              'V'
                            )}
                          </div>
                          <span className="text-sm font-semibold text-[var(--text-primary)] truncate">
                            Você
                          </span>
                        </div>
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[var(--primary-light)] text-[var(--primary)] shrink-0 whitespace-nowrap">
                          Criador
                        </span>
                      </div>

                      {amigosSelecionadosObjetos.map((amigo) => {
                        const nomeAmigo = amigo.nome || amigo.name || 'Amigo';
                        const corAmigo = amigo.cor || amigo.color || 'bg-teal-600';
                        return (
                          <div
                            key={`preview-member-${amigo.id}`}
                            className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)]"
                          >
                            <div className="flex items-center gap-2.5 flex-1 min-w-0">
                              <div
                                style={
                                  amigo.avatar_url
                                    ? undefined
                                    : { backgroundColor: getAvatarColor(corAmigo) }
                                }
                                className="w-9 h-9 rounded-full overflow-hidden text-white text-xs font-bold flex items-center justify-center shrink-0"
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
                              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                <span className="text-sm font-semibold text-[var(--text-primary)] truncate">
                                  {nomeAmigo}
                                </span>
                                {(amigo.has_account || amigo.is_registered) && (
                                  <BadgeCheck
                                    size={14}
                                    strokeWidth={2}
                                    className="text-[var(--primary)] fill-[var(--primary-light)] shrink-0"
                                  />
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </section>

                {!isEditing && (
                  <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-color)] px-4 py-3 flex items-start gap-2.5">
                    <Info size={16} strokeWidth={2} className="text-[var(--primary)] shrink-0 mt-0.5" />
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                      Após criar o grupo, um código exclusivo fica disponível nos detalhes para
                      convidar outras pessoas a qualquer momento.
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </main>

        {/* ==============================================================
            3. RODAPÉ FIXO COM VALIDAÇÃO INLINE E AÇÕES
           ============================================================== */}
        <footer className="bg-[var(--bg-surface)] border-t border-[var(--border-color)] px-4 sm:px-6 pt-3 pb-[max(2rem,calc(env(safe-area-inset-bottom,0px)+1.25rem))] sm:pb-5 shrink-0">
          <div className="max-w-xl mx-auto w-full space-y-2.5">
            {erro && (
              <div
                key={shakeKey}
                role="alert"
                className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--rose-bg)] border border-[var(--rose-border)] text-[var(--rose-text)] text-xs font-semibold animate-shake"
              >
                <AlertCircle size={15} strokeWidth={2.2} className="shrink-0" />
                <span className="leading-snug">{erro}</span>
              </div>
            )}

            {!isEditing && mode === 'join' ? (
              <button
                type="button"
                disabled={isJoiningByCode || !groupCodeInput.trim()}
                onClick={handleJoinByCode}
                className="w-full h-12 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white font-display font-bold text-sm sm:text-base flex items-center justify-center gap-2 shadow-sm transition-colors active:scale-[0.98] disabled:opacity-50"
              >
                {isJoiningByCode ? (
                  <>
                    <LoaderCircle className="animate-spin" size={18} strokeWidth={2.2} />
                    <span>Entrando...</span>
                  </>
                ) : (
                  <>
                    <LogIn size={18} strokeWidth={2.2} />
                    <span>Entrar no grupo</span>
                  </>
                )}
              </button>
            ) : (
              <div className="flex items-center gap-2.5">
                {step > 0 && (
                  <button
                    type="button"
                    onClick={handleHardwareBack}
                    className="h-12 px-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-color)] text-[var(--text-primary)] font-semibold text-sm inline-flex items-center justify-center gap-1.5 transition-colors active:scale-[0.98] shrink-0 whitespace-nowrap"
                  >
                    <ArrowLeft size={16} strokeWidth={2.2} />
                    <span>Voltar</span>
                  </button>
                )}

                {step < 2 ? (
                  <button
                    type="button"
                    onClick={handleGoNext}
                    className="flex-1 min-w-0 h-12 px-4 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white font-display font-bold text-sm sm:text-base inline-flex items-center justify-center gap-2 shadow-sm transition-colors active:scale-[0.98]"
                  >
                    <span className="truncate">
                      {step === 0
                        ? selecionados.length > 0
                          ? `Continuar · ${totalPessoas} pessoas`
                          : 'Continuar só comigo'
                        : 'Ver prévia'}
                    </span>
                    <ArrowRight size={18} strokeWidth={2.2} className="shrink-0" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleSalvar}
                    disabled={isSaving}
                    className="flex-1 min-w-0 h-12 px-4 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white font-display font-bold text-sm sm:text-base inline-flex items-center justify-center gap-2 shadow-sm transition-colors active:scale-[0.98] disabled:opacity-60"
                  >
                    {isSaving ? (
                      <>
                        <LoaderCircle className="animate-spin shrink-0" size={18} strokeWidth={2.2} />
                        <span>Salvando...</span>
                      </>
                    ) : (
                      <>
                        <Check size={18} strokeWidth={2.5} className="shrink-0" />
                        <span className="truncate">
                          {isEditing ? 'Salvar alterações' : 'Criar grupo'}
                        </span>
                      </>
                    )}
                  </button>
                )}
              </div>
            )}
          </div>
        </footer>
      </div>

      <AddFriendModal
        isOpen={isAddFriendOpen}
        onClose={() => setIsAddFriendOpen(false)}
        onSuccess={async (novoAmigo) => {
          await carregarAmigos();
          if (novoAmigo?.id) {
            setSelecionados((prev) =>
              prev.includes(novoAmigo.id) ? prev : [...prev, novoAmigo.id]
            );
          }
        }}
      />

      <AvatarEditModal
        isOpen={isAvatarModalOpen}
        onClose={() => setIsAvatarModalOpen(false)}
        currentAvatarUrl={avatarUrl}
        title="Imagem do Grupo"
        maskShape="circle"
        onSave={(croppedUrl) => {
          setAvatarUrl(croppedUrl);
          setIsAvatarModalOpen(false);
        }}
        onDelete={() => {
          setAvatarUrl(null);
          setIsAvatarModalOpen(false);
        }}
      />
    </>,
    document.body
  );
}
