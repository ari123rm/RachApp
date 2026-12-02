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
  Check,
  LoaderCircle,
  Users,
  UsersRound,
  Wallet,
  Percent,
  DollarSign,
  Equal,
  Plus,
  Pencil,
  RotateCcw,
  Calendar,
  AlertCircle,
  Tag,
  FileText,
  CircleDollarSign,
} from 'lucide-react';
import { dbService } from '../services/database';
import type { Amigo, Corrida, Grupo } from '../types';
import moneyConverter from '../utils/moneyConverter';
import { useModalBackHandler } from '../utils/modalBackHandler';
import { getAvatarColor, getGroupAvatarColor } from '../utils/avatarColor';
import {
  getCustomTags,
  saveCustomTags,
  upsertCustomTag,
  deleteCustomTag,
  resetCustomTagsToDefault,
  getPresetTitles,
  savePresetTitles,
  resetPresetTitlesToDefault,
  getTagIconKey,
  getIconByKey,
  inferIconKeyFromText,
  type CustomTagItem,
} from '../utils/ridePresets';
import { TagIconPickerModal } from './TagIconPickerModal';
import { AddFriendModal } from './AddFriendModal';
import { AddGroupModal } from './AddGroupModal';
import { ParticipantsPickerModal } from './ParticipantsPickerModal';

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

const formatDateToIso = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getTodayDate = () => formatDateToIso(new Date());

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
    const editHasGroup = Boolean(rideToEdit.groupId);
    const editPaidByFriend = Boolean(rideToEdit.paidByFriendId);
    const rawEditSelfOwed =
      rideToEdit.selfAmountOwed !== undefined && rideToEdit.selfAmountOwed !== null
        ? Number(rideToEdit.selfAmountOwed)
        : null;
    const editIncludeSelf = !(
      editHasGroup &&
      editPaidByFriend &&
      rawEditSelfOwed !== null &&
      rawEditSelfOwed <= 0.005
    );
    const qtd = pIds.length + (editIncludeSelf ? 1 : 0);
    const partePadrao = qtd > 0 ? totalNum / qtd : totalNum;
    const devidos = rideToEdit.valoresDevidos || {};
    const selfOwed = editIncludeSelf
      ? rawEditSelfOwed !== null
        ? rawEditSelfOwed
        : partePadrao
      : 0;

    const temCustom =
      pIds.some(
        (id) => devidos[id] !== undefined && Math.abs(devidos[id] - partePadrao) > 0.05
      ) || (editIncludeSelf && Math.abs(selfOwed - partePadrao) > 0.05);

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
      includeSelf: editIncludeSelf,
      titulo: rideToEdit.titulo || '',
      tag: editTag,
      selectedTagIconKey: getTagIconKey(editTag),
      groupId: rideToEdit.groupId || '',
      paidByFriendId: rideToEdit.paidByFriendId || '',
      splitMode: (temCustom ? 'amount' : 'equal') as SplitMode,
      hasCustomEdits: temCustom,
      friendAmounts: nextAmt,
      selfAmount: selfOwed.toFixed(2),
      friendPercents: nextPct,
      selfPercent: editIncludeSelf && totalNum > 0 ? ((selfOwed / totalNum) * 100).toFixed(1) : '0',
    };
  }

  const matchedDefaultTag = defaultTag
    ? loadedTags.find((t) => t.name.toLowerCase() === defaultTag.trim().toLowerCase())
    : null;
  const initialTag = matchedDefaultTag?.name || defaultTag?.trim() || '';
  const initialIcon =
    matchedDefaultTag?.iconKey || (defaultTag ? inferIconKeyFromText(defaultTag) : 'receipt');

  return {
    valor: '',
    data: defaultDate && /^\d{4}-\d{2}-\d{2}$/.test(defaultDate) ? defaultDate : getTodayDate(),
    selecionados: [] as string[],
    includeSelf: true,
    titulo: defaultTitle?.trim() || '',
    tag: initialTag,
    selectedTagIconKey: initialIcon,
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
    <AddRideContent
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

interface AddRideContentProps {
  onClose: () => void;
  onSuccess?: () => void;
  rideToEdit?: Corrida | null;
  defaultGroupId?: string | null;
  defaultTag?: string | null;
  defaultTitle?: string | null;
  defaultDate?: string | null;
}

function AddRideContent({
  onClose,
  onSuccess,
  rideToEdit,
  defaultGroupId,
  defaultTag,
  defaultTitle,
  defaultDate,
}: AddRideContentProps) {
  const initial = useMemo(
    () =>
      computeInitialRideState(rideToEdit, defaultGroupId, defaultTag, defaultTitle, defaultDate),
    // Computed once per mounted sessionKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const isEditing = !!rideToEdit;

  // Campos principais
  const [valor, setValor] = useState(initial.valor);
  const [data, setData] = useState(initial.data);
  const [selecionados, setSelecionados] = useState<string[]>(initial.selecionados);
  const [includeSelf, setIncludeSelf] = useState<boolean>(initial.includeSelf);
  const [titulo, setTitulo] = useState(initial.titulo);
  const [tag, setTag] = useState(initial.tag);
  const [selectedTagIconKey, setSelectedTagIconKey] = useState<string>(
    initial.selectedTagIconKey
  );
  const [groupId, setGroupId] = useState<string>(initial.groupId);
  const [participantScope, setParticipantScope] = useState<'avulso' | 'grupo'>(
    initial.groupId ? 'grupo' : 'avulso'
  );
  const [paidByFriendId, setPaidByFriendId] = useState<string>(initial.paidByFriendId);
  const [myAvatarUrl, setMyAvatarUrl] = useState<string | null>(null);

  // Títulos pré-configurados e Tags customizadas
  const [titlePills, setTitlePills] = useState<Array<{ id: string; text: string }>>(() =>
    getPresetTitles().map((text, idx) => ({ id: `title-init-${idx}`, text }))
  );
  const [isManagingTitles, setIsManagingTitles] = useState(false);

  const [customTags, setCustomTags] = useState<CustomTagItem[]>(() => getCustomTags());
  const [isManagingTags, setIsManagingTags] = useState(false);
  const [isTagEditorOpen, setIsTagEditorOpen] = useState(false);
  const [editingTagObj, setEditingTagObj] = useState<CustomTagItem | null>(null);
  const [tagEditorPrefillName, setTagEditorPrefillName] = useState('');

  // Sub-modais de participantes, novo amigo e novo grupo
  const [isParticipantsPickerOpen, setIsParticipantsPickerOpen] = useState(false);
  const [isAddFriendOpen, setIsAddFriendOpen] = useState(false);
  const [isAddGroupOpen, setIsAddGroupOpen] = useState(false);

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
  const amountInputRef = useRef<HTMLInputElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const titlePillsScrollRef = useRef<HTMLDivElement | null>(null);
  const titlePillInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const pendingFocusTitleIdRef = useRef<string | null>(null);
  const defaultGroupAppliedRef = useRef(false);

  const valorNumerico = valor ? parseFloat(valor.replace(/\./g, '').replace(',', '.')) : 0;

  const inicializarDivisaoIgual = useCallback(
    (ids: string[], total: number, withSelf = true) => {
      const qtd = ids.length + (withSelf ? 1 : 0);
      const pctIgual = qtd > 0 ? (100 / qtd).toFixed(1) : '0';
      const vlrIgual = qtd > 0 && total > 0 ? (total / qtd).toFixed(2) : '0.00';

      const nextPct: Record<string, string> = {};
      const nextAmt: Record<string, string> = {};
      ids.forEach((id) => {
        nextPct[id] = pctIgual;
        nextAmt[id] = vlrIgual;
      });
      setFriendPercents(nextPct);
      setSelfPercent(withSelf ? pctIgual : '0');
      setFriendAmounts(nextAmt);
      setSelfAmount(withSelf ? vlrIgual : '0.00');
    },
    []
  );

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

      if (!rideToEdit && defaultGroupId && !defaultGroupAppliedRef.current) {
        defaultGroupAppliedRef.current = true;
        const g = dadosGrupos.find((grp) => grp.id === defaultGroupId);
        if (g && g.members) {
          const fIds = g.members.filter((m) => m.friend?.id).map((m) => m.friend!.id);
          if (fIds.length > 0) {
            setSelecionados(fIds);
            inicializarDivisaoIgual(fIds, 0, true);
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

  // Foco inicial no valor apenas ao criar novo racha
  useEffect(() => {
    if (!isEditing) {
      const timer = setTimeout(() => amountInputRef.current?.focus(), 80);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [isEditing]);

  // Registra na pilha global de modais (somente quando nenhum sub-modal está aberto)
  useModalBackHandler(
    !isParticipantsPickerOpen && !isTagEditorOpen && !isAddFriendOpen && !isAddGroupOpen,
    onClose
  );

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
        const qtd = selecionados.length + (includeSelf ? 1 : 0);
        const vlrIgual = qtd > 0 ? (safeVal / qtd).toFixed(2) : '0.00';
        const nextAmt: Record<string, string> = {};
        selecionados.forEach((id) => {
          nextAmt[id] = vlrIgual;
        });
        setFriendAmounts(nextAmt);
        setSelfAmount(includeSelf ? vlrIgual : '0.00');
      } else if (splitMode === 'percent') {
        const nextAmt: Record<string, string> = {};
        selecionados.forEach((id) => {
          const pct = parseFloat(friendPercents[id] || '0') || 0;
          nextAmt[id] = ((safeVal * pct) / 100).toFixed(2);
        });
        setFriendAmounts(nextAmt);
        const sPct = includeSelf ? parseFloat(selfPercent || '0') || 0 : 0;
        setSelfAmount(includeSelf ? ((safeVal * sPct) / 100).toFixed(2) : '0.00');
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

  const handleTitleChange = (val: string) => {
    setTitulo(val);
    if (val.trim()) setErrorMessage(null);
  };

  useEffect(() => {
    const targetId = pendingFocusTitleIdRef.current;
    if (isManagingTitles && targetId) {
      const inputEl = titlePillInputRefs.current[targetId];
      if (inputEl) {
        pendingFocusTitleIdRef.current = null;
        titlePillsScrollRef.current?.scrollTo({ left: 0, behavior: 'smooth' });
        inputEl.focus();
        inputEl.select();
      }
    }
  }, [titlePills, isManagingTitles]);

  const commitTitlePills = useCallback((pills: Array<{ id: string; text: string }>, syncState = false) => {
    const saved = savePresetTitles(pills.map((p) => p.text));
    if (syncState) {
      setTitlePills(saved.map((text, idx) => ({ id: `title-${Date.now()}-${idx}`, text })));
    }
  }, []);

  const handleToggleManageTitles = () => {
    if (isManagingTitles) {
      commitTitlePills(titlePills, true);
      setIsManagingTitles(false);
    } else {
      setIsManagingTitles(true);
    }
  };

  const handleAddNewTitlePill = () => {
    const newId = `title-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const next = [{ id: newId, text: 'Nova' }, ...titlePills];
    setTitlePills(next);
    savePresetTitles(next.map((p) => p.text));
    pendingFocusTitleIdRef.current = newId;
    setIsManagingTitles(true);
  };

  const handleEditTitlePillText = (id: string, nextText: string) => {
    setTitlePills((prev) => prev.map((p) => (p.id === id ? { ...p, text: nextText } : p)));
  };

  const handleRemoveTitlePill = (id: string) => {
    const next = titlePills.filter((p) => p.id !== id);
    setTitlePills(next);
    savePresetTitles(next.map((p) => p.text));
  };

  const handleResetTitlePills = () => {
    const restored = resetPresetTitlesToDefault();
    setTitlePills(restored.map((text, idx) => ({ id: `title-reset-${Date.now()}-${idx}`, text })));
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
  };

  const handleToggleManageTags = () => {
    if (isManagingTags) {
      const saved = saveCustomTags(customTags);
      setCustomTags(saved);
      setIsManagingTags(false);
    } else {
      setIsManagingTags(true);
    }
  };

  const handleEditTagPillName = (tagId: string, nextName: string) => {
    setCustomTags((prev) => {
      const oldItem = prev.find((t) => t.id === tagId);
      if (oldItem && tag.trim().toLowerCase() === oldItem.name.trim().toLowerCase()) {
        setTag(nextName);
      }
      return prev.map((t) => (t.id === tagId ? { ...t, name: nextName } : t));
    });
  };

  const handleCommitTagPills = () => {
    const saved = saveCustomTags(customTags);
    setCustomTags(saved);
  };

  const handleDeleteCustomTag = (tagItem: CustomTagItem) => {
    const updated = deleteCustomTag(tagItem.id);
    setCustomTags(updated);
    if (tag.trim().toLowerCase() === tagItem.name.trim().toLowerCase()) {
      setTag('');
      setSelectedTagIconKey('receipt');
    }
  };

  const handleResetCustomTags = () => {
    const restored = resetCustomTagsToDefault();
    setCustomTags(restored);
    if (tag && !restored.some((t) => t.name.toLowerCase() === tag.trim().toLowerCase())) {
      setTag('');
      setSelectedTagIconKey('receipt');
    }
  };

  const clearSelectedGroupAndParticipants = () => {
    setGroupId('');
    setIncludeSelf(true);
    setSelecionados([]);
    setPaidByFriendId('');
    setHasCustomEdits(false);
    setErrorMessage(null);
    inicializarDivisaoIgual([], valorNumerico, true);
  };

  const handleParticipantScopeChange = (nextScope: 'avulso' | 'grupo') => {
    if (nextScope === participantScope) return;
    setParticipantScope(nextScope);
    setErrorMessage(null);

    if (nextScope === 'avulso') {
      if (groupId) {
        clearSelectedGroupAndParticipants();
      } else if (!includeSelf) {
        setIncludeSelf(true);
        if (splitMode === 'equal' || !hasCustomEdits) {
          inicializarDivisaoIgual(selecionados, valorNumerico, true);
        }
      }
      return;
    }

    // Ao entrar no modo Grupo RachApp sem grupo selecionado, começa limpo (apenas Você)
    if (!groupId) {
      setIncludeSelf(true);
      setSelecionados([]);
      setPaidByFriendId('');
      setHasCustomEdits(false);
      inicializarDivisaoIgual([], valorNumerico, true);
    }
  };

  const handleGroupChange = (targetGroupId: string) => {
    // Clicar no grupo já selecionado (ou passar vazio) deseleciona o grupo e limpa participantes (menos Você)
    if (!targetGroupId || targetGroupId === groupId) {
      clearSelectedGroupAndParticipants();
      return;
    }

    setParticipantScope('grupo');
    setGroupId(targetGroupId);
    const g = grupos.find((grp) => grp.id === targetGroupId);
    const fIds = (g?.members || [])
      .filter((m) => m.friend?.id)
      .map((m) => m.friend!.id);

    setSelecionados(fIds);
    if (!includeSelf) {
      if (fIds.length > 0 && (!paidByFriendId || !fIds.includes(paidByFriendId))) {
        setPaidByFriendId(fIds[0]);
      } else if (fIds.length === 0) {
        setPaidByFriendId('');
      }
    } else if (paidByFriendId && !fIds.includes(paidByFriendId)) {
      setPaidByFriendId('');
    }
    setErrorMessage(null);
    if (splitMode === 'equal' || !hasCustomEdits) {
      inicializarDivisaoIgual(fIds, valorNumerico, includeSelf);
    }
  };

  const handleToggleIncludeSelf = () => {
    if (!groupId) return;
    const nextIncludeSelf = !includeSelf;
    setIncludeSelf(nextIncludeSelf);
    setErrorMessage(null);

    if (!nextIncludeSelf) {
      if (!paidByFriendId || !selecionados.includes(paidByFriendId)) {
        setPaidByFriendId(selecionados[0] || '');
      }
      setSelfAmount('0.00');
      setSelfPercent('0');
    }

    if (splitMode === 'equal' || !hasCustomEdits) {
      inicializarDivisaoIgual(selecionados, valorNumerico, nextIncludeSelf);
    }
  };

  const toggleAmigo = (id: string) => {
    const isRemoving = selecionados.includes(id);
    let next: string[];
    if (isRemoving) {
      next = selecionados.filter((item) => item !== id);
      if (paidByFriendId === id) {
        setPaidByFriendId(!includeSelf ? next[0] || '' : '');
      }
    } else {
      next = [...selecionados, id];
      if (!includeSelf && !paidByFriendId) {
        setPaidByFriendId(id);
      }
      setErrorMessage(null);
    }
    setSelecionados(next);

    if (splitMode === 'equal' || !hasCustomEdits) {
      inicializarDivisaoIgual(next, valorNumerico, includeSelf);
    } else {
      const nextAmt: Record<string, string> = {};
      const nextPct: Record<string, string> = {};
      let somaExistenteAmt = includeSelf ? parseFloat(selfAmount || '0') || 0 : 0;
      let somaExistentePct = includeSelf ? parseFloat(selfPercent || '0') || 0 : 0;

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

  const handleToggleSelectAll = () => {
    if (selecionados.length === amigosReais.length) {
      setSelecionados([]);
      setPaidByFriendId('');
    } else {
      const todosIds = amigosReais.map((a) => a.id);
      setSelecionados(todosIds);
      if (!includeSelf && (!paidByFriendId || !todosIds.includes(paidByFriendId))) {
        setPaidByFriendId(todosIds[0] || '');
      }
      setErrorMessage(null);
      if (splitMode === 'equal' || !hasCustomEdits) {
        inicializarDivisaoIgual(todosIds, valorNumerico, includeSelf);
      }
    }
  };

  const handleModeSwitch = (mode: SplitMode) => {
    if (mode === splitMode) return;
    setErrorMessage(null);
    const prevMode = splitMode;
    setSplitMode(mode);
    const totalPessoas = Math.max(1, selecionados.length + (includeSelf ? 1 : 0));

    if (mode === 'equal') {
      setHasCustomEdits(false);
      inicializarDivisaoIgual(selecionados, valorNumerico, includeSelf);
    } else if (mode === 'percent') {
      if (valorNumerico > 0) {
        const nextPct: Record<string, string> = {};
        selecionados.forEach((id) => {
          const v =
            prevMode === 'amount' && friendAmounts[id] !== undefined
              ? parseFloat(friendAmounts[id] || '0') || 0
              : valorNumerico / totalPessoas;
          const pct = (v / valorNumerico) * 100;
          nextPct[id] = pct.toFixed(1);
        });
        setFriendPercents(nextPct);
        if (includeSelf) {
          const selfV =
            prevMode === 'amount' && selfAmount !== undefined
              ? parseFloat(selfAmount || '0') || 0
              : valorNumerico / totalPessoas;
          const sPct = (selfV / valorNumerico) * 100;
          setSelfPercent(sPct.toFixed(1));
        } else {
          setSelfPercent('0');
        }
      } else {
        inicializarDivisaoIgual(selecionados, 0, includeSelf);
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
            nextAmt[id] = (valorNumerico / totalPessoas).toFixed(2);
          }
        });
        setFriendAmounts(nextAmt);
        if (!includeSelf) {
          setSelfAmount('0.00');
        } else if (prevMode === 'percent' && selfPercent !== undefined) {
          const sPct = parseFloat(selfPercent || '0') || 0;
          setSelfAmount(((valorNumerico * sPct) / 100).toFixed(2));
        } else if (!selfAmount || !hasCustomEdits) {
          setSelfAmount((valorNumerico / totalPessoas).toFixed(2));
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
    if (includeSelf) {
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
      return;
    }

    const targetId =
      paidByFriendId && selecionados.includes(paidByFriendId)
        ? paidByFriendId
        : selecionados[0];
    if (!targetId) return;

    if (splitMode === 'percent') {
      const somaOutros = selecionados.reduce(
        (acc, id) => (id === targetId ? acc : acc + (parseFloat(friendPercents[id] || '0') || 0)),
        0
      );
      const restante = Math.max(0, Number((100 - somaOutros).toFixed(1)));
      setFriendPercents((prev) => ({ ...prev, [targetId]: String(restante) }));
    } else if (splitMode === 'amount' && valorNumerico > 0) {
      const somaOutros = selecionados.reduce(
        (acc, id) => (id === targetId ? acc : acc + (parseFloat(friendAmounts[id] || '0') || 0)),
        0
      );
      const restante = Math.max(0, Number((valorNumerico - somaOutros).toFixed(2)));
      setFriendAmounts((prev) => ({ ...prev, [targetId]: restante.toFixed(2) }));
    }
  };

  const handleDistribuirIgualNoModoAtual = () => {
    setHasCustomEdits(false);
    setErrorMessage(null);
    inicializarDivisaoIgual(selecionados, valorNumerico, includeSelf);
  };

  // Cálculos da divisão
  const qtdTotalPessoas = selecionados.length + (includeSelf ? 1 : 0);
  const valorPorPessoaIgual =
    valorNumerico > 0 && qtdTotalPessoas > 0 ? valorNumerico / qtdTotalPessoas : 0;

  const { valoresDevidos, selfAmountOwed, somaTotal, somaPercentual } = useMemo(() => {
    const devidos: Record<string, number> = {};
    const totalPessoas = selecionados.length + (includeSelf ? 1 : 0);
    if (splitMode === 'equal') {
      const parte = totalPessoas > 0 ? valorNumerico / totalPessoas : 0;
      selecionados.forEach((id) => {
        devidos[id] = Number(parte.toFixed(2));
      });
      return {
        valoresDevidos: devidos,
        selfAmountOwed: includeSelf ? Number(parte.toFixed(2)) : 0,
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
      const sPct = includeSelf ? parseFloat(selfPercent || '0') || 0 : 0;
      somaPct += sPct;
      const selfOwed = includeSelf ? Number(((valorNumerico * sPct) / 100).toFixed(2)) : 0;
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
    const selfOwed = includeSelf ? Number((parseFloat(selfAmount || '0') || 0).toFixed(2)) : 0;
    somaReais += selfOwed;
    const somaPct =
      valorNumerico > 0 ? Number(((somaReais / valorNumerico) * 100).toFixed(1)) : 0;

    return {
      valoresDevidos: devidos,
      selfAmountOwed: selfOwed,
      somaTotal: Number(somaReais.toFixed(2)),
      somaPercentual: somaPct,
    };
  }, [
    splitMode,
    valorNumerico,
    selecionados,
    includeSelf,
    friendPercents,
    selfPercent,
    friendAmounts,
    selfAmount,
  ]);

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

  const amigosSelecionadosObjetos = useMemo(
    () => amigosOrdenados.filter((a) => selecionadosSet.has(a.id)),
    [amigosOrdenados, selecionadosSet]
  );

  const isGroupMode = participantScope === 'grupo';
  const hasRequiredGroup = !isGroupMode || Boolean(groupId);
  const canExcludeSelf = isGroupMode && Boolean(groupId);
  const hasValor = valorNumerico > 0;
  const hasParticipantes = includeSelf
    ? selecionados.length > 0
    : canExcludeSelf &&
      selecionados.length >= 2 &&
      Boolean(paidByFriendId) &&
      selecionados.includes(paidByFriendId);
  const hasTitulo = titulo.trim().length > 0;
  const hasTag = tag.trim().length > 0;
  const hasData = Boolean(data);

  const isSplitValid =
    splitMode === 'equal' ||
    (splitMode === 'percent' && Math.abs(somaPercentual - 100) <= 0.5) ||
    (splitMode === 'amount' && Math.abs(somaTotal - valorNumerico) <= 0.1);

  const canSave =
    hasValor &&
    hasTitulo &&
    hasTag &&
    hasData &&
    hasRequiredGroup &&
    hasParticipantes &&
    isSplitValid;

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

  const todayIso = getTodayDate();
  const isCustomDate = data !== todayIso;

  const handleSalvarCorrida = async () => {
    if (!hasValor) {
      showError('Informe o valor da despesa.');
      amountInputRef.current?.focus();
      return;
    }
    if (!hasTitulo) {
      showError('Informe uma descrição para o racha.');
      titleInputRef.current?.focus();
      return;
    }
    if (!hasTag) {
      showError('Selecione uma categoria.');
      return;
    }
    if (isGroupMode && !groupId) {
      showError('Selecione um grupo do RachApp para continuar.');
      return;
    }
    if (!includeSelf && !groupId) {
      showError('Só é possível criar um racha sem você dentro de um grupo.');
      return;
    }
    if (!includeSelf && selecionados.length < 2) {
      showError('Selecione pelo menos 2 amigos quando você não participa do racha.');
      setIsParticipantsPickerOpen(true);
      return;
    }
    if (!includeSelf && (!paidByFriendId || !selecionados.includes(paidByFriendId))) {
      showError('Selecione quem pagou este racha.');
      return;
    }
    if (!hasParticipantes) {
      showError('Selecione pelo menos 1 amigo.');
      setIsParticipantsPickerOpen(true);
      return;
    }
    if (splitMode === 'percent' && Math.abs(somaPercentual - 100) > 0.5) {
      showError(`A divisão está em ${somaPercentual}%. Ajuste para 100%.`);
      return;
    }
    if (splitMode === 'amount' && Math.abs(somaTotal - valorNumerico) > 0.1) {
      showError(
        `A soma (R$ ${moneyConverter(somaTotal)}) precisa fechar em R$ ${moneyConverter(
          valorNumerico
        )}.`
      );
      return;
    }

    setErrorMessage(null);
    setIsSaving(true);
    try {
      const finalTag = tag.trim();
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
        selfAmountOwed: includeSelf ? selfAmountOwed : 0,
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
      showError('Não foi possível salvar agora. Tente novamente.');
    } finally {
      setIsSaving(false);
    }
  };

  return createPortal(
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-ride-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="fixed inset-0 z-[70] bg-[var(--bg-app)] flex flex-col animate-fade-in"
      >
        {/* 1. Cabeçalho fixo minimalista */}
        <header className="bg-[var(--bg-surface)] border-b border-[var(--border-color)] pt-[calc(env(safe-area-inset-top,0px)+0.75rem)] pb-3 px-4 sm:px-6 shrink-0">
          <div className="max-w-xl mx-auto w-full flex items-center justify-between gap-3">
            <h2
              id="add-ride-modal-title"
              className="font-display font-bold text-lg sm:text-xl text-[var(--text-primary)] tracking-tight truncate"
            >
              {isEditing ? 'Editar Racha' : 'Novo Racha'}
            </h2>

            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="w-10 h-10 rounded-full bg-[var(--bg-subtle)] border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors active:scale-95 shrink-0"
            >
              <X size={18} strokeWidth={2.2} />
            </button>
          </div>
        </header>

        {/* 2. Formulário limpo em tela única */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5">
          <div className="max-w-xl mx-auto w-full space-y-4 pb-4">
            {/* BLOCO 1: VALOR EM DESTAQUE */}
            <section
              onClick={() => amountInputRef.current?.focus()}
              className="bg-[var(--bg-surface)] border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] rounded-3xl px-5 py-5 sm:py-6 text-center cursor-text transition-colors shadow-xs"
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-1.5">
                  <CircleDollarSign
                    size={14}
                    strokeWidth={2.2}
                    className={`shrink-0 transition-colors ${
                      hasValor ? 'text-[var(--primary)]' : 'text-[var(--text-secondary)]'
                    }`}
                  />
                  <span className="text-xs font-bold text-[var(--text-secondary)]">
                    Valor
                  </span>
                </div>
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

              <div className="flex items-baseline justify-center gap-2 py-2 sm:py-3">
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
                  style={{ width: `${Math.max(4.5, (valor || '0,00').length + 0.9)}ch` }}
                  className="input-display bg-transparent min-w-[130px] max-w-[82%] text-center font-display font-extrabold text-[48px] sm:text-[58px] tracking-tight text-[var(--text-primary)] outline-none tabular-nums placeholder:text-[var(--text-muted)] leading-none"
                />
              </div>
            </section>

            {/* BLOCO 2: DESCRIÇÃO, CATEGORIA E DATA */}
            <section className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-3xl p-4 sm:p-5 space-y-5 shadow-xs">
              {/* Descrição */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="add-ride-title-input"
                    className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-secondary)]"
                  >
                    <FileText
                      size={14}
                      strokeWidth={2.2}
                      className={`shrink-0 transition-colors ${
                        hasTitulo ? 'text-[var(--primary)]' : 'text-[var(--text-secondary)]'
                      }`}
                    />
                    <span>Descrição</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleToggleManageTitles}
                    aria-label={isManagingTitles ? 'Concluir edição de descrições' : 'Editar atalhos de descrição'}
                    title={isManagingTitles ? 'Concluir' : 'Editar atalhos'}
                    className={`w-8 h-8 rounded-full border transition-colors flex items-center justify-center shrink-0 active:scale-95 ${
                      isManagingTitles
                        ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--primary)] hover:border-[var(--primary)]/50 border-[var(--border-color)]'
                    }`}
                  >
                    {isManagingTitles ? (
                      <Check size={14} strokeWidth={2.5} />
                    ) : (
                      <Pencil size={13} strokeWidth={2.2} />
                    )}
                  </button>
                </div>

                <div className="bg-[var(--bg-subtle)] border border-[var(--border-color)] focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] rounded-2xl h-13 px-4 flex items-center gap-2 transition-colors">
                  <input
                    ref={titleInputRef}
                    id="add-ride-title-input"
                    type="text"
                    placeholder="Ex: Jantar, Uber, Churrasco..."
                    value={titulo}
                    onChange={(e) => handleTitleChange(e.target.value)}
                    className="bg-transparent w-full text-[var(--text-primary)] text-base font-medium outline-none placeholder:text-[var(--text-secondary)]"
                  />
                  {titulo && (
                    <button
                      type="button"
                      onClick={() => setTitulo('')}
                      aria-label="Limpar descrição"
                      className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1 shrink-0"
                    >
                      <X size={16} strokeWidth={2.2} />
                    </button>
                  )}
                </div>

                {/* Pílulas de descrição em linha única rolável */}
                <div
                  ref={titlePillsScrollRef}
                  data-horizontal-scroll="true"
                  className="flex items-center gap-2 overflow-x-auto pb-0.5 scrollbar-hide"
                >
                  {isManagingTitles && (
                    <button
                      type="button"
                      onClick={handleAddNewTitlePill}
                      aria-label="Novo atalho de descrição"
                      title="Novo atalho"
                      className="w-10 h-10 rounded-full bg-[var(--bg-subtle)] border border-dashed border-[var(--primary)]/50 text-[var(--primary)] flex items-center justify-center shrink-0 active:scale-95 transition-colors"
                    >
                      <Plus size={16} strokeWidth={2.5} />
                    </button>
                  )}

                  {titlePills.map((pill) => {
                    const isSelected =
                      !isManagingTitles &&
                      titulo.trim().toLowerCase() === pill.text.trim().toLowerCase();

                    if (isManagingTitles) {
                      return (
                        <div
                          key={pill.id}
                          className="h-10 pl-3.5 pr-2 rounded-full bg-[var(--bg-subtle)] border border-[var(--primary)]/50 focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] text-[var(--text-primary)] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
                        >
                          <input
                            ref={(el) => {
                              titlePillInputRefs.current[pill.id] = el;
                            }}
                            type="text"
                            value={pill.text}
                            onChange={(e) => handleEditTitlePillText(pill.id, e.target.value)}
                            onBlur={() => commitTitlePills(titlePills, false)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                (e.currentTarget as HTMLInputElement).blur();
                              }
                            }}
                            style={{ width: `${Math.max(4, pill.text.length + 1)}ch` }}
                            className="bg-transparent outline-none text-xs font-semibold text-[var(--text-primary)] min-w-[36px] max-w-[160px]"
                            aria-label="Editar atalho de descrição"
                          />
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => handleRemoveTitlePill(pill.id)}
                            aria-label={`Remover "${pill.text}"`}
                            className="w-6 h-6 rounded-full text-[var(--text-secondary)] hover:text-[#F43F5E] flex items-center justify-center shrink-0 transition-colors"
                          >
                            <X size={13} strokeWidth={2.5} />
                          </button>
                        </div>
                      );
                    }

                    return (
                      <button
                        key={pill.id}
                        type="button"
                        onClick={() => handleTitleChange(isSelected ? '' : pill.text)}
                        className={`h-10 px-3.5 rounded-full text-xs font-semibold border transition-colors shrink-0 inline-flex items-center active:scale-95 ${
                          isSelected
                            ? 'bg-[var(--primary)] border-[var(--primary)] text-white shadow-xs'
                            : 'bg-[var(--bg-subtle)] border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <span>{pill.text}</span>
                      </button>
                    );
                  })}
                </div>

                {isManagingTitles && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleResetTitlePills}
                      className="text-xs font-semibold text-[var(--primary)] hover:underline inline-flex items-center gap-1"
                    >
                      <RotateCcw size={11} strokeWidth={2.2} />
                      <span>Restaurar padrões</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Categoria */}
              <div className="space-y-2.5 pt-4 border-t border-[var(--border-color)]/70">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Tag
                      size={14}
                      strokeWidth={2.2}
                      className={`shrink-0 transition-colors ${
                        hasTag ? 'text-[var(--primary)]' : 'text-[var(--text-secondary)]'
                      }`}
                    />
                    <span className="text-xs font-bold text-[var(--text-secondary)]">
                      Categoria
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleToggleManageTags}
                    aria-label={isManagingTags ? 'Concluir edição de categorias' : 'Editar categorias'}
                    title={isManagingTags ? 'Concluir' : 'Editar categorias'}
                    className={`w-8 h-8 rounded-full border transition-colors flex items-center justify-center shrink-0 active:scale-95 ${
                      isManagingTags
                        ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--primary)] hover:border-[var(--primary)]/50 border-[var(--border-color)]'
                    }`}
                  >
                    {isManagingTags ? (
                      <Check size={14} strokeWidth={2.5} />
                    ) : (
                      <Pencil size={13} strokeWidth={2.2} />
                    )}
                  </button>
                </div>

                {/* Pílulas de categoria no mesmo padrão visual das descrições */}
                <div
                  data-horizontal-scroll="true"
                  className="flex items-center gap-2 overflow-x-auto pb-0.5 scrollbar-hide"
                >
                  {isManagingTags && (
                    <button
                      type="button"
                      onClick={() => handleOpenNewTagEditor('')}
                      aria-label="Nova categoria"
                      title="Nova categoria"
                      className="w-10 h-10 rounded-full bg-[var(--bg-subtle)] border border-dashed border-[var(--primary)]/50 text-[var(--primary)] flex items-center justify-center shrink-0 active:scale-95 transition-colors"
                    >
                      <Plus size={16} strokeWidth={2.5} />
                    </button>
                  )}

                  {customTags.map((tagItem) => {
                    const isSelected =
                      !isManagingTags &&
                      tag.trim().toLowerCase() === tagItem.name.trim().toLowerCase();

                    if (isManagingTags) {
                      return (
                        <div
                          key={tagItem.id}
                          className="h-10 pl-2.5 pr-2 rounded-full bg-[var(--bg-subtle)] border border-[var(--primary)]/50 focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary-focus-ring)] text-[var(--text-primary)] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
                        >
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => handleOpenEditTagEditor(tagItem)}
                            title={`Alterar ícone de "${tagItem.name}"`}
                            className="w-6 h-6 rounded-full text-[var(--primary)] hover:bg-[var(--primary-light)] flex items-center justify-center shrink-0 transition-colors"
                          >
                            {createElement(getIconByKey(tagItem.iconKey), {
                              size: 14,
                              strokeWidth: 2.2,
                            })}
                          </button>
                          <input
                            type="text"
                            value={tagItem.name}
                            onChange={(e) => handleEditTagPillName(tagItem.id, e.target.value)}
                            onBlur={handleCommitTagPills}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                (e.currentTarget as HTMLInputElement).blur();
                              }
                            }}
                            style={{ width: `${Math.max(4, tagItem.name.length + 1)}ch` }}
                            className="bg-transparent outline-none text-xs font-semibold text-[var(--text-primary)] min-w-[36px] max-w-[160px]"
                            aria-label="Editar nome da categoria"
                          />
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => handleDeleteCustomTag(tagItem)}
                            aria-label={`Excluir "${tagItem.name}"`}
                            className="w-6 h-6 rounded-full text-[var(--text-secondary)] hover:text-[#F43F5E] flex items-center justify-center shrink-0 transition-colors"
                          >
                            <X size={13} strokeWidth={2.5} />
                          </button>
                        </div>
                      );
                    }

                    return (
                      <button
                        key={tagItem.id}
                        type="button"
                        onClick={() => {
                          if (isSelected) {
                            setTag('');
                            setSelectedTagIconKey('receipt');
                          } else {
                            setTag(tagItem.name);
                            setSelectedTagIconKey(tagItem.iconKey);
                            setErrorMessage(null);
                          }
                        }}
                        className={`h-10 px-3.5 rounded-full text-xs font-semibold border transition-colors shrink-0 inline-flex items-center gap-1.5 active:scale-95 ${
                          isSelected
                            ? 'bg-[var(--primary)] border-[var(--primary)] text-white shadow-xs'
                            : 'bg-[var(--bg-subtle)] border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {createElement(getIconByKey(tagItem.iconKey), {
                          size: 15,
                          strokeWidth: 2,
                          className: isSelected ? 'text-white' : 'text-[var(--primary)]',
                        })}
                        <span>{tagItem.name}</span>
                      </button>
                    );
                  })}
                </div>

                {isManagingTags && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleResetCustomTags}
                      className="text-xs font-semibold text-[var(--primary)] hover:underline inline-flex items-center gap-1"
                    >
                      <RotateCcw size={11} strokeWidth={2.2} />
                      <span>Restaurar padrões</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Data */}
              <div className="space-y-2.5 pt-4 border-t border-[var(--border-color)]/70">
                <div className="flex items-center gap-1.5">
                  <Calendar
                    size={14}
                    strokeWidth={2.2}
                    className={`shrink-0 transition-colors ${
                      hasData ? 'text-[var(--primary)]' : 'text-[var(--text-secondary)]'
                    }`}
                  />
                  <span className="text-xs font-bold text-[var(--text-secondary)]">
                    Data
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setData(todayIso)}
                    className={`h-12 rounded-2xl text-sm font-semibold border transition-colors active:scale-95 ${
                      data === todayIso
                        ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Hoje
                  </button>
                  <label
                    className={`relative h-12 px-2.5 rounded-2xl text-sm font-semibold border transition-colors flex items-center justify-center cursor-pointer active:scale-95 overflow-hidden ${
                      isCustomDate
                        ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span className="truncate">
                      {isCustomDate ? formatShortDatePt(data) : 'Outra'}
                    </span>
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
              </div>
            </section>

            {/* BLOCO 3: PARTICIPANTES (LIMPO — ABRE MODAL DEDICADO) */}
            <section className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-3xl p-4 sm:p-5 space-y-3.5 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <UsersRound
                    size={14}
                    strokeWidth={2.2}
                    className={`shrink-0 transition-colors ${
                      hasParticipantes && hasRequiredGroup
                        ? 'text-[var(--primary)]'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  />
                  <span className="text-xs font-bold text-[var(--text-secondary)]">
                    Participantes{hasParticipantes ? ` (${qtdTotalPessoas})` : ''}
                  </span>
                </div>

                {hasParticipantes && (
                  <button
                    type="button"
                    onClick={() => setIsParticipantsPickerOpen(true)}
                    className="text-xs font-bold text-[var(--primary)] hover:underline shrink-0"
                  >
                    Alterar
                  </button>
                )}
              </div>

              <div className="space-y-3">
                {/* Seletor de tipo: Racha avulso vs Grupo RachApp */}
                <div className="grid grid-cols-2 gap-1 bg-[var(--bg-subtle)] p-1 rounded-2xl border border-[var(--border-color)]">
                  <button
                    type="button"
                    onClick={() => handleParticipantScopeChange('avulso')}
                    className={`h-10 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors active:scale-[0.98] ${
                      participantScope === 'avulso'
                        ? 'bg-[var(--primary)] text-white shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span>Racha avulso</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleParticipantScopeChange('grupo')}
                    className={`h-10 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors active:scale-[0.98] ${
                      participantScope === 'grupo'
                        ? 'bg-[var(--primary)] text-white shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Users size={14} strokeWidth={2.2} className="shrink-0" />
                    <span>Grupo RachApp</span>
                  </button>
                </div>

                {/* Scroll lateral de grupos (apenas quando Grupo RachApp está selecionado) */}
                {isGroupMode && (
                  <div className="space-y-2 animate-fade-in">
                    <div
                      data-horizontal-scroll="true"
                      className="flex items-center gap-2 overflow-x-auto pb-0.5 scrollbar-hide"
                    >
                      <button
                        type="button"
                        onClick={() => setIsAddGroupOpen(true)}
                        aria-label="Novo grupo"
                        title="Novo grupo"
                        className="w-10 h-10 rounded-full bg-[var(--bg-subtle)] border border-dashed border-[var(--primary)]/50 text-[var(--primary)] flex items-center justify-center shrink-0 active:scale-95 transition-colors"
                      >
                        <div className="relative flex items-center justify-center">
                          <Users size={16} strokeWidth={2.1} />
                          <Plus size={10} strokeWidth={2.8} className="-ml-1 -mt-2.5" />
                        </div>
                      </button>

                      {grupos.map((g) => {
                        const isSelectedGroup = groupId === g.id;
                        const groupColor = getGroupAvatarColor(g.name || g.id);
                        return (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() => handleGroupChange(g.id)}
                            className={`h-10 pl-1.5 pr-3.5 rounded-full text-xs font-semibold border transition-colors shrink-0 inline-flex items-center gap-1.5 active:scale-95 ${
                              isSelectedGroup
                                ? 'bg-[var(--primary)] border-[var(--primary)] text-white shadow-xs'
                                : 'bg-[var(--bg-subtle)] border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <div
                              style={g.avatar_url ? undefined : { backgroundColor: groupColor }}
                              className="w-6 h-6 rounded-full overflow-hidden flex items-center justify-center text-[11px] font-bold text-white shrink-0"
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
                            <span className="max-w-[140px] truncate">{g.name}</span>
                          </button>
                        );
                      })}
                    </div>

                    {!groupId && (
                      <p className="text-xs text-[var(--text-secondary)]">
                        {grupos.length === 0
                          ? 'Crie ou entre em um grupo tocando no botão acima.'
                          : 'Selecione 1 grupo acima para vincular este racha.'}
                      </p>
                    )}
                  </div>
                )}

                {/* Linha de participantes começando pelo botão + à esquerda */}
                <div
                  data-horizontal-scroll="true"
                  className="flex items-center gap-2 overflow-x-auto pb-0.5 scrollbar-hide"
                >
                  <button
                    type="button"
                    onClick={() => setIsParticipantsPickerOpen(true)}
                    aria-label="Selecionar amigos ou grupo"
                    className="w-10 h-10 rounded-full bg-[var(--bg-subtle)] border border-dashed border-[var(--primary)]/50 text-[var(--primary)] flex items-center justify-center shrink-0 active:scale-95 transition-colors"
                    title="Selecionar amigos ou grupo"
                  >
                    <Plus size={16} strokeWidth={2.5} />
                  </button>

                  {includeSelf &&
                    (canExcludeSelf ? (
                      <button
                        type="button"
                        onClick={handleToggleIncludeSelf}
                        className="inline-flex items-center gap-1.5 pl-1.5 pr-2.5 h-10 rounded-full bg-[var(--primary-light)] border border-[var(--primary)]/30 hover:border-[var(--primary)]/60 text-[var(--primary)] text-xs font-bold shrink-0 active:scale-95 transition-colors"
                        title="Remover Você deste racha do grupo"
                      >
                        <div className="w-6 h-6 rounded-full overflow-hidden bg-[var(--primary)] text-white flex items-center justify-center text-[11px] font-bold shrink-0">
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
                        <X size={13} strokeWidth={2.4} className="text-[var(--primary)]/80 shrink-0" />
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 pl-1.5 pr-3 h-10 rounded-full bg-[var(--primary-light)] border border-[var(--primary)]/30 text-[var(--primary)] text-xs font-bold shrink-0">
                        <div className="w-6 h-6 rounded-full overflow-hidden bg-[var(--primary)] text-white flex items-center justify-center text-[11px] font-bold shrink-0">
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
                      </span>
                    ))}

                  {amigosSelecionadosObjetos.map((amigo) => {
                    const nomeAmigo = amigo.nome || amigo.name || 'Amigo';
                    const corAmigo = amigo.cor || amigo.color || 'bg-teal-600';
                    return (
                      <button
                        key={`chip-${amigo.id}`}
                        type="button"
                        onClick={() => toggleAmigo(amigo.id)}
                        className="inline-flex items-center gap-1.5 pl-1.5 pr-2.5 h-10 rounded-full bg-[var(--bg-subtle)] border border-[var(--border-color)] hover:border-[var(--primary)]/50 text-[var(--text-primary)] text-xs font-semibold shrink-0 active:scale-95 transition-colors"
                        title={`Remover ${nomeAmigo}`}
                      >
                        <div
                          style={
                            amigo.avatar_url
                              ? undefined
                              : { backgroundColor: getAvatarColor(corAmigo) }
                          }
                          className="w-6 h-6 rounded-full overflow-hidden flex items-center justify-center text-[11px] text-white font-bold shrink-0"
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
                        <X
                          size={13}
                          strokeWidth={2.4}
                          className="text-[var(--text-secondary)] shrink-0"
                        />
                      </button>
                    );
                  })}
                </div>

                {!includeSelf && canExcludeSelf && (
                  <div className="flex items-center justify-between gap-2 rounded-2xl bg-[var(--amber-bg)] border border-[var(--amber-border)] px-3 py-2 text-xs text-[var(--amber-text)]">
                    <span className="leading-snug">
                      Você não participa · participantes confirmarão pelo aceite de racha.
                    </span>
                    <button
                      type="button"
                      onClick={handleToggleIncludeSelf}
                      className="font-bold text-[var(--primary)] hover:underline shrink-0"
                    >
                      Incluir Você
                    </button>
                  </div>
                )}
              </div>
            </section>

            {/* BLOCO 4: QUEM PAGOU E DIVISÃO */}
            {hasParticipantes && hasRequiredGroup && (
              <section className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-3xl p-4 sm:p-5 space-y-5 shadow-xs animate-fade-in">
                {/* Quem pagou */}
                <div className="space-y-2.5">
                  <div className="flex items-center gap-1.5">
                    <Wallet size={14} strokeWidth={2.2} className="text-[var(--primary)]" />
                    <span className="text-xs font-bold text-[var(--text-secondary)]">
                      Quem pagou
                    </span>
                  </div>

                  <div
                    data-horizontal-scroll="true"
                    className="flex items-center gap-2 overflow-x-auto pb-0.5 scrollbar-hide"
                  >
                    {includeSelf && (
                      <button
                        type="button"
                        onClick={() => setPaidByFriendId('')}
                        className={`h-10 pl-1.5 pr-3.5 rounded-full text-xs font-semibold border transition-colors shrink-0 inline-flex items-center gap-1.5 active:scale-95 ${
                          paidByFriendId === ''
                            ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                            : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <div className="w-6 h-6 rounded-full overflow-hidden bg-white/20 flex items-center justify-center text-[11px] font-bold shrink-0">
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
                    )}

                    {amigosSelecionadosObjetos.map((amigo) => {
                      const nomeAmigo = amigo.nome || amigo.name || 'Amigo';
                      const corAmigo = amigo.cor || amigo.color || 'bg-teal-600';
                      const isPayer = paidByFriendId === amigo.id;
                      return (
                        <button
                          key={`payer-${amigo.id}`}
                          type="button"
                          onClick={() => setPaidByFriendId(amigo.id)}
                          className={`h-10 pl-1.5 pr-3.5 rounded-full text-xs font-semibold border transition-colors shrink-0 inline-flex items-center gap-1.5 active:scale-95 ${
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
                            className="w-6 h-6 rounded-full overflow-hidden flex items-center justify-center text-[11px] text-white font-bold shrink-0"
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
                </div>

                {/* Divisão */}
                <div className="space-y-3 pt-4 border-t border-[var(--border-color)]/70">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--text-secondary)]">
                      Divisão
                    </span>
                    {splitMode !== 'equal' && (
                      <button
                        type="button"
                        onClick={handleDistribuirIgualNoModoAtual}
                        className="text-xs font-semibold text-[var(--primary)] hover:underline"
                      >
                        Distribuir igual
                      </button>
                    )}
                  </div>

                  {/* Controle segmentado Igual | % | Exato */}
                  <div className="grid grid-cols-3 gap-1 bg-[var(--bg-subtle)] p-1 rounded-2xl border border-[var(--border-color)]">
                    <button
                      type="button"
                      onClick={() => handleModeSwitch('equal')}
                      className={`h-10 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                        splitMode === 'equal'
                          ? 'bg-[var(--primary)] text-white shadow-xs'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Equal size={14} strokeWidth={2.4} />
                      <span>Igual</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleModeSwitch('percent')}
                      className={`h-10 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                        splitMode === 'percent'
                          ? 'bg-[var(--primary)] text-white shadow-xs'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Percent size={14} strokeWidth={2.4} />
                      <span>Por %</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleModeSwitch('amount')}
                      className={`h-10 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                        splitMode === 'amount'
                          ? 'bg-[var(--primary)] text-white shadow-xs'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <DollarSign size={14} strokeWidth={2.4} />
                      <span>Exato</span>
                    </button>
                  </div>

                  {splitMode === 'equal' ? (
                    hasValor && (
                      <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-color)] px-4 py-3 flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-[var(--text-secondary)]">
                          Cada pessoa ({qtdTotalPessoas}x)
                        </span>
                        <strong className="font-display font-extrabold text-base sm:text-lg text-[var(--primary)] tabular-nums shrink-0">
                          R$ {moneyConverter(valorPorPessoaIgual)}
                        </strong>
                      </div>
                    )
                  ) : (
                    <div className="space-y-2.5 pt-0.5">
                      {/* Barra de fechamento da soma */}
                      <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-color)] p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-[var(--text-secondary)] tabular-nums">
                            {splitMode === 'percent'
                              ? `${somaPercentual}% / 100%`
                              : `R$ ${moneyConverter(somaTotal)} / R$ ${moneyConverter(
                                  valorNumerico
                                )}`}
                          </span>
                          {!isSplitValid ? (
                            <button
                              type="button"
                              onClick={handleAjustarRestanteEmVoce}
                              className="text-xs font-bold text-[var(--primary)] hover:underline shrink-0"
                            >
                              {includeSelf ? 'Completar em Você' : `Completar em ${pagadorFirstName}`}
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
                      {includeSelf && (
                        <div className="flex items-center justify-between gap-3 p-2.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-color)]">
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
                              {splitMode === 'percent' && hasValor && (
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
                      )}

                      {/* Linhas dos amigos selecionados */}
                      {amigosSelecionadosObjetos.map((amigo) => {
                        const nomeAmigo = amigo.nome || amigo.name || 'Amigo';
                        const corAmigo = amigo.cor || amigo.color || 'bg-teal-600';
                        const owed = valoresDevidos[amigo.id] ?? 0;
                        return (
                          <div
                            key={`split-${amigo.id}`}
                            className="flex items-center justify-between gap-3 p-2.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-color)]"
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
                                {splitMode === 'percent' && hasValor && (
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

                  {/* Resumo conciso do saldo */}
                  {hasValor &&
                    (!includeSelf ? (
                      <div className="rounded-2xl px-4 py-3 text-xs sm:text-sm font-semibold flex items-center justify-between gap-2 border bg-[var(--amber-bg)] border-[var(--amber-border)] text-[var(--amber-text)]">
                        <span>Você não participa · Pago por {pagadorFirstName}</span>
                        <strong className="font-display font-extrabold text-sm sm:text-base tabular-nums shrink-0">
                          Aceite pendente
                        </strong>
                      </div>
                    ) : (
                      <div
                        className={`rounded-2xl px-4 py-3 text-xs sm:text-sm font-semibold flex items-center justify-between gap-2 border ${
                          paidByFriendId === ''
                            ? 'bg-[var(--emerald-bg)] border-[var(--emerald-border)] text-[var(--emerald-text)]'
                            : 'bg-[var(--rose-bg)] border-[var(--rose-border)] text-[var(--rose-text)]'
                        }`}
                      >
                        <span>
                          {paidByFriendId === ''
                            ? 'Você recebe'
                            : `Você deve p/ ${pagadorFirstName}`}
                        </span>
                        <strong className="font-display font-extrabold text-base sm:text-lg tabular-nums shrink-0">
                          {paidByFriendId === ''
                            ? `+ R$ ${moneyConverter(totalOutrosDevem)}`
                            : `- R$ ${moneyConverter(selfAmountOwed)}`}
                        </strong>
                      </div>
                    ))}
                </div>
              </section>
            )}
          </div>
        </main>

        {/* 3. Rodapé fixo com botão único de salvar */}
        <footer className="bg-[var(--bg-surface)] border-t border-[var(--border-color)] px-4 sm:px-6 pt-3 pb-[max(2rem,calc(env(safe-area-inset-bottom,0px)+1.25rem))] sm:pb-5 shrink-0">
          <div className="max-w-xl mx-auto w-full space-y-2.5">
            {errorMessage && (
              <div
                key={shakeKey}
                role="alert"
                className="flex items-center gap-2 px-3.5 py-2.5 rounded-2xl bg-[var(--rose-bg)] border border-[var(--rose-border)] text-[var(--rose-text)] text-xs font-semibold animate-shake"
              >
                <AlertCircle size={15} strokeWidth={2.2} className="shrink-0" />
                <span className="leading-snug">{errorMessage}</span>
              </div>
            )}

            <button
              type="button"
              onClick={handleSalvarCorrida}
              disabled={isSaving || !canSave}
              className={`w-full h-13 px-4 rounded-2xl font-display font-bold text-base inline-flex items-center justify-center gap-2 transition-colors ${
                canSave
                  ? 'bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white shadow-sm active:scale-[0.98] disabled:opacity-60'
                  : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-color)] opacity-70 cursor-not-allowed'
              }`}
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
                    {isEditing ? 'Salvar alterações' : 'Salvar Racha'}
                    {hasValor ? ` · R$ ${moneyConverter(valorNumerico)}` : ''}
                  </span>
                </>
              )}
            </button>
          </div>
        </footer>
      </div>

      {/* Modal clean dedicado de seleção de amigos e grupos */}
      <ParticipantsPickerModal
        isOpen={isParticipantsPickerOpen}
        onClose={() => setIsParticipantsPickerOpen(false)}
        amigos={amigosOrdenados}
        grupos={isGroupMode ? grupos : []}
        isLoading={isLoadingAmigos}
        selecionados={selecionados}
        groupId={groupId}
        includeSelf={includeSelf}
        canExcludeSelf={canExcludeSelf}
        onToggleIncludeSelf={handleToggleIncludeSelf}
        myAvatarUrl={myAvatarUrl}
        onToggleAmigo={toggleAmigo}
        onSelectGroup={handleGroupChange}
        onToggleSelectAll={handleToggleSelectAll}
        onOpenAddFriend={() => setIsAddFriendOpen(true)}
        splitMode={splitMode}
        valorPorPessoaIgual={valorPorPessoaIgual}
        hasValor={hasValor}
        isSubModalOpen={isAddFriendOpen}
      />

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

      {/* Modal rápido de adicionar amigo */}
      <AddFriendModal
        isOpen={isAddFriendOpen}
        onClose={() => setIsAddFriendOpen(false)}
        onSuccess={async (novoAmigo) => {
          await carregarDados();
          if (novoAmigo?.id) {
            setSelecionados((prev) => {
              const next = prev.includes(novoAmigo.id) ? prev : [...prev, novoAmigo.id];
              if (!includeSelf && !paidByFriendId) {
                setPaidByFriendId(novoAmigo.id);
              }
              if (splitMode === 'equal' || !hasCustomEdits) {
                inicializarDivisaoIgual(next, valorNumerico, includeSelf);
              }
              return next;
            });
            setErrorMessage(null);
          }
        }}
      />

      {/* Modal rápido de adicionar grupo */}
      <AddGroupModal
        isOpen={isAddGroupOpen}
        onClose={() => setIsAddGroupOpen(false)}
        onSuccess={async (novoGrupo) => {
          await carregarDados();
          if (novoGrupo?.id) {
            setParticipantScope('grupo');
            setGroupId(novoGrupo.id);
            const fIds = (novoGrupo.members || [])
              .filter((m) => m.friend?.id)
              .map((m) => m.friend!.id);
            setSelecionados(fIds);
            if (!includeSelf) {
              if (fIds.length > 0 && (!paidByFriendId || !fIds.includes(paidByFriendId))) {
                setPaidByFriendId(fIds[0]);
              } else if (fIds.length === 0) {
                setPaidByFriendId('');
              }
            } else if (paidByFriendId && !fIds.includes(paidByFriendId)) {
              setPaidByFriendId('');
            }
            setErrorMessage(null);
            if (splitMode === 'equal' || !hasCustomEdits) {
              inicializarDivisaoIgual(fIds, valorNumerico, includeSelf);
            }
          }
        }}
      />
    </>,
    document.body
  );
}
