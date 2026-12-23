// src/components/AuthScreen.tsx
import { useState } from 'react';
import { dbService, getApiBaseUrl, setCustomApiUrl } from '../services/database';
import {
  LoaderCircle,
  Mail,
  Lock,
  User,
  QrCode,
  Phone,
  CheckCircle,
  AlertCircle,
  ChevronLeft,
  KeyRound,
  Server,
  WifiOff,
} from 'lucide-react';
import { formatPhoneBR, isValidPhoneBR } from '../utils/phoneFormatter';
import appIcon from '../assets/icon.png';

export function AuthScreen({ onLogin }: { onLogin: () => void }) {
  const [step, setStep] = useState<'login' | 'register' | 'verify' | 'reset'>('login');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [simulatedCode, setSimulatedCode] = useState('');
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [serverUrlInput, setServerUrlInput] = useState(getApiBaseUrl());
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
    pix_key: '',
    code: '',
  });

  const handleEnterOfflineMode = async () => {
    if (isLoading) return;
    setErrorMsg('');
    setIsLoading(true);
    try {
      const cleanName = formData.name.trim();
      const cleanEmail = formData.email.trim().toLowerCase();
      const cleanPhone = formData.phone.trim();
      const hasValidRegisterData =
        step === 'register' &&
        Boolean(cleanName) &&
        isValidPhoneBR(cleanPhone) &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) &&
        formData.password.length >= 4;
      const hasValidLoginData =
        step === 'login' && Boolean(cleanEmail) && formData.password.length >= 4;

      await dbService.auth.enterOfflineMode({
        mode: hasValidRegisterData ? 'register' : hasValidLoginData ? 'login' : 'guest',
        name: cleanName || 'Você',
        email: cleanEmail,
        phone: cleanPhone ? formatPhoneBR(cleanPhone) : '',
        password: formData.password,
        pix_key: formData.pix_key.trim(),
      });
      onLogin();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Não foi possível entrar no modo offline.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');
    setIsLoading(true);
    try {
      if (step === 'login') {
        await dbService.auth.login(formData.email.trim(), formData.password);
        onLogin();
      } else if (step === 'register') {
        const cleanName = formData.name.trim();
        const cleanEmail = formData.email.trim().toLowerCase();
        if (!cleanName) {
          setErrorMsg('Informe seu nome.');
          setIsLoading(false);
          return;
        }
        if (!isValidPhoneBR(formData.phone)) {
          setErrorMsg('Informe um número de WhatsApp válido com DDD (ex: (85) 99999-8888).');
          setIsLoading(false);
          return;
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
          setErrorMsg('Informe um endereço de e-mail válido.');
          setIsLoading(false);
          return;
        }
        if (!formData.password || formData.password.length < 4) {
          setErrorMsg('A senha deve ter pelo menos 4 caracteres.');
          setIsLoading(false);
          return;
        }
        const res = await dbService.auth.register({
          name: cleanName,
          email: cleanEmail,
          phone: formatPhoneBR(formData.phone),
          password: formData.password,
          pix_key: formData.pix_key.trim(),
        });
        setFormData((prev) => ({
          ...prev,
          name: cleanName,
          email: cleanEmail,
          code: res.verification_code || prev.code,
        }));
        if (res.verification_code) {
          setSimulatedCode(res.verification_code);
        }
        setStep('verify');
      } else if (step === 'verify') {
        await dbService.auth.verify(formData.email.trim().toLowerCase(), formData.code.trim());
        onLogin();
      } else if (step === 'reset') {
        if (!formData.email.trim()) {
          setErrorMsg('Informe seu e-mail ou WhatsApp cadastrado.');
          setIsLoading(false);
          return;
        }
        if (!formData.password || formData.password.length < 4) {
          setErrorMsg('A nova senha deve ter pelo menos 4 caracteres.');
          setIsLoading(false);
          return;
        }
        if (formData.password !== formData.confirmPassword) {
          setErrorMsg('A confirmação da nova senha não confere.');
          setIsLoading(false);
          return;
        }
        await dbService.auth.resetPassword({
          identifier: formData.email.trim(),
          newPassword: formData.password,
        });
        setSuccessMsg('Senha redefinida com sucesso! Faça login com sua nova senha.');
        setFormData((prev) => ({ ...prev, password: '', confirmPassword: '' }));
        setTimeout(() => {
          setSuccessMsg('');
          setStep('login');
        }, 1200);
      }
    } catch (error: any) {
      const isNetworkFailure =
        !error?.response &&
        (error?.message === 'Network Error' ||
          error?.code === 'ECONNABORTED' ||
          error?.code === 'ERR_NETWORK');
      const msg = isNetworkFailure
        ? 'NETWORK_ERROR'
        : error?.response?.data?.error ||
          error?.message ||
          'Erro na operação. Verifique se o servidor está rodando.';
      if (msg === 'VERIFICATION_REQUIRED') {
        setStep('verify');
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setIsLoading(false);
    }
  };

  // Tela separada de Redefinição de Senha
  if (step === 'reset') {
    return (
      <div className="min-h-screen bg-[var(--bg-app)] flex flex-col px-6 py-8 pt-safe pb-safe animate-slide-up overflow-y-auto">
        <div className="max-w-md w-full mx-auto flex-1 flex flex-col justify-center">
          <button
            type="button"
            onClick={() => {
              setErrorMsg('');
              setSuccessMsg('');
              setStep('login');
            }}
            className="self-start mb-6 flex items-center gap-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-sm font-medium"
          >
            <ChevronLeft size={20} strokeWidth={2} /> Voltar para o Login
          </button>

          <div className="ds-card p-6 sm:p-8">
            <div className="mb-6 text-center">
              <div className="w-16 h-16 bg-[var(--primary-light)] text-[var(--primary)] rounded-full mx-auto mb-4 flex items-center justify-center">
                <KeyRound size={28} strokeWidth={2} />
              </div>
              <h1 className="text-h1 text-[var(--text-primary)]">Redefinir Senha</h1>
              <p className="text-[var(--text-secondary)] mt-1 text-sm">
                Informe seu e-mail ou WhatsApp cadastrado para criar uma nova senha
              </p>
            </div>

            {errorMsg && (
              <div className="mb-4 bg-[var(--rose-bg)] border border-[var(--rose-border)] text-[#F43F5E] rounded-xl p-3.5 flex items-center gap-2.5 text-sm">
                <AlertCircle size={18} strokeWidth={2} className="shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {successMsg && (
              <div className="mb-4 bg-[var(--emerald-bg)] border border-[var(--emerald-border)] text-[#10B981] rounded-xl p-3.5 flex items-center gap-2.5 text-sm">
                <CheckCircle size={18} strokeWidth={2} className="shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="h-12 bg-[var(--bg-subtle)] rounded-xl px-4 flex items-center border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] transition-all">
                <Mail size={18} strokeWidth={2} className="text-[var(--text-secondary)] mr-3 shrink-0" />
                <input
                  type="text"
                  placeholder="Seu E-mail ou WhatsApp (com DDD)"
                  required
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="bg-transparent w-full outline-none text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] text-sm"
                />
              </div>

              <div className="h-12 bg-[var(--bg-subtle)] rounded-xl px-4 flex items-center border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] transition-all">
                <Lock size={18} strokeWidth={2} className="text-[var(--text-secondary)] mr-3 shrink-0" />
                <input
                  type="password"
                  placeholder="Nova Senha"
                  required
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  className="bg-transparent w-full outline-none text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] text-sm"
                />
              </div>

              <div className="h-12 bg-[var(--bg-subtle)] rounded-xl px-4 flex items-center border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] transition-all">
                <Lock size={18} strokeWidth={2} className="text-[var(--text-secondary)] mr-3 shrink-0" />
                <input
                  type="password"
                  placeholder="Confirmar Nova Senha"
                  required
                  value={formData.confirmPassword}
                  onChange={(e) => setFormData({ ...formData, confirmPassword: e.target.value })}
                  className="bg-transparent w-full outline-none text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full ds-btn-primary mt-2"
              >
                {isLoading ? <LoaderCircle className="animate-spin" size={20} strokeWidth={2} /> : 'Salvar Nova Senha'}
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg-app)] flex flex-col justify-center px-6 py-8 pt-safe pb-safe overflow-y-auto">
      <div className="max-w-md w-full mx-auto my-auto">
        <div className="mb-8 text-center">
          <img
            src={appIcon}
            alt="RachApp"
            className="w-20 h-20 rounded-2xl mx-auto mb-4 shadow-md object-cover border border-[var(--border-color)]"
          />
          <h1 className="text-display text-[var(--text-primary)]">RachApp</h1>
          <p className="text-[var(--text-secondary)] mt-2 text-sm">
            {step === 'login' && 'Faça login na sua conta para acessar seus rachas'}
            {step === 'register' && 'Crie sua conta gratuita'}
            {step === 'verify' && 'Verifique seu número de WhatsApp'}
          </p>
        </div>

        <div className="ds-card p-6 sm:p-8">
          {errorMsg && (
            <div className="mb-4 bg-[var(--rose-bg)] border border-[var(--rose-border)] text-[#F43F5E] rounded-xl p-3.5 text-sm space-y-2.5">
              <div className="flex items-center gap-2.5">
                <AlertCircle size={18} strokeWidth={2} className="shrink-0" />
                <span>
                  {errorMsg === 'NETWORK_ERROR'
                    ? `Não foi possível conectar ao servidor (${getApiBaseUrl()}).`
                    : errorMsg}
                </span>
              </div>
              {errorMsg === 'NETWORK_ERROR' && (
                <div className="space-y-2 pt-0.5">
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={handleEnterOfflineMode}
                    className="w-full h-10 rounded-xl bg-[var(--primary)] text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.99] transition-transform disabled:opacity-60"
                  >
                    <WifiOff size={14} strokeWidth={2.2} />
                    <span>Continuar offline (sincronizar depois)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowServerConfig(true)}
                    className="text-xs text-[var(--primary)] underline font-semibold block"
                  >
                    Configurar endereço do servidor
                  </button>
                </div>
              )}
            </div>
          )}

          {showServerConfig && (
            <div className="mb-4 bg-[var(--bg-subtle)] border border-[var(--border-color)] rounded-xl p-3.5 space-y-2.5">
              <label className="text-xs text-[var(--text-secondary)] font-semibold flex items-center gap-1.5">
                <Server size={13} strokeWidth={2} className="text-[var(--primary)]" /> Endereço da API do servidor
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
                    setErrorMsg('');
                  }}
                  className="bg-[var(--primary)] text-white text-xs font-semibold px-3 py-2 rounded-lg"
                >
                  Salvar
                </button>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {step !== 'verify' && (
              <>
                {step === 'register' && (
                  <>
                    <div className="h-12 bg-[var(--bg-subtle)] rounded-xl px-4 flex items-center border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] transition-all">
                      <User size={18} strokeWidth={2} className="text-[var(--text-secondary)] mr-3 shrink-0" />
                      <input
                        type="text"
                        placeholder="Seu Nome"
                        required
                        value={formData.name}
                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                        className="bg-transparent w-full outline-none text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] text-sm"
                      />
                    </div>
                    <div className="h-12 bg-[var(--bg-subtle)] rounded-xl px-4 flex items-center border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] transition-all">
                      <Phone size={18} strokeWidth={2} className="text-[var(--text-secondary)] mr-3 shrink-0" />
                      <input
                        type="tel"
                        placeholder="WhatsApp ex: (85) 99999-8888"
                        required
                        value={formData.phone}
                        onChange={(e) =>
                          setFormData({ ...formData, phone: formatPhoneBR(e.target.value) })
                        }
                        className="bg-transparent w-full outline-none text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] text-sm"
                      />
                    </div>
                  </>
                )}

                <div className="h-12 bg-[var(--bg-subtle)] rounded-xl px-4 flex items-center border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] transition-all">
                  <Mail size={18} strokeWidth={2} className="text-[var(--text-secondary)] mr-3 shrink-0" />
                  <input
                    type={step === 'register' ? 'email' : 'text'}
                    placeholder={step === 'login' ? 'E-mail ou WhatsApp' : 'E-mail'}
                    required
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    className="bg-transparent w-full outline-none text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] text-sm"
                  />
                </div>

                <div>
                  <div className="h-12 bg-[var(--bg-subtle)] rounded-xl px-4 flex items-center border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] transition-all">
                    <Lock size={18} strokeWidth={2} className="text-[var(--text-secondary)] mr-3 shrink-0" />
                    <input
                      type="password"
                      placeholder="Senha"
                      required
                      value={formData.password}
                      onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                      className="bg-transparent w-full outline-none text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] text-sm"
                    />
                  </div>
                  {step === 'login' && (
                    <div className="flex justify-end mt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setErrorMsg('');
                          setStep('reset');
                        }}
                        className="text-xs text-[var(--primary)] hover:underline font-medium"
                      >
                        Esqueceu sua senha?
                      </button>
                    </div>
                  )}
                </div>

                {step === 'register' && (
                  <div className="h-12 bg-[var(--bg-subtle)] rounded-xl px-4 flex items-center border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] transition-all">
                    <QrCode size={18} strokeWidth={2} className="text-[var(--text-secondary)] mr-3 shrink-0" />
                    <input
                      type="text"
                      placeholder="Sua Chave PIX (CPF, E-mail, Celular ou Aleatória)"
                      value={formData.pix_key}
                      onChange={(e) => setFormData({ ...formData, pix_key: e.target.value })}
                      className="bg-transparent w-full outline-none text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] text-sm"
                    />
                  </div>
                )}
              </>
            )}

            {step === 'verify' && (
              <div className="space-y-4">
                {simulatedCode && (
                  <div className="bg-[var(--primary-light)] text-[var(--primary)] rounded-xl p-3 text-xs flex items-center justify-center gap-1.5">
                    <Phone size={14} strokeWidth={2} className="shrink-0" />
                    <strong>Código de Verificação:</strong>{' '}
                    <span className="font-mono font-bold text-sm underline">{simulatedCode}</span>
                  </div>
                )}
                <div className="h-12 bg-[var(--bg-subtle)] rounded-xl px-4 flex items-center border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:bg-[var(--bg-surface)] transition-all">
                  <CheckCircle size={18} strokeWidth={2} className="text-[var(--text-secondary)] mr-3 shrink-0" />
                  <input
                    type="text"
                    placeholder="Código de 6 dígitos"
                    required
                    maxLength={6}
                    value={formData.code}
                    onChange={(e) => setFormData({ ...formData, code: e.target.value })}
                    className="bg-transparent w-full outline-none text-center tracking-[0.5em] text-lg font-display font-bold text-[var(--text-primary)]"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={isLoading}
              className="w-full ds-btn-primary mt-6"
            >
              {isLoading ? (
                <LoaderCircle className="animate-spin" size={20} strokeWidth={2} />
              ) : step === 'login' ? (
                'Entrar'
              ) : step === 'register' ? (
                'Continuar'
              ) : (
                'Verificar e Entrar'
              )}
            </button>

            {step !== 'verify' && (
              <button
                type="button"
                disabled={isLoading}
                onClick={handleEnterOfflineMode}
                className="w-full h-11 rounded-xl border border-dashed border-[var(--border-color)] bg-[var(--bg-subtle)]/70 hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors active:scale-[0.99] disabled:opacity-60"
              >
                <WifiOff size={14} strokeWidth={2} />
                <span>Usar offline por enquanto</span>
              </button>
            )}
          </form>
        </div>

        {step !== 'verify' ? (
          <p className="text-center text-sm text-[var(--text-secondary)] mt-6">
            {step === 'login' ? 'Não tem uma conta?' : 'Já tem uma conta?'}
            <button
              type="button"
              onClick={() => {
                setErrorMsg('');
                setSuccessMsg('');
                setStep(step === 'login' ? 'register' : 'login');
              }}
              className="text-[var(--primary)] font-semibold ml-2 hover:underline"
            >
              {step === 'login' ? 'Criar Conta' : 'Fazer Login'}
            </button>
          </p>
        ) : (
          <p className="text-center text-[var(--text-secondary)] mt-6">
            <button
              type="button"
              onClick={() => {
                setErrorMsg('');
                setSuccessMsg('');
                setSimulatedCode('');
                setStep('login');
              }}
              className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-sm underline"
            >
              Voltar para Login
            </button>
          </p>
        )}
      </div>
    </div>
  );
}