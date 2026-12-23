// src/components/Perfil.tsx
import { useState, useEffect, useRef, memo, useCallback } from 'react';
import {
  User,
  QrCode,
  LogOut,
  LoaderCircle,
  ChevronRight,
  Pencil,
  Settings,
  Palette,
  Copy,
  Check,
  Hash,
  Share2,
  KeyRound,
  CheckCircle2,
  Plus,
} from 'lucide-react';
import { dbService } from '../services/database';
import { PixModal } from './PixModal';
import { ChangePasswordScreen } from './ChangePasswordScreen';
import { SettingsModal } from './SettingsModal';
import { EditProfileScreen } from './EditProfileScreen';
import { TopBar } from './TopBar';
import { formatPhoneBR } from '../utils/phoneFormatter';
import { AvatarEditModal } from './AvatarEditModal';
import { useTheme } from '../utils/theme';
import type { SyncStatus } from '../types';
import type { AppReleaseInfo } from '../services/updateService';

interface PerfilProps {
  dataVersion?: number;
  onDataChange: () => void;
  onProfileChange?: () => void;
  updateInfo?: AppReleaseInfo | null;
  onOpenUpdateModal?: () => void;
  onUpdateDetected?: (info: AppReleaseInfo) => void;
  onOpenNotifications?: () => void;
  isActive?: boolean;
}

export const Perfil = memo(function Perfil({
  dataVersion,
  onDataChange,
  onProfileChange,
  updateInfo,
  onOpenUpdateModal,
  onUpdateDetected,
  onOpenNotifications,
  isActive = true,
}: PerfilProps) {
  const { preset: currentPreset } = useTheme();

  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [email, setEmail] = useState('');
  const [pix, setPix] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [friendCode, setFriendCode] = useState<string>('');
  const [autoAcceptExpenses, setAutoAcceptExpenses] = useState(false);

  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedPix, setCopiedPix] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  const [isAvatarModalOpen, setIsAvatarModalOpen] = useState(false);
  const [isSavingPhoto, setIsSavingPhoto] = useState(false);
  const [isEditProfileOpen, setIsEditProfileOpen] = useState(false);
  const [editFocusField, setEditFocusField] = useState<'name' | 'phone' | 'pix' | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [isPixPreviewOpen, setIsPixPreviewOpen] = useState(false);
  const [testPixAmount, setTestPixAmount] = useState(10);
  const [isPasswordScreenOpen, setIsPasswordScreenOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isConfirmingLogout, setIsConfirmingLogout] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const [syncStatus, setSyncStatus] = useState<SyncStatus>({
    state: 'synced',
    pendingCount: 0,
    lastSyncedAt: null,
  });

  const hasLoadedOnceRef = useRef(false);
  const needsRefreshRef = useRef(false);
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;

  const flashFeedback = useCallback((message: string) => {
    setStatusFeedback(message);
    setTimeout(() => {
      setStatusFeedback((prev) => (prev === message ? null : prev));
    }, 2800);
  }, []);

  const carregarPerfil = useCallback(async () => {
    try {
      const user = await dbService.settings.get();
      const loadedNome = user.name || user.nome || '';
      const loadedTel = formatPhoneBR(user.phone || user.telefone || '');
      const loadedPix = user.pix_key || user.pix || '';

      setNome(loadedNome);
      setTelefone(loadedTel);
      setEmail(user.email || '');
      setPix(loadedPix);
      setAvatarUrl(user.avatar_url || null);
      setFriendCode(user.friend_code || '');
      setAutoAcceptExpenses(Boolean(user.auto_accept_expenses));
    } finally {
      setIsLoading(false);
      hasLoadedOnceRef.current = true;
      needsRefreshRef.current = false;
    }
  }, []);

  useEffect(() => {
    const unsub = dbService.sync.subscribe((st) => setSyncStatus(st));
    return () => unsub();
  }, []);

  useEffect(() => {
    if (isActive && (!hasLoadedOnceRef.current || needsRefreshRef.current)) {
      carregarPerfil();
    }
  }, [isActive, carregarPerfil]);

  useEffect(() => {
    if (dataVersion !== undefined && dataVersion > 0) {
      if (isActiveRef.current && hasLoadedOnceRef.current) {
        carregarPerfil();
      } else if (hasLoadedOnceRef.current) {
        needsRefreshRef.current = true;
      }
    }
  }, [dataVersion, carregarPerfil]);

  const handleCopyFriendCode = async () => {
    if (!friendCode) return;
    try {
      await navigator.clipboard.writeText(friendCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      flashFeedback(`Seu código: ${friendCode}`);
    }
  };

  const handleShareFriendCode = async () => {
    if (!friendCode) return;
    const shareText = `Me adiciona no RachApp usando meu código de amigo: ${friendCode}`;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'Meu código no RachApp',
          text: shareText,
        });
        return;
      } catch {
        // Usuário cancelou ou share falhou; faz fallback para copiar
      }
    }
    await handleCopyFriendCode();
  };

  const handleCopyPix = async () => {
    if (!pix) return;
    try {
      await navigator.clipboard.writeText(pix);
      setCopiedPix(true);
      setTimeout(() => setCopiedPix(false), 2000);
    } catch {
      flashFeedback('Não foi possível copiar a chave Pix.');
    }
  };

  const handleSaveAvatar = async (croppedDataUrl: string) => {
    setIsSavingPhoto(true);
    try {
      setAvatarUrl(croppedDataUrl);
      await dbService.auth.updateProfile({ avatar_url: croppedDataUrl });
      onProfileChange?.();
      flashFeedback('Foto de perfil atualizada.');
    } catch {
      flashFeedback('Não foi possível atualizar a foto agora.');
    } finally {
      setIsSavingPhoto(false);
    }
  };

  const handleDeleteAvatar = async () => {
    setIsSavingPhoto(true);
    try {
      setAvatarUrl(null);
      await dbService.auth.updateProfile({ avatar_url: null });
      onProfileChange?.();
      flashFeedback('Foto de perfil removida.');
    } catch {
      flashFeedback('Não foi possível remover a foto agora.');
    } finally {
      setIsSavingPhoto(false);
    }
  };

  const openEditProfile = (focus: 'name' | 'phone' | 'pix' | null = null) => {
    setEditFocusField(focus);
    setIsEditProfileOpen(true);
  };

  const handleConfirmLogout = async () => {
    setIsLoggingOut(true);
    try {
      await dbService.auth.logout();
      onDataChange();
    } finally {
      setIsLoggingOut(false);
      setIsConfirmingLogout(false);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <TopBar
          title="Perfil"
          subtitle="Sua conta, Pix e preferências"
          onOpenNotifications={onOpenNotifications}
          showProfileButton={false}
        />
        <div className="flex justify-center items-center h-64">
          <LoaderCircle size={36} strokeWidth={2} className="animate-spin text-[var(--primary)]" />
        </div>
      </div>
    );
  }

  const userInitial = (nome || 'U').trim().charAt(0).toUpperCase();
  const profileDetailsSummary = [telefone ? 'WhatsApp' : null, pix ? 'Pix' : null]
    .filter(Boolean)
    .join(' e ');

  return (
    <div className="space-y-4 pb-20">
      <TopBar
        title="Perfil"
        subtitle="Sua conta, Pix e preferências"
        onOpenNotifications={onOpenNotifications}
        showProfileButton={false}
        rightContent={
          <button
            type="button"
            onClick={() => setIsSettingsOpen(true)}
            className="relative w-10 h-10 rounded-full bg-[var(--bg-surface)] border border-[var(--border-color)] hover:border-[var(--primary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center shadow-sm transition-colors active:scale-95 shrink-0"
            title="Configurações"
            aria-label="Abrir configurações"
          >
            <Settings size={18} strokeWidth={2} />
            {updateInfo?.isNewer && (
              <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#F59E0B] border-2 border-[var(--bg-app)]" />
            )}
          </button>
        }
      />

      {/* Feedback discreto de status (Heurística #1) */}
      {statusFeedback && (
        <div
          role="status"
          className="rounded-2xl bg-[var(--emerald-bg)] border border-[var(--emerald-border)] text-[var(--emerald-text)] px-4 py-2.5 text-xs font-semibold flex items-center gap-2 animate-fade-in"
        >
          <CheckCircle2 size={15} strokeWidth={2.2} className="shrink-0" />
          <span>{statusFeedback}</span>
        </div>
      )}

      {/* 1. Cartão de Identidade (limpo e com código de amigo discreto) */}
      <section className="ds-card p-5 flex flex-col items-center text-center">
        <div className="relative">
          <button
            type="button"
            onClick={() => setIsAvatarModalOpen(true)}
            aria-label="Alterar foto de perfil"
            className="w-22 h-22 rounded-full overflow-hidden bg-[var(--bg-subtle)] border-2 border-[var(--primary)]/25 hover:border-[var(--primary)] shadow-sm flex items-center justify-center relative transition-colors"
          >
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt={nome || 'Foto de Perfil'}
                className="w-full h-full object-cover"
              />
            ) : (
              <span className="w-full h-full bg-[var(--primary-light)] flex items-center justify-center text-[var(--primary)] text-3xl font-display font-bold select-none">
                {userInitial}
              </span>
            )}

            {isSavingPhoto && (
              <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                <LoaderCircle size={22} strokeWidth={2} className="animate-spin text-white" />
              </div>
            )}
          </button>

          <button
            type="button"
            onClick={() => setIsAvatarModalOpen(true)}
            title="Alterar foto"
            aria-label="Alterar foto"
            className="absolute -bottom-0.5 -right-0.5 w-8 h-8 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white shadow-sm flex items-center justify-center border-2 border-[var(--bg-surface)] transition-transform active:scale-90"
          >
            <Pencil size={13} strokeWidth={2.2} />
          </button>
        </div>

        <h2 className="text-lg sm:text-xl font-display font-bold text-[var(--text-primary)] mt-3 break-words max-w-full">
          {nome || 'Seu Perfil'}
        </h2>
        {(email || telefone) && (
          <p className="text-xs text-[var(--text-secondary)] mt-0.5 break-all">
            {email || telefone}
          </p>
        )}

        {/* Código de amigo discreto em pill compacta */}
        {friendCode && (
          <div className="mt-3 inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleCopyFriendCode}
              title="Toque para copiar seu código de amigo"
              className={`h-8 px-3 rounded-full border text-xs inline-flex items-center gap-1.5 transition-colors active:scale-95 ${
                copiedCode
                  ? 'bg-[var(--emerald-bg)] border-[var(--emerald-border)] text-[var(--emerald-text)]'
                  : 'bg-[var(--bg-subtle)] border-[var(--border-color)] hover:border-[var(--primary)]/50 text-[var(--text-secondary)]'
              }`}
            >
              {copiedCode ? (
                <>
                  <Check size={12} strokeWidth={2.6} />
                  <span className="font-semibold">Código copiado</span>
                </>
              ) : (
                <>
                  <Hash size={12} strokeWidth={2.2} className="text-[var(--primary)]" />
                  <span className="font-mono font-semibold tracking-wider text-[var(--text-primary)]">
                    {friendCode}
                  </span>
                  <Copy size={12} strokeWidth={2} className="opacity-70 ml-0.5" />
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleShareFriendCode}
              aria-label="Compartilhar código de amigo"
              title="Compartilhar código"
              className="w-8 h-8 rounded-full bg-[var(--bg-subtle)] border border-[var(--border-color)] hover:border-[var(--primary)]/50 text-[var(--text-secondary)] hover:text-[var(--primary)] flex items-center justify-center transition-colors active:scale-95"
            >
              <Share2 size={13} strokeWidth={2} />
            </button>
          </div>
        )}

        <div className="w-full mt-4 pt-4 border-t border-[var(--border-color)]">
          <button
            type="button"
            onClick={() => openEditProfile(null)}
            className="w-full h-10 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)] hover:border-[var(--primary)]/50 text-[var(--text-primary)] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors active:scale-[0.99]"
          >
            <Pencil size={14} strokeWidth={2} className="text-[var(--primary)]" />
            <span>Editar perfil</span>
          </button>
        </div>
      </section>

      {/* 2. Recebimento via Pix */}
      <section className="space-y-2">
        <h3 className="px-1 text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
          Recebimento via Pix
        </h3>
        <div className="ds-card p-4 space-y-3">
          {pix ? (
            <>
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className="w-10 h-10 rounded-xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center shrink-0">
                    <QrCode size={18} strokeWidth={2} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <span className="text-[11px] font-semibold text-[var(--text-secondary)] block">
                      Chave Pix principal
                    </span>
                    <span className="text-sm font-semibold text-[var(--text-primary)] truncate block">
                      {pix}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleCopyPix}
                  aria-label="Copiar chave Pix"
                  title="Copiar chave Pix"
                  className={`h-9 px-2.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1 transition-colors shrink-0 ${
                    copiedPix
                      ? 'bg-[var(--emerald-bg)] border-[var(--emerald-border)] text-[var(--emerald-text)]'
                      : 'bg-[var(--bg-subtle)] border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {copiedPix ? <Check size={13} strokeWidth={2.5} /> : <Copy size={13} strokeWidth={2} />}
                  <span>{copiedPix ? 'Copiada' : 'Copiar'}</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setIsPixPreviewOpen(true)}
                className="w-full h-11 rounded-xl bg-[var(--primary-light)] text-[var(--primary)] hover:opacity-90 font-semibold text-xs sm:text-sm inline-flex items-center justify-center gap-2 transition-opacity active:scale-[0.99]"
              >
                <QrCode size={16} strokeWidth={2} />
                <span>Ver meu QR Code Pix</span>
              </button>
            </>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="w-10 h-10 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)] text-[var(--text-secondary)] flex items-center justify-center shrink-0">
                  <QrCode size={18} strokeWidth={2} />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[var(--text-primary)]">
                    Nenhuma chave Pix cadastrada
                  </p>
                  <p className="text-xs text-[var(--text-secondary)] leading-snug mt-0.5">
                    Adicione sua chave para gerar QR Codes e receber rachas mais rápido.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => openEditProfile('pix')}
                className="h-9 px-3 rounded-xl bg-[var(--primary)] text-white text-xs font-semibold inline-flex items-center gap-1 shrink-0 whitespace-nowrap active:scale-95"
              >
                <Plus size={14} strokeWidth={2.4} />
                <span>Adicionar</span>
              </button>
            </div>
          )}
        </div>
      </section>

      {/* 3. Conta e Preferências (menu agrupado com hierarquia clara) */}
      <section className="space-y-2">
        <h3 className="px-1 text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
          Conta e preferências
        </h3>
        <div className="ds-card p-0 overflow-hidden divide-y divide-[var(--border-color)]">
          <button
            type="button"
            onClick={() => openEditProfile(null)}
            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-subtle)]/60 transition-colors"
          >
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="w-10 h-10 rounded-xl bg-[var(--bg-subtle)] text-[var(--primary)] flex items-center justify-center shrink-0">
                <User size={18} strokeWidth={2} />
              </div>
              <div className="min-w-0">
                <span className="text-sm font-semibold text-[var(--text-primary)] block">
                  Dados pessoais e Pix
                </span>
                <span className="text-xs text-[var(--text-secondary)] block mt-0.5">
                  {profileDetailsSummary
                    ? `Nome, ${profileDetailsSummary} configurados`
                    : 'Nome, WhatsApp e chave Pix'}
                </span>
              </div>
            </div>
            <ChevronRight size={18} className="text-[var(--text-secondary)] shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => setIsPasswordScreenOpen(true)}
            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-subtle)]/60 transition-colors"
          >
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="w-10 h-10 rounded-xl bg-[var(--bg-subtle)] text-[var(--primary)] flex items-center justify-center shrink-0">
                <KeyRound size={18} strokeWidth={2} />
              </div>
              <div className="min-w-0">
                <span className="text-sm font-semibold text-[var(--text-primary)] block">
                  Alterar senha
                </span>
                <span className="text-xs text-[var(--text-secondary)] block mt-0.5">
                  Segurança e acesso da sua conta
                </span>
              </div>
            </div>
            <ChevronRight size={18} className="text-[var(--text-secondary)] shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => setIsSettingsOpen(true)}
            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-subtle)]/60 transition-colors"
          >
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="w-10 h-10 rounded-xl bg-[var(--bg-subtle)] text-[var(--primary)] flex items-center justify-center shrink-0">
                <Settings size={18} strokeWidth={2} />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm font-semibold text-[var(--text-primary)]">
                    Configurações do aplicativo
                  </span>
                  {updateInfo?.isNewer && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[var(--amber-bg)] text-[var(--amber-text)] border border-[var(--amber-border)] shrink-0">
                      Atualização
                    </span>
                  )}
                </div>
                <span className="text-xs text-[var(--text-secondary)] mt-0.5 flex items-center gap-1.5">
                  <Palette size={12} className="text-[var(--primary)] shrink-0" />
                  <span>
                    Tema {currentPreset.name} ·{' '}
                    {autoAcceptExpenses ? 'Aceitar rachas auto' : 'Revisar rachas'}
                  </span>
                </span>
              </div>
            </div>
            <ChevronRight size={18} className="text-[var(--text-secondary)] shrink-0" />
          </button>
        </div>
      </section>

      {/* 4. Sessão — Sair da conta com confirmação inline (Heurística #5) */}
      <section className="pt-1">
        {!isConfirmingLogout ? (
          <button
            type="button"
            onClick={() => setIsConfirmingLogout(true)}
            className="w-full h-12 rounded-2xl border border-[var(--rose-border)] bg-[var(--rose-bg)] text-[var(--rose-text)] hover:opacity-90 font-semibold inline-flex items-center justify-center gap-2 transition-opacity active:scale-[0.99] text-sm"
          >
            <LogOut size={17} strokeWidth={2} />
            <span>Sair da conta</span>
          </button>
        ) : (
          <div className="rounded-2xl border border-[var(--rose-border)] bg-[var(--rose-bg)] p-4 space-y-3 animate-fade-in">
            <div className="space-y-0.5">
              <p className="text-sm font-bold text-[var(--rose-text)]">
                Deseja sair da sua conta?
              </p>
              <p className="text-xs text-[var(--text-secondary)]">
                {syncStatus.state === 'offline' || syncStatus.pendingCount > 0
                  ? 'Atenção: há registros locais ainda não sincronizados com o servidor. Sair agora apagará esses dados deste aparelho.'
                  : 'Você poderá entrar novamente quando quiser com seu e-mail e senha.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isLoggingOut}
                onClick={() => setIsConfirmingLogout(false)}
                className="flex-1 h-10 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isLoggingOut}
                onClick={handleConfirmLogout}
                className="flex-1 h-10 rounded-xl bg-[#F43F5E] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                {isLoggingOut ? (
                  <LoaderCircle size={15} className="animate-spin" />
                ) : (
                  <LogOut size={14} strokeWidth={2.2} />
                )}
                <span>Confirmar saída</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Tela dedicada: Editar Perfil */}
      <EditProfileScreen
        isOpen={isEditProfileOpen}
        onClose={() => setIsEditProfileOpen(false)}
        initialName={nome}
        initialPhone={telefone}
        initialEmail={email}
        initialPix={pix}
        initialAvatarUrl={avatarUrl}
        focusField={editFocusField}
        onAvatarUpdated={(nextUrl) => {
          setAvatarUrl(nextUrl);
          onProfileChange?.();
        }}
        onSaved={(updated) => {
          setNome(updated.name);
          setTelefone(updated.phone);
          setPix(updated.pix);
          onProfileChange?.();
          flashFeedback('Perfil atualizado com sucesso.');
        }}
      />

      {/* Tela dedicada: Configurações */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        syncStatus={syncStatus}
        updateInfo={updateInfo}
        onOpenUpdateModal={onOpenUpdateModal}
        onUpdateDetected={onUpdateDetected}
        onOpenPasswordScreen={() => setIsPasswordScreenOpen(true)}
        onSettingsChanged={() => {
          carregarPerfil();
          onProfileChange?.();
        }}
      />

      <PixModal
        isOpen={isPixPreviewOpen}
        onClose={() => setIsPixPreviewOpen(false)}
        pixKey={pix}
        recipientName={nome || 'Usuário'}
        amount={testPixAmount}
        allowEditAmount={true}
        onAmountChange={setTestPixAmount}
        description="Teste Pix RachApp"
      />

      <ChangePasswordScreen
        isOpen={isPasswordScreenOpen}
        onClose={() => setIsPasswordScreenOpen(false)}
        userIdentifier={email || telefone}
      />

      <AvatarEditModal
        isOpen={isAvatarModalOpen}
        onClose={() => setIsAvatarModalOpen(false)}
        currentAvatarUrl={avatarUrl}
        title="Foto de Perfil"
        maskShape="circle"
        onSave={handleSaveAvatar}
        onDelete={avatarUrl ? handleDeleteAvatar : undefined}
      />
    </div>
  );
});
