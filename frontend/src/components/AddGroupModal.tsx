// src/components/AddGroupModal.tsx
import { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Users,
  LoaderCircle,
  Search,
  Check,
  ArrowRight,
  UserPlus,
  BadgeCheck,
  Pencil,
  Camera,
  Trash2,
  Hash,
  LogIn,
  AlertCircle,
} from 'lucide-react';
import { dbService } from '../services/database';
import { AddFriendModal } from './AddFriendModal';
import { formatPhoneBR } from '../utils/phoneFormatter';
import { useModalBackHandler } from '../utils/modalBackHandler';
import { AvatarEditModal } from './AvatarEditModal';
import { getAvatarColor } from '../utils/avatarColor';
import type { Amigo, Grupo } from '../types';

export type AddGroupMode = 'create' | 'join';

interface AddGroupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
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
  const [mode, setMode] = useState<AddGroupMode>(initialMode);
  const [nome, setNome] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string>('');
  const [myAvatarUrl, setMyAvatarUrl] = useState<string | null>(null);
  const [buscaAmigo, setBuscaAmigo] = useState('');
  const [amigos, setAmigos] = useState<Amigo[]>([]);
  const [selecionados, setSelecionados] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const [groupCodeInput, setGroupCodeInput] = useState('');
  const [isJoiningByCode, setIsJoiningByCode] = useState(false);
  const [erro, setErro] = useState('');

  const [isAvatarModalOpen, setIsAvatarModalOpen] = useState(false);
  const [isAddFriendOpen, setIsAddFriendOpen] = useState(false);

  const sheetRef = useModalBackHandler(
    isOpen && !isAvatarModalOpen && !isAddFriendOpen,
    onClose
  );

  const isEditing = !!groupToEdit;
  const canEditIcon =
    !isEditing ||
    !groupToEdit?.created_by ||
    !currentUserId ||
    groupToEdit.created_by === currentUserId ||
    groupToEdit.created_by === 'me';

  const carregarAmigos = async () => {
    const [lista, sessionUser] = await Promise.all([
      dbService.amigos.getBasicList(),
      dbService.auth.getSessionUser(),
    ]);
    setAmigos(lista);
    if (sessionUser) {
      setCurrentUserId(sessionUser.id || '');
      setMyAvatarUrl(sessionUser.avatar_url || null);
    }
  };

  useEffect(() => {
    if (isOpen) {
      carregarAmigos();
      setGroupCodeInput('');
      setErro('');
      setMode(groupToEdit ? 'create' : initialMode);
      if (groupToEdit) {
        setNome(groupToEdit.name || '');
        setAvatarUrl(groupToEdit.avatar_url || null);
        const fIds = (groupToEdit.members || [])
          .filter((m) => m.friend?.id)
          .map((m) => m.friend!.id);
        setSelecionados(fIds);
      } else {
        setNome('');
        setAvatarUrl(null);
        setSelecionados([]);
      }
      setBuscaAmigo('');
    }
  }, [isOpen, groupToEdit, initialMode]);

  const selecionadosSet = useMemo(() => new Set(selecionados), [selecionados]);

  const amigosFiltrados = useMemo(() => {
    const q = buscaAmigo.trim().toLowerCase();
    if (!q) return amigos;
    return amigos.filter((a) => (a.nome || a.name || '').toLowerCase().includes(q));
  }, [amigos, buscaAmigo]);

  if (!isOpen) return null;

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
      setErro('Digite o código do grupo para entrar.');
      return;
    }
    setErro('');
    setIsJoiningByCode(true);
    try {
      await dbService.grupos.joinByCode(clean);
      if (onSuccess) onSuccess();
      onClose();
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { error?: string } }; message?: string };
      setErro(
        apiErr?.response?.data?.error || apiErr?.message || 'Não foi possível entrar no grupo.'
      );
    } finally {
      setIsJoiningByCode(false);
    }
  };

  const handleSalvar = async () => {
    setErro('');
    if (!nome.trim()) {
      setErro('Informe um nome para o grupo.');
      return;
    }
    setIsLoading(true);
    try {
      if (isEditing && groupToEdit) {
        await dbService.grupos.update(groupToEdit.id, {
          name: nome.trim(),
          friendIds: selecionados,
          ...(canEditIcon ? { avatar_url: avatarUrl } : {}),
        });
      } else {
        await dbService.grupos.create({
          name: nome.trim(),
          friendIds: selecionados,
          avatar_url: avatarUrl,
        });
      }
      if (onSuccess) onSuccess();
      onClose();
    } catch {
      setErro('Não foi possível salvar o grupo agora.');
    } finally {
      setIsLoading(false);
    }
  };

  const totalPessoas = selecionados.length + 1;

  return createPortal(
    <>
      <div
        className="fixed inset-0 bg-slate-950/60 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in"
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
          {/* 1. Cabeçalho Fixo com Handle e Seletor de Modo */}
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
                    {isEditing
                      ? 'Editar grupo'
                      : mode === 'join'
                      ? 'Entrar em grupo'
                      : 'Novo grupo'}
                  </h2>
                  <p className="text-[11px] text-[var(--text-secondary)] leading-snug">
                    {isEditing
                      ? 'Atualize nome, ícone ou participantes'
                      : mode === 'join'
                      ? 'Participe instantaneamente com um código'
                      : 'Agrupe amigos e despesas em comum'}
                  </p>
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
                  <span>Entrar por código</span>
                </button>
              </div>
            )}
          </div>

          {/* 2. Corpo Rolável */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 scrollbar-hide">
            {!isEditing && mode === 'join' ? (
              <div className="space-y-4 animate-fade-in">
                <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-color)] p-4 space-y-3">
                  <div className="text-center space-y-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                      Código do grupo
                    </span>
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                      Peça o código ao criador ou a qualquer membro do grupo para entrar direto.
                    </p>
                  </div>

                  <div className="h-14 bg-[var(--bg-surface)] rounded-2xl px-4 flex items-center justify-center gap-2 border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] transition-colors">
                    <Hash size={18} strokeWidth={2.2} className="text-[var(--primary)] shrink-0" />
                    <input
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
                      className="bg-transparent w-full text-center outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)] text-xl font-mono font-bold uppercase tracking-[0.22em]"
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
              <div className="space-y-4 animate-fade-in">
                {/* Ícone do Grupo */}
                <div className="flex flex-col items-center">
                  <div className="relative">
                    <div
                      onClick={() => {
                        if (canEditIcon) setIsAvatarModalOpen(true);
                      }}
                      className={`w-20 h-20 rounded-full overflow-hidden bg-[var(--primary-light)] border-2 border-[var(--primary)]/30 flex items-center justify-center relative transition-colors shadow-sm ${
                        canEditIcon ? 'cursor-pointer hover:border-[var(--primary)]' : ''
                      }`}
                    >
                      {avatarUrl ? (
                        <img
                          src={avatarUrl}
                          alt={nome || 'Ícone do Grupo'}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Users size={30} strokeWidth={2} className="text-[var(--primary)]" />
                      )}
                    </div>

                    {canEditIcon && (
                      <button
                        type="button"
                        onClick={() => setIsAvatarModalOpen(true)}
                        title="Alterar ícone do grupo"
                        className="absolute -bottom-0.5 -right-0.5 w-8 h-8 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white shadow-sm flex items-center justify-center border-2 border-[var(--bg-surface)] transition-transform active:scale-90"
                      >
                        <Pencil size={13} strokeWidth={2} />
                      </button>
                    )}
                  </div>

                  {canEditIcon ? (
                    <div className="flex items-center gap-2 mt-2">
                      <button
                        type="button"
                        onClick={() => setIsAvatarModalOpen(true)}
                        className="text-xs text-[var(--primary)] font-semibold flex items-center gap-1 hover:underline"
                      >
                        <Camera size={13} strokeWidth={2} />
                        {avatarUrl ? 'Editar ícone' : 'Adicionar ícone'}
                      </button>
                      {avatarUrl && (
                        <>
                          <span className="text-[var(--text-secondary)] text-xs">•</span>
                          <button
                            type="button"
                            onClick={() => setAvatarUrl(null)}
                            className="text-xs text-[#F43F5E] font-semibold flex items-center gap-1 hover:underline"
                          >
                            <Trash2 size={13} strokeWidth={2} />
                            Remover
                          </button>
                        </>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-[var(--text-secondary)] mt-1.5">
                      Apenas quem criou o grupo pode editar o ícone
                    </p>
                  )}
                </div>

                {/* Nome do Grupo */}
                <div>
                  <div className="flex justify-between items-center mb-1.5">
                    <label
                      htmlFor="add-group-name"
                      className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]"
                    >
                      Nome do grupo
                    </label>
                    <span className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                      {nome.length}/30
                    </span>
                  </div>
                  <div className="h-12 bg-[var(--bg-subtle)] rounded-xl px-3.5 flex items-center border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] transition-colors">
                    <Users size={17} strokeWidth={2} className="text-[var(--primary)] mr-2.5 shrink-0" />
                    <input
                      id="add-group-name"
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
                  </div>
                </div>

                {/* Participantes */}
                <div className="space-y-2.5">
                  <div className="flex justify-between items-center gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                        Participantes
                      </span>
                      <span className="text-[11px] bg-[var(--primary-light)] text-[var(--primary)] font-bold px-2 py-0.5 rounded-full">
                        {totalPessoas} {totalPessoas === 1 ? 'pessoa' : 'pessoas'}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => setIsAddFriendOpen(true)}
                      className="bg-[var(--primary-light)] hover:opacity-90 text-[var(--primary)] px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 transition-opacity"
                    >
                      <UserPlus size={13} strokeWidth={2.2} />
                      <span>Novo amigo</span>
                    </button>
                  </div>

                  {/* Chips de Selecionados */}
                  <div
                    data-horizontal-scroll="true"
                    className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-hide"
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

                    {amigos
                      .filter((a) => selecionadosSet.has(a.id))
                      .map((amigo) => {
                        const nomeAmigo = amigo.nome || amigo.name || 'Amigo';
                        const corAmigo = amigo.cor || amigo.color || 'bg-teal-600';
                        return (
                          <button
                            key={amigo.id}
                            type="button"
                            onClick={() => toggleAmigo(amigo.id)}
                            className="flex items-center gap-1.5 bg-[var(--bg-subtle)] border border-[var(--border-color)] px-2.5 py-1 rounded-full shrink-0 hover:border-[#F43F5E]/50"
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

                  {/* Busca de Amigo */}
                  <div className="h-10 bg-[var(--bg-subtle)] rounded-xl px-3 flex items-center text-[var(--text-secondary)] border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] transition-colors">
                    <Search size={15} strokeWidth={2} className="mr-2 shrink-0" />
                    <input
                      type="text"
                      placeholder="Buscar amigo..."
                      value={buscaAmigo}
                      onChange={(e) => setBuscaAmigo(e.target.value)}
                      className="bg-transparent w-full outline-none text-xs text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]"
                    />
                  </div>

                  {/* Lista de Amigos Selecionáveis */}
                  <div
                    data-no-sheet-drag="true"
                    className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5"
                  >
                    {amigosFiltrados.length === 0 ? (
                      <div className="text-center py-6 bg-[var(--bg-subtle)] rounded-2xl border border-[var(--border-color)]">
                        <p className="text-[var(--text-secondary)] text-xs mb-2">
                          Nenhum amigo encontrado.
                        </p>
                        <button
                          type="button"
                          onClick={() => setIsAddFriendOpen(true)}
                          className="text-xs text-[var(--primary)] font-semibold hover:underline"
                        >
                          Cadastrar novo amigo
                        </button>
                      </div>
                    ) : (
                      amigosFiltrados.map((amigo) => {
                        const isSelected = selecionadosSet.has(amigo.id);
                        const nomeAmigo = amigo.nome || amigo.name || 'Amigo';
                        const corAmigo = amigo.cor || amigo.color || 'bg-teal-600';
                        const telFormatado = formatPhoneBR(amigo.telefone || amigo.phone || '');
                        return (
                          <button
                            key={amigo.id}
                            type="button"
                            onClick={() => toggleAmigo(amigo.id)}
                            className={`w-full flex items-center justify-between p-2.5 rounded-xl border text-left transition-colors ${
                              isSelected
                                ? 'bg-[var(--primary-light)] border-[var(--primary)]'
                                : 'bg-[var(--bg-subtle)] border-[var(--border-color)] hover:border-[var(--primary)]/40'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div
                                style={
                                  amigo.avatar_url
                                    ? undefined
                                    : { backgroundColor: getAvatarColor(corAmigo) }
                                }
                                className="w-9 h-9 rounded-full overflow-hidden flex items-center justify-center font-display font-bold text-white text-xs shrink-0"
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
                                <div className="flex items-center gap-1">
                                  <span className="font-display font-semibold text-[var(--text-primary)] text-xs sm:text-sm truncate">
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
                                  <span className="text-[11px] text-[var(--text-secondary)] block">
                                    {telFormatado}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div
                              className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                                isSelected
                                  ? 'bg-[var(--primary)] text-white'
                                  : 'border-2 border-[var(--border-color)] bg-[var(--bg-surface)]'
                              }`}
                            >
                              {isSelected && <Check size={12} strokeWidth={2.8} />}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 3. Rodapé Fixo */}
          <div className="px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom,0px))] border-t border-[var(--border-color)] bg-[var(--bg-surface)] space-y-2.5 shrink-0">
            {erro && (
              <div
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
              <button
                type="button"
                onClick={handleSalvar}
                disabled={isLoading}
                className="w-full h-12 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white font-display font-bold text-sm sm:text-base flex items-center justify-center gap-2 shadow-md transition-colors active:scale-[0.98] disabled:opacity-60"
              >
                {isLoading ? (
                  <>
                    <LoaderCircle className="animate-spin" size={18} strokeWidth={2.2} />
                    <span>Salvando...</span>
                  </>
                ) : (
                  <>
                    <span>{isEditing ? 'Salvar alterações' : 'Criar grupo'}</span>
                    <ArrowRight size={18} strokeWidth={2.2} />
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
        title="Ícone do Grupo"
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
