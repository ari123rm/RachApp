// src/components/AddGroupModal.tsx
import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Users,
  LoaderCircle,
  Search,
  Check,
  UserPlus,
  BadgeCheck,
  Camera,
  Hash,
  ArrowRight,
  AlertCircle,
} from 'lucide-react';
import { dbService } from '../services/database';
import { AddFriendModal } from './AddFriendModal';
import { formatPhoneBR } from '../utils/phoneFormatter';
import { useModalBackHandler } from '../utils/modalBackHandler';
import { AvatarEditModal } from './AvatarEditModal';
import { getAvatarColor, getGroupAvatarColor } from '../utils/avatarColor';
import type { Amigo, Grupo } from '../types';

export type AddGroupMode = 'create' | 'join';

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
    <AddGroupModalContent
      key={sessionKey}
      onClose={onClose}
      onSuccess={onSuccess}
      groupToEdit={groupToEdit}
      initialMode={initialMode}
    />
  );
}

interface AddGroupModalContentProps {
  onClose: () => void;
  onSuccess?: (grupo?: Grupo) => void;
  groupToEdit?: Grupo | null;
  initialMode: AddGroupMode;
}

function AddGroupModalContent({
  onClose,
  onSuccess,
  groupToEdit,
  initialMode,
}: AddGroupModalContentProps) {
  const isEditing = !!groupToEdit;

  const [mode, setMode] = useState<AddGroupMode>(isEditing ? 'create' : initialMode);
  const [nome, setNome] = useState(groupToEdit?.name || '');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(groupToEdit?.avatar_url || null);
  const [selecionados, setSelecionados] = useState<string[]>(() =>
    (groupToEdit?.members || []).filter((m) => m.friend?.id).map((m) => m.friend!.id)
  );

  const [currentUserId, setCurrentUserId] = useState<string>('');
  const [myAvatarUrl, setMyAvatarUrl] = useState<string | null>(null);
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

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const codeInputRef = useRef<HTMLInputElement | null>(null);

  const sheetRef = useModalBackHandler(!isAvatarModalOpen && !isAddFriendOpen, onClose);

  const canEditIcon =
    !isEditing ||
    !groupToEdit?.created_by ||
    !currentUserId ||
    groupToEdit.created_by === currentUserId ||
    groupToEdit.created_by === 'me';

  const carregarAmigos = useCallback(async (): Promise<Amigo[]> => {
    try {
      const [lista, sessionUser] = await Promise.all([
        dbService.amigos.getBasicList(),
        dbService.auth.getSessionUser(),
      ]);
      setAmigos(lista);
      if (sessionUser) {
        setCurrentUserId(sessionUser.id || '');
        setMyAvatarUrl(sessionUser.avatar_url || null);
      }
      return lista;
    } finally {
      setIsLoadingAmigos(false);
    }
  }, []);

  useEffect(() => {
    carregarAmigos();
  }, [carregarAmigos]);

  useEffect(() => {
    if (mode === 'join' && !isEditing) {
      const timer = setTimeout(() => codeInputRef.current?.focus(), 80);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [mode, isEditing]);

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

  const handleSalvar = async () => {
    setErro('');
    if (!nome.trim()) {
      showError('Informe o nome do grupo.');
      nameInputRef.current?.focus();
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
  const inicial = nome.trim() ? nome.trim().charAt(0).toUpperCase() : '';
  const previewColor = getGroupAvatarColor(nome.trim() || 'grupo');

  return createPortal(
    <>
      <div
        className="fixed inset-0 bg-slate-950/60 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in"
        onClick={onClose}
      >
        <div
          ref={sheetRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-group-modal-title"
          className="bg-[var(--bg-surface)] w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[var(--border-color)] shadow-2xl flex flex-col max-h-[92dvh] sm:max-h-[88vh] overflow-hidden animate-sheet-responsive"
          onClick={(e) => e.stopPropagation()}
        >
          {/* 1. Cabeçalho Fixo com Handle e Seletor de Modo (padrão AddFriendModal) */}
          <div
            data-sheet-handle="true"
            className="px-5 pt-2.5 pb-3.5 border-b border-[var(--border-color)] bg-[var(--bg-surface)] shrink-0 cursor-grab active:cursor-grabbing select-none"
          >
            <div className="w-11 h-1.5 bg-[var(--border-color)] rounded-full mx-auto mb-3" />

            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-2xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center shrink-0">
                  {mode === 'join' && !isEditing ? (
                    <Hash size={18} strokeWidth={2.2} />
                  ) : (
                    <Users size={18} strokeWidth={2.2} />
                  )}
                </div>
                <div className="min-w-0">
                  <h2
                    id="add-group-modal-title"
                    className="font-display font-bold text-lg text-[var(--text-primary)] leading-tight"
                  >
                    {isEditing ? 'Editar grupo' : 'Novo grupo'}
                  </h2>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Fechar modal"
                className="w-9 h-9 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors active:scale-95 shrink-0"
              >
                <X size={18} strokeWidth={2} />
              </button>
            </div>

            {/* Seletor Segmentado de Modo (Criar grupo / Código) */}
            {!isEditing && (
              <div className="grid grid-cols-2 gap-1 bg-[var(--bg-subtle)] p-1 rounded-xl border border-[var(--border-color)] mt-3.5">
                <button
                  type="button"
                  onClick={() => {
                    setErro('');
                    setMode('create');
                  }}
                  className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors active:scale-95 ${
                    mode === 'create'
                      ? 'bg-[var(--primary)] text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Users size={13} strokeWidth={2.2} />
                  <span>Criar grupo</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setErro('');
                    setMode('join');
                  }}
                  className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors active:scale-95 ${
                    mode === 'join'
                      ? 'bg-[var(--primary)] text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Hash size={13} strokeWidth={2.2} />
                  <span>Código</span>
                </button>
              </div>
            )}
          </div>

          {/* 2. Corpo Rolável Direto */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 scrollbar-hide">
            {/* MODO A: ENTRAR POR CÓDIGO */}
            {!isEditing && mode === 'join' ? (
              <div className="space-y-4 animate-fade-in">
                <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-color)] p-4 space-y-3">
                  <div className="text-center space-y-1">
                    <span className="text-xs font-bold text-[var(--text-secondary)]">
                      Código do grupo
                    </span>
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                      Peça o código ao criador ou a qualquer membro do grupo para participar na hora.
                    </p>
                  </div>

                  <div className="h-14 bg-[var(--bg-surface)] rounded-2xl px-4 flex items-center justify-center gap-2 border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] transition-colors">
                    <Hash size={18} strokeWidth={2.2} className="text-[var(--primary)] shrink-0" />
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
                      className="input-display bg-transparent w-full text-center outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)] text-2xl font-mono font-bold uppercase tracking-[0.22em]"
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
            ) : (
              /* MODO B: CRIAR / EDITAR GRUPO EM TELA ÚNICA */
              <div className="space-y-4 animate-fade-in">
                {/* Avatar compacto + Nome do grupo lado a lado (igual AddFriendModal) */}
                <div className="flex items-end gap-3">
                  <button
                    type="button"
                    disabled={!canEditIcon}
                    onClick={() => {
                      if (canEditIcon) setIsAvatarModalOpen(true);
                    }}
                    title={
                      canEditIcon
                        ? avatarUrl
                          ? 'Alterar imagem do grupo'
                          : 'Escolher imagem do grupo'
                        : 'Apenas o criador pode alterar a imagem'
                    }
                    className={`relative shrink-0 transition-transform ${
                      canEditIcon ? 'active:scale-95 cursor-pointer' : 'cursor-default opacity-90'
                    }`}
                  >
                    <div
                      style={avatarUrl ? undefined : { backgroundColor: previewColor }}
                      className="w-14 h-14 rounded-2xl overflow-hidden flex items-center justify-center shadow-sm border-2 border-[var(--border-color)] transition-colors"
                    >
                      {avatarUrl ? (
                        <img
                          src={avatarUrl}
                          alt={nome || 'Imagem do grupo'}
                          className="w-full h-full object-cover"
                        />
                      ) : inicial ? (
                        <span className="text-xl font-display font-bold text-white">{inicial}</span>
                      ) : (
                        <Users size={22} strokeWidth={2.1} className="text-white" />
                      )}
                    </div>
                    {canEditIcon && (
                      <span className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-[var(--bg-surface)] border border-[var(--border-color)] text-[var(--primary)] flex items-center justify-center shadow-xs">
                        <Camera size={12} strokeWidth={2.2} />
                      </span>
                    )}
                  </button>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label
                        htmlFor="add-group-name-input"
                        className="block text-xs font-bold text-[var(--text-secondary)]"
                      >
                        Nome do grupo
                      </label>
                      <span className="text-[11px] text-[var(--text-secondary)] tabular-nums shrink-0">
                        {nome.length}/30
                      </span>
                    </div>
                    <div className="h-12 bg-[var(--bg-subtle)] rounded-xl px-3.5 flex items-center gap-2 border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] transition-colors">
                      <Users
                        size={17}
                        strokeWidth={2}
                        className="text-[var(--text-secondary)] shrink-0"
                      />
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
                  </div>
                </div>

                {/* Sugestões rápidas de nome (compactas em linha rolável) */}
                {!isEditing && (
                  <div
                    data-horizontal-scroll="true"
                    className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-hide"
                  >
                    {QUICK_GROUP_NAMES.map((sugestao) => {
                      const isSelected = nome.trim().toLowerCase() === sugestao.toLowerCase();
                      return (
                        <button
                          key={sugestao}
                          type="button"
                          onClick={() => {
                            setErro('');
                            setNome(isSelected ? '' : sugestao);
                          }}
                          className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors shrink-0 active:scale-95 ${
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
                )}

                {/* Participantes no mesmo modal */}
                <div className="space-y-2.5 pt-3 border-t border-[var(--border-color)]/70">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-bold text-[var(--text-secondary)] whitespace-nowrap">
                        Participantes
                      </span>
                      <span className="text-[11px] bg-[var(--primary-light)] text-[var(--primary)] font-bold px-2 py-0.5 rounded-full whitespace-nowrap">
                        {totalPessoas} {totalPessoas === 1 ? 'pessoa' : 'pessoas'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {selecionados.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelecionados([])}
                          className="text-xs font-semibold text-[#F43F5E] hover:underline whitespace-nowrap"
                        >
                          Limpar
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setIsAddFriendOpen(true)}
                        aria-label="Novo amigo"
                        title="Novo amigo"
                        className="w-9 h-9 rounded-full bg-[var(--bg-subtle)] border border-dashed border-[var(--primary)]/50 text-[var(--primary)] flex items-center justify-center shrink-0 active:scale-95 transition-colors"
                      >
                        <UserPlus size={15} strokeWidth={2.2} />
                      </button>
                    </div>
                  </div>

                  {/* Chips dos selecionados */}
                  <div
                    data-horizontal-scroll="true"
                    className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-hide"
                  >
                    <div className="flex items-center gap-1.5 bg-[var(--primary-light)] border border-[var(--primary)]/25 pl-1.5 pr-2.5 py-1 rounded-full shrink-0">
                      <div className="w-5 h-5 rounded-full overflow-hidden bg-[var(--primary)] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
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
                          className="flex items-center gap-1.5 bg-[var(--bg-subtle)] border border-[var(--border-color)] hover:border-[#F43F5E]/50 pl-1.5 pr-2 py-1 rounded-full shrink-0 transition-colors active:scale-95"
                        >
                          <div
                            style={
                              amigo.avatar_url
                                ? undefined
                                : { backgroundColor: getAvatarColor(corAmigo) }
                            }
                            className="w-5 h-5 rounded-full overflow-hidden text-white text-[10px] font-bold flex items-center justify-center shrink-0"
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

                  {/* Busca de amigos */}
                  <div className="h-11 bg-[var(--bg-subtle)] rounded-xl px-3.5 flex items-center gap-2 text-[var(--text-secondary)] border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] transition-colors">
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
                        aria-label="Limpar busca"
                        className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1 shrink-0"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>

                  {/* Lista de amigos */}
                  {isLoadingAmigos ? (
                    <div className="flex justify-center py-6">
                      <LoaderCircle className="animate-spin text-[var(--primary)]" size={22} />
                    </div>
                  ) : amigosFiltrados.length === 0 ? (
                    <div className="text-center py-6 bg-[var(--bg-subtle)] rounded-2xl border border-dashed border-[var(--border-color)] space-y-2">
                      <p className="text-[var(--text-secondary)] text-xs">
                        {buscaAmigo.trim()
                          ? 'Nenhum amigo encontrado para essa busca.'
                          : 'Você ainda não cadastrou amigos.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => setIsAddFriendOpen(true)}
                        className="h-9 px-3.5 rounded-xl bg-[var(--primary)] text-white text-xs font-semibold inline-flex items-center gap-1.5 active:scale-95"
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
                            className={`w-full flex items-center justify-between gap-2.5 p-2.5 rounded-xl border text-left transition-colors active:scale-[0.99] ${
                              isSelected
                                ? 'bg-[var(--primary-light)] border-[var(--primary)]'
                                : 'bg-[var(--bg-subtle)] border-[var(--border-color)] hover:border-[var(--primary)]/40'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 flex-1 min-w-0">
                              <div
                                style={
                                  amigo.avatar_url
                                    ? undefined
                                    : { backgroundColor: getAvatarColor(corAmigo) }
                                }
                                className="w-9 h-9 rounded-full overflow-hidden flex items-center justify-center font-display font-bold text-white text-sm shrink-0"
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
                </div>
              </div>
            )}
          </div>

          {/* 3. Rodapé Fixo com Validação Inline + CTA Direto */}
          <div className="px-5 pt-3 pb-[max(2rem,calc(env(safe-area-inset-bottom,0px)+1.25rem))] sm:pb-5 border-t border-[var(--border-color)] bg-[var(--bg-surface)] space-y-2.5 shrink-0">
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
                className="w-full h-12 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white font-display font-bold text-sm sm:text-base flex items-center justify-center gap-2 shadow-md transition-colors active:scale-[0.98] disabled:opacity-50"
              >
                {isJoiningByCode ? (
                  <>
                    <LoaderCircle size={18} strokeWidth={2.2} className="animate-spin" />
                    <span>Entrando...</span>
                  </>
                ) : (
                  <>
                    <span>Entrar no grupo</span>
                    <ArrowRight size={18} strokeWidth={2.2} />
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSalvar}
                disabled={isSaving}
                className="w-full h-12 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white font-display font-bold text-sm sm:text-base flex items-center justify-center gap-2 shadow-md transition-colors active:scale-[0.98] disabled:opacity-60"
              >
                {isSaving ? (
                  <>
                    <LoaderCircle size={18} strokeWidth={2.2} className="animate-spin" />
                    <span>Salvando...</span>
                  </>
                ) : (
                  <>
                    <Check size={18} strokeWidth={2.5} />
                    <span>{isEditing ? 'Salvar alterações' : 'Criar grupo'}</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      <AddFriendModal
        isOpen={isAddFriendOpen}
        onClose={() => setIsAddFriendOpen(false)}
        onSuccess={async (novoAmigo, todosAdicionados) => {
          const listaAtualizada = await carregarAmigos();
          const adicionados =
            todosAdicionados && todosAdicionados.length > 0
              ? todosAdicionados
              : novoAmigo
              ? [novoAmigo]
              : [];

          if (adicionados.length > 0) {
            const idsParaSelecionar: string[] = [];
            for (const item of adicionados) {
              if (!item) continue;
              const matchById = item.id
                ? listaAtualizada.find((a) => a.id === item.id)
                : undefined;
              const itemPhone = (item.telefone || item.phone || '').replace(/\D/g, '');
              const itemName = (item.nome || item.name || '').trim().toLowerCase();
              const resolved =
                matchById ||
                (itemPhone
                  ? listaAtualizada.find(
                      (a) => (a.telefone || a.phone || '').replace(/\D/g, '') === itemPhone
                    )
                  : undefined) ||
                (itemName
                  ? listaAtualizada.find(
                      (a) => (a.nome || a.name || '').trim().toLowerCase() === itemName
                    )
                  : undefined);
              const resolvedId = resolved?.id || item.id;
              if (resolvedId && !idsParaSelecionar.includes(resolvedId)) {
                idsParaSelecionar.push(resolvedId);
              }
            }

            if (idsParaSelecionar.length > 0) {
              setSelecionados((prev) => {
                const next = [...prev];
                for (const id of idsParaSelecionar) {
                  if (!next.includes(id)) next.push(id);
                }
                return next;
              });
              setBuscaAmigo('');
            }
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
