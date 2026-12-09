// src/components/EditProfileScreen.tsx
import { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  User,
  Phone,
  QrCode,
  Mail,
  Lock,
  Camera,
  Trash2,
  Save,
  LoaderCircle,
  AlertCircle,
  CheckCircle2,
  X,
} from 'lucide-react';
import { dbService } from '../services/database';
import { formatPhoneBR, isValidPhoneBR } from '../utils/phoneFormatter';
import { useModalBackHandler } from '../utils/modalBackHandler';
import { AvatarEditModal } from './AvatarEditModal';

export interface EditProfileScreenProps {
  isOpen: boolean;
  onClose: () => void;
  initialName: string;
  initialPhone: string;
  initialEmail: string;
  initialPix: string;
  initialAvatarUrl: string | null;
  focusField?: 'name' | 'phone' | 'pix' | null;
  onAvatarUpdated?: (avatarUrl: string | null) => void;
  onSaved: (updated: { name: string; phone: string; pix: string }) => void;
}

export function EditProfileScreen({
  isOpen,
  onClose,
  initialName,
  initialPhone,
  initialEmail,
  initialPix,
  initialAvatarUrl,
  focusField = null,
  onAvatarUpdated,
  onSaved,
}: EditProfileScreenProps) {
  if (!isOpen) return null;

  const sessionKey = `${initialName}|${initialPhone}|${initialPix}|${focusField || 'default'}`;

  return (
    <EditProfileContent
      key={sessionKey}
      onClose={onClose}
      initialName={initialName}
      initialPhone={initialPhone}
      initialEmail={initialEmail}
      initialPix={initialPix}
      initialAvatarUrl={initialAvatarUrl}
      focusField={focusField}
      onAvatarUpdated={onAvatarUpdated}
      onSaved={onSaved}
    />
  );
}

interface EditProfileContentProps {
  onClose: () => void;
  initialName: string;
  initialPhone: string;
  initialEmail: string;
  initialPix: string;
  initialAvatarUrl: string | null;
  focusField: 'name' | 'phone' | 'pix' | null;
  onAvatarUpdated?: (avatarUrl: string | null) => void;
  onSaved: (updated: { name: string; phone: string; pix: string }) => void;
}

function EditProfileContent({
  onClose,
  initialName,
  initialPhone,
  initialEmail,
  initialPix,
  initialAvatarUrl,
  focusField,
  onAvatarUpdated,
  onSaved,
}: EditProfileContentProps) {
  const [nome, setNome] = useState(initialName);
  const [telefone, setTelefone] = useState(initialPhone);
  const [pix, setPix] = useState(initialPix);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(initialAvatarUrl);

  const [isAvatarModalOpen, setIsAvatarModalOpen] = useState(false);
  const [isSavingPhoto, setIsSavingPhoto] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [fieldError, setFieldError] = useState<'name' | 'phone' | null>(null);
  const [erro, setErro] = useState('');
  const [photoFeedback, setPhotoFeedback] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [shakeKey, setShakeKey] = useState(0);

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const phoneInputRef = useRef<HTMLInputElement | null>(null);
  const pixInputRef = useRef<HTMLInputElement | null>(null);

  const normalizedInitialPhone = formatPhoneBR(initialPhone);
  const hasChanges =
    nome.trim() !== initialName.trim() ||
    formatPhoneBR(telefone) !== normalizedInitialPhone ||
    pix.trim() !== initialPix.trim();

  useEffect(() => {
    if (!focusField) return;
    const timer = setTimeout(() => {
      const target =
        focusField === 'name'
          ? nameInputRef.current
          : focusField === 'phone'
            ? phoneInputRef.current
            : pixInputRef.current;
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 90);
    return () => clearTimeout(timer);
  }, [focusField]);

  const handleRequestClose = useCallback(() => {
    if (isSaving || isSavingPhoto) return;
    if (hasChanges && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }, [hasChanges, confirmDiscard, isSaving, isSavingPhoto, onClose]);

  useModalBackHandler(!isAvatarModalOpen, handleRequestClose);

  const showError = (msg: string, field: 'name' | 'phone' | null = null) => {
    setErro(msg);
    setFieldError(field);
    setShakeKey((k) => k + 1);
  };

  const handleSaveAvatar = async (croppedDataUrl: string) => {
    setIsSavingPhoto(true);
    setErro('');
    try {
      setAvatarUrl(croppedDataUrl);
      await dbService.auth.updateProfile({ avatar_url: croppedDataUrl });
      onAvatarUpdated?.(croppedDataUrl);
      setPhotoFeedback('Foto de perfil atualizada.');
      setTimeout(() => setPhotoFeedback(''), 2600);
    } catch {
      setAvatarUrl(initialAvatarUrl);
      showError('Não foi possível salvar a foto agora.');
    } finally {
      setIsSavingPhoto(false);
    }
  };

  const handleDeleteAvatar = async () => {
    setIsSavingPhoto(true);
    setErro('');
    try {
      setAvatarUrl(null);
      await dbService.auth.updateProfile({ avatar_url: null });
      onAvatarUpdated?.(null);
      setPhotoFeedback('Foto de perfil removida.');
      setTimeout(() => setPhotoFeedback(''), 2600);
    } catch {
      showError('Não foi possível remover a foto agora.');
    } finally {
      setIsSavingPhoto(false);
    }
  };

  const handleSalvar = async () => {
    setErro('');
    setFieldError(null);
    setConfirmDiscard(false);

    if (!nome.trim()) {
      showError('Informe seu nome de exibição.', 'name');
      nameInputRef.current?.focus();
      return;
    }

    if (telefone.trim() && !isValidPhoneBR(telefone)) {
      showError('Informe um WhatsApp válido com DDD (ex: (85) 99999-8888).', 'phone');
      phoneInputRef.current?.focus();
      return;
    }

    setIsSaving(true);
    try {
      const formattedPhone = formatPhoneBR(telefone);
      const cleanName = nome.trim();
      const cleanPix = pix.trim();

      await dbService.auth.updateProfile({
        name: cleanName,
        phone: formattedPhone,
        pix_key: cleanPix,
      });

      onSaved({
        name: cleanName,
        phone: formattedPhone,
        pix: cleanPix,
      });
      onClose();
    } catch {
      showError('Não foi possível atualizar seu perfil agora. Tente novamente.');
    } finally {
      setIsSaving(false);
    }
  };

  const userInitial = (nome || 'U').trim().charAt(0).toUpperCase();

  return createPortal(
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-profile-screen-title"
        onClick={(e) => e.stopPropagation()}
        className="fixed inset-0 z-[75] bg-[var(--bg-app)] text-[var(--text-primary)] flex flex-col overflow-hidden animate-fade-in"
      >
        {/* Cabeçalho fixo */}
        <header className="bg-[var(--bg-surface)] border-b border-[var(--border-color)] px-4 sm:px-6 pt-[calc(env(safe-area-inset-top,0px)+0.75rem)] pb-3 shrink-0">
          <div className="max-w-xl mx-auto flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <button
                type="button"
                onClick={handleRequestClose}
                aria-label="Voltar para o perfil"
                className="w-10 h-10 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)] text-[var(--text-primary)] hover:border-[var(--primary)]/50 flex items-center justify-center transition-colors active:scale-95 shrink-0"
              >
                <ArrowLeft size={19} strokeWidth={2.2} />
              </button>
              <div className="min-w-0">
                <h1
                  id="edit-profile-screen-title"
                  className="font-display font-bold text-lg text-[var(--text-primary)] leading-tight"
                >
                  Editar perfil
                </h1>
                <p className="text-xs text-[var(--text-secondary)] leading-snug mt-0.5">
                  Foto, dados públicos e chave Pix
                </p>
              </div>
            </div>

            {hasChanges && (
              <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[var(--amber-bg)] text-[var(--amber-text)] border border-[var(--amber-border)] shrink-0 whitespace-nowrap">
                Não salvo
              </span>
            )}
          </div>
        </header>

        {/* Corpo rolável */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
          <div className="max-w-xl mx-auto space-y-5">
            {/* Foto de perfil */}
            <section className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-2xl p-5 flex flex-col items-center text-center space-y-3">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setIsAvatarModalOpen(true)}
                  disabled={isSavingPhoto}
                  className="w-24 h-24 rounded-full overflow-hidden bg-[var(--bg-subtle)] border-2 border-[var(--primary)]/30 hover:border-[var(--primary)] shadow-sm flex items-center justify-center relative transition-colors"
                >
                  {avatarUrl ? (
                    <img
                      src={avatarUrl}
                      alt={nome || 'Foto de perfil'}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="w-full h-full bg-[var(--primary-light)] flex items-center justify-center text-[var(--primary)] text-3xl font-display font-bold select-none">
                      {userInitial}
                    </span>
                  )}

                  {isSavingPhoto && (
                    <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                      <LoaderCircle size={22} className="animate-spin text-white" />
                    </div>
                  )}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={isSavingPhoto}
                  onClick={() => setIsAvatarModalOpen(true)}
                  className="h-9 px-3.5 rounded-xl bg-[var(--primary-light)] text-[var(--primary)] text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity whitespace-nowrap"
                >
                  <Camera size={14} strokeWidth={2} />
                  <span>{avatarUrl ? 'Alterar foto' : 'Adicionar foto'}</span>
                </button>

                {avatarUrl && (
                  <button
                    type="button"
                    disabled={isSavingPhoto}
                    onClick={handleDeleteAvatar}
                    className="h-9 px-3 rounded-xl bg-[var(--rose-bg)] text-[var(--rose-text)] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Trash2 size={14} strokeWidth={2} />
                    <span>Remover</span>
                  </button>
                )}
              </div>

              {photoFeedback && (
                <p className="text-xs font-semibold text-[var(--emerald-text)] inline-flex items-center gap-1.5">
                  <CheckCircle2 size={14} strokeWidth={2.2} />
                  <span>{photoFeedback}</span>
                </p>
              )}
            </section>

            {/* Grupo: Dados públicos */}
            <section className="space-y-2">
              <h2 className="px-1 text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                Dados públicos
              </h2>
              <div className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-2xl p-4 sm:p-5 space-y-4">
                {/* Nome */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="edit-profile-name"
                    className="block text-xs font-semibold text-[var(--text-primary)]"
                  >
                    Nome de exibição
                  </label>
                  <div
                    className={`h-12 bg-[var(--bg-subtle)] rounded-xl px-3.5 flex items-center gap-2.5 border transition-colors ${
                      fieldError === 'name'
                        ? 'border-[#F43F5E] ring-2 ring-[#F43F5E]/20'
                        : 'border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)]'
                    }`}
                  >
                    <User size={17} strokeWidth={2} className="text-[var(--text-secondary)] shrink-0" />
                    <input
                      ref={nameInputRef}
                      id="edit-profile-name"
                      type="text"
                      value={nome}
                      onChange={(e) => {
                        setNome(e.target.value);
                        setConfirmDiscard(false);
                        if (fieldError === 'name') {
                          setFieldError(null);
                          setErro('');
                        }
                      }}
                      placeholder="Seu nome"
                      maxLength={50}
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
                  <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                    Como seus amigos veem você nos rachas e grupos.
                  </p>
                </div>

                {/* E-mail (somente leitura) */}
                {initialEmail && (
                  <div className="space-y-1.5">
                    <span className="block text-xs font-semibold text-[var(--text-primary)]">
                      E-mail da conta
                    </span>
                    <div className="h-12 bg-[var(--bg-subtle)]/70 rounded-xl px-3.5 flex items-center justify-between gap-2.5 border border-[var(--border-color)]">
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <Mail
                          size={16}
                          strokeWidth={2}
                          className="text-[var(--text-secondary)] shrink-0"
                        />
                        <span className="text-sm text-[var(--text-secondary)] truncate">
                          {initialEmail}
                        </span>
                      </div>
                      <Lock size={14} strokeWidth={2} className="text-[var(--text-muted)] shrink-0" />
                    </div>
                  </div>
                )}

                {/* WhatsApp */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="edit-profile-phone"
                    className="block text-xs font-semibold text-[var(--text-primary)]"
                  >
                    WhatsApp com DDD
                  </label>
                  <div
                    className={`h-12 bg-[var(--bg-subtle)] rounded-xl px-3.5 flex items-center gap-2.5 border transition-colors ${
                      fieldError === 'phone'
                        ? 'border-[#F43F5E] ring-2 ring-[#F43F5E]/20'
                        : 'border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)]'
                    }`}
                  >
                    <Phone
                      size={17}
                      strokeWidth={2}
                      className="text-[var(--text-secondary)] shrink-0"
                    />
                    <input
                      ref={phoneInputRef}
                      id="edit-profile-phone"
                      type="tel"
                      value={telefone}
                      onChange={(e) => {
                        setTelefone(formatPhoneBR(e.target.value));
                        setConfirmDiscard(false);
                        if (fieldError === 'phone') {
                          setFieldError(null);
                          setErro('');
                        }
                      }}
                      placeholder="(85) 99999-8888"
                      className="bg-transparent w-full outline-none text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] text-sm font-medium"
                    />
                    {telefone && (
                      <button
                        type="button"
                        onClick={() => setTelefone('')}
                        aria-label="Limpar WhatsApp"
                        className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1 shrink-0"
                      >
                        <X size={15} />
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                    Facilita para seus amigos encontrarem você pela agenda de contatos.
                  </p>
                </div>
              </div>
            </section>

            {/* Grupo: Recebimento Pix */}
            <section className="space-y-2">
              <h2 className="px-1 text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                Recebimento via Pix
              </h2>
              <div className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-2xl p-4 sm:p-5 space-y-1.5">
                <label
                  htmlFor="edit-profile-pix"
                  className="block text-xs font-semibold text-[var(--text-primary)]"
                >
                  Chave Pix principal
                </label>
                <div className="h-12 bg-[var(--bg-subtle)] rounded-xl px-3.5 flex items-center gap-2.5 border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] transition-colors">
                  <QrCode
                    size={17}
                    strokeWidth={2}
                    className="text-[var(--primary)] shrink-0"
                  />
                  <input
                    ref={pixInputRef}
                    id="edit-profile-pix"
                    type="text"
                    value={pix}
                    onChange={(e) => {
                      setPix(e.target.value);
                      setConfirmDiscard(false);
                    }}
                    placeholder="CPF, e-mail, celular ou chave aleatória"
                    className="bg-transparent w-full outline-none text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] text-sm font-medium"
                  />
                  {pix && (
                    <button
                      type="button"
                      onClick={() => setPix('')}
                      aria-label="Limpar chave Pix"
                      className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1 shrink-0"
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed pt-0.5">
                  Usada para gerar seu QR Code Pix quando amigos forem acertar um racha.
                </p>
              </div>
            </section>
          </div>
        </main>

        {/* Rodapé fixo */}
        <footer className="bg-[var(--bg-surface)] border-t border-[var(--border-color)] px-4 sm:px-6 pt-3 pb-[max(2rem,calc(env(safe-area-inset-bottom,0px)+1.25rem))] sm:pb-5 shrink-0">
          <div className="max-w-xl mx-auto space-y-2.5">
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

            {confirmDiscard && hasChanges && (
              <div className="rounded-xl bg-[var(--amber-bg)] border border-[var(--amber-border)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 animate-fade-in">
                <span className="text-xs font-semibold text-[var(--amber-text)]">
                  Descartar alterações não salvas?
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setConfirmDiscard(false)}
                    className="h-8 px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)]"
                  >
                    Continuar editando
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="h-8 px-3 rounded-lg bg-[#F43F5E] text-white text-xs font-semibold"
                  >
                    Descartar
                  </button>
                </div>
              </div>
            )}

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={handleRequestClose}
                disabled={isSaving}
                className="h-12 px-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-color)] text-[var(--text-primary)] font-semibold text-sm transition-colors active:scale-[0.98] shrink-0 whitespace-nowrap"
              >
                Cancelar
              </button>

              <button
                type="button"
                onClick={handleSalvar}
                disabled={!hasChanges || isSaving}
                className="flex-1 min-w-0 h-12 px-4 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white font-display font-bold text-sm sm:text-base inline-flex items-center justify-center gap-2 shadow-sm transition-colors active:scale-[0.98] disabled:opacity-50"
              >
                {isSaving ? (
                  <>
                    <LoaderCircle className="animate-spin shrink-0" size={18} strokeWidth={2.2} />
                    <span>Salvando...</span>
                  </>
                ) : (
                  <>
                    <Save size={17} strokeWidth={2.2} className="shrink-0" />
                    <span className="truncate">Salvar alterações</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </footer>
      </div>

      <AvatarEditModal
        isOpen={isAvatarModalOpen}
        onClose={() => setIsAvatarModalOpen(false)}
        currentAvatarUrl={avatarUrl}
        title="Foto de Perfil"
        maskShape="circle"
        onSave={handleSaveAvatar}
        onDelete={avatarUrl ? handleDeleteAvatar : undefined}
      />
    </>,
    document.body
  );
}
