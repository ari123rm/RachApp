// src/components/SettingsModal.tsx
import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronLeft,
  Sparkles,
  Download,
  Lock,
  CloudCheck,
  RefreshCw,
  ChevronRight,
  Check,
  Palette,
  Sun,
  Moon,
  CheckCircle2,
  Clock,
  Info,
  AlertCircle,
  LoaderCircle,
  Server,
  WifiOff,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { dbService, getApiBaseUrl, setCustomApiUrl } from '../services/database';
import { formatPhoneBR, isValidPhoneBR } from '../utils/phoneFormatter';
import { useModalBackHandler } from '../utils/modalBackHandler';
import { SCALAR_THEMES, useTheme } from '../utils/theme';
import { ThemeSelectorModal } from './ThemeSelectorModal';
import type { SyncStatus } from '../types';
import {
  getCurrentAppVersion,
  checkAppUpdate,
  triggerApkDownload,
  downloadAndStageOtaUpdate,
  applyOtaUpdateNow,
  type AppReleaseInfo,
} from '../services/updateService';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  syncStatus: SyncStatus;
  updateInfo?: AppReleaseInfo | null;
  onOpenUpdateModal?: () => void;
  onUpdateDetected?: (info: AppReleaseInfo) => void;
  onOpenPasswordScreen: () => void;
  onSettingsChanged?: () => void;
}

function formatLastSynced(iso?: string | null): string {
  if (!iso) return 'Backup automático ativo';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Backup automático ativo';

  const now = new Date();
  const sameDay =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();

  const timeStr = date.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });

  if (sameDay) {
    return `Última sincronização hoje às ${timeStr}`;
  }
  const dateStr = date.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
  });
  return `Última sincronização em ${dateStr} às ${timeStr}`;
}

export function SettingsModal({
  isOpen,
  onClose,
  syncStatus,
  updateInfo,
  onOpenUpdateModal,
  onUpdateDetected,
  onOpenPasswordScreen,
  onSettingsChanged,
}: SettingsModalProps) {
  const { preset: currentPreset } = useTheme();
  const [isThemeModalOpen, setIsThemeModalOpen] = useState(false);
  const [currentVersion, setCurrentVersion] = useState('');
  const [manualUpdateInfo, setManualUpdateInfo] = useState<AppReleaseInfo | null>(
    updateInfo || null
  );
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [isDownloadingApk, setIsDownloadingApk] = useState(false);
  const [downloadStatus, setDownloadStatus] = useState<{
    type: 'info' | 'error';
    text: string;
  } | null>(null);
  const [checkFeedback, setCheckFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [isManualSyncing, setIsManualSyncing] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [isOfflineAccount, setIsOfflineAccount] = useState(false);
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [serverUrlInput, setServerUrlInput] = useState(getApiBaseUrl());
  const [showConnectForm, setShowConnectForm] = useState(false);
  const [connectMode, setConnectMode] = useState<'register' | 'login'>('register');
  const [connectName, setConnectName] = useState('');
  const [connectPhone, setConnectPhone] = useState('');
  const [connectEmail, setConnectEmail] = useState('');
  const [connectPassword, setConnectPassword] = useState('');
  const [connectPix, setConnectPix] = useState('');
  const [isConnectingAccount, setIsConnectingAccount] = useState(false);
  const [autoAcceptExpenses, setAutoAcceptExpenses] = useState(false);
  const [isSavingAutoAccept, setIsSavingAutoAccept] = useState(false);
  const [autoAcceptFeedback, setAutoAcceptFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useModalBackHandler(isOpen && !isThemeModalOpen, onClose);

  useEffect(() => {
    if (updateInfo) {
      setManualUpdateInfo(updateInfo);
    }
  }, [updateInfo]);

  useEffect(() => {
    if (isOpen) {
      setAutoAcceptFeedback(null);
      setSyncFeedback(null);
      setServerUrlInput(getApiBaseUrl());
      getCurrentAppVersion()
        .then((v) => setCurrentVersion(v))
        .catch(() => {});
      dbService.auth
        .isOfflineSession()
        .then((offline) => {
          setIsOfflineAccount(offline);
          if (offline) {
            const pending = dbService.auth.getPendingOfflineAuth();
            if (pending) {
              setConnectName(pending.name || '');
              setConnectPhone(pending.phone ? formatPhoneBR(pending.phone) : '');
              setConnectEmail(pending.email || '');
              setConnectPix(pending.pix_key || '');
              if (pending.mode === 'login') setConnectMode('login');
            }
          }
        })
        .catch(() => {});
      dbService.settings
        .get()
        .then((u) => {
          setAutoAcceptExpenses(Boolean(u.auto_accept_expenses));
          if (!connectName && u.name && u.name !== 'Você' && u.name !== 'Usuário') {
            setConnectName(u.name);
          }
          if (!connectPhone && u.phone) setConnectPhone(formatPhoneBR(u.phone));
          if (!connectEmail && u.email) setConnectEmail(u.email);
          if (!connectPix && u.pix_key) setConnectPix(u.pix_key);
        })
        .catch(() => {});
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const activeUpdate = manualUpdateInfo?.isNewer
    ? manualUpdateInfo
    : updateInfo?.isNewer
    ? updateInfo
    : null;

  const isSyncBusy = isManualSyncing || syncStatus.state === 'syncing';

  const handleToggleAutoAccept = async (nextVal: boolean) => {
    if (isSavingAutoAccept || nextVal === autoAcceptExpenses) return;
    setAutoAcceptExpenses(nextVal);
    setAutoAcceptFeedback(null);
    setIsSavingAutoAccept(true);
    try {
      await dbService.settings.updateProfile({ auto_accept_expenses: nextVal });
      onSettingsChanged?.();
      setAutoAcceptFeedback({
        type: 'success',
        text: 'Preferência salva com sucesso.',
      });
      setTimeout(() => {
        setAutoAcceptFeedback((prev) => (prev?.type === 'success' ? null : prev));
      }, 2400);
    } catch {
      setAutoAcceptExpenses(!nextVal);
      setAutoAcceptFeedback({
        type: 'error',
        text: 'Não foi possível salvar esta alteração. Tente novamente.',
      });
    } finally {
      setIsSavingAutoAccept(false);
    }
  };

  const handleManualSync = async () => {
    if (isSyncBusy) return;
    setIsManualSyncing(true);
    setSyncFeedback(null);
    try {
      const ok = await dbService.sync.now();
      const stillOffline = await dbService.auth.isOfflineSession();
      setIsOfflineAccount(stillOffline);
      if (ok) {
        onSettingsChanged?.();
        setShowConnectForm(false);
        setSyncFeedback({
          type: 'success',
          text: 'Seus dados estão sincronizados com a nuvem.',
        });
        setTimeout(() => {
          setSyncFeedback((prev) => (prev?.type === 'success' ? null : prev));
        }, 2800);
      } else if (stillOffline) {
        const pending = dbService.auth.getPendingOfflineAuth();
        if (!pending || pending.mode === 'guest') {
          setShowConnectForm(true);
          setSyncFeedback({
            type: 'error',
            text: 'Informe os dados da sua conta abaixo para enviar seus registros ao servidor.',
          });
        } else {
          setSyncFeedback({
            type: 'error',
            text: `Servidor indisponível (${getApiBaseUrl()}). Seus dados locais continuam salvos.`,
          });
        }
      } else {
        setSyncFeedback({
          type: 'error',
          text: 'Não foi possível sincronizar agora. Verifique a conexão com o servidor.',
        });
      }
    } catch {
      setSyncFeedback({
        type: 'error',
        text: 'Falha ao sincronizar agora. Verifique sua conexão.',
      });
    } finally {
      setTimeout(() => setIsManualSyncing(false), 450);
    }
  };

  const handleConnectOfflineAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isConnectingAccount) return;
    setSyncFeedback(null);

    const cleanEmail = connectEmail.trim().toLowerCase();
    const cleanName = connectName.trim();
    if (connectMode === 'register') {
      if (!cleanName) {
        setSyncFeedback({ type: 'error', text: 'Informe seu nome.' });
        return;
      }
      if (!isValidPhoneBR(connectPhone)) {
        setSyncFeedback({ type: 'error', text: 'Informe um WhatsApp válido com DDD.' });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        setSyncFeedback({ type: 'error', text: 'Informe um e-mail válido.' });
        return;
      }
    } else if (!cleanEmail) {
      setSyncFeedback({ type: 'error', text: 'Informe seu e-mail ou WhatsApp.' });
      return;
    }

    if (!connectPassword || connectPassword.length < 4) {
      setSyncFeedback({ type: 'error', text: 'A senha deve ter pelo menos 4 caracteres.' });
      return;
    }

    setIsConnectingAccount(true);
    try {
      const res = await dbService.auth.connectOfflineAccount({
        mode: connectMode,
        name: cleanName,
        email: cleanEmail,
        phone: formatPhoneBR(connectPhone),
        password: connectPassword,
        pix_key: connectPix.trim(),
      });
      setIsOfflineAccount(false);
      setShowConnectForm(false);
      onSettingsChanged?.();
      setSyncFeedback({
        type: 'success',
        text: res.synced
          ? 'Conta conectada e todos os registros locais foram sincronizados!'
          : 'Conta conectada! A sincronização continuará em segundo plano.',
      });
    } catch (err: any) {
      const msg =
        err?.response?.data?.error ||
        (!err?.response
          ? `Servidor indisponível (${getApiBaseUrl()}). Seus dados continuam salvos localmente.`
          : err?.message || 'Não foi possível conectar sua conta.');
      setSyncFeedback({ type: 'error', text: msg });
    } finally {
      setIsConnectingAccount(false);
    }
  };

  const handleCheckUpdate = async () => {
    setIsCheckingUpdate(true);
    setCheckFeedback(null);
    try {
      const info = await checkAppUpdate(true);
      setManualUpdateInfo(info);
      if (info?.isNewer) {
        onUpdateDetected?.(info);
      } else {
        setCheckFeedback({
          type: 'success',
          text: 'Você já está na versão mais recente do RachApp.',
        });
      }
    } catch {
      setCheckFeedback({
        type: 'error',
        text: 'Não foi possível verificar atualizações. Verifique sua internet.',
      });
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  const handleStartUpdate = async () => {
    if (!activeUpdate) return;

    setIsDownloadingApk(true);
    setDownloadStatus(null);
    try {
      if (Capacitor.isNativePlatform() && activeUpdate.otaZipUrl) {
        setDownloadStatus({
          type: 'info',
          text: 'Baixando atualização em segundo plano...',
        });
        const staged = await downloadAndStageOtaUpdate(activeUpdate, (pct) => {
          setDownloadStatus({
            type: 'info',
            text: `Baixando atualização (${pct}%)...`,
          });
        });
        if (staged) {
          setDownloadStatus({
            type: 'info',
            text: 'Atualização pronta. O aplicativo será recarregado em 3 segundos.',
          });
          setTimeout(() => {
            applyOtaUpdateNow(staged);
          }, 3000);
          return;
        }
        setDownloadStatus({
          type: 'error',
          text: 'Não foi possível concluir o download direto. Toque em "Ver detalhes" para baixar o instalador.',
        });
        return;
      }

      if (activeUpdate.apkDownloadUrl) {
        await triggerApkDownload(activeUpdate.apkDownloadUrl);
        setDownloadStatus({
          type: 'info',
          text: 'Download iniciado. Acompanhe pela barra de notificações do aparelho.',
        });
      }
    } catch {
      setDownloadStatus({
        type: 'error',
        text: 'Não foi possível iniciar a atualização automaticamente.',
      });
    } finally {
      setTimeout(() => setIsDownloadingApk(false), 2000);
    }
  };

  return createPortal(
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-screen-title"
        className="fixed inset-0 z-[75] bg-[var(--bg-app)] text-[var(--text-primary)] flex flex-col overflow-hidden animate-fade-in"
      >
        {/* Cabeçalho Fixo Limpo (sem blur pesado e sem textos cortados) */}
        <header className="bg-[var(--bg-surface)] border-b border-[var(--border-color)] px-4 sm:px-6 pt-[calc(env(safe-area-inset-top,0px)+0.75rem)] pb-3 shrink-0">
          <div className="max-w-lg md:max-w-xl lg:max-w-2xl mx-auto flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={onClose}
                aria-label="Voltar para o Perfil"
                className="w-10 h-10 rounded-full bg-[var(--bg-subtle)] border border-[var(--border-color)] text-[var(--text-primary)] hover:border-[var(--primary)] flex items-center justify-center transition-colors active:scale-95 shrink-0"
              >
                <ChevronLeft size={20} strokeWidth={2.2} />
              </button>
              <div className="min-w-0">
                <h1
                  id="settings-screen-title"
                  className="text-lg sm:text-xl font-display font-bold text-[var(--text-primary)] leading-tight"
                >
                  Configurações
                </h1>
              </div>
            </div>

            {currentVersion && (
              <span className="text-xs font-semibold text-[var(--text-secondary)] bg-[var(--bg-subtle)] border border-[var(--border-color)] px-2.5 py-1 rounded-full shrink-0 tabular-nums">
                v{currentVersion}
              </span>
            )}
          </div>
        </header>

        {/* Conteúdo Rolável Organizado em Seções Semânticas */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 pb-[calc(2.5rem+env(safe-area-inset-bottom,0px))] max-w-lg md:max-w-xl lg:max-w-2xl w-full mx-auto space-y-6 scrollbar-hide">
          {/* ==============================================================
              GRUPO 1: PREFERÊNCIAS
             ============================================================== */}
          <div className="space-y-2.5">
            <h2 className="px-1 text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              Preferências
            </h2>

            {/* Card 1A: Aparência e Tema */}
            <section className="ds-card p-0 overflow-hidden">
              <button
                type="button"
                onClick={() => setIsThemeModalOpen(true)}
                className="w-full p-4 sm:p-5 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-subtle)]/60 transition-colors active:bg-[var(--bg-subtle)]"
              >
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <div className="w-10 h-10 rounded-xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center shrink-0">
                    <Palette size={19} strokeWidth={2} />
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-sm sm:text-base font-display font-semibold text-[var(--text-primary)] leading-snug">
                      Aparência e tema
                    </p>
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)]">
                        {currentPreset.isDark ? <Moon size={11} /> : <Sun size={11} />}
                        <span>{currentPreset.name}</span>
                      </span>
                      <span aria-hidden="true">•</span>
                      <span>{SCALAR_THEMES.length} temas disponíveis</span>
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="flex items-center -space-x-1.5" aria-hidden="true">
                    <span
                      className="w-5 h-5 rounded-full border-2 border-[var(--bg-surface)]"
                      style={{ backgroundColor: currentPreset.preview.bg }}
                    />
                    <span
                      className="w-5 h-5 rounded-full border-2 border-[var(--bg-surface)]"
                      style={{ backgroundColor: currentPreset.preview.surface }}
                    />
                    <span
                      className="w-5 h-5 rounded-full border-2 border-[var(--bg-surface)]"
                      style={{ backgroundColor: currentPreset.preview.accent }}
                    />
                  </div>
                  <ChevronRight
                    size={18}
                    strokeWidth={2}
                    className="text-[var(--text-secondary)] shrink-0"
                  />
                </div>
              </button>
            </section>

            {/* Card 1B: Convites de Racha de Amigos */}
            <section className="ds-card p-4 sm:p-5 space-y-4">
              <div className="flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center shrink-0 mt-0.5">
                  {isSavingAutoAccept ? (
                    <LoaderCircle size={19} strokeWidth={2} className="animate-spin" />
                  ) : autoAcceptExpenses ? (
                    <CheckCircle2 size={19} strokeWidth={2} />
                  ) : (
                    <Clock size={19} strokeWidth={2} />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm sm:text-base font-display font-semibold text-[var(--text-primary)] leading-snug">
                      Convites de racha
                    </h3>
                    <span
                      className={`text-[11px] px-2.5 py-0.5 rounded-full font-semibold border whitespace-nowrap ${
                        autoAcceptExpenses
                          ? 'bg-[var(--emerald-bg)] text-[var(--emerald-text)] border-[var(--emerald-border)]'
                          : 'bg-[var(--amber-bg)] text-[var(--amber-text)] border-[var(--amber-border)]'
                      }`}
                    >
                      {autoAcceptExpenses ? 'Aceite automático' : 'Revisão manual'}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed mt-1">
                    Escolha o comportamento padrão quando um amigo adicionar você em um novo racha.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5" role="radiogroup" aria-label="Modo de aceite de rachas">
                <button
                  type="button"
                  role="radio"
                  aria-checked={!autoAcceptExpenses}
                  disabled={isSavingAutoAccept}
                  onClick={() => handleToggleAutoAccept(false)}
                  className={`p-3.5 rounded-xl border text-left transition-colors flex items-start gap-3 active:scale-[0.99] disabled:opacity-60 ${
                    !autoAcceptExpenses
                      ? 'bg-[var(--primary-light)] border-[var(--primary)]'
                      : 'bg-[var(--bg-subtle)] border-[var(--border-color)] hover:border-[var(--primary)]/40'
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                      !autoAcceptExpenses
                        ? 'bg-[var(--primary)] text-white'
                        : 'border-2 border-[var(--border-color)] bg-[var(--bg-surface)]'
                    }`}
                  >
                    {!autoAcceptExpenses && <Check size={12} strokeWidth={2.8} />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs sm:text-sm font-display font-bold text-[var(--text-primary)] leading-snug">
                      Revisar antes
                    </p>
                    <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                      O racha fica pendente até você aceitar ou recusar.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={autoAcceptExpenses}
                  disabled={isSavingAutoAccept}
                  onClick={() => handleToggleAutoAccept(true)}
                  className={`p-3.5 rounded-xl border text-left transition-colors flex items-start gap-3 active:scale-[0.99] disabled:opacity-60 ${
                    autoAcceptExpenses
                      ? 'bg-[var(--primary-light)] border-[var(--primary)]'
                      : 'bg-[var(--bg-subtle)] border-[var(--border-color)] hover:border-[var(--primary)]/40'
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                      autoAcceptExpenses
                        ? 'bg-[var(--primary)] text-white'
                        : 'border-2 border-[var(--border-color)] bg-[var(--bg-surface)]'
                    }`}
                  >
                    {autoAcceptExpenses && <Check size={12} strokeWidth={2.8} />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs sm:text-sm font-display font-bold text-[var(--text-primary)] leading-snug">
                      Aceitar automaticamente
                    </p>
                    <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                      Confirma automaticamente quando um amigo incluir você.
                    </p>
                  </div>
                </button>
              </div>

              {autoAcceptFeedback && (
                <div
                  role="status"
                  className={`text-xs px-3 py-2.5 rounded-xl border flex items-center gap-2 animate-fade-in ${
                    autoAcceptFeedback.type === 'success'
                      ? 'bg-[var(--emerald-bg)] text-[var(--emerald-text)] border-[var(--emerald-border)]'
                      : 'bg-[var(--rose-bg)] text-[var(--rose-text)] border-[var(--rose-border)]'
                  }`}
                >
                  {autoAcceptFeedback.type === 'success' ? (
                    <CheckCircle2 size={15} strokeWidth={2.2} className="shrink-0" />
                  ) : (
                    <AlertCircle size={15} strokeWidth={2.2} className="shrink-0" />
                  )}
                  <span className="leading-snug">{autoAcceptFeedback.text}</span>
                </div>
              )}

              <div className="flex items-start gap-2.5 bg-[var(--bg-subtle)] px-3.5 py-3 rounded-xl border border-[var(--border-color)]">
                <Info
                  size={15}
                  strokeWidth={2}
                  className="text-[var(--primary)] shrink-0 mt-0.5"
                />
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  Você também pode personalizar essa regra individualmente abrindo o perfil de qualquer amigo na aba Contatos.
                </p>
              </div>
            </section>
          </div>

          {/* ==============================================================
              GRUPO 2: CONTA E SEGURANÇA
             ============================================================== */}
          <div className="space-y-2.5">
            <h2 className="px-1 text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              Conta e segurança
            </h2>

            <section className="ds-card p-0 overflow-hidden">
              <button
                type="button"
                onClick={onOpenPasswordScreen}
                className="w-full p-4 sm:p-5 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-subtle)]/60 transition-colors active:bg-[var(--bg-subtle)]"
              >
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <div className="w-10 h-10 rounded-xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center shrink-0">
                    <Lock size={18} strokeWidth={2} />
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-sm sm:text-base font-display font-semibold text-[var(--text-primary)] leading-snug">
                      Senha de acesso
                    </p>
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                      Altere sua senha atual ou redefina o acesso da conta.
                    </p>
                  </div>
                </div>
                <ChevronRight
                  size={18}
                  strokeWidth={2}
                  className="text-[var(--text-secondary)] shrink-0"
                />
              </button>
            </section>
          </div>

          {/* ==============================================================
              GRUPO 3: DADOS E APLICATIVO
             ============================================================== */}
          <div className="space-y-2.5">
            <h2 className="px-1 text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              Dados e aplicativo
            </h2>

            {/* Card 3A: Sincronização */}
            <section className="ds-card p-4 sm:p-5 space-y-3.5">
              <div className="flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center shrink-0 mt-0.5">
                  {isOfflineAccount ? (
                    <WifiOff size={19} strokeWidth={2} />
                  ) : (
                    <CloudCheck size={19} strokeWidth={2} />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm sm:text-base font-display font-semibold text-[var(--text-primary)] leading-snug">
                      Sincronização na nuvem
                    </h3>
                    <span
                      className={`text-[11px] px-2.5 py-0.5 rounded-full font-semibold border whitespace-nowrap ${
                        isSyncBusy
                          ? 'bg-[var(--primary-light)] text-[var(--primary)] border-[var(--primary)]/20'
                          : !isOfflineAccount && syncStatus.state === 'synced'
                          ? 'bg-[var(--emerald-bg)] text-[var(--emerald-text)] border-[var(--emerald-border)]'
                          : 'bg-[var(--amber-bg)] text-[var(--amber-text)] border-[var(--amber-border)]'
                      }`}
                    >
                      {isSyncBusy
                        ? 'Sincronizando'
                        : isOfflineAccount
                        ? syncStatus.pendingCount > 0
                          ? `Offline · ${syncStatus.pendingCount} ${
                              syncStatus.pendingCount === 1 ? 'pendente' : 'pendentes'
                            }`
                          : 'Modo offline'
                        : syncStatus.state === 'synced'
                        ? 'Atualizado'
                        : `${syncStatus.pendingCount} ${
                            syncStatus.pendingCount === 1 ? 'pendente' : 'pendentes'
                          }`}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed mt-1">
                    {isOfflineAccount
                      ? 'Seus amigos, grupos e rachas estão salvos neste aparelho e serão enviados assim que o servidor voltar.'
                      : formatLastSynced(syncStatus.lastSyncedAt)}
                  </p>
                </div>
              </div>

              {syncFeedback && (
                <div
                  role="status"
                  className={`text-xs px-3 py-2.5 rounded-xl border flex items-center gap-2 animate-fade-in ${
                    syncFeedback.type === 'success'
                      ? 'bg-[var(--emerald-bg)] text-[var(--emerald-text)] border-[var(--emerald-border)]'
                      : 'bg-[var(--rose-bg)] text-[var(--rose-text)] border-[var(--rose-border)]'
                  }`}
                >
                  {syncFeedback.type === 'success' ? (
                    <CheckCircle2 size={15} strokeWidth={2.2} className="shrink-0" />
                  ) : (
                    <AlertCircle size={15} strokeWidth={2.2} className="shrink-0" />
                  )}
                  <span className="leading-snug">{syncFeedback.text}</span>
                </div>
              )}

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={handleManualSync}
                  disabled={isSyncBusy}
                  className="w-full h-11 rounded-xl bg-[var(--bg-subtle)] hover:bg-[var(--bg-muted)]/60 border border-[var(--border-color)] text-[var(--text-primary)] text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors active:scale-[0.99] disabled:opacity-60"
                >
                  <RefreshCw
                    size={15}
                    strokeWidth={2}
                    className={isSyncBusy ? 'animate-spin text-[var(--primary)]' : 'text-[var(--primary)]'}
                  />
                  <span>{isSyncBusy ? 'Sincronizando dados...' : 'Sincronizar agora'}</span>
                </button>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  {isOfflineAccount && (
                    <button
                      type="button"
                      onClick={() => setShowConnectForm((v) => !v)}
                      className="text-xs font-semibold text-[var(--primary)] hover:underline"
                    >
                      {showConnectForm ? 'Ocultar dados da conta' : 'Conectar conta e sincronizar'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowServerConfig((v) => !v)}
                    className="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 ml-auto"
                  >
                    <Server size={12} strokeWidth={2} />
                    <span>{showServerConfig ? 'Fechar servidor' : 'Endereço do servidor'}</span>
                  </button>
                </div>
              </div>

              {showServerConfig && (
                <div className="rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)] p-3 space-y-2 animate-fade-in">
                  <label className="text-xs font-semibold text-[var(--text-secondary)] block">
                    URL da API do servidor
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={serverUrlInput}
                      onChange={(e) => setServerUrlInput(e.target.value)}
                      placeholder="http://SEU_IP_VPS:5000/api"
                      className="flex-1 bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs rounded-lg px-3 py-2 outline-none border border-[var(--border-color)] focus:border-[var(--primary)]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const updated = setCustomApiUrl(serverUrlInput);
                        setServerUrlInput(updated);
                        setShowServerConfig(false);
                        setSyncFeedback({
                          type: 'success',
                          text: `Servidor salvo: ${updated}`,
                        });
                      }}
                      className="bg-[var(--primary)] text-white text-xs font-semibold px-3 py-2 rounded-lg shrink-0"
                    >
                      Salvar
                    </button>
                  </div>
                </div>
              )}

              {isOfflineAccount && showConnectForm && (
                <form
                  onSubmit={handleConnectOfflineAccount}
                  className="rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)] p-3.5 space-y-2.5 animate-fade-in"
                >
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)]">
                    <button
                      type="button"
                      onClick={() => setConnectMode('register')}
                      className={`h-8 rounded-lg text-xs font-semibold transition-colors ${
                        connectMode === 'register'
                          ? 'bg-[var(--primary)] text-white'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      Criar conta
                    </button>
                    <button
                      type="button"
                      onClick={() => setConnectMode('login')}
                      className={`h-8 rounded-lg text-xs font-semibold transition-colors ${
                        connectMode === 'login'
                          ? 'bg-[var(--primary)] text-white'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      Já tenho conta
                    </button>
                  </div>

                  {connectMode === 'register' && (
                    <>
                      <input
                        type="text"
                        placeholder="Seu nome"
                        value={connectName}
                        onChange={(e) => setConnectName(e.target.value)}
                        className="w-full h-10 bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs rounded-lg px-3 outline-none border border-[var(--border-color)] focus:border-[var(--primary)]"
                      />
                      <input
                        type="tel"
                        placeholder="WhatsApp ex: (85) 99999-8888"
                        value={connectPhone}
                        onChange={(e) => setConnectPhone(formatPhoneBR(e.target.value))}
                        className="w-full h-10 bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs rounded-lg px-3 outline-none border border-[var(--border-color)] focus:border-[var(--primary)]"
                      />
                    </>
                  )}

                  <input
                    type={connectMode === 'register' ? 'email' : 'text'}
                    placeholder={connectMode === 'register' ? 'E-mail' : 'E-mail ou WhatsApp'}
                    value={connectEmail}
                    onChange={(e) => setConnectEmail(e.target.value)}
                    className="w-full h-10 bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs rounded-lg px-3 outline-none border border-[var(--border-color)] focus:border-[var(--primary)]"
                  />

                  <input
                    type="password"
                    placeholder="Senha"
                    value={connectPassword}
                    onChange={(e) => setConnectPassword(e.target.value)}
                    className="w-full h-10 bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs rounded-lg px-3 outline-none border border-[var(--border-color)] focus:border-[var(--primary)]"
                  />

                  {connectMode === 'register' && (
                    <input
                      type="text"
                      placeholder="Chave PIX (opcional)"
                      value={connectPix}
                      onChange={(e) => setConnectPix(e.target.value)}
                      className="w-full h-10 bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs rounded-lg px-3 outline-none border border-[var(--border-color)] focus:border-[var(--primary)]"
                    />
                  )}

                  <button
                    type="submit"
                    disabled={isConnectingAccount}
                    className="w-full h-10 rounded-xl bg-[var(--primary)] text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-60"
                  >
                    {isConnectingAccount ? (
                      <LoaderCircle size={15} className="animate-spin" />
                    ) : (
                      <span>Conectar e sincronizar dados locais</span>
                    )}
                  </button>
                </form>
              )}
            </section>

            {/* Card 3B: Versão e Atualizações */}
            <section className="ds-card p-4 sm:p-5 space-y-3.5">
              <div className="flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center shrink-0 mt-0.5">
                  <Sparkles size={19} strokeWidth={2} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm sm:text-base font-display font-semibold text-[var(--text-primary)] leading-snug">
                      Atualizações do aplicativo
                    </h3>
                    <span
                      className={`text-[11px] px-2.5 py-0.5 rounded-full font-semibold border whitespace-nowrap ${
                        activeUpdate
                          ? 'bg-[var(--amber-bg)] text-[var(--amber-text)] border-[var(--amber-border)]'
                          : 'bg-[var(--emerald-bg)] text-[var(--emerald-text)] border-[var(--emerald-border)]'
                      }`}
                    >
                      {activeUpdate ? 'Nova versão' : 'Atualizado'}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed mt-1">
                    {currentVersion
                      ? `Versão ${currentVersion} instalada neste dispositivo.`
                      : 'RachApp instalado neste dispositivo.'}
                  </p>
                </div>
              </div>

              {activeUpdate ? (
                <div className="bg-[var(--bg-subtle)] p-4 rounded-xl border border-[var(--amber-border)] space-y-3">
                  <div className="space-y-1">
                    <p className="text-sm font-display font-bold text-[var(--text-primary)] leading-snug">
                      Versão {activeUpdate.tagName} disponível
                    </p>
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                      {activeUpdate.otaZipUrl && Capacitor.isNativePlatform()
                        ? 'Atualize rapidamente sem precisar reinstalar o aplicativo.'
                        : 'Baixe a nova versão do instalador mantendo todos os seus dados.'}
                    </p>
                  </div>

                  {downloadStatus && (
                    <div
                      role="status"
                      className={`text-xs px-3 py-2.5 rounded-xl border flex items-center gap-2 animate-fade-in ${
                        downloadStatus.type === 'error'
                          ? 'bg-[var(--rose-bg)] text-[var(--rose-text)] border-[var(--rose-border)]'
                          : 'bg-[var(--primary-light)] text-[var(--primary)] border-[var(--primary)]/20'
                      }`}
                    >
                      {downloadStatus.type === 'error' ? (
                        <AlertCircle size={15} strokeWidth={2.2} className="shrink-0" />
                      ) : (
                        <CheckCircle2 size={15} strokeWidth={2.2} className="shrink-0" />
                      )}
                      <span className="leading-snug">{downloadStatus.text}</span>
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={handleStartUpdate}
                      disabled={isDownloadingApk}
                      className="flex-1 h-11 rounded-xl bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-sm transition-colors active:scale-[0.99] disabled:opacity-60"
                    >
                      {isDownloadingApk ? (
                        <>
                          <RefreshCw size={15} strokeWidth={2} className="animate-spin" />
                          <span>Atualizando...</span>
                        </>
                      ) : (
                        <>
                          <Download size={15} strokeWidth={2} />
                          <span>
                            {activeUpdate.otaZipUrl && Capacitor.isNativePlatform()
                              ? 'Atualizar agora'
                              : 'Baixar atualização'}
                          </span>
                        </>
                      )}
                    </button>

                    {onOpenUpdateModal && (
                      <button
                        type="button"
                        onClick={() => onOpenUpdateModal()}
                        className="h-11 px-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)] hover:border-[var(--primary)] text-[var(--text-primary)] font-semibold text-xs sm:text-sm transition-colors shrink-0 flex items-center justify-center active:scale-[0.99]"
                      >
                        Ver detalhes
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {checkFeedback && (
                    <div
                      role="status"
                      className={`text-xs px-3 py-2.5 rounded-xl flex items-center gap-2 border animate-fade-in ${
                        checkFeedback.type === 'success'
                          ? 'bg-[var(--emerald-bg)] text-[var(--emerald-text)] border-[var(--emerald-border)]'
                          : 'bg-[var(--rose-bg)] text-[var(--rose-text)] border-[var(--rose-border)]'
                      }`}
                    >
                      {checkFeedback.type === 'success' ? (
                        <CheckCircle2 size={15} strokeWidth={2.2} className="shrink-0" />
                      ) : (
                        <AlertCircle size={15} strokeWidth={2.2} className="shrink-0" />
                      )}
                      <span className="leading-snug">{checkFeedback.text}</span>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleCheckUpdate}
                    disabled={isCheckingUpdate}
                    className="w-full h-11 rounded-xl bg-[var(--bg-subtle)] hover:bg-[var(--bg-muted)]/60 border border-[var(--border-color)] text-[var(--text-primary)] text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors active:scale-[0.99] disabled:opacity-60"
                  >
                    <RefreshCw
                      size={15}
                      strokeWidth={2}
                      className={
                        isCheckingUpdate
                          ? 'animate-spin text-[var(--primary)]'
                          : 'text-[var(--primary)]'
                      }
                    />
                    <span>
                      {isCheckingUpdate
                        ? 'Verificando atualizações...'
                        : 'Verificar atualizações'}
                    </span>
                  </button>
                </div>
              )}
            </section>
          </div>

          {/* Rodapé Discreto */}
          <p className="text-center text-[11px] text-[var(--text-muted)] pt-1">
            RachApp{currentVersion ? ` • v${currentVersion}` : ''}
          </p>
        </div>
      </div>

      <ThemeSelectorModal
        isOpen={isThemeModalOpen}
        onClose={() => setIsThemeModalOpen(false)}
      />
    </>,
    document.body
  );
}
