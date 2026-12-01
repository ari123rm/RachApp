// src/components/AddFriendModal.tsx
import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  User,
  Phone,
  QrCode,
  Palette,
  Check,
  BookUser,
  Hash,
  UserPlus,
  LoaderCircle,
  Copy,
  AlertCircle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { dbService } from '../services/database';
import { formatPhoneBR, isValidPhoneBR, stripCountryCode } from '../utils/phoneFormatter';
import { useModalBackHandler } from '../utils/modalBackHandler';
import { getAvatarColor, PRESET_AVATAR_COLORS, hslToHex, hexToHsl } from '../utils/avatarColor';
import { ImportContactsModal } from './ImportContactsModal';
import type { Amigo } from '../types';

export type AddFriendMode = 'manual' | 'code' | 'contacts';

interface AddFriendModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (amigoSalvo?: Amigo) => void;
  friendToEdit?: Amigo | null;
  initialMode?: AddFriendMode;
}

export function AddFriendModal({
  isOpen,
  onClose,
  onSuccess,
  friendToEdit,
  initialMode = 'manual',
}: AddFriendModalProps) {
  const [mode, setMode] = useState<AddFriendMode>(initialMode);
  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [pixKey, setPixKey] = useState('');
  const [autoAcceptRule, setAutoAcceptRule] = useState<'DEFAULT' | 'AUTO_ACCEPT' | 'MANUAL'>('DEFAULT');
  const [globalAutoAccept, setGlobalAutoAccept] = useState(false);
  const [myFriendCode, setMyFriendCode] = useState('');
  const [copiedMyCode, setCopiedMyCode] = useState(false);

  const [friendCodeInput, setFriendCodeInput] = useState('');
  const [isAddingByCode, setIsAddingByCode] = useState(false);

  const [corSelecionada, setCorSelecionada] = useState(PRESET_AVATAR_COLORS[0]);
  const [isColorPickerExpanded, setIsColorPickerExpanded] = useState(false);
  const [isCustomMode, setIsCustomMode] = useState(false);
  const [hue, setHue] = useState(172);
  const [hexInput, setHexInput] = useState(getAvatarColor(PRESET_AVATAR_COLORS[0]));

  const [erro, setErro] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isImportContactsOpen, setIsImportContactsOpen] = useState(false);
  const colorInputRef = useRef<HTMLInputElement>(null);

  const sheetRef = useModalBackHandler(isOpen && !isImportContactsOpen, onClose);

  const isEditing = !!friendToEdit;

  useEffect(() => {
    if (isOpen) {
      setErro('');
      setFriendCodeInput('');
      setCopiedMyCode(false);
      setMode(friendToEdit ? 'manual' : initialMode);
      setIsColorPickerExpanded(Boolean(friendToEdit));

      Promise.all([
        dbService.settings.get().catch(() => null),
        dbService.auth.getSessionUser().catch(() => null),
      ]).then(([u, session]) => {
        if (u) setGlobalAutoAccept(Boolean(u.auto_accept_expenses));
        setMyFriendCode(u?.friend_code || session?.friend_code || '');
      });

      if (friendToEdit) {
        setNome(friendToEdit.nome || friendToEdit.name || '');
        setTelefone(formatPhoneBR(friendToEdit.telefone || friendToEdit.phone || ''));
        setPixKey(friendToEdit.pix_key || friendToEdit.pix || '');
        setAutoAcceptRule(
          friendToEdit.auto_accept_rule === 'AUTO_ACCEPT' || friendToEdit.auto_accept_rule === 'MANUAL'
            ? friendToEdit.auto_accept_rule
            : 'DEFAULT'
        );
        const initialCor = friendToEdit.cor || friendToEdit.color || PRESET_AVATAR_COLORS[0];
        const hex = getAvatarColor(initialCor);
        setCorSelecionada(initialCor);
        setHexInput(hex);
        setHue(hexToHsl(hex).h);
        const isPreset = PRESET_AVATAR_COLORS.some(
          (c) => c.toLowerCase() === hex.toLowerCase()
        );
        setIsCustomMode(!isPreset);
      } else {
        setNome('');
        setTelefone('');
        setPixKey('');
        setAutoAcceptRule('DEFAULT');
        setCorSelecionada(PRESET_AVATAR_COLORS[0]);
        setHexInput(PRESET_AVATAR_COLORS[0]);
        setHue(hexToHsl(PRESET_AVATAR_COLORS[0]).h);
        setIsCustomMode(false);
      }
    }
  }, [isOpen, friendToEdit, initialMode]);

  if (!isOpen) return null;

  const inicial = nome ? nome.trim().charAt(0).toUpperCase() : '?';

  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErro('');
    setTelefone(formatPhoneBR(e.target.value));
  };

  const handleCopyMyCode = async () => {
    if (!myFriendCode) return;
    try {
      await navigator.clipboard.writeText(myFriendCode);
      setCopiedMyCode(true);
      setTimeout(() => setCopiedMyCode(false), 2000);
    } catch {
      // Fallback silencioso
    }
  };

  const handleAddByCode = async () => {
    const clean = friendCodeInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!clean) {
      setErro('Digite o código do amigo para conectar.');
      return;
    }
    setErro('');
    setIsAddingByCode(true);
    try {
      const added = await dbService.amigos.addByCode(clean);
      if (onSuccess) onSuccess(added);
      onClose();
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { error?: string } }; message?: string };
      setErro(
        apiErr?.response?.data?.error || apiErr?.message || 'Não foi possível adicionar pelo código.'
      );
    } finally {
      setIsAddingByCode(false);
    }
  };

  const handleSalvar = async () => {
    setErro('');
    if (!nome.trim()) {
      setErro('Informe o nome do amigo.');
      return;
    }

    const phoneDigits = stripCountryCode(telefone);
    if (phoneDigits.length > 0 && !isValidPhoneBR(phoneDigits)) {
      setErro('Informe um WhatsApp válido com DDD (ex: (85) 99999-8888).');
      return;
    }

    setIsLoading(true);
    try {
      let saved: Amigo;
      if (isEditing && friendToEdit) {
        saved = await dbService.amigos.update(friendToEdit.id, {
          nome: nome.trim(),
          telefone: phoneDigits,
          pix_key: pixKey.trim(),
          cor: corSelecionada,
          favorito: friendToEdit.favorito ?? friendToEdit.is_favorite ?? false,
          auto_accept_rule: autoAcceptRule,
        });
      } else {
        saved = await dbService.amigos.create({
          nome: nome.trim(),
          telefone: phoneDigits,
          pix_key: pixKey.trim(),
          cor: corSelecionada,
          favorito: false,
          auto_accept_rule: autoAcceptRule,
        });
      }

      if (onSuccess) onSuccess(saved);
      onClose();
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : '';
      setErro(msg || 'Não foi possível salvar o amigo.');
    } finally {
      setIsLoading(false);
    }
  };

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
          aria-labelledby="add-friend-modal-title"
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
                  {mode === 'code' && !isEditing ? (
                    <Hash size={18} strokeWidth={2.2} />
                  ) : mode === 'contacts' && !isEditing ? (
                    <BookUser size={18} strokeWidth={2.2} />
                  ) : (
                    <UserPlus size={18} strokeWidth={2.2} />
                  )}
                </div>
                <div className="min-w-0">
                  <h2
                    id="add-friend-modal-title"
                    className="font-display font-bold text-lg text-[var(--text-primary)] leading-tight"
                  >
                    {isEditing ? 'Editar amigo' : 'Adicionar amigo'}
                  </h2>
                  <p className="text-[11px] text-[var(--text-secondary)] leading-snug">
                    {isEditing
                      ? 'Atualize os dados ou preferências do contato'
                      : mode === 'code'
                      ? 'Conecte usando o código RachApp'
                      : mode === 'contacts'
                      ? 'Importe direto da agenda do celular'
                      : 'Cadastre manualmente nome, WhatsApp e Pix'}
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

            {/* Seletor Segmentado de Modo (Manual / Por código / Agenda) */}
            {!isEditing && (
              <div className="grid grid-cols-3 gap-1 bg-[var(--bg-subtle)] p-1 rounded-xl border border-[var(--border-color)] mt-3.5">
                <button
                  type="button"
                  onClick={() => {
                    setErro('');
                    setMode('manual');
                  }}
                  className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors active:scale-95 ${
                    mode === 'manual'
                      ? 'bg-[var(--primary)] text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <User size={13} strokeWidth={2.2} />
                  <span>Manual</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setErro('');
                    setMode('code');
                  }}
                  className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors active:scale-95 ${
                    mode === 'code'
                      ? 'bg-[var(--primary)] text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Hash size={13} strokeWidth={2.2} />
                  <span>Código</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setErro('');
                    setMode('contacts');
                  }}
                  className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors active:scale-95 ${
                    mode === 'contacts'
                      ? 'bg-[var(--primary)] text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <BookUser size={13} strokeWidth={2.2} />
                  <span>Agenda</span>
                </button>
              </div>
            )}
          </div>

          {/* 2. Corpo Rolável Focado no Modo Ativo */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 scrollbar-hide">
            {/* MODO A: CONECTAR POR CÓDIGO */}
            {!isEditing && mode === 'code' && (
              <div className="space-y-4 animate-fade-in">
                <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-color)] p-4 space-y-3">
                  <div className="text-center space-y-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                      Código do amigo
                    </span>
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                      Cole o código de quem já tem conta no RachApp para puxar nome, foto e Pix automaticamente.
                    </p>
                  </div>

                  <div className="h-14 bg-[var(--bg-surface)] rounded-2xl px-4 flex items-center justify-center gap-2 border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] transition-colors">
                    <Hash size={18} strokeWidth={2.2} className="text-[var(--primary)] shrink-0" />
                    <input
                      type="text"
                      placeholder="R7K9M2"
                      value={friendCodeInput}
                      onChange={(e) => {
                        setErro('');
                        setFriendCodeInput(e.target.value.toUpperCase());
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && friendCodeInput.trim()) {
                          e.preventDefault();
                          handleAddByCode();
                        }
                      }}
                      maxLength={10}
                      className="input-display bg-transparent w-full text-center outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)] text-2xl font-mono font-bold uppercase tracking-[0.22em]"
                    />
                    {friendCodeInput && (
                      <button
                        type="button"
                        onClick={() => setFriendCodeInput('')}
                        aria-label="Limpar código"
                        className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1 shrink-0"
                      >
                        <X size={16} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Seu próprio código para compartilhar */}
                {myFriendCode && (
                  <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-color)] p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <span className="text-[11px] font-semibold text-[var(--text-secondary)] block">
                        Seu código para enviar
                      </span>
                      <span className="font-mono font-bold text-base text-[var(--text-primary)] tracking-widest">
                        {myFriendCode}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyMyCode}
                      className="h-9 px-3 rounded-xl bg-[var(--primary-light)] text-[var(--primary)] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 active:scale-95 transition-transform"
                    >
                      {copiedMyCode ? (
                        <>
                          <Check size={14} strokeWidth={2.5} />
                          <span>Copiado</span>
                        </>
                      ) : (
                        <>
                          <Copy size={14} strokeWidth={2} />
                          <span>Copiar</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* MODO B: IMPORTAR DA AGENDA */}
            {!isEditing && mode === 'contacts' && (
              <div className="space-y-4 animate-fade-in">
                <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-color)] p-5 text-center space-y-3">
                  <div className="w-14 h-14 rounded-2xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center mx-auto">
                    <BookUser size={26} strokeWidth={2} />
                  </div>
                  <div className="space-y-1">
                    <h3 className="font-display font-bold text-base text-[var(--text-primary)]">
                      Importar da agenda do celular
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed max-w-xs mx-auto">
                      Selecione um ou vários contatos do seu aparelho para cadastrar nome e WhatsApp de uma só vez.
                    </p>
                  </div>

                  <div className="pt-2 grid grid-cols-2 gap-2 text-left">
                    <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)] p-3">
                      <p className="text-xs font-semibold text-[var(--text-primary)]">
                        Seleção rápida
                      </p>
                      <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-snug">
                        Adicione vários amigos de uma vez só.
                      </p>
                    </div>
                    <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)] p-3">
                      <p className="text-xs font-semibold text-[var(--text-primary)]">
                        Contas vinculadas
                      </p>
                      <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-snug">
                        Identifica quem já usa o RachApp.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* MODO C: CADASTRO MANUAL / EDIÇÃO */}
            {(isEditing || mode === 'manual') && (
              <div className="space-y-4 animate-fade-in">
                {/* Avatar compacto + Nome lado a lado */}
                <div className="flex items-end gap-3">
                  <button
                    type="button"
                    onClick={() => setIsColorPickerExpanded((prev) => !prev)}
                    title="Alterar cor do avatar"
                    className="relative shrink-0 group active:scale-95 transition-transform"
                  >
                    <div
                      style={{ backgroundColor: getAvatarColor(corSelecionada) }}
                      className="w-14 h-14 rounded-2xl flex items-center justify-center shadow-sm border-2 border-[var(--border-color)] transition-colors"
                    >
                      <span className="text-xl font-display font-bold text-white">{inicial}</span>
                    </div>
                    <span className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-[var(--bg-surface)] border border-[var(--border-color)] text-[var(--primary)] flex items-center justify-center shadow-xs">
                      <Palette size={12} strokeWidth={2.2} />
                    </span>
                  </button>

                  <div className="flex-1 min-w-0">
                    <label
                      htmlFor="add-friend-name"
                      className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1.5"
                    >
                      Nome do amigo
                    </label>
                    <div className="h-12 bg-[var(--bg-subtle)] rounded-xl px-3.5 flex items-center border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] transition-colors">
                      <User
                        size={17}
                        strokeWidth={2}
                        className="text-[var(--text-secondary)] mr-2.5 shrink-0"
                      />
                      <input
                        id="add-friend-name"
                        type="text"
                        placeholder="Ex: João, Bia, Marcos..."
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
                </div>

                {/* Paleta de Cor Retrátil (discreta e organizada) */}
                <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-color)] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setIsColorPickerExpanded((prev) => !prev)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        style={{ backgroundColor: getAvatarColor(corSelecionada) }}
                        className="w-4 h-4 rounded-full border border-black/10 shrink-0"
                      />
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        Cor do avatar
                      </span>
                    </div>
                    <span className="text-xs text-[var(--text-secondary)] inline-flex items-center gap-1">
                      <span>{isColorPickerExpanded ? 'Ocultar' : 'Alterar'}</span>
                      {isColorPickerExpanded ? (
                        <ChevronUp size={14} />
                      ) : (
                        <ChevronDown size={14} />
                      )}
                    </span>
                  </button>

                  {isColorPickerExpanded && (
                    <div className="px-3.5 pb-3.5 pt-1 space-y-3 border-t border-[var(--border-color)]/70">
                      <div className="grid grid-cols-7 gap-2 pt-2">
                        {PRESET_AVATAR_COLORS.map((cor) => {
                          const isActive =
                            !isCustomMode &&
                            getAvatarColor(corSelecionada).toLowerCase() === cor.toLowerCase();
                          return (
                            <button
                              key={cor}
                              type="button"
                              style={{ backgroundColor: cor }}
                              onClick={() => {
                                setCorSelecionada(cor);
                                setHexInput(cor);
                                setHue(hexToHsl(cor).h);
                                setIsCustomMode(false);
                              }}
                              className={`aspect-square w-full rounded-full transition-transform relative flex items-center justify-center active:scale-90 ${
                                isActive
                                  ? 'scale-110 ring-2 ring-[var(--primary)] ring-offset-2 ring-offset-[var(--bg-subtle)] z-10'
                                  : 'opacity-85 hover:opacity-100'
                              }`}
                            >
                              {isActive && (
                                <Check size={13} strokeWidth={2.8} className="text-white" />
                              )}
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            const nextMode = !isCustomMode;
                            setIsCustomMode(nextMode);
                            if (nextMode) {
                              const currentHex = getAvatarColor(corSelecionada);
                              setHexInput(currentHex);
                              setHue(hexToHsl(currentHex).h);
                            }
                          }}
                          className="text-[11px] font-semibold text-[var(--primary)] hover:underline inline-flex items-center gap-1"
                        >
                          <Palette size={12} />
                          <span>{isCustomMode ? 'Fechar cor personalizada' : 'Cor personalizada'}</span>
                        </button>
                      </div>

                      {isCustomMode && (
                        <div className="space-y-3 pt-1">
                          <div>
                            <div className="flex justify-between items-center text-[11px] text-[var(--text-secondary)] mb-1.5 font-medium">
                              <span>Ajustar tom</span>
                              <span className="font-mono">{hue}°</span>
                            </div>
                            <input
                              type="range"
                              min="0"
                              max="360"
                              value={hue}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                setHue(val);
                                const newHex = hslToHex(val, 85, 52);
                                setCorSelecionada(newHex);
                                setHexInput(newHex);
                              }}
                              className="hue-slider w-full h-3 rounded-full appearance-none cursor-pointer outline-none"
                              style={{
                                background:
                                  'linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)',
                              }}
                            />
                          </div>

                          <div className="flex items-center gap-2">
                            <div className="flex-1 bg-[var(--bg-surface)] rounded-xl px-3 py-2 flex items-center border border-[var(--border-color)] focus-within:border-[var(--primary)]">
                              <span className="text-[var(--text-secondary)] text-xs font-mono mr-1">
                                #
                              </span>
                              <input
                                type="text"
                                value={hexInput.replace(/^#/, '')}
                                maxLength={6}
                                onChange={(e) => {
                                  const raw = e.target.value
                                    .replace(/[^0-9A-Fa-f]/g, '')
                                    .toUpperCase();
                                  setHexInput(`#${raw}`);
                                  if (raw.length === 6) {
                                    const fullHex = `#${raw}`;
                                    setCorSelecionada(fullHex);
                                    setHue(hexToHsl(fullHex).h);
                                  }
                                }}
                                placeholder="0F766E"
                                className="bg-transparent w-full outline-none text-[var(--text-primary)] font-mono text-xs uppercase"
                              />
                            </div>

                            <input
                              ref={colorInputRef}
                              type="color"
                              value={getAvatarColor(corSelecionada)}
                              onChange={(e) => {
                                const val = e.target.value.toUpperCase();
                                setCorSelecionada(val);
                                setHexInput(val);
                                setHue(hexToHsl(val).h);
                              }}
                              className="sr-only"
                            />
                            <button
                              type="button"
                              onClick={() => colorInputRef.current?.click()}
                              title="Seletor de cor do sistema"
                              className="h-9 w-9 bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-xl border border-[var(--border-color)] flex items-center justify-center shrink-0 active:scale-95"
                            >
                              <Palette size={15} strokeWidth={2} />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* WhatsApp */}
                <div>
                  <label
                    htmlFor="add-friend-phone"
                    className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1.5"
                  >
                    WhatsApp com DDD (opcional)
                  </label>
                  <div className="h-12 bg-[var(--bg-subtle)] rounded-xl px-3.5 flex items-center border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] transition-colors">
                    <Phone
                      size={17}
                      strokeWidth={2}
                      className="text-[var(--text-secondary)] mr-2.5 shrink-0"
                    />
                    <input
                      id="add-friend-phone"
                      type="tel"
                      placeholder="(85) 99999-8888"
                      value={telefone}
                      onChange={handlePhoneChange}
                      maxLength={15}
                      className="bg-transparent w-full outline-none text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] text-sm"
                    />
                  </div>
                </div>

                {/* Chave Pix */}
                <div>
                  <label
                    htmlFor="add-friend-pix"
                    className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1.5"
                  >
                    Chave Pix (opcional)
                  </label>
                  <div className="h-12 bg-[var(--bg-subtle)] rounded-xl px-3.5 flex items-center border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] transition-colors">
                    <QrCode
                      size={17}
                      strokeWidth={2}
                      className="text-[var(--text-secondary)] mr-2.5 shrink-0"
                    />
                    <input
                      id="add-friend-pix"
                      type="text"
                      placeholder="CPF, e-mail, telefone ou chave aleatória"
                      value={pixKey}
                      onChange={(e) => setPixKey(e.target.value)}
                      className="bg-transparent w-full outline-none text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] text-sm"
                    />
                  </div>
                </div>

                {/* Regra de convites deste amigo */}
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                    Convites de racha deste amigo
                  </label>
                  <div className="grid grid-cols-3 gap-1 bg-[var(--bg-subtle)] p-1 rounded-xl border border-[var(--border-color)]">
                    <button
                      type="button"
                      onClick={() => setAutoAcceptRule('DEFAULT')}
                      className={`py-2 px-1.5 rounded-lg text-xs font-semibold transition-colors text-center ${
                        autoAcceptRule === 'DEFAULT'
                          ? 'bg-[var(--primary)] text-white shadow-xs'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      Padrão
                    </button>
                    <button
                      type="button"
                      onClick={() => setAutoAcceptRule('AUTO_ACCEPT')}
                      className={`py-2 px-1.5 rounded-lg text-xs font-semibold transition-colors text-center ${
                        autoAcceptRule === 'AUTO_ACCEPT'
                          ? 'bg-[var(--primary)] text-white shadow-xs'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      Aceitar auto
                    </button>
                    <button
                      type="button"
                      onClick={() => setAutoAcceptRule('MANUAL')}
                      className={`py-2 px-1.5 rounded-lg text-xs font-semibold transition-colors text-center ${
                        autoAcceptRule === 'MANUAL'
                          ? 'bg-[var(--primary)] text-white shadow-xs'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      Revisar
                    </button>
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)] px-0.5 leading-snug">
                    {autoAcceptRule === 'DEFAULT'
                      ? `Segue sua configuração geral (${
                          globalAutoAccept ? 'aceitar automaticamente' : 'revisar antes'
                        }).`
                      : autoAcceptRule === 'AUTO_ACCEPT'
                      ? 'Rachas criados por este amigo serão confirmados automaticamente.'
                      : 'Rachas criados por este amigo ficarão pendentes para você revisar.'}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* 3. Rodapé Fixo com Validação Inline + CTA Contextual */}
          <div className="px-5 pt-3 pb-[max(2rem,calc(env(safe-area-inset-bottom,0px)+1.25rem))] sm:pb-5 border-t border-[var(--border-color)] bg-[var(--bg-surface)] space-y-2.5 shrink-0">
            {erro && (
              <div
                role="alert"
                className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--rose-bg)] border border-[var(--rose-border)] text-[var(--rose-text)] text-xs font-semibold animate-shake"
              >
                <AlertCircle size={15} strokeWidth={2.2} className="shrink-0" />
                <span className="leading-snug">{erro}</span>
              </div>
            )}

            {!isEditing && mode === 'code' ? (
              <button
                type="button"
                disabled={isAddingByCode || !friendCodeInput.trim()}
                onClick={handleAddByCode}
                className="w-full h-12 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white font-display font-bold text-sm sm:text-base flex items-center justify-center gap-2 shadow-md transition-colors active:scale-[0.98] disabled:opacity-50"
              >
                {isAddingByCode ? (
                  <>
                    <LoaderCircle size={18} strokeWidth={2.2} className="animate-spin" />
                    <span>Conectando...</span>
                  </>
                ) : (
                  <>
                    <span>Conectar amigo</span>
                    <ArrowRight size={18} strokeWidth={2.2} />
                  </>
                )}
              </button>
            ) : !isEditing && mode === 'contacts' ? (
              <button
                type="button"
                onClick={() => setIsImportContactsOpen(true)}
                className="w-full h-12 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white font-display font-bold text-sm sm:text-base flex items-center justify-center gap-2 shadow-md transition-colors active:scale-[0.98]"
              >
                <BookUser size={18} strokeWidth={2.2} />
                <span>Abrir lista de contatos</span>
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
                    <LoaderCircle size={18} strokeWidth={2.2} className="animate-spin" />
                    <span>Salvando...</span>
                  </>
                ) : (
                  <>
                    <Check size={18} strokeWidth={2.5} />
                    <span>{isEditing ? 'Salvar alterações' : 'Salvar amigo'}</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      <ImportContactsModal
        isOpen={isImportContactsOpen}
        onClose={() => setIsImportContactsOpen(false)}
        onImported={(imported) => {
          if (onSuccess) onSuccess(imported[0]);
          onClose();
        }}
      />
    </>,
    document.body
  );
}
