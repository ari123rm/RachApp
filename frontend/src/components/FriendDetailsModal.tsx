// src/components/FriendDetailsModal.tsx
import { createPortal } from 'react-dom';
import { useState, useEffect, useMemo } from 'react';
import {
  ChevronLeft,
  Trash2,
  LoaderCircle,
  DollarSign,
  X,
  Pencil,
  QrCode,
  Phone,
  Upload,
  BadgeCheck,
} from 'lucide-react';
import { dbService } from '../services/database';
import moneyConverter from '../utils/moneyConverter';
import { AddFriendModal } from './AddFriendModal';
import { PixModal } from './PixModal';
import { PayWithReceiptModal, ReceiptViewerModal } from './ReceiptModals';
import { RideCard, formatRideDateHeader } from './RideCard';
import { RideDetailsModal } from './RideDetailsModal';
import { generatePixCopiaECola } from '../utils/pixGenerator';
import { formatPhoneBR, openWhatsApp, phonesMatchBR, stripCountryCode } from '../utils/phoneFormatter';
import { useModalBackHandler } from '../utils/modalBackHandler';
import { getAvatarColor } from '../utils/avatarColor';
import { applyBilateralNetting } from '../utils/netting';
import { getRideStatusForUser } from '../utils/rideStatus';
import type { CorridaNettingInfo } from '../utils/netting';
import type { Corrida, Amigo } from '../types';

function parseCurrency(val: any): number {
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  if (!val) return 0;
  if (typeof val === 'string') {
    const cleaned = val.replace(/[^\d,-]/g, '').replace(',', '.');
    const parsed = parseFloat(cleaned);
    return isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

interface FriendDetailsProps {
  amigo: any;
  isOpen: boolean;
  onClose: () => void;
  onDelete: (id: string) => void;
  update?: () => void;
}

export function FriendDetailsModal({
  amigo,
  isOpen,
  onClose,
  onDelete,
  update,
}: FriendDetailsProps) {
  const [amigoAtual, setAmigoAtual] = useState<any>(amigo);
  const [corridasDoAmigo, setCorridasDoAmigo] = useState<any[]>([]);
  const [todasCorridas, setTodasCorridas] = useState<Corrida[]>([]);
  const [todosAmigos, setTodosAmigos] = useState<Amigo[]>([]);
  const [myAvatarUrl, setMyAvatarUrl] = useState<string | null>(null);
  const [corridaSelecionada, setCorridaSelecionada] = useState<Corrida | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const nettingCache = useMemo(
    () => new Map<string, Map<string, CorridaNettingInfo>>(),
    [todasCorridas, todosAmigos]
  );

  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [isProcessingPayment, setIsProcessingPayment] = useState(false);

  const [payWithReceiptTarget, setPayWithReceiptTarget] = useState<{
    isOpen: boolean;
    mode: 'all' | 'single';
    corridaId?: string;
    participantFriendId?: string;
    amount: number;
    description: string;
  }>({
    isOpen: false,
    mode: 'all',
    amount: 0,
    description: '',
  });

  const [receiptToView, setReceiptToView] = useState<{
    isOpen: boolean;
    url: string | null;
    title: string;
    initialIndex?: number;
  }>({
    isOpen: false,
    url: null,
    title: '',
    initialIndex: 0,
  });

  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isPixModalOpen, setIsPixModalOpen] = useState(false);
  const [myConfig, setMyConfig] = useState<{ nome: string; pix: string; autoAccept: boolean }>({
    nome: 'Você',
    pix: '',
    autoAccept: false,
  });
  const [isUpdatingRule, setIsUpdatingRule] = useState(false);

  const sheetRef = useModalBackHandler(isOpen, onClose);
  const paymentSheetRef = useModalBackHandler(isPaymentModalOpen, () => setIsPaymentModalOpen(false));

  useEffect(() => {
    if (amigo) {
      setAmigoAtual(amigo);
    }
  }, [amigo]);

  const carregarCorridas = async () => {
    const targetAmigo = amigo || amigoAtual;
    if (!targetAmigo?.id) return;
    setIsLoading(true);
    try {
      const [todasCorridasData, config, todosAmigosData, todosGrupos, sessionUser] = await Promise.all([
        dbService.corridas.getAll(),
        dbService.settings.get(),
        dbService.amigos.getAll(),
        dbService.grupos.getAll(),
        dbService.auth.getSessionUser(),
      ]);

      setTodasCorridas(todasCorridasData);
      setTodosAmigos(todosAmigosData);
      setMyAvatarUrl(sessionUser?.avatar_url || null);

      setMyConfig({
        nome: config.nome || config.name || 'Você',
        pix: (config.pix_key || config.pix || '').trim(),
        autoAccept: Boolean(config.auto_accept_expenses),
      });

      const targetPhone = stripCountryCode(targetAmigo.telefone || targetAmigo.phone || '');
      const targetName = (targetAmigo.nome || targetAmigo.name || '').trim().toLowerCase();

      const atualizado =
        todosAmigosData.find((a) => a.id === targetAmigo.id) ||
        todosAmigosData.find((a) => {
          const aPhone = stripCountryCode(a.telefone || a.phone || '');
          if (targetPhone && aPhone && phonesMatchBR(targetPhone, aPhone)) return true;
          const aName = (a.nome || a.name || '').trim().toLowerCase();
          return targetName && aName && targetName === aName;
        }) ||
        targetAmigo;

      setAmigoAtual(atualizado);

      const effectivePhone = stripCountryCode(atualizado.telefone || atualizado.phone || targetPhone);
      const effectiveName = (atualizado.nome || atualizado.name || targetName).trim().toLowerCase();

      const matchingFriendIds = new Set<string>();
      if (atualizado.id) matchingFriendIds.add(atualizado.id);
      if (targetAmigo.id) matchingFriendIds.add(targetAmigo.id);

      todosAmigosData.forEach((a) => {
        const aPhone = stripCountryCode(a.telefone || a.phone || '');
        const aName = (a.nome || a.name || '').trim().toLowerCase();
        if (
          (effectivePhone && phonesMatchBR(aPhone, effectivePhone)) ||
          (effectiveName && aName && aName === effectiveName)
        ) {
          matchingFriendIds.add(a.id);
        }
      });

      const groupMap = new Map<string, string>();
      todosGrupos.forEach((g) => {
        groupMap.set(g.id, g.name);
      });

      const checkIfFriendIsPayer = (c: any) => {
        if (!c.paidByFriendId) return false;
        if (matchingFriendIds.has(c.paidByFriendId)) return true;
        if (effectivePhone && c.payerPhone && phonesMatchBR(c.payerPhone, effectivePhone)) return true;
        if (effectiveName && c.paidByName && c.paidByName.trim().toLowerCase() === effectiveName) return true;
        return false;
      };

      const checkIfFriendIsParticipant = (c: any) => {
        return (c.participantesIds || []).some((pid: string) => {
          if (c.statusParticipantes?.[pid] === 'REJECTED') return false;
          if (matchingFriendIds.has(pid)) return true;
          const f = todosAmigosData.find((a) => a.id === pid);
          if (f) {
            const fPhone = stripCountryCode(f.telefone || f.phone || '');
            const fName = (f.nome || f.name || '').trim().toLowerCase();
            if (effectivePhone && phonesMatchBR(fPhone, effectivePhone)) return true;
            if (effectiveName && fName && fName === effectiveName) return true;
          }
          return false;
        });
      };

      const rachaComPix = todasCorridasData.find(
        (c) => checkIfFriendIsPayer(c) && c.payerPixKey?.trim()
      );
      if (rachaComPix?.payerPixKey?.trim()) {
        atualizado.pix_key = rachaComPix.payerPixKey.trim();
        atualizado.registered_pix_key = rachaComPix.payerPixKey.trim();
        setAmigoAtual({ ...atualizado });
      }

      const nettingMap = applyBilateralNetting(todasCorridasData, atualizado, todosAmigosData);

      const corridasFormatadas = todasCorridasData
        .map((corrida) => {
          if (corrida.selfStatus === 'REJECTED') return null;

          const amigoFoiPagador = checkIfFriendIsPayer(corrida);
          const amigoEhParticipante = checkIfFriendIsParticipant(corrida);

          if (!amigoFoiPagador && !amigoEhParticipante) return null;

          if (corrida.paidByFriendId && !amigoFoiPagador) {
            return null;
          }

          const pid =
            corrida.participantesIds.find(
              (id) => corrida.statusParticipantes?.[id] !== 'REJECTED' && matchingFriendIds.has(id)
            ) ||
            corrida.participantesIds.find((id) => {
              if (corrida.statusParticipantes?.[id] === 'REJECTED') return false;
              const f = todosAmigosData.find((a) => a.id === id);
              if (!f) return false;
              const fPhone = stripCountryCode(f.telefone || f.phone || '');
              const fName = (f.nome || f.name || '').trim().toLowerCase();
              return (
                (effectivePhone && fPhone && phonesMatchBR(fPhone, effectivePhone)) ||
                (effectiveName && fName && fName === effectiveName)
              );
            }) ||
            corrida.participantesIds.find((id) => matchingFriendIds.has(id)) ||
            atualizado.id;

          if (!amigoFoiPagador && corrida.statusParticipantes?.[pid] === 'REJECTED') {
            return null;
          }

          const qtdPessoas = (corrida.participantesIds?.length || 0) + 1;

          const parte =
            corrida.valoresDevidos?.[pid] !== undefined
              ? Number(corrida.valoresDevidos[pid])
              : corrida.valorTotal / qtdPessoas;
          const jaPago = Number(corrida.pagamentos?.[pid] || 0);

          const parteAmigosSoma = Object.values(corrida.valoresDevidos || {}).reduce(
            (acc, v) => acc + Number(v || 0),
            0
          );
          const suaParte =
            corrida.selfAmountOwed !== undefined &&
            corrida.selfAmountOwed !== null &&
            Number(corrida.selfAmountOwed) > 0
              ? Number(corrida.selfAmountOwed)
              : Math.abs(parteAmigosSoma - corrida.valorTotal) <= 0.1 || parteAmigosSoma >= corrida.valorTotal - 0.1
              ? 0
              : corrida.valorTotal / qtdPessoas;
          const seuJaPago = Number(corrida.selfAmountPaid || 0);

          const netting = nettingMap.get(corrida.id);

          const pendente = amigoFoiPagador
            ? 0
            : (netting ? netting.pendenteRestante : Math.max(0, Number((parte - jaPago).toFixed(2))));
          const voceDeve = amigoFoiPagador
            ? (netting ? netting.voceDeveRestante : Math.max(0, Number((suaParte - seuJaPago).toFixed(2))))
            : 0;

          const compensado = netting?.compensado || 0;
          const quitadaPorCompensacao = !!netting?.quitadaPorCompensacao;

          const valorExibicaoParte = amigoFoiPagador ? suaParte : parte;
          const pct =
            corrida.valorTotal > 0
              ? ((valorExibicaoParte / corrida.valorTotal) * 100).toFixed(1)
              : '0';

          const nomeGrupo =
            corrida.groupName || (corrida.groupId ? groupMap.get(corrida.groupId) : undefined);

          const receiptFromFriend =
            corrida.comprovantes?.[pid] ||
            Object.entries(corrida.comprovantes || {}).find(([k]) => matchingFriendIds.has(k))?.[1] ||
            null;
          const receiptUrl = amigoFoiPagador
            ? corrida.selfReceiptUrl || null
            : receiptFromFriend || null;

          return {
            id: corrida.id,
            rawCorrida: corrida,
            participantFriendId: amigoFoiPagador ? 'self' : pid,
            data: corrida.data,
            app: corrida.tag || 'Uber',
            titulo: corrida.titulo,
            groupId: corrida.groupId,
            groupName: nomeGrupo,
            precoTotal: moneyConverter(corrida.valorTotal),
            parteNumero: valorExibicaoParte,
            partePct: pct,
            parteAmigo: moneyConverter(valorExibicaoParte),
            pendente,
            pendenteFormatado: moneyConverter(pendente),
            voceDeve,
            voceDeveFormatado: moneyConverter(voceDeve),
            compensado,
            compensadoFormatado: moneyConverter(compensado),
            quitadaPorCompensacao,
            jaPago: amigoFoiPagador ? seuJaPago : jaPago,
            amigoFoiPagador,
            receiptUrl,
            payerPixKey: corrida.payerPixKey || null,
          };
        })
        .filter(Boolean) as any[];

      corridasFormatadas.sort(
        (a, b) => new Date(b.data).getTime() - new Date(a.data).getTime()
      );
      setCorridasDoAmigo(corridasFormatadas);
    } catch (error) {
      console.error('Erro ao carregar corridas do amigo:', error);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && amigo?.id) {
      carregarCorridas();
    }
  }, [isOpen, amigo?.id]);

  const baseAmigo = amigoAtual || amigo;
  if (!isOpen || !baseAmigo) return null;

  const nome = baseAmigo.nome || baseAmigo.name || 'Amigo';
  const cor = baseAmigo.cor || baseAmigo.color || 'bg-sky-500';
  const telefone = baseAmigo.telefone || baseAmigo.phone || '';

  let friendPix = (baseAmigo.registered_pix_key || '').trim();
  if (!friendPix) {
    for (const c of corridasDoAmigo) {
      if (c.amigoFoiPagador && c.payerPixKey?.trim()) {
        friendPix = c.payerPixKey.trim();
        break;
      }
    }
  }
  if (!friendPix) {
    friendPix = (baseAmigo.pix_key || baseAmigo.pix || '').trim();
  }

  const rawVoceDeveFromAmigo = parseCurrency(
    baseAmigo?.voceDeveNumerico ??
    baseAmigo?.voceDeve ??
    amigo?.voceDeveNumerico ??
    amigo?.voceDeve
  );
  const rawDividaFromAmigo = parseCurrency(
    baseAmigo?.dividaNumerica ??
    baseAmigo?.divida ??
    amigo?.dividaNumerica ??
    amigo?.divida
  );

  const totalEleDeveFromCorridas = corridasDoAmigo.reduce((acc, curr) => acc + (curr.pendente || 0), 0);
  const totalVoceDeveFromCorridas = corridasDoAmigo.reduce((acc, curr) => acc + (curr.voceDeve || 0), 0);

  const totalEleDeve = corridasDoAmigo.length > 0 ? totalEleDeveFromCorridas : rawDividaFromAmigo;
  const totalVoceDeve = corridasDoAmigo.length > 0 ? totalVoceDeveFromCorridas : rawVoceDeveFromAmigo;

  const voceDeveNoSaldo = totalVoceDeve > totalEleDeve + 0.005;
  const eleDeveNoSaldo = totalEleDeve > totalVoceDeve + 0.005;
  const valorDestaque = voceDeveNoSaldo
    ? Number((totalVoceDeve - totalEleDeve).toFixed(2))
    : eleDeveNoSaldo
    ? Number((totalEleDeve - totalVoceDeve).toFixed(2))
    : 0;

  const handlePaymentAmountChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const apenasNumeros = e.target.value.replace(/\D/g, '');
    if (apenasNumeros === '') {
      setPaymentAmount('');
      return;
    }
    const valorEmCentavos = Number(apenasNumeros) / 100;
    const valorFormatado = valorEmCentavos.toLocaleString('pt-BR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    setPaymentAmount(valorFormatado);
  };

  const handleConfirmCreditorPayment = async () => {
    const valor = parseFloat(paymentAmount.replace(/\./g, '').replace(',', '.'));
    if (isNaN(valor) || valor <= 0) {
      alert('Digite um valor válido.');
      return;
    }

    setIsProcessingPayment(true);
    try {
      await dbService.financeiro.registrarPagamento(baseAmigo.id, valor, undefined, null, 'from_friend');
      setPaymentAmount('');
      setIsPaymentModalOpen(false);
      await carregarCorridas();
      if (update) update();
    } catch (error) {
      console.error('Erro ao processar pagamento:', error);
    } finally {
      setIsProcessingPayment(false);
    }
  };

  const handleConfirmPayWithReceipt = async (amount: number, receiptBase64: string) => {
    if (payWithReceiptTarget.mode === 'single' && payWithReceiptTarget.corridaId) {
      const targetRide = corridasDoAmigo.find((c) => c.id === payWithReceiptTarget.corridaId);
      const jaPago = Number(targetRide?.jaPago || 0);
      const parteTotal = Number(targetRide?.parteNumero || amount);
      const novoTotalPago = Math.min(parteTotal, Number((jaPago + amount).toFixed(2)));
      await dbService.financeiro.definirPagamentoParticipante(
        payWithReceiptTarget.corridaId,
        payWithReceiptTarget.participantFriendId || 'self',
        novoTotalPago > 0 ? novoTotalPago : amount,
        receiptBase64
      );
    } else {
      await dbService.financeiro.registrarPagamento(
        baseAmigo.id,
        amount,
        undefined,
        receiptBase64,
        'to_friend'
      );
    }
    await carregarCorridas();
    if (update) update();
  };

  const formatarDataCurta = (dataIso: string) => {
    if (!dataIso) return '';
    const partes = dataIso.split('-');
    if (partes.length !== 3) return dataIso;
    const [ano, mes, dia] = partes;
    return `${dia}/${mes}/${ano}`;
  };

  const montarMensagemCobranca = (configOverride?: { nome: string; pix: string }) => {
    const cfg = configOverride || myConfig;
    const pix = (cfg.pix || '').trim();
    const pendentesTexto = corridasDoAmigo
      .filter((c) => c.pendente > 0.005 || c.voceDeve > 0.005)
      .map((c) => {
        const tagGrupo = c.groupName ? ` [Grupo: ${c.groupName}]` : '';
        if (c.amigoFoiPagador) {
          return `• ${formatarDataCurta(c.data)} - ${c.app} (${c.titulo})${tagGrupo}: R$ ${c.voceDeveFormatado} (você pagou)`;
        }
        return `• ${formatarDataCurta(c.data)} - ${c.app} (${c.titulo})${tagGrupo}: R$ ${c.pendenteFormatado}`;
      })
      .join('\n');

    const totalFmt = moneyConverter(valorDestaque);
    const copiaECola = pix
      ? generatePixCopiaECola({
          pixKey: pix,
          merchantName: cfg.nome || 'Voce',
          amount: valorDestaque > 0 ? valorDestaque : undefined,
          description: `RachApp ${nome}`,
        })
      : '';

    return (
      `Fala ${nome.split(' ')[0]}! Segue o resumo dos nossos rachas pelo RachApp:\n\n` +
      `${pendentesTexto || 'Sem pendências detalhadas'}\n\n` +
      `*Total Pendente: R$ ${totalFmt}*\n` +
      `*Minha Chave Pix:* ${pix || 'Não informada no perfil'}` +
      (copiaECola ? `\n\n*Pix Copia e Cola:*\n${copiaECola}` : '') +
      `\n\nValeu!`
    );
  };

  const handleCobrarWhatsApp = async () => {
    const fresh = await dbService.settings.get();
    const cfg = {
      nome: fresh.nome || fresh.name || myConfig.nome || 'Você',
      pix: (fresh.pix_key || fresh.pix || myConfig.pix || '').trim(),
      autoAccept: Boolean(fresh.auto_accept_expenses),
    };
    setMyConfig(cfg);

    const mensagem = montarMensagemCobranca(cfg);
    openWhatsApp(telefone, mensagem);
  };

  const handleOpenPixModal = async () => {
    const fresh = await dbService.settings.get();
    const cfg = {
      nome: fresh.nome || fresh.name || myConfig.nome || 'Você',
      pix: (fresh.pix_key || fresh.pix || myConfig.pix || '').trim(),
      autoAccept: Boolean(fresh.auto_accept_expenses),
    };
    setMyConfig(cfg);
    setIsPixModalOpen(true);
  };

  const currentRule: 'DEFAULT' | 'AUTO_ACCEPT' | 'MANUAL' =
    baseAmigo.auto_accept_rule === 'AUTO_ACCEPT' || baseAmigo.auto_accept_rule === 'MANUAL'
      ? baseAmigo.auto_accept_rule
      : 'DEFAULT';

  const effectiveAutoAccept =
    currentRule === 'AUTO_ACCEPT'
      ? true
      : currentRule === 'MANUAL'
      ? false
      : myConfig.autoAccept;

  const handleSelectRule = async (nextRule: 'DEFAULT' | 'AUTO_ACCEPT' | 'MANUAL') => {
    if (isUpdatingRule || nextRule === currentRule || !baseAmigo?.id) return;
    setIsUpdatingRule(true);
    setAmigoAtual((prev: any) => ({ ...(prev || baseAmigo), auto_accept_rule: nextRule }));
    try {
      await dbService.amigos.update(baseAmigo.id, { auto_accept_rule: nextRule });
      if (update) update();
    } catch {
      setAmigoAtual((prev: any) => ({ ...(prev || baseAmigo), auto_accept_rule: currentRule }));
    } finally {
      setIsUpdatingRule(false);
    }
  };

  if (!isOpen || !baseAmigo) return null;

  return createPortal(
    <div
      className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in"
      onClick={onClose}
    >
      <div
        ref={sheetRef}
        className="bg-[var(--bg-app)] w-full max-w-md rounded-t-2xl sm:rounded-2xl border-t sm:border border-[var(--border-color)] shadow-xl flex flex-col max-h-[92dvh] sm:max-h-[90vh] pb-safe overflow-hidden animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Handle de arrastar para baixo */}
        <div
          data-sheet-handle="true"
          className="w-full pt-2.5 pb-1 bg-[var(--bg-surface)] flex justify-center items-center cursor-grab active:cursor-grabbing touch-none select-none shrink-0"
        >
          <div className="w-12 h-1.5 bg-[var(--border-color)] rounded-full" />
        </div>

        {/* Cabeçalho com Editar e Excluir */}
        <div
          data-sheet-handle="true"
          className="flex items-center justify-between p-4 pt-2 border-b border-[var(--border-color)] bg-[var(--bg-surface)] shrink-0 select-none"
        >
          <button
            onClick={onClose}
            className="p-2 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] rounded-full transition-colors"
          >
            <ChevronLeft size={24} strokeWidth={2} />
          </button>
          <h2 className="text-h2 text-[var(--text-primary)] truncate px-2">Detalhes do Amigo</h2>
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() => setIsEditModalOpen(true)}
              className="p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] rounded-full transition-colors"
              title="Editar Amigo"
            >
              <Pencil size={18} strokeWidth={2} />
            </button>
            <button
              onClick={() => onDelete(baseAmigo.id)}
              className="p-2 text-[#F43F5E] hover:bg-[var(--rose-bg)] rounded-full transition-colors"
              title="Excluir Amigo"
            >
              <Trash2 size={18} strokeWidth={2} />
            </button>
          </div>
        </div>

        <div className="px-4 py-5 sm:px-6 overflow-y-auto flex-1">
          {/* Resumo do Perfil */}
          <div className="ds-card flex flex-col items-center mb-4">
            <div
              style={
                baseAmigo.avatar_url ? undefined : { backgroundColor: getAvatarColor(cor) }
              }
              className="w-20 h-20 rounded-full overflow-hidden flex items-center justify-center text-2xl font-display font-bold text-white shadow-sm mb-3"
            >
              {baseAmigo.avatar_url ? (
                <img
                  src={baseAmigo.avatar_url}
                  alt={nome}
                  className="w-full h-full object-cover"
                />
              ) : (
                nome[0]?.toUpperCase()
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <h3 className="text-h1 text-[var(--text-primary)]">{nome}</h3>
              {(amigoAtual?.has_account || amigoAtual?.is_registered) && (
                <BadgeCheck size={20} strokeWidth={2} className="text-[var(--primary)] shrink-0" />
              )}
            </div>
            {(amigoAtual?.has_account || amigoAtual?.is_registered) && (
              <span className="text-caption font-semibold text-[var(--primary)] bg-[var(--primary)]/10 px-2.5 py-0.5 rounded-full flex items-center gap-1 mt-1 mb-0.5">
                <BadgeCheck size={12} strokeWidth={2} /> Conta RachApp Ativa
              </span>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2 mt-2">
              {telefone && (
                <span className="text-caption text-[var(--text-secondary)] bg-[var(--bg-subtle)] border border-[var(--border-color)] px-2.5 py-1 rounded-full flex items-center gap-1">
                  <Phone size={12} strokeWidth={2} /> {formatPhoneBR(telefone)}
                </span>
              )}
              {friendPix && (
                <span className="text-caption text-[var(--primary)] bg-[var(--primary)]/10 px-2.5 py-1 rounded-full flex items-center gap-1 font-medium">
                  <QrCode size={12} strokeWidth={2} /> Pix: {friendPix}
                </span>
              )}
            </div>

            <div
              className={`text-display mt-4 mb-1 ${
                voceDeveNoSaldo
                  ? 'text-[#F43F5E]'
                  : eleDeveNoSaldo
                  ? 'text-[#10B981]'
                  : 'text-[var(--primary)]'
              }`}
            >
              R$ {moneyConverter(valorDestaque)}
            </div>
            <p className="text-[var(--text-secondary)] text-caption uppercase font-semibold tracking-wider mb-5">
              {voceDeveNoSaldo
                ? `Você deve para ${nome.split(' ')[0]}`
                : eleDeveNoSaldo
                ? `${nome.split(' ')[0]} te deve`
                : 'Tudo em dia'}
            </p>

            {/* Quando VOCÊ DEVE ao amigo: aparece SOMENTE a opção de pagar ele (mediante comprovante) */}
            {voceDeveNoSaldo ? (
              <button
                onClick={() =>
                  setPayWithReceiptTarget({
                    isOpen: true,
                    mode: 'all',
                    amount: valorDestaque,
                    description: `Acerto RachApp ${nome}`,
                  })
                }
                className="w-full ds-btn-primary"
              >
                <Upload size={18} strokeWidth={2} />
                Pagar {nome.split(' ')[0]} (R$ {moneyConverter(valorDestaque)})
              </button>
            ) : (
              <div className="w-full space-y-2.5">
                {valorDestaque > 0.005 && (
                  <button
                    onClick={() => {
                      setPaymentAmount(moneyConverter(valorDestaque));
                      setIsPaymentModalOpen(true);
                    }}
                    className="w-full ds-btn-primary"
                  >
                    <DollarSign size={18} strokeWidth={2} /> Informar que {nome.split(' ')[0]} Pagou
                  </button>
                )}

                <div className="grid grid-cols-2 gap-2.5 w-full">
                  <button
                    onClick={handleCobrarWhatsApp}
                    className="h-12 bg-[#10B981] hover:bg-[#059669] text-white font-semibold px-4 rounded-xl text-body2 flex items-center justify-center gap-1.5 transition-all active:scale-95 truncate shadow-sm"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      width="16"
                      height="16"
                      stroke="currentColor"
                      strokeWidth="2"
                      fill="none"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="shrink-0"
                    >
                      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"></path>
                    </svg>
                    <span className="truncate">WhatsApp</span>
                  </button>

                  <button
                    onClick={handleOpenPixModal}
                    className="ds-btn-secondary px-4 truncate"
                  >
                    <QrCode size={16} strokeWidth={2} className="shrink-0 text-[var(--primary)]" />
                    <span className="truncate">QR Code Pix</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Configuração de Aceite de Rachas por Amigo */}
          <div className="ds-card p-4 mb-6 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-display font-bold text-[var(--text-primary)]">
                  Rachas criados por {nome.split(' ')[0]}
                </h4>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Quando {nome.split(' ')[0]} adicionar você em um racha
                </p>
              </div>
              <span
                className={`text-[11px] px-2.5 py-0.5 rounded-full font-semibold border shrink-0 ${
                  effectiveAutoAccept
                    ? 'bg-[var(--emerald-bg)] text-[#10B981] border-[var(--emerald-border)]'
                    : 'bg-[var(--amber-bg)] text-[#F59E0B] border-[var(--amber-border)]'
                }`}
              >
                {effectiveAutoAccept ? 'Aceitar auto' : 'Analisar'}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5 bg-[var(--bg-subtle)] p-1 rounded-xl border border-[var(--border-color)]">
              <button
                type="button"
                disabled={isUpdatingRule}
                onClick={() => handleSelectRule('DEFAULT')}
                className={`py-2 px-2 rounded-lg text-xs font-semibold transition-all text-center ${
                  currentRule === 'DEFAULT'
                    ? 'bg-[var(--primary)] text-white shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Padrão ({myConfig.autoAccept ? 'Auto' : 'Analisar'})
              </button>
              <button
                type="button"
                disabled={isUpdatingRule}
                onClick={() => handleSelectRule('AUTO_ACCEPT')}
                className={`py-2 px-2 rounded-lg text-xs font-semibold transition-all text-center ${
                  currentRule === 'AUTO_ACCEPT'
                    ? 'bg-[var(--primary)] text-white shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Aceitar Auto
              </button>
              <button
                type="button"
                disabled={isUpdatingRule}
                onClick={() => handleSelectRule('MANUAL')}
                className={`py-2 px-2 rounded-lg text-xs font-semibold transition-all text-center ${
                  currentRule === 'MANUAL'
                    ? 'bg-[var(--primary)] text-white shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Analisar
              </button>
            </div>
          </div>

          <div className="flex justify-between items-center mb-3">
            <h4 className="text-[var(--text-primary)] text-h2">Rachas Compartilhados</h4>
            <span className="text-caption text-[var(--text-secondary)] font-medium">
              {corridasDoAmigo.length} itens
            </span>
          </div>

          {isLoading ? (
            <div className="flex justify-center py-8">
              <LoaderCircle className="animate-spin text-[var(--primary)]" />
            </div>
          ) : corridasDoAmigo.length === 0 ? (
            <div className="ds-card text-center mb-4">
              {voceDeveNoSaldo ? (
                <>
                  <p className="text-[#F43F5E] font-semibold text-body2 mb-1">
                    Você possui uma pendência de R$ {moneyConverter(valorDestaque)} com {nome.split(' ')[0]}.
                  </p>
                  <p className="text-[var(--text-secondary)] text-caption">
                    Toque no botão "Pagar {nome.split(' ')[0]}" acima para anexar o comprovante Pix e liquidar este saldo.
                  </p>
                </>
              ) : (
                <p className="text-[var(--text-secondary)] text-body2">
                  Você ainda não dividiu nenhum racha com {nome.split(' ')[0]}.
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2.5 pb-4">
              {corridasDoAmigo.map((corridaItem, idx) => {
                const corridaCompleta: Corrida =
                  corridaItem.rawCorrida ||
                  todasCorridas.find((c) => c.id === corridaItem.id) || {
                    id: corridaItem.id,
                    titulo: corridaItem.titulo,
                    valorTotal: parseCurrency(corridaItem.precoTotal),
                    data: corridaItem.data,
                    tag: corridaItem.app,
                    participantesIds: [],
                  };

                const prevItem = idx > 0 ? corridasDoAmigo[idx - 1] : null;
                const prevData = prevItem
                  ? (
                      prevItem.rawCorrida?.data ||
                      todasCorridas.find((c) => c.id === prevItem.id)?.data ||
                      prevItem.data ||
                      ''
                    ).slice(0, 10)
                  : '';
                const currentData = (corridaCompleta.data || '').slice(0, 10);
                const showDateHeader = idx === 0 || currentData !== prevData;

                const userStatus = getRideStatusForUser(
                  corridaCompleta,
                  todasCorridas,
                  todosAmigos,
                  nettingCache
                );

                const corridaParticipantes = [
                  { id: 0, nome: 'Você', cor: '#0F766E', avatar_url: myAvatarUrl },
                  ...(corridaCompleta.participantesIds || []).map((pid: string, pIdx: number) => {
                    const f = todosAmigos.find((a) => a.id === pid);
                    return {
                      id: pid || pIdx + 1,
                      nome: f?.nome || f?.name || 'Amigo',
                      cor: f?.cor || f?.color || '#0ea5e9',
                      avatar_url: f?.avatar_url || null,
                    };
                  }),
                ];

                return (
                  <div key={corridaItem.id} className="space-y-1.5">
                    {showDateHeader && (
                      <div className={`flex items-center gap-2.5 px-0.5 ${idx > 0 ? 'pt-1.5' : ''}`}>
                        <span className="font-display text-xs font-bold tracking-wide text-[var(--primary)] whitespace-nowrap">
                          {formatRideDateHeader(corridaCompleta.data)}
                        </span>
                        <div className="h-px flex-1 bg-[var(--border-color)]" />
                      </div>
                    )}
                    <RideCard
                      data={corridaCompleta.data}
                      tag={corridaCompleta.tag}
                      titulo={corridaCompleta.titulo}
                      valorTotal={moneyConverter(corridaCompleta.valorTotal)}
                      paidByName={corridaCompleta.paidByName}
                      createdByName={corridaCompleta.createdByName}
                      isCreator={corridaCompleta.isCreator}
                      userStatus={userStatus}
                      selfStatus={corridaCompleta.selfStatus}
                      recusados={corridaCompleta.recusados}
                      participantes={corridaParticipantes}
                      onClick={() => setCorridaSelecionada(corridaCompleta)}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Sub-modal de Recebimento pelo Credor (quando o amigo deve para Você) */}
      {isPaymentModalOpen && (
        <div
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[65] flex items-center justify-center p-4 animate-fade-in"
          onClick={() => setIsPaymentModalOpen(false)}
        >
          <div
            ref={paymentSheetRef}
            className="bg-[var(--bg-surface)] w-full max-w-sm rounded-2xl p-6 border border-[var(--border-color)] animate-slide-up shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-[var(--text-primary)] text-h2">Confirmar Recebimento</h3>
              <button
                onClick={() => setIsPaymentModalOpen(false)}
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1 rounded-full"
              >
                <X size={20} strokeWidth={2} />
              </button>
            </div>

            <p className="text-[var(--text-secondary)] text-body2 mb-4">
              Informe o valor que {nome.split(' ')[0]} te pagou para abater nos rachas pendentes.
            </p>

            <div className="relative mb-6">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] font-semibold">
                R$
              </span>
              <input
                type="tel"
                placeholder="0,00"
                value={paymentAmount}
                onChange={handlePaymentAmountChange}
                className="w-full h-12 bg-[var(--bg-subtle)] border border-[var(--border-color)] rounded-xl pl-12 pr-4 text-[var(--text-primary)] text-h2 font-display font-bold focus:outline-none focus:border-[var(--primary)] transition-colors"
                autoFocus
              />
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => setIsPaymentModalOpen(false)}
                className="flex-1 ds-btn-secondary"
              >
                Cancelar
              </button>
              <button
                onClick={handleConfirmCreditorPayment}
                disabled={isProcessingPayment || !paymentAmount}
                className="flex-1 ds-btn-primary"
              >
                {isProcessingPayment ? (
                  <LoaderCircle className="animate-spin" size={20} strokeWidth={2} />
                ) : (
                  'Confirmar'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Pagamento com Comprovante Obrigatório (quando Você deve ao amigo) */}
      <PayWithReceiptModal
        isOpen={payWithReceiptTarget.isOpen}
        onClose={() => setPayWithReceiptTarget((prev) => ({ ...prev, isOpen: false }))}
        recipientName={nome}
        pixKey={friendPix}
        defaultAmount={payWithReceiptTarget.amount}
        allowCustomAmount={true}
        description={payWithReceiptTarget.description}
        onConfirm={handleConfirmPayWithReceipt}
      />

      {/* Modal de Visualização de Comprovante */}
      <ReceiptViewerModal
        isOpen={receiptToView.isOpen}
        onClose={() => setReceiptToView({ isOpen: false, url: null, title: '', initialIndex: 0 })}
        receiptUrl={receiptToView.url}
        title={receiptToView.title}
        initialIndex={receiptToView.initialIndex}
      />

      {/* Modal de Editar Amigo */}
      <AddFriendModal
        isOpen={isEditModalOpen}
        friendToEdit={baseAmigo}
        onClose={() => setIsEditModalOpen(false)}
        onSuccess={(updatedFriend) => {
          if (updatedFriend) setAmigoAtual({ ...baseAmigo, ...updatedFriend });
          carregarCorridas();
          if (update) update();
        }}
      />

      {/* Modal de Pix QR Code e Copia e Cola (quando o amigo te deve) */}
      <PixModal
        isOpen={isPixModalOpen}
        onClose={() => setIsPixModalOpen(false)}
        pixKey={myConfig.pix}
        recipientName={myConfig.nome}
        amount={valorDestaque}
        description={`RachApp ${nome}`}
        whatsappPhone={telefone}
        whatsappCustomMessage={montarMensagemCobranca()}
      />

      {/* Modal Detalhes do Racha */}
      <RideDetailsModal
        isOpen={!!corridaSelecionada}
        ride={corridaSelecionada || undefined}
        participantes={todosAmigos.filter((a) =>
          corridaSelecionada?.participantesIds?.includes(a.id)
        )}
        onClose={() => setCorridaSelecionada(null)}
        onDelete={async (id) => {
          await dbService.corridas.delete(id);
          setCorridaSelecionada(null);
          await carregarCorridas();
          if (update) update();
        }}
        onUpdated={async () => {
          await carregarCorridas();
          const all = await dbService.corridas.getAll();
          setCorridaSelecionada((prev) => (prev ? all.find((c) => c.id === prev.id) || null : null));
          if (update) update();
        }}
      />
    </div>,
    document.body
  );
}
