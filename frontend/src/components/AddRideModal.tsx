// src/components/AddRideModal.tsx
import { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  LoaderCircle,
  UsersRound,
  Wallet,
  Percent,
  DollarSign,
  Equal,
  BadgeCheck,
  Plus,
  Pencil,
  Check,
  RotateCcw,
  Search,
  Star,
  Calendar,
  AlertCircle,
  ArrowRight,
  SlidersHorizontal,
  UserCheck,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';
import { dbService } from '../services/database';
import type { Amigo, Corrida, Grupo } from '../types';
import moneyConverter from '../utils/moneyConverter';
import { useModalBackHandler } from '../utils/modalBackHandler';
import { getAvatarColor, getGroupAvatarColor } from '../utils/avatarColor';
import {
  getCustomTags,
  upsertCustomTag,
  deleteCustomTag,
  resetCustomTagsToDefault,
  getPresetTitles,
  addPresetTitle,
  removePresetTitle,
  resetPresetTitlesToDefault,
  getTagIconKey,
  getIconByKey,
  inferIconKeyFromText,
  type CustomTagItem,
} from '../utils/ridePresets';
import { TagIconPickerModal } from './TagIconPickerModal';

export interface AddRideModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  rideToEdit?: Corrida | null;
  defaultGroupId?: string | null;
  defaultTag?: string | null;
  defaultTitle?: string | null;
}

type SplitMode = 'equal' | 'percent' | 'amount';
type ValidationField = 'valor' | 'titulo' | 'participantes' | 'split' | null;

const QUICK_AMOUNT_NUDGES = [10, 25, 50, 100];

const formatDateToIso = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getTodayDate = () => formatDateToIso(new Date());

const getYesterdayDate = () => {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return formatDateToIso(d);
};

const formatShortDatePt = (isoDate: string) => {
  if (!isoDate) return 'Outra data';
  const parts = isoDate.slice(0, 10).split('-');
  if (parts.length !== 3) return isoDate;
  const [, month, day] = parts;
  const months = [
    'jan',
    'fev',
    'mar',
    'abr',
    'mai',
    'jun',
    'jul',
    'ago',
    'set',
    'out',
    'nov',
    'dez',
  ];
  const mName = months[Number(month) - 1] || month;
  return `${Number(day)} ${mName}`;
};

export function AddRideModal({
  isOpen,
  onClose,
  onSuccess,
  rideToEdit,
  defaultGroupId,
  defaultTag,
  defaultTitle,
}: AddRideModalProps) {
  const [valor, setValor] = useState('');
  const [data, setData] = useState(getTodayDate());
  const [selecionados, setSelecionados] = useState<string[]>([]);
  const [titulo, setTitulo] = useState('');
  const [tag, setTag] = useState('');
  const [selectedTagIconKey, setSelectedTagIconKey] = useState<string>('car');
  const [tagManuallyPicked, setTagManuallyPicked] = useState(false);
  const [groupId, setGroupId] = useState<string>('');
  const [paidByFriendId, setPaidByFriendId] = useState<string>('');
  const [myAvatarUrl, setMyAvatarUrl] = useState<string | null>(null);

  // Títulos Pré-configurados e Tags Customizadas
  const [presetTitles, setPresetTitles] = useState<string[]>(() => getPresetTitles());
  const [isManagingTitles, setIsManagingTitles] = useState(false);
  const [newPresetTitleInput, setNewPresetTitleInput] = useState('');

  const [customTags, setCustomTags] = useState<CustomTagItem[]>(() => getCustomTags());
  const [isManagingTags, setIsManagingTags] = useState(false);
  const [isTagEditorOpen, setIsTagEditorOpen] = useState(false);
  const [editingTagObj, setEditingTagObj] = useState<CustomTagItem | null>(null);
  const [tagEditorPrefillName, setTagEditorPrefillName] = useState('');

  // Busca e filtro rápido de participantes
  const [buscaParticipante, setBuscaParticipante] = useState('');
  const [filtroParticipante, setFiltroParticipante] = useState<
    'todos' | 'favoritos' | 'selecionados'
  >('todos');

  // Modo de divisão
  const [splitMode, setSplitMode] = useState<SplitMode>('equal');
  const [hasCustomEdits, setHasCustomEdits] = useState(false);
  const [friendPercents, setFriendPercents] = useState<Record<string, string>>({});
  const [selfPercent, setSelfPercent] = useState<string>('');
  const [friendAmounts, setFriendAmounts] = useState<Record<string, string>>({});
  const [selfAmount, setSelfAmount] = useState<string>('');

  // Dados & Status
  const [amigosReais, setAmigosReais] = useState<Amigo[]>([]);
  const [grupos, setGrupos] = useState<Grupo[]>([]);
  const [isLoadingAmigos, setIsLoadingAmigos] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Feedback de validação inline (Heurísticas #5 e #9 — sem window.alert)
  const [validationError, setValidationError] = useState<{
    field: ValidationField;
    message: string;
  } | null>(null);
  const [shakeKey, setShakeKey] = useState(0);

  // Refs para scroll suave até seções e foco inteligente
  const initializedKeyRef = useRef<string | null>(null);
  const amountSectionRef = useRef<HTMLDivElement | null>(null);
  const amountInputRef = useRef<HTMLInputElement | null>(null);
  const detailsSectionRef = useRef<HTMLDivElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const participantsSectionRef = useRef<HTMLDivElement | null>(null);
  const splitSectionRef = useRef<HTMLDivElement | null>(null);
  const dateInputRef = useRef<HTMLInputElement | null>(null);

  const sheetRef = useModalBackHandler(isOpen, onClose);

  const isEditing = !!rideToEdit;
  const valorNumerico = valor ? parseFloat(valor.replace(/\./g, '').replace(',', '.')) : 0;

  const clearValidationIfField = (field: ValidationField) => {
    if (validationError?.field === field) {
      setValidationError(null);
    }
  };

  const inicializarDivisaoIgual = (ids: string[], total: number) => {
    const qtd = ids.length + 1;
    const pctIgual = qtd > 0 ? (100 / qtd).toFixed(1) : '100';
    const vlrIgual = qtd > 0 && total > 0 ? (total / qtd).toFixed(2) : '0.00';

    const nextPct: Record<string, string> = {};
    const nextAmt: Record<string, string> = {};
    ids.forEach((id) => {
      nextPct[id] = pctIgual;
      nextAmt[id] = vlrIgual;
    });
    setFriendPercents(nextPct);
    setSelfPercent(pctIgual);
    setFriendAmounts(nextAmt);
    setSelfAmount(vlrIgual);
  };

  useEffect(() => {
    if (!isOpen) {
      initializedKeyRef.current = null;
      setIsManagingTitles(false);
      setIsManagingTags(false);
      setIsTagEditorOpen(false);
      setBuscaParticipante('');
      setFiltroParticipante('todos');
      setValidationError(null);
      return;
    }

    setPresetTitles(getPresetTitles());
    setCustomTags(getCustomTags());
    setValidationError(null);

    const sessionKey = rideToEdit
      ? `edit:${rideToEdit.id}`
      : `new:${defaultGroupId || ''}:${defaultTag || ''}:${defaultTitle || ''}`;

    if (initializedKeyRef.current === sessionKey) {
      Promise.all([
        dbService.amigos.getBasicList(),
        dbService.grupos.getAll(),
        dbService.auth.getSessionUser(),
      ])
        .then(([dadosAmigos, dadosGrupos, sessionUser]) => {
          setAmigosReais(dadosAmigos);
          setGrupos(dadosGrupos);
          setMyAvatarUrl(sessionUser?.avatar_url || null);
        })
        .catch(() => {});
      return;
    }

    initializedKeyRef.current = sessionKey;

    const carregarDados = async () => {
      setIsLoadingAmigos(true);
      try {
        const [dadosAmigos, dadosGrupos, sessionUser] = await Promise.all([
          dbService.amigos.getBasicList(),
          dbService.grupos.getAll(),
          dbService.auth.getSessionUser(),
        ]);
        setAmigosReais(dadosAmigos);
        setGrupos(dadosGrupos);
        setMyAvatarUrl(sessionUser?.avatar_url || null);

        if (rideToEdit) {
          const totalNum = Number(rideToEdit.valorTotal || 0);
          const editTag = rideToEdit.tag || 'Uber';
          setTitulo(rideToEdit.titulo || '');
          setTag(editTag);
          setSelectedTagIconKey(getTagIconKey(editTag));
          setTagManuallyPicked(true);
          setData(rideToEdit.data || getTodayDate());
          setValor(
            totalNum.toLocaleString('pt-BR', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })
          );
          const pIds = rideToEdit.participantesIds || [];
          setSelecionados(pIds);
          setGroupId(rideToEdit.groupId || '');
          setPaidByFriendId(rideToEdit.paidByFriendId || '');

          const qtd = pIds.length + 1;
          const partePadrao = qtd > 0 ? totalNum / qtd : totalNum;
          const devidos = rideToEdit.valoresDevidos || {};
          const selfOwed =
            rideToEdit.selfAmountOwed !== undefined ? rideToEdit.selfAmountOwed : partePadrao;

          const temCustom =
            pIds.some(
              (id) => devidos[id] !== undefined && Math.abs(devidos[id] - partePadrao) > 0.05
            ) || Math.abs(selfOwed - partePadrao) > 0.05;

          const nextPct: Record<string, string> = {};
          const nextAmt: Record<string, string> = {};
          pIds.forEach((id) => {
            const v = devidos[id] !== undefined ? devidos[id] : partePadrao;
            nextAmt[id] = v.toFixed(2);
            nextPct[id] = totalNum > 0 ? ((v / totalNum) * 100).toFixed(1) : '0';
          });

          setFriendAmounts(nextAmt);
          setSelfAmount(selfOwed.toFixed(2));
          setFriendPercents(nextPct);
          setSelfPercent(totalNum > 0 ? ((selfOwed / totalNum) * 100).toFixed(1) : '0');
          setSplitMode(temCustom ? 'amount' : 'equal');
          setHasCustomEdits(temCustom);
        } else {
          const loadedTags = getCustomTags();
          const matchedDefaultTag = defaultTag
            ? loadedTags.find((t) => t.name.toLowerCase() === defaultTag.trim().toLowerCase())
            : null;
          const initialTag = matchedDefaultTag?.name || defaultTag?.trim() || loadedTags[0]?.name || 'Uber';
          const initialIcon =
            matchedDefaultTag?.iconKey ||
            (defaultTag ? inferIconKeyFromText(defaultTag) : loadedTags[0]?.iconKey || 'car');

          setTitulo(defaultTitle?.trim() || '');
          setTag(initialTag);
          setSelectedTagIconKey(initialIcon);
          setTagManuallyPicked(Boolean(defaultTag));
          setData(getTodayDate());
          setValor('');
          setPaidByFriendId('');
          setSplitMode('equal');
          setHasCustomEdits(false);

          if (defaultGroupId) {
            setGroupId(defaultGroupId);
            const g = dadosGrupos.find((grp) => grp.id === defaultGroupId);
            if (g && g.members) {
              const fIds = g.members.filter((m) => m.friend?.id).map((m) => m.friend!.id);
              setSelecionados(fIds);
              inicializarDivisaoIgual(fIds, 0);
            } else {
              setSelecionados([]);
            }
          } else {
            setGroupId('');
            setSelecionados([]);
          }
        }
      } finally {
        setIsLoadingAmigos(false);
      }
    };
    carregarDados();
  }, [isOpen, rideToEdit?.id, defaultGroupId, defaultTag, defaultTitle]);

  const scrollToSection = (ref: React.RefObject<HTMLDivElement | null>, focusEl?: HTMLElement | null) => {
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (focusEl) {
      setTimeout(() => focusEl.focus(), 220);
    }
  };

  const applyNumericAmount = (valorEmReais: number) => {
    const safeVal = Math.max(0, Number(valorEmReais.toFixed(2)));
    if (safeVal <= 0) {
      setValor('');
    } else {
      setValor(
        safeVal.toLocaleString('pt-BR', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })
      );
      clearValidationIfField('valor');
    }

    if (selecionados.length > 0) {
      if (splitMode === 'equal') {
        const qtd = selecionados.length + 1;
        const vlrIgual = (safeVal / qtd).toFixed(2);
        const nextAmt: Record<string, string> = {};
        selecionados.forEach((id) => {
          nextAmt[id] = vlrIgual;
        });
        setFriendAmounts(nextAmt);
        setSelfAmount(vlrIgual);
      } else if (splitMode === 'percent') {
        const nextAmt: Record<string, string> = {};
        selecionados.forEach((id) => {
          const pct = parseFloat(friendPercents[id] || '0') || 0;
          nextAmt[id] = ((safeVal * pct) / 100).toFixed(2);
        });
        setFriendAmounts(nextAmt);
        const sPct = parseFloat(selfPercent || '0') || 0;
        setSelfAmount(((safeVal * sPct) / 100).toFixed(2));
      }
    }
  };

  const handleValorChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const apenasNumeros = e.target.value.replace(/\D/g, '');
    if (apenasNumeros === '') {
      applyNumericAmount(0);
      return;
    }
    const valorEmCentavos = Number(apenasNumeros) / 100;
    applyNumericAmount(valorEmCentavos);
  };

  const handleQuickAmountNudge = (delta: number) => {
    applyNumericAmount(valorNumerico + delta);
  };

  const handleTitleChange = (val: string) => {
    setTitulo(val);
    if (val.trim()) {
      clearValidationIfField('titulo');
    }
    // Sugestão inteligente de categoria/ícone enquanto o usuário digita (se não escolheu manualmente)
    if (!tagManuallyPicked && val.trim().length >= 3) {
      const lower = val.trim().toLowerCase();
      const matchedTag = customTags.find(
        (t) =>
          lower.includes(t.name.toLowerCase()) ||
          t.name.toLowerCase().includes(lower)
      );
      if (matchedTag) {
        setTag(matchedTag.name);
        setSelectedTagIconKey(matchedTag.iconKey);
      } else {
        const inferredKey = inferIconKeyFromText(val);
        if (inferredKey !== 'receipt') {
          const tagWithIcon = customTags.find((t) => t.iconKey === inferredKey);
          if (tagWithIcon) {
            setTag(tagWithIcon.name);
            setSelectedTagIconKey(tagWithIcon.iconKey);
          }
        }
      }
    }
  };

  const handleAddPresetTitle = (rawTitle?: string) => {
    const target = (rawTitle ?? newPresetTitleInput).trim();
    if (!target) return;
    const updated = addPresetTitle(target);
    setPresetTitles(updated);
    handleTitleChange(target);
    setNewPresetTitleInput('');
  };

  const handleRemovePresetTitle = (titleToRemove: string) => {
    const updated = removePresetTitle(titleToRemove);
    setPresetTitles(updated);
  };

  const handleResetPresetTitles = () => {
    const updated = resetPresetTitlesToDefault();
    setPresetTitles(updated);
  };

  const handleOpenNewTagEditor = (prefillName = '') => {
    setEditingTagObj(null);
    setTagEditorPrefillName(prefillName);
    setIsTagEditorOpen(true);
  };

  const handleOpenEditTagEditor = (tagItem: CustomTagItem) => {
    setEditingTagObj(tagItem);
    setTagEditorPrefillName('');
    setIsTagEditorOpen(true);
  };

  const handleSaveTagFromEditor = (cleanName: string, iconKey: string, editingId?: string) => {
    const updated = upsertCustomTag(cleanName, iconKey, editingId);
    setCustomTags(updated);
    setTag(cleanName);
    setSelectedTagIconKey(iconKey);
    setTagManuallyPicked(true);
  };

  const handleDeleteCustomTag = (tagItem: CustomTagItem) => {
    const updated = deleteCustomTag(tagItem.id);
    setCustomTags(updated);
    if (tag.toLowerCase() === tagItem.name.toLowerCase()) {
      const nextTag = updated[0]?.name || 'Uber';
      const nextIcon = updated[0]?.iconKey || 'car';
      setTag(nextTag);
      setSelectedTagIconKey(nextIcon);
    }
  };

  const handleResetCustomTags = () => {
    const updated = resetCustomTagsToDefault();
    setCustomTags(updated);
  };

  const handleGroupChange = (newGroupId: string) => {
    setGroupId(newGroupId);
    if (newGroupId) {
      const g = grupos.find((grp) => grp.id === newGroupId);
      if (g && g.members) {
        const fIds = g.members.filter((m) => m.friend?.id).map((m) => m.friend!.id);
        if (fIds.length > 0) {
          setSelecionados(fIds);
          clearValidationIfField('participantes');
          if (splitMode === 'equal' || !hasCustomEdits) {
            inicializarDivisaoIgual(fIds, valorNumerico);
          }
        }
      }
    }
  };

  const toggleAmigo = (id: string) => {
    const isRemoving = selecionados.includes(id);
    let next: string[];
    if (isRemoving) {
      next = selecionados.filter((item) => item !== id);
      if (paidByFriendId === id) setPaidByFriendId('');
    } else {
      next = [...selecionados, id];
      clearValidationIfField('participantes');
    }
    setSelecionados(next);

    if (splitMode === 'equal' || !hasCustomEdits) {
      inicializarDivisaoIgual(next, valorNumerico);
    } else {
      const nextAmt: Record<string, string> = {};
      const nextPct: Record<string, string> = {};
      let somaExistenteAmt = parseFloat(selfAmount || '0') || 0;
      let somaExistentePct = parseFloat(selfPercent || '0') || 0;

      next.forEach((fId) => {
        if (fId !== id && friendAmounts[fId] !== undefined) {
          nextAmt[fId] = friendAmounts[fId];
          somaExistenteAmt += parseFloat(friendAmounts[fId] || '0') || 0;
        }
        if (fId !== id && friendPercents[fId] !== undefined) {
          nextPct[fId] = friendPercents[fId];
          somaExistentePct += parseFloat(friendPercents[fId] || '0') || 0;
        }
      });

      if (!isRemoving) {
        const restAmt = Math.max(0, Number((valorNumerico - somaExistenteAmt).toFixed(2)));
        const restPct = Math.max(0, Number((100 - somaExistentePct).toFixed(1)));
        nextAmt[id] = restAmt.toFixed(2);
        nextPct[id] = restPct.toFixed(1);
      }

      setFriendAmounts(nextAmt);
      setFriendPercents(nextPct);
    }
  };

  const handleModeSwitch = (mode: SplitMode) => {
    if (mode === splitMode) return;
    clearValidationIfField('split');
    const prevMode = splitMode;
    setSplitMode(mode);
    if (mode === 'equal') {
      setHasCustomEdits(false);
      inicializarDivisaoIgual(selecionados, valorNumerico);
    } else if (mode === 'percent') {
      if (valorNumerico > 0) {
        const nextPct: Record<string, string> = {};
        selecionados.forEach((id) => {
          const v =
            prevMode === 'amount' && friendAmounts[id] !== undefined
              ? parseFloat(friendAmounts[id] || '0') || 0
              : valorNumerico / (selecionados.length + 1);
          const pct = (v / valorNumerico) * 100;
          nextPct[id] = pct.toFixed(1);
        });
        setFriendPercents(nextPct);
        const selfV =
          prevMode === 'amount' && selfAmount !== undefined
            ? parseFloat(selfAmount || '0') || 0
            : valorNumerico / (selecionados.length + 1);
        const sPct = (selfV / valorNumerico) * 100;
        setSelfPercent(sPct.toFixed(1));
      } else {
        inicializarDivisaoIgual(selecionados, 0);
      }
    } else if (mode === 'amount') {
      if (valorNumerico > 0) {
        const nextAmt: Record<string, string> = {};
        selecionados.forEach((id) => {
          if (prevMode === 'percent' && friendPercents[id] !== undefined) {
            const pct = parseFloat(friendPercents[id] || '0') || 0;
            nextAmt[id] = ((valorNumerico * pct) / 100).toFixed(2);
          } else if (friendAmounts[id] !== undefined && hasCustomEdits) {
            nextAmt[id] = friendAmounts[id];
          } else {
            nextAmt[id] = (valorNumerico / (selecionados.length + 1)).toFixed(2);
          }
        });
        setFriendAmounts(nextAmt);
        if (prevMode === 'percent' && selfPercent !== undefined) {
          const sPct = parseFloat(selfPercent || '0') || 0;
          setSelfAmount(((valorNumerico * sPct) / 100).toFixed(2));
        } else if (!selfAmount || !hasCustomEdits) {
          setSelfAmount((valorNumerico / (selecionados.length + 1)).toFixed(2));
        }
      }
    }
  };

  const handleFriendPercentChange = (friendId: string, rawVal: string) => {
    const cleaned = rawVal.replace(',', '.');
    setHasCustomEdits(true);
    clearValidationIfField('split');
    setFriendPercents((prev) => ({ ...prev, [friendId]: cleaned }));
  };

  const handleFriendAmountChange = (friendId: string, rawVal: string) => {
    const cleaned = rawVal.replace(',', '.');
    setHasCustomEdits(true);
    clearValidationIfField('split');
    setFriendAmounts((prev) => ({ ...prev, [friendId]: cleaned }));
  };

  const handleAjustarRestanteEmVoce = () => {
    setHasCustomEdits(true);
    clearValidationIfField('split');
    if (splitMode === 'percent') {
      const somaAmigos = selecionados.reduce(
        (acc, id) => acc + (parseFloat(friendPercents[id] || '0') || 0),
        0
      );
      const restante = Math.max(0, Number((100 - somaAmigos).toFixed(1)));
      setSelfPercent(String(restante));
    } else if (splitMode === 'amount' && valorNumerico > 0) {
      const somaAmigos = selecionados.reduce(
        (acc, id) => acc + (parseFloat(friendAmounts[id] || '0') || 0),
        0
      );
      const restante = Math.max(0, Number((valorNumerico - somaAmigos).toFixed(2)));
      setSelfAmount(restante.toFixed(2));
    }
  };

  const handleDistribuirIgualNoModoAtual = () => {
    setHasCustomEdits(false);
    clearValidationIfField('split');
    inicializarDivisaoIgual(selecionados, valorNumerico);
  };

  const qtdTotalPessoas = selecionados.length + 1;
  const valorPorPessoaIgual = valorNumerico > 0 ? valorNumerico / qtdTotalPessoas : 0;

  const obterValoresCalculados = (): {
    valoresDevidos: Record<string, number>;
    selfAmountOwed: number;
    somaTotal: number;
    somaPercentual: number;
  } => {
    const valoresDevidos: Record<string, number> = {};
    if (splitMode === 'equal') {
      const parte = valorNumerico / (selecionados.length + 1);
      selecionados.forEach((id) => {
        valoresDevidos[id] = Number(parte.toFixed(2));
      });
      const selfOwed = Number(parte.toFixed(2));
      return {
        valoresDevidos,
        selfAmountOwed: selfOwed,
        somaTotal: valorNumerico,
        somaPercentual: 100,
      };
    }

    if (splitMode === 'percent') {
      let somaPct = 0;
      let somaReais = 0;
      selecionados.forEach((id) => {
        const pct = parseFloat(friendPercents[id] || '0') || 0;
        somaPct += pct;
        const vlr = Number(((valorNumerico * pct) / 100).toFixed(2));
        valoresDevidos[id] = vlr;
        somaReais += vlr;
      });
      const sPct = parseFloat(selfPercent || '0') || 0;
      somaPct += sPct;
      const selfOwed = Number(((valorNumerico * sPct) / 100).toFixed(2));
      somaReais += selfOwed;
      return {
        valoresDevidos,
        selfAmountOwed: selfOwed,
        somaTotal: Number(somaReais.toFixed(2)),
        somaPercentual: Number(somaPct.toFixed(1)),
      };
    }

    let somaReais = 0;
    selecionados.forEach((id) => {
      const vlr = Number((parseFloat(friendAmounts[id] || '0') || 0).toFixed(2));
      valoresDevidos[id] = vlr;
      somaReais += vlr;
    });
    const selfOwed = Number((parseFloat(selfAmount || '0') || 0).toFixed(2));
    somaReais += selfOwed;
    const somaPct = valorNumerico > 0 ? Number(((somaReais / valorNumerico) * 100).toFixed(1)) : 0;

    return {
      valoresDevidos,
      selfAmountOwed: selfOwed,
      somaTotal: Number(somaReais.toFixed(2)),
      somaPercentual: somaPct,
    };
  };

  const { valoresDevidos, selfAmountOwed, somaTotal, somaPercentual } = obterValoresCalculados();

  const triggerError = (field: ValidationField, message: string) => {
    setValidationError({ field, message });
    setShakeKey((k) => k + 1);
    if (field === 'valor') {
      scrollToSection(amountSectionRef, amountInputRef.current);
    } else if (field === 'titulo') {
      scrollToSection(detailsSectionRef, titleInputRef.current);
    } else if (field === 'participantes') {
      scrollToSection(participantsSectionRef);
    } else if (field === 'split') {
      scrollToSection(splitSectionRef);
    }
  };

  const handleSalvarCorrida = async () => {
    const valorLimpo = valor ? parseFloat(valor.replace(/\./g, '').replace(',', '.')) : 0;

    if (!valor || valorLimpo <= 0) {
      triggerError('valor', 'Informe o valor total da despesa antes de rachar.');
      return;
    }

    if (!titulo.trim()) {
      triggerError('titulo', 'Dê um título curto para identificar este racha (ex: Jantar, Uber).');
      return;
    }

    if (selecionados.length === 0) {
      triggerError('participantes', 'Selecione ao menos 1 amigo para dividir esta conta.');
      return;
    }

    if (splitMode === 'percent' && Math.abs(somaPercentual - 100) > 0.5) {
      triggerError(
        'split',
        `A soma está em ${somaPercentual}%. Ajuste para fechar em 100% ou toque em "Completar em Você".`
      );
      return;
    }

    if (splitMode === 'amount' && Math.abs(somaTotal - valorLimpo) > 0.1) {
      triggerError(
        'split',
        `A soma individual (R$ ${moneyConverter(somaTotal)}) precisa fechar em R$ ${moneyConverter(
          valorLimpo
        )}.`
      );
      return;
    }

    setValidationError(null);
    setIsSaving(true);
    try {
      const finalTag = (tag || 'Uber').trim();
      if (finalTag) {
        const updatedTags = upsertCustomTag(finalTag, selectedTagIconKey);
        setCustomTags(updatedTags);
      }

      const payload = {
        titulo: titulo.trim(),
        tag: finalTag,
        data,
        valorTotal: valorLimpo,
        participantesIds: selecionados,
        valoresDevidos,
        selfAmountOwed,
        groupId: groupId || null,
        paidByFriendId: paidByFriendId || null,
      };

      if (isEditing && rideToEdit) {
        await dbService.corridas.update(rideToEdit.id, payload);
      } else {
        await dbService.corridas.create(payload);
      }

      if (onSuccess) onSuccess();
      onClose();
    } catch {
      triggerError(null, 'Não foi possível salvar o racha agora. Tente novamente.');
    } finally {
      setIsSaving(false);
    }
  };

  const amigosOrdenados = useMemo(() => {
    return [...amigosReais].sort((a, b) => {
      const favA = Boolean(a.favorito || a.is_favorite);
      const favB = Boolean(b.favorito || b.is_favorite);
      if (favA !== favB) return favA ? -1 : 1;
      const nomeA = a.nome || a.name || '';
      const nomeB = b.nome || b.name || '';
      return nomeA.localeCompare(nomeB, 'pt-BR', { sensitivity: 'base' });
    });
  }, [amigosReais]);

  const selecionadosSet = useMemo(() => new Set(selecionados), [selecionados]);

  const totalFavoritosCount = useMemo(
    () => amigosOrdenados.filter((a) => a.favorito || a.is_favorite).length,
    [amigosOrdenados]
  );

  const amigosSelecionadosObjetos = useMemo(
    () => amigosOrdenados.filter((a) => selecionadosSet.has(a.id)),
    [amigosOrdenados, selecionadosSet]
  );

  const amigosParticipantesFiltrados = useMemo(() => {
    const termo = buscaParticipante.trim().toLowerCase();
    return amigosOrdenados.filter((amigo) => {
      if (termo) {
        const nome = (amigo.nome || amigo.name || '').toLowerCase();
        const fone = (amigo.telefone || amigo.phone || '').toLowerCase();
        if (!nome.includes(termo) && !fone.includes(termo)) {
          return false;
        }
      }
      if (filtroParticipante === 'favoritos' && !(amigo.favorito || amigo.is_favorite)) {
        return false;
      }
      if (filtroParticipante === 'selecionados' && !selecionadosSet.has(amigo.id)) {
        return false;
      }
      return true;
    });
  }, [amigosOrdenados, buscaParticipante, filtroParticipante, selecionadosSet]);

  if (!isOpen) return null;

  const CurrentTagIcon = getIconByKey(selectedTagIconKey);
  const canSaveCurrentTitleAsPreset =
    titulo.trim().length > 0 &&
    !presetTitles.some((t) => t.toLowerCase() === titulo.trim().toLowerCase());

  const todayIso = getTodayDate();
  const yesterdayIso = getYesterdayDate();
  const isCustomDate = data !== todayIso && data !== yesterdayIso;

  // Estados de prontidão para o indicador de progresso (Heurística #1)
  const hasValor = valorNumerico > 0;
  const hasTitulo = titulo.trim().length > 0;
  const hasParticipantes = selecionados.length > 0;

  const isSplitValid =
    splitMode === 'equal' ||
    (splitMode === 'percent' && Math.abs(somaPercentual - 100) <= 0.5) ||
    (splitMode === 'amount' && Math.abs(somaTotal - valorNumerico) <= 0.1);

  const isFormReady = hasValor && hasTitulo && hasParticipantes && isSplitValid;

  const splitProgressPercent =
    splitMode === 'percent'
      ? Math.min(100, Math.max(0, somaPercentual))
      : valorNumerico > 0
      ? Math.min(100, Math.max(0, (somaTotal / valorNumerico) * 100))
      : 0;

  const isSplitExceeded =
    (splitMode === 'percent' && somaPercentual > 100.5) ||
    (splitMode === 'amount' && valorNumerico > 0 && somaTotal > valorNumerico + 0.1);

  // Cálculo do impacto financeiro em tempo real (Quem recebe / Quem deve)
  const totalOutrosDevem = Math.max(0, Number((valorNumerico - selfAmountOwed).toFixed(2)));
  const pagadorAmigo = paidByFriendId
    ? amigosReais.find((a) => a.id === paidByFriendId)
    : null;
  const pagadorFirstName = (pagadorAmigo?.nome || pagadorAmigo?.name || 'Amigo').split(' ')[0];

  // Mensagem contextual curta no rodapé quando ainda falta algo
  const missingHint = !hasValor
    ? 'Digite o valor total'
    : !hasTitulo
    ? 'Adicione uma descrição'
    : !hasParticipantes
    ? 'Escolha ao menos 1 amigo'
    : !isSplitValid
    ? 'Ajuste a soma da divisão'
    : null;

  return createPortal(
    <>
      <div
        className="fixed inset-0 bg-slate-950/60 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in"
        onClick={onClose}
      >
        <div
          ref={sheetRef}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-ride-modal-title"
          className="bg-[var(--bg-surface)] w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl border border-[var(--border-color)] shadow-2xl flex flex-col max-h-[94dvh] sm:max-h-[90vh] overflow-hidden animate-sheet-responsive"
        >
          {/* ==============================================================
              1. CABEÇALHO FIXO COM HANDLE + PROGRESSO INTERATIVO
             ============================================================== */}
          <div
            data-sheet-handle="true"
            className="px-5 pt-2.5 pb-3 border-b border-[var(--border-color)] bg-[var(--bg-surface)] shrink-0 cursor-grab active:cursor-grabbing select-none"
          >
            <div className="w-11 h-1.5 bg-[var(--border-color)] rounded-full mx-auto mb-3" />

            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-2xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center shrink-0">
                  <CurrentTagIcon size={18} strokeWidth={2.2} />
                </div>
                <div className="min-w-0">
                  <h2
                    id="add-ride-modal-title"
                    className="font-display font-bold text-lg text-[var(--text-primary)] leading-tight truncate"
                  >
                    {isEditing ? 'Editar Racha' : 'Novo Racha'}
                  </h2>
                  <p className="text-[11px] text-[var(--text-secondary)] truncate">
                    {isEditing
                      ? 'Atualize os valores ou participantes'
                      : 'Divida uma despesa em segundos'}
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

            {/* Trilha de Progresso Interativa (Heurística #1 e #7) */}
            <div className="grid grid-cols-3 gap-1.5 mt-3">
              <button
                type="button"
                onClick={() => scrollToSection(amountSectionRef, amountInputRef.current)}
                className={`h-8 px-2 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 border transition-all active:scale-95 ${
                  hasValor
                    ? 'bg-[var(--emerald-bg)] border-[var(--emerald-border)] text-[var(--emerald-text)]'
                    : validationError?.field === 'valor'
                    ? 'bg-[var(--rose-bg)] border-[var(--rose-border)] text-[var(--rose-text)]'
                    : 'bg-[var(--bg-subtle)] border-[var(--border-color)] text-[var(--text-secondary)]'
                }`}
              >
                {hasValor ? (
                  <CheckCircle2 size={12} strokeWidth={2.5} className="shrink-0" />
                ) : (
                  <span className="w-4 h-4 rounded-full bg-[var(--bg-surface)] text-[10px] font-bold flex items-center justify-center shrink-0">
                    1
                  </span>
                )}
                <span className="truncate">Valor</span>
              </button>

              <button
                type="button"
                onClick={() => scrollToSection(detailsSectionRef, titleInputRef.current)}
                className={`h-8 px-2 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 border transition-all active:scale-95 ${
                  hasTitulo
                    ? 'bg-[var(--emerald-bg)] border-[var(--emerald-border)] text-[var(--emerald-text)]'
                    : validationError?.field === 'titulo'
                    ? 'bg-[var(--rose-bg)] border-[var(--rose-border)] text-[var(--rose-text)]'
                    : 'bg-[var(--bg-subtle)] border-[var(--border-color)] text-[var(--text-secondary)]'
                }`}
              >
                {hasTitulo ? (
                  <CheckCircle2 size={12} strokeWidth={2.5} className="shrink-0" />
                ) : (
                  <span className="w-4 h-4 rounded-full bg-[var(--bg-surface)] text-[10px] font-bold flex items-center justify-center shrink-0">
                    2
                  </span>
                )}
                <span className="truncate">Descrição</span>
              </button>

              <button
                type="button"
                onClick={() => scrollToSection(participantsSectionRef)}
                className={`h-8 px-2 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 border transition-all active:scale-95 ${
                  hasParticipantes
                    ? 'bg-[var(--emerald-bg)] border-[var(--emerald-border)] text-[var(--emerald-text)]'
                    : validationError?.field === 'participantes'
                    ? 'bg-[var(--rose-bg)] border-[var(--rose-border)] text-[var(--rose-text)]'
                    : 'bg-[var(--bg-subtle)] border-[var(--border-color)] text-[var(--text-secondary)]'
                }`}
              >
                {hasParticipantes ? (
                  <CheckCircle2 size={12} strokeWidth={2.5} className="shrink-0" />
                ) : (
                  <span className="w-4 h-4 rounded-full bg-[var(--bg-surface)] text-[10px] font-bold flex items-center justify-center shrink-0">
                    3
                  </span>
                )}
                <span className="truncate">
                  Pessoas{hasParticipantes ? ` (${qtdTotalPessoas})` : ''}
                </span>
              </button>
            </div>
          </div>

          {/* ==============================================================
              2. CORPO ROLÁVEL — SEÇÕES FLUIDAS & DINÂMICAS
             ============================================================== */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 scrollbar-hide">
            {/* SEÇÃO 1: HERO DE VALOR TOTAL */}
            <div
              ref={amountSectionRef}
              onClick={() => amountInputRef.current?.focus()}
              className={`rounded-2xl p-4 border transition-all cursor-text ${
                validationError?.field === 'valor'
                  ? 'bg-[var(--rose-bg)] border-[#F43F5E] ring-2 ring-[#F43F5E]/20'
                  : 'bg-[var(--bg-subtle)] border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <label
                  htmlFor="add-ride-amount-input"
                  className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]"
                >
                  Quanto deu a conta?
                </label>
                {hasValor && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      applyNumericAmount(0);
                    }}
                    className="text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[#F43F5E] inline-flex items-center gap-1 transition-colors"
                  >
                    <RotateCcw size={11} strokeWidth={2.2} />
                    <span>Zerar</span>
                  </button>
                )}
              </div>

              <div className="flex items-baseline justify-center gap-2 py-2">
                <span className="font-display font-bold text-2xl text-[var(--text-secondary)] select-none">
                  R$
                </span>
                <input
                  ref={amountInputRef}
                  id="add-ride-amount-input"
                  type="tel"
                  inputMode="numeric"
                  placeholder="0,00"
                  value={valor}
                  onChange={handleValorChange}
                  style={{ width: `${Math.max(4, (valor || '0,00').length + 0.5)}ch` }}
                  className="bg-transparent max-w-[75%] text-center font-display font-extrabold text-4xl sm:text-[42px] tracking-tight text-[var(--text-primary)] outline-none tabular-nums placeholder:text-[var(--text-muted)] leading-none"
                />
              </div>

              {/* Atalhos rápidos de valor (+10, +25, +50, +100) */}
              <div
                onClick={(e) => e.stopPropagation()}
                className="flex items-center justify-center flex-wrap gap-1.5 mt-2"
              >
                {QUICK_AMOUNT_NUDGES.map((inc) => (
                  <button
                    key={inc}
                    type="button"
                    onClick={() => handleQuickAmountNudge(inc)}
                    className="px-2.5 py-1 rounded-full bg-[var(--bg-surface)] border border-[var(--border-color)] hover:border-[var(--primary)]/50 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--primary)] tabular-nums transition-all active:scale-95 shadow-2xs"
                  >
                    +R$ {inc}
                  </button>
                ))}
              </div>

              {/* Badge dinâmico de valor por pessoa em tempo real */}
              {hasValor && hasParticipantes && (
                <div className="mt-3 pt-2.5 border-t border-[var(--border-color)]/70 flex items-center justify-center animate-pop-in">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--primary-light)] text-[var(--primary)] text-xs font-bold tabular-nums">
                    <Sparkles size={13} strokeWidth={2.2} />
                    {splitMode === 'equal' ? (
                      <>
                        R$ {moneyConverter(valorPorPessoaIgual)} / pessoa ({qtdTotalPessoas}x)
                      </>
                    ) : (
                      <>
                        Sua parte: R$ {moneyConverter(selfAmountOwed)} • {qtdTotalPessoas} pessoas
                      </>
                    )}
                  </span>
                </div>
              )}
            </div>

            {/* SEÇÃO 2: O QUÊ? (DESCRIÇÃO + CATEGORIA + DATA) */}
            <div ref={detailsSectionRef} className="space-y-4">
              {/* Descrição + Chips Rápidos */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="add-ride-title-input"
                    className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]"
                  >
                    O que vocês racharam?
                  </label>
                  <div className="flex items-center gap-2">
                    {canSaveCurrentTitleAsPreset && (
                      <button
                        type="button"
                        onClick={() => handleAddPresetTitle(titulo)}
                        className="text-[11px] font-semibold text-[var(--primary)] hover:underline inline-flex items-center gap-1 active:scale-95"
                      >
                        <Plus size={12} strokeWidth={2.5} />
                        <span>Fixar atalho</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setIsManagingTitles((prev) => !prev)}
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-lg border transition-colors inline-flex items-center gap-1 active:scale-95 ${
                        isManagingTitles
                          ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                          : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-color)]'
                      }`}
                    >
                      <Pencil size={10} strokeWidth={2.2} />
                      <span>{isManagingTitles ? 'Concluir' : 'Atalhos'}</span>
                    </button>
                  </div>
                </div>

                <div
                  className={`bg-[var(--bg-subtle)] border rounded-xl h-12 px-3.5 flex items-center gap-2 transition-all ${
                    validationError?.field === 'titulo'
                      ? 'border-[#F43F5E] ring-2 ring-[#F43F5E]/20'
                      : 'border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)]'
                  }`}
                >
                  <input
                    ref={titleInputRef}
                    id="add-ride-title-input"
                    type="text"
                    placeholder="Ex: Jantar, Uber pra casa, Churrasco..."
                    value={titulo}
                    onChange={(e) => handleTitleChange(e.target.value)}
                    className="bg-transparent w-full text-[var(--text-primary)] text-sm font-medium outline-none placeholder:text-[var(--text-secondary)]"
                  />
                  {titulo && (
                    <button
                      type="button"
                      onClick={() => setTitulo('')}
                      aria-label="Limpar descrição"
                      className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1 shrink-0"
                    >
                      <X size={16} strokeWidth={2} />
                    </button>
                  )}
                </div>

                {/* Chips horizontais de títulos rápidos */}
                <div
                  data-horizontal-scroll="true"
                  className="flex gap-1.5 overflow-x-auto pt-2 pb-0.5 scrollbar-hide items-center"
                >
                  {presetTitles.map((sugestao) => {
                    const isSelected = titulo.trim().toLowerCase() === sugestao.toLowerCase();
                    return (
                      <div
                        key={sugestao}
                        className={`inline-flex items-center rounded-full text-xs font-semibold border transition-all shrink-0 ${
                          isSelected
                            ? 'bg-[var(--primary)] border-[var(--primary)] text-white shadow-xs'
                            : 'bg-[var(--bg-subtle)] border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleTitleChange(sugestao)}
                          className="whitespace-nowrap px-3 py-1 active:scale-95"
                        >
                          {sugestao}
                        </button>
                        {isManagingTitles && (
                          <button
                            type="button"
                            onClick={() => handleRemovePresetTitle(sugestao)}
                            className={`pr-2 pl-0.5 py-1 hover:opacity-80 ${
                              isSelected ? 'text-white' : 'text-[#F43F5E]'
                            }`}
                            title={`Remover "${sugestao}"`}
                          >
                            <X size={12} strokeWidth={2.5} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {!isManagingTitles && (
                    <button
                      type="button"
                      onClick={() => setIsManagingTitles(true)}
                      className="whitespace-nowrap px-2.5 py-1 rounded-full text-xs font-semibold border border-dashed border-[var(--primary)]/50 text-[var(--primary)] bg-[var(--primary)]/5 hover:bg-[var(--primary)]/10 transition-colors shrink-0 inline-flex items-center gap-1 active:scale-95"
                    >
                      <Plus size={12} strokeWidth={2.5} />
                      <span>Novo</span>
                    </button>
                  )}
                </div>

                {isManagingTitles && (
                  <div
                    data-no-sheet-drag="true"
                    className="mt-2 p-3 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)] space-y-2 animate-fade-in"
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        placeholder="Novo atalho rápido (ex: Futebol, Café...)"
                        value={newPresetTitleInput}
                        onChange={(e) => setNewPresetTitleInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddPresetTitle();
                          }
                        }}
                        className="flex-1 h-9 px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-color)] focus:border-[var(--primary)] text-xs text-[var(--text-primary)] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleAddPresetTitle()}
                        disabled={!newPresetTitleInput.trim()}
                        className="h-9 px-3 rounded-lg bg-[var(--primary)] text-white text-xs font-semibold disabled:opacity-40 inline-flex items-center gap-1 shrink-0 active:scale-95"
                      >
                        <Plus size={14} strokeWidth={2.5} />
                        <span>Add</span>
                      </button>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                      <span>Toque no "×" acima para remover.</span>
                      <button
                        type="button"
                        onClick={handleResetPresetTitles}
                        className="text-[var(--primary)] hover:underline inline-flex items-center gap-1 font-semibold"
                      >
                        <RotateCcw size={11} strokeWidth={2} />
                        <span>Restaurar</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Categoria / Tag (Faixa visual limpa + modal dedicado de ícones) */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                    Categoria
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleOpenNewTagEditor('')}
                      className="text-[11px] font-semibold px-2 py-0.5 rounded-lg bg-[var(--primary-light)] text-[var(--primary)] hover:opacity-90 transition-opacity inline-flex items-center gap-1 active:scale-95"
                    >
                      <Plus size={11} strokeWidth={2.5} />
                      <span>Nova</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsManagingTags((prev) => !prev)}
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-lg border transition-colors inline-flex items-center gap-1 active:scale-95 ${
                        isManagingTags
                          ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                          : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-color)]'
                      }`}
                    >
                      <SlidersHorizontal size={10} strokeWidth={2.2} />
                      <span>{isManagingTags ? 'Concluir' : 'Editar'}</span>
                    </button>
                  </div>
                </div>

                <div
                  data-horizontal-scroll="true"
                  className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-hide items-center"
                >
                  {customTags.map((tagItem) => {
                    const TagItemIcon = getIconByKey(tagItem.iconKey);
                    const isSelected = tag.trim().toLowerCase() === tagItem.name.toLowerCase();
                    return (
                      <div
                        key={tagItem.id}
                        className={`inline-flex items-center rounded-xl text-xs font-semibold border transition-all shrink-0 ${
                          isSelected
                            ? 'bg-[var(--primary)] border-[var(--primary)] text-white shadow-sm'
                            : 'bg-[var(--bg-subtle)] border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setTag(tagItem.name);
                            setSelectedTagIconKey(tagItem.iconKey);
                            setTagManuallyPicked(true);
                          }}
                          className="px-3 py-2 inline-flex items-center gap-1.5 active:scale-95"
                        >
                          <TagItemIcon
                            size={14}
                            strokeWidth={2}
                            className={isSelected ? 'text-white' : 'text-[var(--primary)]'}
                          />
                          <span className="whitespace-nowrap">{tagItem.name}</span>
                        </button>
                        {isManagingTags && (
                          <div className="flex items-center pr-1.5 gap-0.5">
                            <button
                              type="button"
                              onClick={() => handleOpenEditTagEditor(tagItem)}
                              className={`p-1 rounded hover:bg-black/10 ${
                                isSelected ? 'text-white' : 'text-[var(--text-secondary)]'
                              }`}
                              title={`Editar "${tagItem.name}"`}
                            >
                              <Pencil size={11} strokeWidth={2.2} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteCustomTag(tagItem)}
                              className={`p-1 rounded hover:bg-black/10 ${
                                isSelected ? 'text-white' : 'text-[#F43F5E]'
                              }`}
                              title={`Excluir "${tagItem.name}"`}
                            >
                              <X size={12} strokeWidth={2.5} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {isManagingTags && (
                  <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--text-secondary)] px-0.5">
                    <span>Edite o ícone no lápis ou exclua no "×".</span>
                    <button
                      type="button"
                      onClick={handleResetCustomTags}
                      className="text-[var(--primary)] hover:underline inline-flex items-center gap-1 font-semibold shrink-0"
                    >
                      <RotateCcw size={11} strokeWidth={2} />
                      <span>Restaurar padrões</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Data Inteligente (Hoje / Ontem / Outra data) */}
              <div>
                <span className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1.5">
                  Quando foi?
                </span>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setData(todayIso)}
                    className={`h-10 rounded-xl text-xs font-semibold border transition-all active:scale-95 ${
                      data === todayIso
                        ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Hoje
                  </button>
                  <button
                    type="button"
                    onClick={() => setData(yesterdayIso)}
                    className={`h-10 rounded-xl text-xs font-semibold border transition-all active:scale-95 ${
                      data === yesterdayIso
                        ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Ontem
                  </button>
                  <label
                    className={`relative h-10 px-2.5 rounded-xl text-xs font-semibold border transition-all flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 overflow-hidden ${
                      isCustomDate
                        ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Calendar size={13} strokeWidth={2.2} className="shrink-0" />
                    <span className="truncate">
                      {isCustomDate ? formatShortDatePt(data) : 'Outra data'}
                    </span>
                    <input
                      ref={dateInputRef}
                      type="date"
                      value={data}
                      onChange={(e) => {
                        if (e.target.value) setData(e.target.value);
                      }}
                      className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                      aria-label="Escolher outra data"
                    />
                  </label>
                </div>
              </div>
            </div>

            {/* SEÇÃO 3: COM QUEM RACHAR? (GRUPOS RÁPIDOS + PARTICIPANTES) */}
            <div
              ref={participantsSectionRef}
              className={`rounded-2xl p-4 border space-y-3 transition-all ${
                validationError?.field === 'participantes'
                  ? 'bg-[var(--rose-bg)] border-[#F43F5E] ring-2 ring-[#F43F5E]/20'
                  : 'bg-[var(--bg-subtle)] border-[var(--border-color)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <UsersRound size={15} strokeWidth={2.2} className="text-[var(--primary)] shrink-0" />
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-primary)] truncate">
                    Com quem? ({qtdTotalPessoas} {qtdTotalPessoas === 1 ? 'pessoa' : 'pessoas'})
                  </span>
                </div>

                {amigosReais.length > 0 && (
                  <div className="flex items-center gap-2 shrink-0">
                    {selecionados.length > 0 && selecionados.length < amigosReais.length && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelecionados([]);
                          setPaidByFriendId('');
                        }}
                        className="text-xs text-[#F43F5E] font-semibold hover:underline"
                      >
                        Limpar
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (selecionados.length === amigosReais.length) {
                          setSelecionados([]);
                          setPaidByFriendId('');
                        } else {
                          const todosIds = amigosReais.map((a) => a.id);
                          setSelecionados(todosIds);
                          clearValidationIfField('participantes');
                          inicializarDivisaoIgual(todosIds, valorNumerico);
                        }
                      }}
                      className="text-xs text-[var(--primary)] font-semibold hover:underline"
                    >
                      {selecionados.length === amigosReais.length ? 'Limpar todos' : 'Todos'}
                    </button>
                  </div>
                )}
              </div>

              {/* Atalho de Grupos em Pills (substitui o <select> nativo) */}
              {grupos.length > 0 && (
                <div
                  data-horizontal-scroll="true"
                  className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-hide"
                >
                  <button
                    type="button"
                    onClick={() => handleGroupChange('')}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-all shrink-0 active:scale-95 ${
                      groupId === ''
                        ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Avulso
                  </button>
                  {grupos.map((g) => {
                    const isSelectedGroup = groupId === g.id;
                    const groupColor = getGroupAvatarColor(g.name || g.id);
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => handleGroupChange(g.id)}
                        className={`pl-1.5 pr-3 py-1 rounded-full text-xs font-semibold border transition-all shrink-0 inline-flex items-center gap-1.5 active:scale-95 ${
                          isSelectedGroup
                            ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs'
                            : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <div
                          style={g.avatar_url ? undefined : { backgroundColor: groupColor }}
                          className="w-5 h-5 rounded-full overflow-hidden flex items-center justify-center text-[10px] font-bold text-white shrink-0"
                        >
                          {g.avatar_url ? (
                            <img
                              src={g.avatar_url}
                              alt={g.name}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            g.name[0]?.toUpperCase()
                          )}
                        </div>
                        <span className="truncate max-w-[110px]">{g.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Faixa de participantes no racha (Você sempre visível + amigos selecionados) */}
              <div
                data-horizontal-scroll="true"
                className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-hide"
              >
                <span className="inline-flex items-center gap-1.5 pl-1.5 pr-2.5 py-1 rounded-full bg-[var(--primary-light)] border border-[var(--primary)]/30 text-[var(--primary)] text-xs font-bold shrink-0">
                  <div className="w-5 h-5 rounded-full overflow-hidden bg-[var(--primary)] text-white flex items-center justify-center text-[10px] font-bold shrink-0">
                    {myAvatarUrl ? (
                      <img src={myAvatarUrl} alt="Você" className="w-full h-full object-cover" />
                    ) : (
                      'V'
                    )}
                  </div>
                  <span>Você</span>
                </span>

                {amigosSelecionadosObjetos.map((amigo) => {
                  const nomeAmigo = amigo.nome || amigo.name || 'Amigo';
                  const corAmigo = amigo.cor || amigo.color || 'bg-teal-600';
                  return (
                    <button
                      key={`chip-${amigo.id}`}
                      type="button"
                      onClick={() => toggleAmigo(amigo.id)}
                      className="inline-flex items-center gap-1.5 pl-1.5 pr-2 py-1 rounded-full bg-[var(--bg-surface)] border border-[var(--primary)]/50 text-[var(--text-primary)] text-xs font-semibold shrink-0 active:scale-95 transition-all animate-pop-in"
                      title={`Remover ${nomeAmigo}`}
                    >
                      <div
                        style={
                          amigo.avatar_url
                            ? undefined
                            : { backgroundColor: getAvatarColor(corAmigo) }
                        }
                        className="w-5 h-5 rounded-full overflow-hidden flex items-center justify-center text-[10px] text-white font-bold shrink-0"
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
                      <span className="truncate max-w-[90px]">{nomeAmigo.split(' ')[0]}</span>
                      <X size={12} strokeWidth={2.5} className="text-[var(--primary)] shrink-0" />
                    </button>
                  );
                })}
              </div>

              {isLoadingAmigos ? (
                <div className="flex justify-center py-5">
                  <LoaderCircle className="animate-spin text-[var(--primary)]" size={24} />
                </div>
              ) : amigosReais.length === 0 ? (
                <div className="rounded-xl bg-[var(--bg-surface)] border border-dashed border-[var(--border-color)] p-4 text-center space-y-1">
                  <UserCheck size={20} className="mx-auto text-[var(--text-secondary)]" />
                  <p className="text-xs font-semibold text-[var(--text-primary)]">
                    Nenhum amigo cadastrado ainda
                  </p>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    Adicione amigos na aba Contatos para poder dividir despesas com eles.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {/* Busca + Filtros rápidos */}
                  <div className="flex items-center gap-2">
                    <div className="flex-1 h-9 bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-xl px-3 flex items-center gap-2 focus-within:border-[var(--primary)] transition-colors">
                      <Search
                        size={14}
                        strokeWidth={2}
                        className="text-[var(--text-secondary)] shrink-0"
                      />
                      <input
                        type="text"
                        placeholder="Buscar amigo..."
                        value={buscaParticipante}
                        onChange={(e) => setBuscaParticipante(e.target.value)}
                        className="bg-transparent w-full text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]"
                      />
                      {buscaParticipante && (
                        <button
                          type="button"
                          onClick={() => setBuscaParticipante('')}
                          className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-0.5 shrink-0"
                        >
                          <X size={13} strokeWidth={2} />
                        </button>
                      )}
                    </div>

                    {totalFavoritosCount > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setFiltroParticipante(
                            filtroParticipante === 'favoritos' ? 'todos' : 'favoritos'
                          )
                        }
                        title="Filtrar favoritos"
                        className={`h-9 px-2.5 rounded-xl text-xs font-semibold border transition-all inline-flex items-center gap-1 shrink-0 active:scale-95 ${
                          filtroParticipante === 'favoritos'
                            ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                            : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-color)]'
                        }`}
                      >
                        <Star
                          size={12}
                          strokeWidth={2}
                          className={
                            filtroParticipante === 'favoritos'
                              ? 'fill-white text-white'
                              : 'fill-[#F59E0B] text-[#F59E0B]'
                          }
                        />
                        <span className="hidden sm:inline">Favoritos</span>
                      </button>
                    )}

                    {selecionados.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setFiltroParticipante(
                            filtroParticipante === 'selecionados' ? 'todos' : 'selecionados'
                          )
                        }
                        className={`h-9 px-2.5 rounded-xl text-xs font-semibold border transition-all shrink-0 active:scale-95 ${
                          filtroParticipante === 'selecionados'
                            ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                            : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-color)]'
                        }`}
                      >
                        {selecionados.length} sel.
                      </button>
                    )}
                  </div>

                  {/* Grade compacta rolável de amigos */}
                  <div
                    data-no-sheet-drag="true"
                    className="max-h-48 overflow-y-auto p-1.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)]"
                  >
                    {amigosParticipantesFiltrados.length === 0 ? (
                      <p className="text-xs text-[var(--text-secondary)] text-center py-4">
                        Nenhum amigo encontrado para este filtro.
                      </p>
                    ) : (
                      <div className="grid grid-cols-2 gap-1.5">
                        {amigosParticipantesFiltrados.map((amigo) => {
                          const isSelected = selecionados.includes(amigo.id);
                          const nomeAmigo = amigo.nome || amigo.name || 'Amigo';
                          const corAmigo = amigo.cor || amigo.color || 'bg-teal-600';
                          const isFav = Boolean(amigo.favorito || amigo.is_favorite);
                          const isVerified = Boolean(amigo.has_account || amigo.is_registered);

                          return (
                            <button
                              key={amigo.id}
                              type="button"
                              onClick={() => toggleAmigo(amigo.id)}
                              className={`flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-xl border text-left transition-all active:scale-[0.97] ${
                                isSelected
                                  ? 'border-[var(--primary)] bg-[var(--primary-light)] text-[var(--text-primary)] shadow-2xs'
                                  : 'border-[var(--border-color)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--primary)]/40'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                <div className="relative shrink-0">
                                  <div
                                    style={
                                      amigo.avatar_url
                                        ? undefined
                                        : { backgroundColor: getAvatarColor(corAmigo) }
                                    }
                                    className="w-7 h-7 rounded-full overflow-hidden flex items-center justify-center text-xs text-white font-bold"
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
                                  {isFav && (
                                    <Star
                                      size={10}
                                      strokeWidth={2.2}
                                      className="absolute -bottom-0.5 -right-0.5 text-[#F59E0B] fill-[#F59E0B] bg-[var(--bg-surface)] rounded-full p-[1px]"
                                    />
                                  )}
                                </div>

                                <div className="min-w-0 flex-1 flex items-center gap-1">
                                  <span
                                    className={`text-xs truncate ${
                                      isSelected
                                        ? 'font-bold text-[var(--text-primary)]'
                                        : 'font-medium'
                                    }`}
                                  >
                                    {nomeAmigo}
                                  </span>
                                  {isVerified && (
                                    <BadgeCheck
                                      size={13}
                                      strokeWidth={2}
                                      className="text-[var(--primary)] shrink-0"
                                    />
                                  )}
                                </div>
                              </div>

                              <div
                                className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 border transition-all ${
                                  isSelected
                                    ? 'bg-[var(--primary)] border-[var(--primary)] text-white scale-105'
                                    : 'border-[var(--border-color)] bg-[var(--bg-surface)]'
                                }`}
                              >
                                {isSelected && <Check size={10} strokeWidth={3} />}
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

            {/* SEÇÃO 4: DIVISÃO & QUEM PAGOU (APARECE DINAMICAMENTE COM PARTICIPANTES) */}
            {selecionados.length > 0 && (
              <div
                ref={splitSectionRef}
                className={`rounded-2xl p-4 border space-y-4 animate-fade-in transition-all ${
                  validationError?.field === 'split'
                    ? 'bg-[var(--rose-bg)] border-[#F43F5E] ring-2 ring-[#F43F5E]/20'
                    : 'bg-[var(--bg-subtle)] border-[var(--border-color)]'
                }`}
              >
                {/* Segmented Control de Divisão */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-primary)]">
                      Como dividir?
                    </span>
                    {splitMode !== 'equal' && (
                      <button
                        type="button"
                        onClick={handleDistribuirIgualNoModoAtual}
                        className="text-[11px] font-semibold text-[var(--primary)] hover:underline inline-flex items-center gap-1"
                      >
                        <RotateCcw size={11} strokeWidth={2.2} />
                        <span>Igualar</span>
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-3 bg-[var(--bg-surface)] p-1 rounded-xl border border-[var(--border-color)] gap-1">
                    <button
                      type="button"
                      onClick={() => handleModeSwitch('equal')}
                      className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all active:scale-95 ${
                        splitMode === 'equal'
                          ? 'bg-[var(--primary)] text-white shadow-xs'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Equal size={13} strokeWidth={2.2} />
                      <span>Igual</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleModeSwitch('percent')}
                      className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all active:scale-95 ${
                        splitMode === 'percent'
                          ? 'bg-[var(--primary)] text-white shadow-xs'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Percent size={13} strokeWidth={2.2} />
                      <span>Por %</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleModeSwitch('amount')}
                      className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all active:scale-95 ${
                        splitMode === 'amount'
                          ? 'bg-[var(--primary)] text-white shadow-xs'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <DollarSign size={13} strokeWidth={2.2} />
                      <span>Valor R$</span>
                    </button>
                  </div>

                  {splitMode === 'equal' ? (
                    <div className="bg-[var(--bg-surface)] rounded-xl px-3.5 py-2.5 border border-[var(--border-color)] flex items-center justify-between gap-2">
                      <span className="text-xs text-[var(--text-secondary)]">
                        Cada um dos <strong className="text-[var(--text-primary)]">{qtdTotalPessoas}</strong> paga
                      </span>
                      <span className="font-display font-bold text-sm text-[var(--primary)] tabular-nums">
                        R$ {moneyConverter(valorPorPessoaIgual)}{' '}
                        <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                          ({(100 / qtdTotalPessoas).toFixed(0)}%)
                        </span>
                      </span>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {/* Barra Visual de Fechamento da Divisão */}
                      <div className="bg-[var(--bg-surface)] rounded-xl p-3 border border-[var(--border-color)] space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-[var(--text-secondary)] font-medium">
                            Total alocado
                          </span>
                          <span
                            className={`font-display font-bold tabular-nums ${
                              isSplitValid
                                ? 'text-[#10B981]'
                                : isSplitExceeded
                                ? 'text-[#F43F5E]'
                                : 'text-[#F59E0B]'
                            }`}
                          >
                            R$ {moneyConverter(somaTotal)} ({somaPercentual}%)
                          </span>
                        </div>

                        <div className="w-full h-2 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              isSplitValid
                                ? 'bg-[#10B981]'
                                : isSplitExceeded
                                ? 'bg-[#F43F5E]'
                                : 'bg-[#F59E0B]'
                            }`}
                            style={{ width: `${splitProgressPercent}%` }}
                          />
                        </div>

                        {!isSplitValid && (
                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            <span
                              className={`text-[11px] font-semibold ${
                                isSplitExceeded ? 'text-[#F43F5E]' : 'text-[#F59E0B]'
                              }`}
                            >
                              {splitMode === 'percent'
                                ? somaPercentual < 100
                                  ? `Faltam ${(100 - somaPercentual).toFixed(1)}%`
                                  : `Passou ${(somaPercentual - 100).toFixed(1)}%`
                                : somaTotal < valorNumerico
                                ? `Falta R$ ${moneyConverter(valorNumerico - somaTotal)}`
                                : `Passou R$ ${moneyConverter(somaTotal - valorNumerico)}`}
                            </span>
                            <button
                              type="button"
                              onClick={handleAjustarRestanteEmVoce}
                              className="text-[11px] font-bold text-[var(--primary)] bg-[var(--primary-light)] px-2.5 py-1 rounded-lg active:scale-95 transition-transform"
                            >
                              Completar em Você
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Linhas individuais */}
                      <div className="space-y-2">
                        {amigosReais
                          .filter((a) => selecionados.includes(a.id))
                          .map((amigo) => {
                            const nomeAmigo = amigo.nome || amigo.name || 'Amigo';
                            const corAmigo = amigo.cor || amigo.color || 'bg-teal-600';
                            const valorCalculado = valoresDevidos[amigo.id] || 0;
                            const pctCalculada =
                              valorNumerico > 0
                                ? ((valorCalculado / valorNumerico) * 100).toFixed(1)
                                : '0';

                            return (
                              <div
                                key={amigo.id}
                                className="flex items-center justify-between bg-[var(--bg-surface)] px-3 py-2 rounded-xl border border-[var(--border-color)] gap-2"
                              >
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  <div
                                    style={
                                      amigo.avatar_url
                                        ? undefined
                                        : { backgroundColor: getAvatarColor(corAmigo) }
                                    }
                                    className="w-7 h-7 rounded-full overflow-hidden flex items-center justify-center text-xs text-white font-bold shrink-0"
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
                                    <p className="text-xs font-semibold text-[var(--text-primary)] truncate">
                                      {nomeAmigo}
                                    </p>
                                    <p className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                                      {splitMode === 'percent'
                                        ? `R$ ${moneyConverter(valorCalculado)}`
                                        : `${pctCalculada}%`}
                                    </p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1 bg-[var(--bg-subtle)] px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] focus-within:border-[var(--primary)] shrink-0">
                                  {splitMode === 'amount' && (
                                    <span className="text-[11px] text-[var(--text-secondary)] font-semibold">
                                      R$
                                    </span>
                                  )}
                                  <input
                                    type="number"
                                    inputMode="decimal"
                                    step="any"
                                    min="0"
                                    value={
                                      splitMode === 'percent'
                                        ? friendPercents[amigo.id] ?? ''
                                        : friendAmounts[amigo.id] ?? ''
                                    }
                                    onChange={(e) =>
                                      splitMode === 'percent'
                                        ? handleFriendPercentChange(amigo.id, e.target.value)
                                        : handleFriendAmountChange(amigo.id, e.target.value)
                                    }
                                    className="w-16 sm:w-20 bg-transparent text-right text-[var(--text-primary)] text-xs font-bold outline-none tabular-nums"
                                  />
                                  {splitMode === 'percent' && (
                                    <span className="text-[11px] text-[var(--primary)] font-bold">
                                      %
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}

                        {/* Linha Você */}
                        <div className="flex items-center justify-between bg-[var(--bg-surface)] px-3 py-2 rounded-xl border border-[var(--primary)]/40 gap-2">
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <div className="w-7 h-7 rounded-full overflow-hidden bg-[var(--primary)] flex items-center justify-center text-xs text-white font-bold shrink-0">
                              {myAvatarUrl ? (
                                <img
                                  src={myAvatarUrl}
                                  alt="Você"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                'V'
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[var(--text-primary)] truncate">
                                Você (Sua parte)
                              </p>
                              <p className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                                {splitMode === 'percent'
                                  ? `R$ ${moneyConverter(selfAmountOwed)}`
                                  : `${
                                      valorNumerico > 0
                                        ? ((selfAmountOwed / valorNumerico) * 100).toFixed(1)
                                        : '0'
                                    }%`}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 bg-[var(--bg-subtle)] px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] focus-within:border-[var(--primary)] shrink-0">
                            {splitMode === 'amount' && (
                              <span className="text-[11px] text-[var(--text-secondary)] font-semibold">
                                R$
                              </span>
                            )}
                            <input
                              type="number"
                              inputMode="decimal"
                              step="any"
                              min="0"
                              value={splitMode === 'percent' ? selfPercent : selfAmount}
                              onChange={(e) => {
                                setHasCustomEdits(true);
                                clearValidationIfField('split');
                                if (splitMode === 'percent') {
                                  setSelfPercent(e.target.value.replace(',', '.'));
                                } else {
                                  setSelfAmount(e.target.value.replace(',', '.'));
                                }
                              }}
                              className="w-16 sm:w-20 bg-transparent text-right text-[var(--text-primary)] text-xs font-bold outline-none tabular-nums"
                            />
                            {splitMode === 'percent' && (
                              <span className="text-[11px] text-[var(--primary)] font-bold">%</span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Quem Pagou a Conta? */}
                <div className="pt-3 border-t border-[var(--border-color)] space-y-2.5">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-primary)] flex items-center gap-1.5">
                    <Wallet size={14} strokeWidth={2.2} className="text-[var(--primary)]" />
                    <span>Quem pagou a conta?</span>
                  </label>

                  <div
                    data-horizontal-scroll="true"
                    className="flex gap-1.5 overflow-x-auto pb-0.5 scrollbar-hide"
                  >
                    <button
                      type="button"
                      onClick={() => setPaidByFriendId('')}
                      className={`pl-2 pr-3 py-1.5 rounded-full text-xs font-semibold border transition-all shrink-0 inline-flex items-center gap-1.5 active:scale-95 ${
                        paidByFriendId === ''
                          ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs'
                          : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <div className="w-5 h-5 rounded-full overflow-hidden bg-white/20 flex items-center justify-center text-[10px] font-bold shrink-0">
                        {myAvatarUrl ? (
                          <img src={myAvatarUrl} alt="Você" className="w-full h-full object-cover" />
                        ) : (
                          'V'
                        )}
                      </div>
                      <span>Você</span>
                    </button>

                    {amigosSelecionadosObjetos.map((amigo) => {
                      const nomeAmigo = amigo.nome || amigo.name || 'Amigo';
                      const corAmigo = amigo.cor || amigo.color || 'bg-teal-600';
                      const isPayer = paidByFriendId === amigo.id;
                      return (
                        <button
                          key={amigo.id}
                          type="button"
                          onClick={() => setPaidByFriendId(amigo.id)}
                          className={`pl-1.5 pr-3 py-1.5 rounded-full text-xs font-semibold border transition-all shrink-0 inline-flex items-center gap-1.5 active:scale-95 ${
                            isPayer
                              ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-xs'
                              : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <div
                            style={
                              amigo.avatar_url
                                ? undefined
                                : { backgroundColor: getAvatarColor(corAmigo) }
                            }
                            className="w-5 h-5 rounded-full overflow-hidden flex items-center justify-center text-[10px] text-white font-bold shrink-0"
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
                          <span className="truncate max-w-[100px]">{nomeAmigo.split(' ')[0]}</span>
                          {(amigo.has_account || amigo.is_registered) && (
                            <BadgeCheck
                              size={12}
                              strokeWidth={2}
                              className={
                                isPayer ? 'text-white shrink-0' : 'text-[var(--primary)] shrink-0'
                              }
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* Resumo do Resultado Financeiro (Heurística #1) */}
                  {hasValor && (
                    <div
                      className={`rounded-xl px-3 py-2 text-xs font-medium flex items-center justify-between gap-2 border ${
                        paidByFriendId === ''
                          ? 'bg-[var(--emerald-bg)] border-[var(--emerald-border)] text-[var(--emerald-text)]'
                          : 'bg-[var(--rose-bg)] border-[var(--rose-border)] text-[var(--rose-text)]'
                      }`}
                    >
                      {paidByFriendId === '' ? (
                        <>
                          <span>
                            Você recebe de{' '}
                            <strong>
                              {selecionados.length}{' '}
                              {selecionados.length === 1 ? 'amigo' : 'amigos'}
                            </strong>
                          </span>
                          <strong className="font-display text-sm tabular-nums shrink-0">
                            + R$ {moneyConverter(totalOutrosDevem)}
                          </strong>
                        </>
                      ) : (
                        <>
                          <span>
                            Você vai dever para <strong>{pagadorFirstName}</strong>
                          </span>
                          <strong className="font-display text-sm tabular-nums shrink-0">
                            - R$ {moneyConverter(selfAmountOwed)}
                          </strong>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* ==============================================================
              3. RODAPÉ FIXO COM VALIDAÇÃO INLINE + CTA DINÂMICO
             ============================================================== */}
          <div className="px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom,0px))] border-t border-[var(--border-color)] bg-[var(--bg-surface)] space-y-2.5 shrink-0">
            {validationError && (
              <div
                key={shakeKey}
                role="alert"
                className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--rose-bg)] border border-[var(--rose-border)] text-[var(--rose-text)] text-xs font-semibold animate-shake"
              >
                <AlertCircle size={15} strokeWidth={2.2} className="shrink-0" />
                <span className="leading-snug">{validationError.message}</span>
              </div>
            )}

            <button
              type="button"
              onClick={handleSalvarCorrida}
              disabled={isSaving}
              className={`w-full h-12 rounded-2xl font-display font-bold text-sm sm:text-base flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-md ${
                isFormReady
                  ? 'bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white'
                  : 'bg-[var(--primary)]/85 hover:bg-[var(--primary)] text-white'
              } disabled:opacity-60`}
            >
              {isSaving ? (
                <>
                  <LoaderCircle className="animate-spin" size={19} strokeWidth={2.2} />
                  <span>Salvando...</span>
                </>
              ) : isEditing ? (
                <>
                  <Check size={18} strokeWidth={2.5} />
                  <span>
                    Salvar Alterações{hasValor ? ` • R$ ${moneyConverter(valorNumerico)}` : ''}
                  </span>
                </>
              ) : isFormReady ? (
                <>
                  <span>Rachar R$ {moneyConverter(valorNumerico)}</span>
                  <ArrowRight size={18} strokeWidth={2.4} />
                </>
              ) : (
                <>
                  <span>{missingHint || 'Rachar Despesa'}</span>
                  <ArrowRight size={16} strokeWidth={2.2} className="opacity-80" />
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Modal dedicado de Criação/Edição de Categoria & Ícone */}
      <TagIconPickerModal
        isOpen={isTagEditorOpen}
        editingTag={editingTagObj}
        initialName={tagEditorPrefillName}
        initialIconKey={selectedTagIconKey}
        onClose={() => {
          setIsTagEditorOpen(false);
          setEditingTagObj(null);
        }}
        onSave={handleSaveTagFromEditor}
        onDelete={handleDeleteCustomTag}
      />
    </>,
    document.body
  );
}
