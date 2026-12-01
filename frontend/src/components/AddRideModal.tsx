// src/components/AddRideModal.tsx
import {
  createElement,
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
} from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  ArrowLeft,
  ArrowRight,
  Check,
  LoaderCircle,
  UsersRound,
  Wallet,
  Percent,
  DollarSign,
  Equal,
  BadgeCheck,
  Plus,
  Pencil,
  RotateCcw,
  Search,
  Star,
  Calendar,
  AlertCircle,
  SlidersHorizontal,
  UserCheck,
  UserPlus,
  Sparkles,
  Receipt,
  Tag,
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
import { AddFriendModal } from './AddFriendModal';

export interface AddRideModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  rideToEdit?: Corrida | null;
  defaultGroupId?: string | null;
  defaultTag?: string | null;
  defaultTitle?: string | null;
  defaultDate?: string | null;
}

type SplitMode = 'equal' | 'percent' | 'amount';
type RideStep = 0 | 1 | 2 | 3;

const QUICK_AMOUNT_NUDGES = [10, 25, 50, 100];

const RIDE_STEPS: Array<{ index: RideStep; label: string; title: string; subtitle: string }> = [
  {
    index: 0,
    label: 'Valor',
    title: 'Quanto deu a conta?',
    subtitle: 'Comece informando o valor total da despesa',
  },
  {
    index: 1,
    label: 'Pessoas',
    title: 'Com quem dividir?',
    subtitle: 'Escolha participantes, formato de divisão e quem pagou',
  },
  {
    index: 2,
    label: 'Detalhes',
    title: 'Detalhes do racha',
    subtitle: 'Adicione descrição, categoria e data da despesa',
  },
  {
    index: 3,
    label: 'Prévia',
    title: 'Revise antes de salvar',
    subtitle: 'Confira como o racha vai aparecer para todos',
  },
];

const EDIT_TABS: Array<{ index: RideStep; label: string }> = [
  { index: 3, label: 'Resumo' },
  { index: 0, label: 'Valor' },
  { index: 1, label: 'Pessoas' },
  { index: 2, label: 'Detalhes' },
];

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

const formatDisplayDate = (isoDate: string) => {
  if (!isoDate) return '';
  if (isoDate === getTodayDate()) return 'Hoje';
  if (isoDate === getYesterdayDate()) return 'Ontem';
  const parts = isoDate.slice(0, 10).split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

function computeInitialRideState(
  rideToEdit?: Corrida | null,
  defaultGroupId?: string | null,
  defaultTag?: string | null,
  defaultTitle?: string | null,
  defaultDate?: string | null
) {
  const loadedTags = getCustomTags();

  if (rideToEdit) {
    const totalNum = Number(rideToEdit.valorTotal || 0);
    const editTag = rideToEdit.tag || 'Uber';
    const pIds = rideToEdit.participantesIds || [];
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

    return {
      valor: totalNum.toLocaleString('pt-BR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
      data: rideToEdit.data || getTodayDate(),
      selecionados: pIds,
      titulo: rideToEdit.titulo || '',
      tag: editTag,
      selectedTagIconKey: getTagIconKey(editTag),
      tagManuallyPicked: true,
      groupId: rideToEdit.groupId || '',
      paidByFriendId: rideToEdit.paidByFriendId || '',
      splitMode: (temCustom ? 'amount' : 'equal') as SplitMode,
      hasCustomEdits: temCustom,
      friendAmounts: nextAmt,
      selfAmount: selfOwed.toFixed(2),
      friendPercents: nextPct,
      selfPercent: totalNum > 0 ? ((selfOwed / totalNum) * 100).toFixed(1) : '0',
    };
  }

  const matchedDefaultTag = defaultTag
    ? loadedTags.find((t) => t.name.toLowerCase() === defaultTag.trim().toLowerCase())
    : null;
  const initialTag =
    matchedDefaultTag?.name || defaultTag?.trim() || loadedTags[0]?.name || 'Uber';
  const initialIcon =
    matchedDefaultTag?.iconKey ||
    (defaultTag ? inferIconKeyFromText(defaultTag) : loadedTags[0]?.iconKey || 'car');

  return {
    valor: '',
    data: defaultDate && /^\d{4}-\d{2}-\d{2}$/.test(defaultDate) ? defaultDate : getTodayDate(),
    selecionados: [] as string[],
    titulo: defaultTitle?.trim() || '',
    tag: initialTag,
    selectedTagIconKey: initialIcon,
    tagManuallyPicked: Boolean(defaultTag),
    groupId: defaultGroupId || '',
    paidByFriendId: '',
    splitMode: 'equal' as SplitMode,
    hasCustomEdits: false,
    friendAmounts: {} as Record<string, string>,
    selfAmount: '',
    friendPercents: {} as Record<string, string>,
    selfPercent: '',
  };
}

export function AddRideModal({
  isOpen,
  onClose,
  onSuccess,
  rideToEdit,
  defaultGroupId,
  defaultTag,
  defaultTitle,
  defaultDate,
}: AddRideModalProps) {
  if (!isOpen) return null;

  const sessionKey = rideToEdit
    ? `edit:${rideToEdit.id}`
    : `new:${defaultGroupId || ''}:${defaultTag || ''}:${defaultTitle || ''}:${defaultDate || ''}`;

  return (
    <AddRideFlowContent
      key={sessionKey}
      onClose={onClose}
      onSuccess={onSuccess}
      rideToEdit={rideToEdit}
      defaultGroupId={defaultGroupId}
      defaultTag={defaultTag}
      defaultTitle={defaultTitle}
      defaultDate={defaultDate}
    />
  );
}

interface AddRideFlowContentProps {
  onClose: () => void;
  onSuccess?: () => void;
  rideToEdit?: Corrida | null;
  defaultGroupId?: string | null;
  defaultTag?: string | null;
  defaultTitle?: string | null;
  defaultDate?: string | null;
}

function AddRideFlowContent({
  onClose,
  onSuccess,
  rideToEdit,
  defaultGroupId,
  defaultTag,
  defaultTitle,
  defaultDate,
}: AddRideFlowContentProps) {
  const initial = useMemo(
    () =>
      computeInitialRideState(rideToEdit, defaultGroupId, defaultTag, defaultTitle, defaultDate),
    // Computed once per mounted sessionKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const isEditing = !!rideToEdit;

  // Ao criar: começa na etapa 0 (Valor). Ao editar: abre direto no Resumo (3) com abas livres.
  const [step, setStep] = useState<RideStep>(isEditing ? 3 : 0);

  // Campos principais
  const [valor, setValor] = useState(initial.valor);
  const [data, setData] = useState(initial.data);
  const [selecionados, setSelecionados] = useState<string[]>(initial.selecionados);
  const [titulo, setTitulo] = useState(initial.titulo);
  const [tag, setTag] = useState(initial.tag);
  const [selectedTagIconKey, setSelectedTagIconKey] = useState<string>(
    initial.selectedTagIconKey
  );
  const [tagManuallyPicked, setTagManuallyPicked] = useState(initial.tagManuallyPicked);
  const [groupId, setGroupId] = useState<string>(initial.groupId);
  const [paidByFriendId, setPaidByFriendId] = useState<string>(initial.paidByFriendId);
  const [myAvatarUrl, setMyAvatarUrl] = useState<string | null>(null);
  const [myName, setMyName] = useState<string>('Você');

  // Títulos pré-configurados e Tags customizadas
  const [presetTitles, setPresetTitles] = useState<string[]>(() => getPresetTitles());
  const [isManagingTitles, setIsManagingTitles] = useState(false);
  const [newPresetTitleInput, setNewPresetTitleInput] = useState('');

  const [customTags, setCustomTags] = useState<CustomTagItem[]>(() => getCustomTags());
  const [isManagingTags, setIsManagingTags] = useState(false);
  const [isTagEditorOpen, setIsTagEditorOpen] = useState(false);
  const [editingTagObj, setEditingTagObj] = useState<CustomTagItem | null>(null);
  const [tagEditorPrefillName, setTagEditorPrefillName] = useState('');

  // Busca e filtro rápido de participantes + modal de novo amigo
  const [buscaParticipante, setBuscaParticipante] = useState('');
  const [filtroParticipante, setFiltroParticipante] = useState<
    'todos' | 'favoritos' | 'selecionados'
  >('todos');
  const [isAddFriendOpen, setIsAddFriendOpen] = useState(false);

  // Modo de divisão
  const [splitMode, setSplitMode] = useState<SplitMode>(initial.splitMode);
  const [hasCustomEdits, setHasCustomEdits] = useState(initial.hasCustomEdits);
  const [friendPercents, setFriendPercents] = useState<Record<string, string>>(
    initial.friendPercents
  );
  const [selfPercent, setSelfPercent] = useState<string>(initial.selfPercent);
  const [friendAmounts, setFriendAmounts] = useState<Record<string, string>>(
    initial.friendAmounts
  );
  const [selfAmount, setSelfAmount] = useState<string>(initial.selfAmount);

  // Dados & Status
  const [amigosReais, setAmigosReais] = useState<Amigo[]>([]);
  const [grupos, setGrupos] = useState<Grupo[]>([]);
  const [isLoadingAmigos, setIsLoadingAmigos] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  // Feedback de validação inline
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [shakeKey, setShakeKey] = useState(0);

  // Refs
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const amountInputRef = useRef<HTMLInputElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const defaultGroupAppliedRef = useRef(false);

  const valorNumerico = valor ? parseFloat(valor.replace(/\./g, '').replace(',', '.')) : 0;

  const inicializarDivisaoIgual = useCallback((ids: string[], total: number) => {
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
  }, []);

  const carregarDados = useCallback(async () => {
    try {
      const [dadosAmigos, dadosGrupos, sessionUser] = await Promise.all([
        dbService.amigos.getBasicList(),
        dbService.grupos.getAll(),
        dbService.auth.getSessionUser(),
      ]);
      setAmigosReais(dadosAmigos);
      setGrupos(dadosGrupos);
      setMyAvatarUrl(sessionUser?.avatar_url || null);
      if (sessionUser?.name) {
        setMyName(sessionUser.name.split(' ')[0]);
      }

      if (!rideToEdit && defaultGroupId && !defaultGroupAppliedRef.current) {
        defaultGroupAppliedRef.current = true;
        const g = dadosGrupos.find((grp) => grp.id === defaultGroupId);
        if (g && g.members) {
          const fIds = g.members.filter((m) => m.friend?.id).map((m) => m.friend!.id);
          if (fIds.length > 0) {
            setSelecionados(fIds);
            inicializarDivisaoIgual(fIds, 0);
          }
        }
      }
    } finally {
      setIsLoadingAmigos(false);
    }
  }, [rideToEdit, defaultGroupId, inicializarDivisaoIgual]);

  useEffect(() => {
    carregarDados();
  }, [carregarDados]);

  // Foco suave no campo principal de cada etapa
  useEffect(() => {
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    if (step === 0 && !isEditing) {
      const timer = setTimeout(() => amountInputRef.current?.focus(), 80);
      return () => clearTimeout(timer);
    }
    if (step === 2 && !titulo.trim()) {
      const timer = setTimeout(() => titleInputRef.current?.focus(), 80);
      return () => clearTimeout(timer);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  // Botão voltar físico / ESC: no modo criar volta etapa; no modo editar volta ao Resumo antes de fechar
  const handleHardwareBack = useCallback(() => {
    setErrorMessage(null);
    if (isEditing) {
      if (step !== 3) {
        setStep(3);
      } else {
        onClose();
      }
      return;
    }
    if (step > 0) {
      setStep((prev) => (prev > 0 ? ((prev - 1) as RideStep) : 0));
    } else {
      onClose();
    }
  }, [isEditing, step, onClose]);

  // Registra na pilha global de modais (bloqueia swipe de abas e controla Voltar/ESC)
  useModalBackHandler(!isTagEditorOpen && !isAddFriendOpen, handleHardwareBack);

  const showError = (message: string) => {
    setErrorMessage(message);
    setShakeKey((k) => k + 1);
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
      setErrorMessage(null);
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
    if (val.trim()) setErrorMessage(null);

    if (!tagManuallyPicked && val.trim().length >= 3) {
      const lower = val.trim().toLowerCase();
      const matchedTag = customTags.find(
        (t) =>
          lower.includes(t.name.toLowerCase()) || t.name.toLowerCase().includes(lower)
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
    setPresetTitles(removePresetTitle(titleToRemove));
  };

  const handleResetPresetTitles = () => {
    setPresetTitles(resetPresetTitlesToDefault());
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
    setCustomTags(resetCustomTagsToDefault());
  };

  const handleGroupChange = (newGroupId: string) => {
    setGroupId(newGroupId);
    if (newGroupId) {
      const g = grupos.find((grp) => grp.id === newGroupId);
      if (g && g.members) {
        const fIds = g.members.filter((m) => m.friend?.id).map((m) => m.friend!.id);
        if (fIds.length > 0) {
          setSelecionados(fIds);
          setErrorMessage(null);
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
      setErrorMessage(null);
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
    setErrorMessage(null);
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
    setErrorMessage(null);
    setFriendPercents((prev) => ({ ...prev, [friendId]: cleaned }));
  };

  const handleFriendAmountChange = (friendId: string, rawVal: string) => {
    const cleaned = rawVal.replace(',', '.');
    setHasCustomEdits(true);
    setErrorMessage(null);
    setFriendAmounts((prev) => ({ ...prev, [friendId]: cleaned }));
  };

  const handleAjustarRestanteEmVoce = () => {
    setHasCustomEdits(true);
    setErrorMessage(null);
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
    setErrorMessage(null);
    inicializarDivisaoIgual(selecionados, valorNumerico);
  };

  // Cálculos da divisão
  const qtdTotalPessoas = selecionados.length + 1;
  const valorPorPessoaIgual = valorNumerico > 0 ? valorNumerico / qtdTotalPessoas : 0;

  const { valoresDevidos, selfAmountOwed, somaTotal, somaPercentual } = useMemo(() => {
    const devidos: Record<string, number> = {};
    if (splitMode === 'equal') {
      const parte = valorNumerico / (selecionados.length + 1);
      selecionados.forEach((id) => {
        devidos[id] = Number(parte.toFixed(2));
      });
      return {
        valoresDevidos: devidos,
        selfAmountOwed: Number(parte.toFixed(2)),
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
        devidos[id] = vlr;
        somaReais += vlr;
      });
      const sPct = parseFloat(selfPercent || '0') || 0;
      somaPct += sPct;
      const selfOwed = Number(((valorNumerico * sPct) / 100).toFixed(2));
      somaReais += selfOwed;
      return {
        valoresDevidos: devidos,
        selfAmountOwed: selfOwed,
        somaTotal: Number(somaReais.toFixed(2)),
        somaPercentual: Number(somaPct.toFixed(1)),
      };
    }

    let somaReais = 0;
    selecionados.forEach((id) => {
      const vlr = Number((parseFloat(friendAmounts[id] || '0') || 0).toFixed(2));
      devidos[id] = vlr;
      somaReais += vlr;
    });
    const selfOwed = Number((parseFloat(selfAmount || '0') || 0).toFixed(2));
    somaReais += selfOwed;
    const somaPct =
      valorNumerico > 0 ? Number(((somaReais / valorNumerico) * 100).toFixed(1)) : 0;

    return {
      valoresDevidos: devidos,
      selfAmountOwed: selfOwed,
      somaTotal: Number(somaReais.toFixed(2)),
      somaPercentual: somaPct,
    };
  }, [splitMode, valorNumerico, selecionados, friendPercents, selfPercent, friendAmounts, selfAmount]);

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

  const hasValor = valorNumerico > 0;
  const hasParticipantes = selecionados.length > 0;
  const hasTitulo = titulo.trim().length > 0;

  const isSplitValid =
    splitMode === 'equal' ||
    (splitMode === 'percent' && Math.abs(somaPercentual - 100) <= 0.5) ||
    (splitMode === 'amount' && Math.abs(somaTotal - valorNumerico) <= 0.1);

  const splitProgressPercent =
    splitMode === 'percent'
      ? Math.min(100, Math.max(0, somaPercentual))
      : valorNumerico > 0
      ? Math.min(100, Math.max(0, (somaTotal / valorNumerico) * 100))
      : 0;

  const isSplitExceeded =
    (splitMode === 'percent' && somaPercentual > 100.5) ||
    (splitMode === 'amount' && valorNumerico > 0 && somaTotal > valorNumerico + 0.1);

  const totalOutrosDevem = Math.max(0, Number((valorNumerico - selfAmountOwed).toFixed(2)));
  const pagadorAmigo = paidByFriendId
    ? amigosReais.find((a) => a.id === paidByFriendId)
    : null;
  const pagadorFirstName = (pagadorAmigo?.nome || pagadorAmigo?.name || 'Amigo').split(' ')[0];
  const grupoSelecionado = groupId ? grupos.find((g) => g.id === groupId) : null;

  const todayIso = getTodayDate();
  const yesterdayIso = getYesterdayDate();
  const isCustomDate = data !== todayIso && data !== yesterdayIso;

  const canSaveCurrentTitleAsPreset =
    titulo.trim().length > 0 &&
    !presetTitles.some((t) => t.toLowerCase() === titulo.trim().toLowerCase());

  const validateStep = (targetStep: RideStep): boolean => {
    if (targetStep === 0) {
      if (!hasValor) {
        showError('Informe o valor total da despesa para continuar.');
        return false;
      }
      return true;
    }
    if (targetStep === 1) {
      if (!hasParticipantes) {
        showError('Selecione pelo menos 1 amigo para dividir esta despesa.');
        return false;
      }
      if (splitMode === 'percent' && Math.abs(somaPercentual - 100) > 0.5) {
        showError(
          `A divisão está em ${somaPercentual}%. Ajuste para 100% ou toque em "Completar em Você".`
        );
        return false;
      }
      if (splitMode === 'amount' && Math.abs(somaTotal - valorNumerico) > 0.1) {
        showError(
          `A soma individual (R$ ${moneyConverter(somaTotal)}) precisa fechar em R$ ${moneyConverter(
            valorNumerico
          )}.`
        );
        return false;
      }
      return true;
    }
    if (targetStep === 2) {
      if (!hasTitulo) {
        showError('Adicione uma descrição curta para identificar este racha.');
        return false;
      }
      return true;
    }
    return true;
  };

  const handleGoNext = () => {
    setErrorMessage(null);
    if (!validateStep(step)) return;
    if (step < 3) {
      setStep((prev) => (prev + 1) as RideStep);
    }
  };

  const handleGoToStep = (target: RideStep) => {
    setErrorMessage(null);
    if (target <= step) {
      setStep(target);
      return;
    }
    // Valida todas as etapas intermediárias antes de pular à frente
    for (let s = 0; s < target; s++) {
      if (!validateStep(s as RideStep)) {
        setStep(s as RideStep);
        return;
      }
    }
    setStep(target);
  };

  const handleSalvarCorrida = async () => {
    if (!validateStep(0)) {
      setStep(0);
      return;
    }
    if (!validateStep(1)) {
      setStep(1);
      return;
    }
    if (!validateStep(2)) {
      setStep(2);
      return;
    }

    setErrorMessage(null);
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
        valorTotal: valorNumerico,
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
      showError('Não foi possível salvar o racha agora. Tente novamente.');
    } finally {
      setIsSaving(false);
    }
  };

  const currentStepMeta = RIDE_STEPS[step];
  const splitModeLabel =
    splitMode === 'equal'
      ? 'Divisão igual'
      : splitMode === 'percent'
      ? 'Por porcentagem'
      : 'Valores exatos';

  return createPortal(
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-ride-flow-title"
        onClick={(e) => e.stopPropagation()}
        className="fixed inset-0 z-[70] bg-[var(--bg-app)] flex flex-col animate-fade-in"
      >
        {/* ==============================================================
            1. CABEÇALHO FIXO FULL-SCREEN COM STEPPER / ABAS DE EDIÇÃO
           ============================================================== */}
        <header className="bg-[var(--bg-surface)] border-b border-[var(--border-color)] pt-[max(2rem,calc(env(safe-area-inset-top,0px)+0.75rem))] pb-3 px-4 sm:px-6 shrink-0">
          <div className="max-w-xl mx-auto w-full space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={handleHardwareBack}
                  aria-label={isEditing ? (step !== 3 ? 'Voltar ao resumo' : 'Fechar') : step > 0 ? 'Voltar etapa' : 'Fechar'}
                  className="w-9 h-9 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)] text-[var(--text-primary)] hover:border-[var(--primary)]/50 flex items-center justify-center transition-colors active:scale-95 shrink-0"
                >
                  {(isEditing ? step !== 3 : step > 0) ? (
                    <ArrowLeft size={18} strokeWidth={2.2} />
                  ) : (
                    <X size={18} strokeWidth={2.2} />
                  )}
                </button>

                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--primary)] leading-snug">
                    {isEditing ? 'Editar racha' : `Novo racha · Etapa ${step + 1} de 4`}
                  </p>
                  <h2
                    id="add-ride-flow-title"
                    className="font-display font-bold text-base sm:text-lg text-[var(--text-primary)] leading-tight mt-0.5 truncate"
                  >
                    {isEditing
                      ? step === 3
                        ? titulo.trim() || 'Resumo do racha'
                        : currentStepMeta.title
                      : currentStepMeta.title}
                  </h2>
                </div>
              </div>

              {(isEditing ? step !== 3 : step > 0) && (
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

            {isEditing ? (
              /* Modo Edição: 4 abas livres com acesso imediato a qualquer seção */
              <div className="grid grid-cols-4 gap-1 bg-[var(--bg-subtle)] p-1 rounded-xl border border-[var(--border-color)]">
                {EDIT_TABS.map((t) => {
                  const isActive = step === t.index;
                  return (
                    <button
                      key={t.index}
                      type="button"
                      onClick={() => {
                        setErrorMessage(null);
                        setStep(t.index);
                      }}
                      className={`h-8 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                        isActive
                          ? 'bg-[var(--primary)] text-white shadow-xs'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
            ) : (
              /* Modo Criação: trilha progressiva em 4 etapas */
              <div className="grid grid-cols-4 gap-1.5">
                {RIDE_STEPS.map((s) => {
                  const isActive = step === s.index;
                  const isCompleted =
                    (s.index === 0 && hasValor && step > 0) ||
                    (s.index === 1 && hasParticipantes && isSplitValid && step > 1) ||
                    (s.index === 2 && hasTitulo && step > 2);
                  const canJump =
                    s.index <= step ||
                    (s.index === 1 && hasValor) ||
                    (s.index === 2 && hasValor && hasParticipantes && isSplitValid) ||
                    (s.index === 3 && hasValor && hasParticipantes && isSplitValid && hasTitulo);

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
            2. CORPO PRINCIPAL DA ETAPA ATIVA
           ============================================================== */}
        <main
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 sm:py-6"
        >
          <div className="max-w-xl mx-auto w-full">
            {/* ------------------------------------------------------------
                ETAPA 1: VALOR
               ------------------------------------------------------------ */}
            {step === 0 && (
              <div className="space-y-6 animate-fade-in py-2 sm:py-6">
                <div
                  onClick={() => amountInputRef.current?.focus()}
                  className="bg-[var(--bg-surface)] border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] rounded-3xl p-6 sm:p-8 text-center space-y-5 cursor-text transition-colors shadow-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--text-secondary)]">
                      Valor total da despesa
                    </span>
                    {hasValor && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          applyNumericAmount(0);
                        }}
                        className="text-xs font-semibold text-[var(--text-secondary)] hover:text-[#F43F5E] inline-flex items-center gap-1 transition-colors"
                      >
                        <RotateCcw size={12} strokeWidth={2.2} />
                        <span>Zerar</span>
                      </button>
                    )}
                  </div>

                  <div className="flex items-baseline justify-center gap-2 py-5">
                    <span className="font-display font-bold text-3xl sm:text-4xl text-[var(--text-secondary)] select-none shrink-0">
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
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && hasValor) {
                          e.preventDefault();
                          handleGoNext();
                        }
                      }}
                      style={{ width: `${Math.max(4.5, (valor || '0,00').length + 0.9)}ch` }}
                      className="input-display bg-transparent min-w-[130px] max-w-[82%] text-center font-display font-extrabold text-[48px] sm:text-[60px] tracking-tight text-[var(--text-primary)] outline-none tabular-nums placeholder:text-[var(--text-muted)] leading-none"
                    />
                  </div>

                  {/* Atalhos rápidos de soma */}
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="flex items-center justify-center flex-wrap gap-2 pt-1"
                  >
                    {QUICK_AMOUNT_NUDGES.map((inc) => (
                      <button
                        key={inc}
                        type="button"
                        onClick={() => handleQuickAmountNudge(inc)}
                        className="h-10 px-4 rounded-full bg-[var(--bg-subtle)] border border-[var(--border-color)] hover:border-[var(--primary)] text-sm font-bold text-[var(--text-primary)] hover:text-[var(--primary)] tabular-nums transition-colors active:scale-95"
                      >
                        +R$ {inc}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Dica contextual ou resumo caso já existam participantes pré-carregados */}
                {hasValor && hasParticipantes ? (
                  <div className="rounded-2xl bg-[var(--primary-light)] border border-[var(--primary)]/20 px-4 py-3.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Sparkles size={16} strokeWidth={2.2} className="text-[var(--primary)] shrink-0" />
                      <span className="text-xs sm:text-sm font-semibold text-[var(--primary)]">
                        {splitMode === 'equal'
                          ? `${qtdTotalPessoas} pessoas já selecionadas`
                          : `Divisão personalizada · ${qtdTotalPessoas} pessoas`}
                      </span>
                    </div>
                    <strong className="text-base font-display font-extrabold text-[var(--primary)] tabular-nums shrink-0">
                      {splitMode === 'equal'
                        ? `R$ ${moneyConverter(valorPorPessoaIgual)} / pessoa`
                        : `Você: R$ ${moneyConverter(selfAmountOwed)}`}
                    </strong>
                  </div>
                ) : (
                  <p className="text-center text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed px-2">
                    Na próxima etapa você escolhe quem participou e como dividir esse valor.
                  </p>
                )}
              </div>
            )}

            {/* ------------------------------------------------------------
                ETAPA 2: PESSOAS E DIVISÃO
               ------------------------------------------------------------ */}
            {step === 1 && (
              <div className="space-y-4 animate-fade-in">
                {/* Resumo compacto do valor da Etapa 1 */}
                <div className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-2xl px-4 py-3.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[11px] font-semibold text-[var(--text-secondary)] block">
                      Valor a dividir
                    </span>
                    <span className="text-xl sm:text-2xl font-display font-extrabold text-[var(--text-primary)] tabular-nums">
                      R$ {moneyConverter(valorNumerico)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {hasParticipantes && (
                      <span className="px-3 py-1 rounded-full bg-[var(--primary-light)] text-[var(--primary)] text-xs sm:text-sm font-bold tabular-nums whitespace-nowrap">
                        {splitMode === 'equal'
                          ? `R$ ${moneyConverter(valorPorPessoaIgual)}/pessoa`
                          : `${qtdTotalPessoas} pessoas`}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setStep(0)}
                      className="text-xs font-semibold text-[var(--primary)] hover:underline px-1.5 py-1 whitespace-nowrap"
                    >
                      Alterar
                    </button>
                  </div>
                </div>

                {/* Bloco 1: Seleção de Grupo e Participantes */}
                <section className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-2xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <UsersRound size={16} strokeWidth={2.2} className="text-[var(--primary)] shrink-0" />
                      <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] whitespace-nowrap">
                        Participantes ({qtdTotalPessoas})
                      </h3>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setIsAddFriendOpen(true)}
                        className="h-8 px-2.5 rounded-lg bg-[var(--primary-light)] text-[var(--primary)] hover:opacity-90 text-xs font-semibold inline-flex items-center gap-1 transition-opacity whitespace-nowrap"
                      >
                        <UserPlus size={12} strokeWidth={2.2} />
                        <span>Novo amigo</span>
                      </button>
                      {amigosReais.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            if (selecionados.length === amigosReais.length) {
                              setSelecionados([]);
                              setPaidByFriendId('');
                            } else {
                              const todosIds = amigosReais.map((a) => a.id);
                              setSelecionados(todosIds);
                              setErrorMessage(null);
                              inicializarDivisaoIgual(todosIds, valorNumerico);
                            }
                          }}
                          className="text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--primary)] whitespace-nowrap"
                        >
                          {selecionados.length === amigosReais.length ? 'Limpar' : 'Todos'}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Atalho de Grupos */}
                  {grupos.length > 0 && (
                    <div className="space-y-1.5">
                      <span className="text-[11px] font-semibold text-[var(--text-secondary)] block">
                        Puxar de um grupo
                      </span>
                      <div
                        data-horizontal-scroll="true"
                        className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-hide"
                      >
                        <button
                          type="button"
                          onClick={() => handleGroupChange('')}
                          className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors shrink-0 active:scale-95 ${
                            groupId === ''
                              ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                              : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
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
                              className={`pl-1.5 pr-3 py-1 rounded-full text-xs font-semibold border transition-colors shrink-0 inline-flex items-center gap-1.5 active:scale-95 ${
                                isSelectedGroup
                                  ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                                  : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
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
                              <span className="max-w-[120px] truncate">{g.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Chips dos selecionados */}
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
                          className="inline-flex items-center gap-1.5 pl-1.5 pr-2 py-1 rounded-full bg-[var(--bg-subtle)] border border-[var(--primary)]/40 text-[var(--text-primary)] text-xs font-semibold shrink-0 active:scale-95 transition-colors"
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
                          <span>{nomeAmigo.split(' ')[0]}</span>
                          <X size={12} strokeWidth={2.5} className="text-[var(--primary)] shrink-0" />
                        </button>
                      );
                    })}
                  </div>

                  {/* Lista de amigos */}
                  {isLoadingAmigos ? (
                    <div className="flex justify-center py-6">
                      <LoaderCircle className="animate-spin text-[var(--primary)]" size={24} />
                    </div>
                  ) : amigosReais.length === 0 ? (
                    <div className="rounded-xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-color)] p-5 text-center space-y-2">
                      <UserCheck size={22} className="mx-auto text-[var(--text-secondary)]" />
                      <p className="text-xs font-semibold text-[var(--text-primary)]">
                        Nenhum amigo cadastrado ainda
                      </p>
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        Cadastre alguém agora mesmo para dividir esta despesa.
                      </p>
                      <button
                        type="button"
                        onClick={() => setIsAddFriendOpen(true)}
                        className="mt-1 h-9 px-4 rounded-xl bg-[var(--primary)] text-white text-xs font-semibold inline-flex items-center gap-1.5 active:scale-95"
                      >
                        <UserPlus size={14} strokeWidth={2.2} />
                        <span>Adicionar amigo</span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-10 bg-[var(--bg-subtle)] border border-[var(--border-color)] rounded-xl px-3 flex items-center gap-2 focus-within:border-[var(--primary)] transition-colors">
                          <Search
                            size={15}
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
                      </div>

                      {/* Filtros rápidos */}
                      {(totalFavoritosCount > 0 || selecionados.length > 0) && (
                        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide">
                          <button
                            type="button"
                            onClick={() => setFiltroParticipante('todos')}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors shrink-0 ${
                              filtroParticipante === 'todos'
                                ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                                : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)]'
                            }`}
                          >
                            Todos ({amigosReais.length})
                          </button>
                          {totalFavoritosCount > 0 && (
                            <button
                              type="button"
                              onClick={() => setFiltroParticipante('favoritos')}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors shrink-0 inline-flex items-center gap-1 ${
                                filtroParticipante === 'favoritos'
                                  ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                                  : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)]'
                              }`}
                            >
                              <Star
                                size={11}
                                className={
                                  filtroParticipante === 'favoritos'
                                    ? 'fill-white text-white'
                                    : 'fill-[#F59E0B] text-[#F59E0B]'
                                }
                              />
                              <span>Favoritos ({totalFavoritosCount})</span>
                            </button>
                          )}
                          {selecionados.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setFiltroParticipante('selecionados')}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors shrink-0 ${
                                filtroParticipante === 'selecionados'
                                  ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                                  : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)]'
                              }`}
                            >
                              Selecionados ({selecionados.length})
                            </button>
                          )}
                        </div>
                      )}

                      <div className="space-y-1.5 max-h-60 overflow-y-auto pr-0.5">
                        {amigosParticipantesFiltrados.length === 0 ? (
                          <div className="text-center py-6 bg-[var(--bg-subtle)] rounded-xl border border-[var(--border-color)]">
                            <p className="text-xs text-[var(--text-secondary)]">
                              Nenhum amigo encontrado com esse filtro.
                            </p>
                          </div>
                        ) : (
                          amigosParticipantesFiltrados.map((amigo) => {
                            const isSelected = selecionadosSet.has(amigo.id);
                            const nomeAmigo = amigo.nome || amigo.name || 'Amigo';
                            const corAmigo = amigo.cor || amigo.color || 'bg-teal-600';
                            const isFav = Boolean(amigo.favorito || amigo.is_favorite);
                            return (
                              <button
                                key={amigo.id}
                                type="button"
                                onClick={() => toggleAmigo(amigo.id)}
                                className={`w-full flex items-center justify-between gap-2.5 p-2.5 rounded-xl border text-left transition-colors ${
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
                                      <span className="font-display font-semibold text-xs sm:text-sm text-[var(--text-primary)] truncate">
                                        {nomeAmigo}
                                      </span>
                                      {(amigo.has_account || amigo.is_registered) && (
                                        <BadgeCheck
                                          size={14}
                                          strokeWidth={2}
                                          className="text-[var(--primary)] fill-[var(--primary-light)] shrink-0"
                                        />
                                      )}
                                      {isFav && (
                                        <Star
                                          size={11}
                                          className="fill-[#F59E0B] text-[#F59E0B] shrink-0"
                                        />
                                      )}
                                    </div>
                                    {isSelected && splitMode === 'equal' && (
                                      <span className="text-[11px] font-semibold text-[var(--primary)] tabular-nums">
                                        R$ {moneyConverter(valorPorPessoaIgual)}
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
                  )}
                </section>

                {/* Bloco 2: Como dividir & Quem pagou */}
                {hasParticipantes && (
                  <section className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-2xl p-4 space-y-4 animate-fade-in">
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
                          Como dividir
                        </span>
                        {splitMode !== 'equal' && (
                          <button
                            type="button"
                            onClick={handleDistribuirIgualNoModoAtual}
                            className="text-[11px] font-semibold text-[var(--primary)] hover:underline"
                          >
                            Distribuir igual
                          </button>
                        )}
                      </div>

                      {/* Controle segmentado Igual | % | R$ */}
                      <div className="grid grid-cols-3 gap-1 bg-[var(--bg-subtle)] p-1 rounded-xl border border-[var(--border-color)]">
                        <button
                          type="button"
                          onClick={() => handleModeSwitch('equal')}
                          className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                            splitMode === 'equal'
                              ? 'bg-[var(--primary)] text-white shadow-xs'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <Equal size={13} strokeWidth={2.4} />
                          <span>Igual</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleModeSwitch('percent')}
                          className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                            splitMode === 'percent'
                              ? 'bg-[var(--primary)] text-white shadow-xs'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <Percent size={13} strokeWidth={2.4} />
                          <span>Por %</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleModeSwitch('amount')}
                          className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                            splitMode === 'amount'
                              ? 'bg-[var(--primary)] text-white shadow-xs'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <DollarSign size={13} strokeWidth={2.4} />
                          <span>Exato</span>
                        </button>
                      </div>

                      {splitMode === 'equal' ? (
                        <div className="rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)] px-3.5 py-3 flex items-center justify-between gap-2">
                          <span className="text-xs sm:text-sm text-[var(--text-secondary)]">
                            Cada pessoa ({qtdTotalPessoas}x) paga
                          </span>
                          <strong className="font-display font-extrabold text-base sm:text-lg text-[var(--primary)] tabular-nums shrink-0">
                            R$ {moneyConverter(valorPorPessoaIgual)}
                          </strong>
                        </div>
                      ) : (
                        <div className="space-y-3 pt-1">
                          {/* Barra de fechamento da soma */}
                          <div className="rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)] p-3 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-[var(--text-secondary)]">
                                {splitMode === 'percent'
                                  ? `Total alocado: ${somaPercentual}% de 100%`
                                  : `Alocado: R$ ${moneyConverter(somaTotal)} de R$ ${moneyConverter(
                                      valorNumerico
                                    )}`}
                              </span>
                              {!isSplitValid ? (
                                <button
                                  type="button"
                                  onClick={handleAjustarRestanteEmVoce}
                                  className="text-xs font-bold text-[var(--primary)] hover:underline shrink-0"
                                >
                                  Completar em Você
                                </button>
                              ) : (
                                <span className="text-xs font-bold text-[var(--emerald-text)] inline-flex items-center gap-1 shrink-0">
                                  <Check size={12} strokeWidth={2.8} />
                                  Fechou
                                </span>
                              )}
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-[var(--border-color)] overflow-hidden">
                              <div
                                style={{ width: `${splitProgressPercent}%` }}
                                className={`h-full rounded-full transition-all ${
                                  isSplitExceeded
                                    ? 'bg-[#F43F5E]'
                                    : isSplitValid
                                    ? 'bg-[var(--emerald-text)]'
                                    : 'bg-[var(--primary)]'
                                }`}
                              />
                            </div>
                          </div>

                          {/* Linha de Você */}
                          <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)]">
                            <div className="flex items-center gap-2.5 flex-1 min-w-0">
                              <div className="w-9 h-9 rounded-full overflow-hidden bg-[var(--primary)] text-white text-xs font-bold flex items-center justify-center shrink-0">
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
                                <span className="text-sm font-bold text-[var(--text-primary)] block">
                                  Você
                                </span>
                                {splitMode === 'percent' && (
                                  <span className="text-xs font-semibold text-[var(--text-secondary)] tabular-nums">
                                    R$ {moneyConverter(selfAmountOwed)}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 bg-[var(--bg-surface)] border border-[var(--border-color)] focus-within:border-[var(--primary)] rounded-xl px-3 h-11 w-32 shrink-0">
                              {splitMode === 'amount' && (
                                <span className="text-xs font-semibold text-[var(--text-secondary)]">
                                  R$
                                </span>
                              )}
                              <input
                                type="number"
                                inputMode="decimal"
                                step="0.01"
                                min="0"
                                value={splitMode === 'percent' ? selfPercent : selfAmount}
                                onChange={(e) => {
                                  const cleaned = e.target.value.replace(',', '.');
                                  setHasCustomEdits(true);
                                  setErrorMessage(null);
                                  if (splitMode === 'percent') setSelfPercent(cleaned);
                                  else setSelfAmount(cleaned);
                                }}
                                className="bg-transparent w-full text-right text-base font-bold text-[var(--text-primary)] outline-none tabular-nums"
                              />
                              {splitMode === 'percent' && (
                                <span className="text-xs font-semibold text-[var(--text-secondary)]">
                                  %
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Linhas dos amigos selecionados */}
                          {amigosSelecionadosObjetos.map((amigo) => {
                            const nomeAmigo = amigo.nome || amigo.name || 'Amigo';
                            const corAmigo = amigo.cor || amigo.color || 'bg-teal-600';
                            const owed = valoresDevidos[amigo.id] ?? 0;
                            return (
                              <div
                                key={`split-${amigo.id}`}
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
                                  <div className="min-w-0">
                                    <span className="text-sm font-semibold text-[var(--text-primary)] truncate block">
                                      {nomeAmigo}
                                    </span>
                                    {splitMode === 'percent' && (
                                      <span className="text-xs font-semibold text-[var(--text-secondary)] tabular-nums">
                                        R$ {moneyConverter(owed)}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 bg-[var(--bg-surface)] border border-[var(--border-color)] focus-within:border-[var(--primary)] rounded-xl px-3 h-11 w-32 shrink-0">
                                  {splitMode === 'amount' && (
                                    <span className="text-xs font-semibold text-[var(--text-secondary)]">
                                      R$
                                    </span>
                                  )}
                                  <input
                                    type="number"
                                    inputMode="decimal"
                                    step="0.01"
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
                                    className="bg-transparent w-full text-right text-base font-bold text-[var(--text-primary)] outline-none tabular-nums"
                                  />
                                  {splitMode === 'percent' && (
                                    <span className="text-xs font-semibold text-[var(--text-secondary)]">
                                      %
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Quem pagou */}
                    <div className="pt-3 border-t border-[var(--border-color)] space-y-2.5">
                      <div className="flex items-center gap-1.5">
                        <Wallet size={14} strokeWidth={2.2} className="text-[var(--primary)]" />
                        <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
                          Quem pagou?
                        </span>
                      </div>

                      <div
                        data-horizontal-scroll="true"
                        className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-hide"
                      >
                        <button
                          type="button"
                          onClick={() => setPaidByFriendId('')}
                          className={`pl-1.5 pr-3 py-1.5 rounded-full text-xs font-semibold border transition-colors shrink-0 inline-flex items-center gap-1.5 active:scale-95 ${
                            paidByFriendId === ''
                              ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                              : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <div className="w-5 h-5 rounded-full overflow-hidden bg-white/20 flex items-center justify-center text-[10px] font-bold shrink-0">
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
                          <span>Você</span>
                        </button>

                        {amigosSelecionadosObjetos.map((amigo) => {
                          const nomeAmigo = amigo.nome || amigo.name || 'Amigo';
                          const corAmigo = amigo.cor || amigo.color || 'bg-teal-600';
                          const isPayer = paidByFriendId === amigo.id;
                          return (
                            <button
                              key={`payer-${amigo.id}`}
                              type="button"
                              onClick={() => setPaidByFriendId(amigo.id)}
                              className={`pl-1.5 pr-3 py-1.5 rounded-full text-xs font-semibold border transition-colors shrink-0 inline-flex items-center gap-1.5 active:scale-95 ${
                                isPayer
                                  ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                                  : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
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
                              <span>{nomeAmigo.split(' ')[0]}</span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Resumo do saldo */}
                      <div
                        className={`rounded-xl px-3.5 py-3 text-xs sm:text-sm font-medium flex items-center justify-between gap-2 border ${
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
                            <strong className="font-display font-extrabold text-base sm:text-lg tabular-nums shrink-0">
                              + R$ {moneyConverter(totalOutrosDevem)}
                            </strong>
                          </>
                        ) : (
                          <>
                            <span>
                              Você vai dever para <strong>{pagadorFirstName}</strong>
                            </span>
                            <strong className="font-display font-extrabold text-base sm:text-lg tabular-nums shrink-0">
                              - R$ {moneyConverter(selfAmountOwed)}
                            </strong>
                          </>
                        )}
                      </div>
                    </div>
                  </section>
                )}
              </div>
            )}

            {/* ------------------------------------------------------------
                ETAPA 3: DETALHES (DESCRIÇÃO, TAG, DATA)
               ------------------------------------------------------------ */}
            {step === 2 && (
              <div className="space-y-4 animate-fade-in">
                {/* Bloco Descrição */}
                <section className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="add-ride-title-input"
                      className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]"
                    >
                      Descrição
                    </label>
                    <div className="flex items-center gap-2">
                      {canSaveCurrentTitleAsPreset && (
                        <button
                          type="button"
                          onClick={() => handleAddPresetTitle(titulo)}
                          className="text-[11px] font-semibold text-[var(--primary)] hover:underline inline-flex items-center gap-1"
                        >
                          <Plus size={12} strokeWidth={2.5} />
                          <span>Fixar atalho</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setIsManagingTitles((prev) => !prev)}
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-lg border transition-colors inline-flex items-center gap-1 ${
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

                  <div className="bg-[var(--bg-subtle)] border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] rounded-xl h-12 px-3.5 flex items-center gap-2 transition-colors">
                    <input
                      ref={titleInputRef}
                      id="add-ride-title-input"
                      type="text"
                      placeholder="Ex: Jantar, Uber pra casa, Churrasco..."
                      value={titulo}
                      onChange={(e) => handleTitleChange(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && titulo.trim()) {
                          e.preventDefault();
                          handleGoNext();
                        }
                      }}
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

                  {/* Chips de títulos rápidos */}
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {presetTitles.map((sugestao) => {
                      const isSelected = titulo.trim().toLowerCase() === sugestao.toLowerCase();
                      return (
                        <div
                          key={sugestao}
                          className={`inline-flex items-center rounded-full text-xs font-semibold border transition-colors ${
                            isSelected
                              ? 'bg-[var(--primary)] border-[var(--primary)] text-white'
                              : 'bg-[var(--bg-subtle)] border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleTitleChange(sugestao)}
                            className="px-3 py-1.5 active:scale-95"
                          >
                            {sugestao}
                          </button>
                          {isManagingTitles && (
                            <button
                              type="button"
                              onClick={() => handleRemovePresetTitle(sugestao)}
                              className={`pr-2 pl-0.5 py-1.5 ${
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
                        className="px-2.5 py-1.5 rounded-full text-xs font-semibold border border-dashed border-[var(--primary)]/50 text-[var(--primary)] bg-[var(--primary-light)]/50 inline-flex items-center gap-1 active:scale-95"
                      >
                        <Plus size={12} strokeWidth={2.5} />
                        <span>Novo</span>
                      </button>
                    )}
                  </div>

                  {isManagingTitles && (
                    <div className="p-3 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)] space-y-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          placeholder="Novo atalho (ex: Futebol, Café...)"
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
                          className="h-9 px-3 rounded-lg bg-[var(--primary)] text-white text-xs font-semibold disabled:opacity-40 inline-flex items-center gap-1 shrink-0"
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
                </section>

                {/* Bloco Categoria / Tag */}
                <section className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Tag size={14} strokeWidth={2.2} className="text-[var(--primary)]" />
                      <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
                        Categoria / Tag
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleOpenNewTagEditor('')}
                        className="text-[11px] font-semibold px-2 py-0.5 rounded-lg bg-[var(--primary-light)] text-[var(--primary)] inline-flex items-center gap-1"
                      >
                        <Plus size={11} strokeWidth={2.5} />
                        <span>Nova</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsManagingTags((prev) => !prev)}
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-lg border transition-colors inline-flex items-center gap-1 ${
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

                  <div className="flex flex-wrap gap-2">
                    {customTags.map((tagItem) => {
                      const isSelected = tag.trim().toLowerCase() === tagItem.name.toLowerCase();
                      return (
                        <div
                          key={tagItem.id}
                          className={`inline-flex items-center rounded-xl text-xs font-semibold border transition-colors ${
                            isSelected
                              ? 'bg-[var(--primary)] border-[var(--primary)] text-white shadow-xs'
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
                            {createElement(getIconByKey(tagItem.iconKey), {
                              size: 14,
                              strokeWidth: 2,
                              className: isSelected ? 'text-white' : 'text-[var(--primary)]',
                            })}
                            <span>{tagItem.name}</span>
                          </button>
                          {isManagingTags && (
                            <div className="flex items-center pr-1.5 gap-0.5">
                              <button
                                type="button"
                                onClick={() => handleOpenEditTagEditor(tagItem)}
                                className={`p-1 rounded ${
                                  isSelected ? 'text-white' : 'text-[var(--text-secondary)]'
                                }`}
                                title={`Editar "${tagItem.name}"`}
                              >
                                <Pencil size={11} strokeWidth={2.2} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteCustomTag(tagItem)}
                                className={`p-1 rounded ${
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
                    <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)] pt-1">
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
                </section>

                {/* Bloco Data */}
                <section className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-2xl p-4 space-y-2.5">
                  <span className="block text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
                    Quando foi?
                  </span>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setData(todayIso)}
                      className={`h-11 rounded-xl text-xs font-semibold border transition-colors active:scale-95 ${
                        data === todayIso
                          ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                          : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      Hoje
                    </button>
                    <button
                      type="button"
                      onClick={() => setData(yesterdayIso)}
                      className={`h-11 rounded-xl text-xs font-semibold border transition-colors active:scale-95 ${
                        data === yesterdayIso
                          ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                          : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      Ontem
                    </button>
                    <label
                      className={`relative h-11 px-2.5 rounded-xl text-xs font-semibold border transition-colors flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 overflow-hidden ${
                        isCustomDate
                          ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                          : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Calendar size={13} strokeWidth={2.2} className="shrink-0" />
                      <span>{isCustomDate ? formatShortDatePt(data) : 'Outra data'}</span>
                      <input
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
                </section>
              </div>
            )}

            {/* ------------------------------------------------------------
                ETAPA 4: PRÉVIA COMPLETA DO RACHA
               ------------------------------------------------------------ */}
            {step === 3 && (
              <div className="space-y-4 animate-fade-in">
                {/* Card principal da prévia */}
                <section className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-3xl overflow-hidden shadow-xs">
                  {/* Topo do recibo */}
                  <div className="p-5 space-y-4 border-b border-dashed border-[var(--border-color)]">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-12 h-12 rounded-2xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center shrink-0">
                          {createElement(getIconByKey(selectedTagIconKey), {
                            size: 22,
                            strokeWidth: 2.2,
                          })}
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-display font-bold text-lg text-[var(--text-primary)] leading-tight">
                            {titulo.trim()}
                          </h3>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-color)] text-[var(--text-secondary)]">
                              {tag || 'Uber'}
                            </span>
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-color)] text-[var(--text-secondary)]">
                              {formatDisplayDate(data)}
                            </span>
                            {grupoSelecionado && (
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[var(--primary-light)] text-[var(--primary)]">
                                {grupoSelecionado.name}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setStep(2)}
                        className="text-xs font-semibold text-[var(--primary)] hover:underline shrink-0"
                      >
                        Editar
                      </button>
                    </div>

                    {/* Valor Total em destaque */}
                    <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-color)] px-4 py-4 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <span className="text-xs font-semibold text-[var(--text-secondary)] block">
                          Valor total · {splitModeLabel}
                        </span>
                        <span className="font-display font-extrabold text-3xl sm:text-4xl text-[var(--text-primary)] tabular-nums leading-tight">
                          R$ {moneyConverter(valorNumerico)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setStep(0)}
                        className="h-9 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)] hover:border-[var(--primary)] text-xs font-semibold text-[var(--text-primary)] transition-colors shrink-0 whitespace-nowrap"
                      >
                        Alterar valor
                      </button>
                    </div>

                    {/* Impacto financeiro */}
                    <div
                      className={`rounded-2xl px-4 py-3.5 border flex items-center justify-between gap-3 ${
                        paidByFriendId === ''
                          ? 'bg-[var(--emerald-bg)] border-[var(--emerald-border)] text-[var(--emerald-text)]'
                          : 'bg-[var(--rose-bg)] border-[var(--rose-border)] text-[var(--rose-text)]'
                      }`}
                    >
                      <div className="min-w-0">
                        <span className="text-xs font-semibold opacity-90 block">
                          {paidByFriendId === ''
                            ? 'Pago por você'
                            : `Pago por ${pagadorAmigo?.nome || pagadorAmigo?.name || 'Amigo'}`}
                        </span>
                        <span className="text-xs sm:text-sm font-bold block mt-0.5">
                          {paidByFriendId === ''
                            ? `Você recebe de ${selecionados.length} ${
                                selecionados.length === 1 ? 'pessoa' : 'pessoas'
                              }`
                            : `Sua parte a pagar para ${pagadorFirstName}`}
                        </span>
                      </div>
                      <strong className="font-display font-extrabold text-lg sm:text-xl tabular-nums shrink-0">
                        {paidByFriendId === ''
                          ? `+ R$ ${moneyConverter(totalOutrosDevem)}`
                          : `- R$ ${moneyConverter(selfAmountOwed)}`}
                      </strong>
                    </div>
                  </div>

                  {/* Lista detalhada de divisão por pessoa */}
                  <div className="p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Receipt size={14} strokeWidth={2.2} className="text-[var(--primary)]" />
                        <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
                          Divisão ({qtdTotalPessoas} pessoas)
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setStep(1)}
                        className="text-xs font-semibold text-[var(--primary)] hover:underline whitespace-nowrap"
                      >
                        Ajustar divisão
                      </button>
                    </div>

                    <div className="space-y-2">
                      {/* Você */}
                      {(() => {
                        const pctSelf =
                          valorNumerico > 0
                            ? Math.round((selfAmountOwed / valorNumerico) * 100)
                            : 0;
                        return (
                          <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)]">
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
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-sm font-semibold text-[var(--text-primary)]">
                                    Você
                                  </span>
                                  {paidByFriendId === '' && (
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-[var(--emerald-bg)] text-[var(--emerald-text)] shrink-0">
                                      Pagou
                                    </span>
                                  )}
                                </div>
                                <span className="text-xs text-[var(--text-secondary)]">
                                  {pctSelf}% da conta
                                </span>
                              </div>
                            </div>
                            <strong className="font-display font-bold text-base text-[var(--text-primary)] tabular-nums shrink-0">
                              R$ {moneyConverter(selfAmountOwed)}
                            </strong>
                          </div>
                        );
                      })()}

                      {/* Amigos */}
                      {amigosSelecionadosObjetos.map((amigo) => {
                        const nomeAmigo = amigo.nome || amigo.name || 'Amigo';
                        const corAmigo = amigo.cor || amigo.color || 'bg-teal-600';
                        const owed = valoresDevidos[amigo.id] ?? 0;
                        const pct =
                          valorNumerico > 0 ? Math.round((owed / valorNumerico) * 100) : 0;
                        const isPayer = paidByFriendId === amigo.id;

                        return (
                          <div
                            key={`preview-${amigo.id}`}
                            className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)]"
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
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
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
                                  {isPayer && (
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-[var(--emerald-bg)] text-[var(--emerald-text)] shrink-0">
                                      Pagou
                                    </span>
                                  )}
                                </div>
                                <span className="text-xs text-[var(--text-secondary)]">
                                  {pct}% da conta
                                </span>
                              </div>
                            </div>
                            <strong className="font-display font-bold text-base text-[var(--text-primary)] tabular-nums shrink-0">
                              R$ {moneyConverter(owed)}
                            </strong>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </section>
              </div>
            )}
          </div>
        </main>

        {/* ==============================================================
            3. RODAPÉ FIXO COM VALIDAÇÃO INLINE E AÇÕES DA ETAPA
           ============================================================== */}
        <footer className="bg-[var(--bg-surface)] border-t border-[var(--border-color)] px-4 sm:px-6 pt-3 pb-[max(2rem,calc(env(safe-area-inset-bottom,0px)+1.25rem))] sm:pb-5 shrink-0">
          <div className="max-w-xl mx-auto w-full space-y-2.5">
            {errorMessage && (
              <div
                key={shakeKey}
                role="alert"
                className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--rose-bg)] border border-[var(--rose-border)] text-[var(--rose-text)] text-xs font-semibold animate-shake"
              >
                <AlertCircle size={15} strokeWidth={2.2} className="shrink-0" />
                <span className="leading-snug">{errorMessage}</span>
              </div>
            )}

            <div className="flex items-center gap-2.5">
              {isEditing ? (
                <>
                  {step !== 3 && (
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMessage(null);
                        setStep(3);
                      }}
                      className="h-12 px-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-color)] text-[var(--text-primary)] font-semibold text-sm inline-flex items-center justify-center gap-1.5 transition-colors active:scale-[0.98] shrink-0 whitespace-nowrap"
                    >
                      <ArrowLeft size={16} strokeWidth={2.2} />
                      <span>Resumo</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSalvarCorrida}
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
                          Salvar alterações{hasValor ? ` · R$ ${moneyConverter(valorNumerico)}` : ''}
                        </span>
                      </>
                    )}
                  </button>
                </>
              ) : (
                <>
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

                  {step < 3 ? (
                    <button
                      type="button"
                      onClick={handleGoNext}
                      className="flex-1 min-w-0 h-12 px-4 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white font-display font-bold text-sm sm:text-base inline-flex items-center justify-center gap-2 shadow-sm transition-colors active:scale-[0.98]"
                    >
                      <span className="truncate">
                        {step === 2 ? 'Ver prévia' : 'Continuar'}
                      </span>
                      <ArrowRight size={18} strokeWidth={2.2} className="shrink-0" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleSalvarCorrida}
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
                            Confirmar racha · R$ {moneyConverter(valorNumerico)}
                          </span>
                        </>
                      )}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </footer>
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

      {/* Modal rápido de adicionar amigo durante a etapa de Pessoas */}
      <AddFriendModal
        isOpen={isAddFriendOpen}
        onClose={() => setIsAddFriendOpen(false)}
        onSuccess={async (novoAmigo) => {
          await carregarDados();
          if (novoAmigo?.id) {
            setSelecionados((prev) => {
              const next = prev.includes(novoAmigo.id) ? prev : [...prev, novoAmigo.id];
              if (splitMode === 'equal' || !hasCustomEdits) {
                inicializarDivisaoIgual(next, valorNumerico);
              }
              return next;
            });
            setErrorMessage(null);
          }
        }}
      />
    </>,
    document.body
  );
}
