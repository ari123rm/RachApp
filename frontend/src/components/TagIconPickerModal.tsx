// src/components/TagIconPickerModal.tsx
import { useState, createElement } from 'react';
import { createPortal } from 'react-dom';
import { X, Check, Trash2, Sparkles, Search } from 'lucide-react';
import {
  TAG_ICON_CATEGORIES,
  TAG_ICON_PRESETS,
  getIconByKey,
  inferIconKeyFromText,
  type CustomTagItem,
  type TagIconPreset,
} from '../utils/ridePresets';
import { useModalBackHandler } from '../utils/modalBackHandler';

interface TagIconPickerModalProps {
  isOpen: boolean;
  editingTag: CustomTagItem | null;
  initialName?: string;
  initialIconKey?: string;
  onClose: () => void;
  onSave: (name: string, iconKey: string, editingId?: string) => void;
  onDelete?: (tag: CustomTagItem) => void;
}

function TagIconPickerContent({
  editingTag,
  initialName = '',
  initialIconKey = 'car',
  onClose,
  onSave,
  onDelete,
}: Omit<TagIconPickerModalProps, 'isOpen'>) {
  const cleanInitial = editingTag ? editingTag.name : initialName.trim();
  const [name, setName] = useState(cleanInitial);
  const [iconKey, setIconKey] = useState(
    editingTag
      ? editingTag.iconKey
      : cleanInitial
      ? inferIconKeyFromText(cleanInitial)
      : initialIconKey || 'car'
  );
  const [categoryFilter, setCategoryFilter] = useState<'todos' | TagIconPreset['category']>('todos');
  const [iconSearch, setIconSearch] = useState('');
  const [nameError, setNameError] = useState('');
  const [iconTouched, setIconTouched] = useState(Boolean(editingTag));

  const sheetRef = useModalBackHandler(true, onClose);

  const filteredPresets = TAG_ICON_PRESETS.filter((preset) => {
    if (categoryFilter !== 'todos' && preset.category !== categoryFilter) {
      return false;
    }
    if (iconSearch.trim()) {
      const q = iconSearch.trim().toLowerCase();
      return (
        preset.label.toLowerCase().includes(q) ||
        preset.keywords.some((kw) => kw.toLowerCase().includes(q))
      );
    }
    return true;
  });

  const handleSubmit = () => {
    const clean = name.trim();
    if (!clean) {
      setNameError('Digite um nome para a categoria.');
      return;
    }
    onSave(clean, iconKey, editingTag?.id);
    onClose();
  };

  return createPortal(
    <div
      className="fixed inset-0 bg-slate-950/60 z-[80] flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in"
      onClick={onClose}
    >
      <div
        ref={sheetRef}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={editingTag ? 'Editar categoria' : 'Nova categoria'}
        className="bg-[var(--bg-surface)] w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[var(--border-color)] shadow-2xl flex flex-col max-h-[88dvh] overflow-hidden animate-sheet-responsive"
      >
        {/* Drag handle & Header */}
        <div
          data-sheet-handle="true"
          className="px-5 pt-3 pb-3.5 border-b border-[var(--border-color)] shrink-0 cursor-grab active:cursor-grabbing select-none"
        >
          <div className="w-10 h-1 bg-[var(--border-color)] rounded-full mx-auto mb-3" />
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center">
                <Sparkles size={16} strokeWidth={2.2} />
              </div>
              <div>
                <h3 className="font-display font-bold text-base text-[var(--text-primary)] leading-tight">
                  {editingTag ? 'Editar categoria' : 'Nova categoria'}
                </h3>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Escolha um nome e um ícone para identificar o racha
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar editor de categoria"
              className="w-9 h-9 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors active:scale-95"
            >
              <X size={18} strokeWidth={2} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Preview + Name Input */}
          <div className="flex items-start gap-3">
            <div className="w-14 h-14 rounded-2xl bg-[var(--primary)] text-white flex items-center justify-center shrink-0 shadow-md transition-transform">
              {createElement(getIconByKey(iconKey), { size: 26, strokeWidth: 2 })}
            </div>
            <div className="flex-1 min-w-0">
              <label
                htmlFor="tag-editor-name"
                className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] mb-1"
              >
                Nome da categoria
              </label>
              <input
                id="tag-editor-name"
                type="text"
                placeholder="Ex: Futebol, Churrasco, Gasolina..."
                value={name}
                onChange={(e) => {
                  const val = e.target.value;
                  setName(val);
                  if (nameError) setNameError('');
                  if (!iconTouched && val.trim()) {
                    setIconKey(inferIconKeyFromText(val));
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSubmit();
                  }
                }}
                className={`w-full h-11 px-3.5 rounded-xl bg-[var(--bg-subtle)] border text-sm font-medium text-[var(--text-primary)] outline-none transition-all placeholder:text-[var(--text-secondary)] ${
                  nameError
                    ? 'border-[#F43F5E] ring-2 ring-[#F43F5E]/20'
                    : 'border-[var(--border-color)] focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary-focus-ring)]'
                }`}
              />
              {nameError && (
                <p className="text-xs text-[#F43F5E] font-medium mt-1">{nameError}</p>
              )}
            </div>
          </div>

          {/* Icon Search + Category Tabs */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Ícone ({filteredPresets.length})
              </span>
              <div className="relative w-44">
                <Search
                  size={13}
                  strokeWidth={2}
                  className="text-[var(--text-secondary)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                />
                <input
                  type="text"
                  placeholder="Buscar ícone..."
                  value={iconSearch}
                  onChange={(e) => setIconSearch(e.target.value)}
                  className="w-full h-8 pl-7 pr-6 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-color)] focus:border-[var(--primary)] text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]"
                />
                {iconSearch && (
                  <button
                    type="button"
                    onClick={() => setIconSearch('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            </div>

            <div
              data-horizontal-scroll="true"
              className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-hide"
            >
              {TAG_ICON_CATEGORIES.map((cat) => {
                const active = categoryFilter === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCategoryFilter(cat.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border transition-all shrink-0 active:scale-95 ${
                      active
                        ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-sm'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>

            {/* Icon Grid */}
            <div
              data-no-sheet-drag="true"
              className="grid grid-cols-4 sm:grid-cols-5 gap-2 max-h-56 overflow-y-auto p-2 rounded-2xl bg-[var(--bg-subtle)]/70 border border-[var(--border-color)]"
            >
              {filteredPresets.length === 0 ? (
                <p className="col-span-full text-center text-xs text-[var(--text-secondary)] py-6">
                  Nenhum ícone encontrado.
                </p>
              ) : (
                filteredPresets.map((preset) => {
                  const isSelected = iconKey === preset.key;
                  return (
                    <button
                      key={preset.key}
                      type="button"
                      onClick={() => {
                        setIconKey(preset.key);
                        setIconTouched(true);
                      }}
                      className={`flex flex-col items-center justify-center gap-1.5 px-1.5 py-2.5 rounded-xl border text-center transition-all active:scale-95 ${
                        isSelected
                          ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-sm scale-[1.02]'
                          : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-color)]/60 hover:border-[var(--primary)]/40'
                      }`}
                      title={preset.label}
                    >
                      {createElement(preset.icon, {
                        size: 19,
                        strokeWidth: 2,
                        className: isSelected ? 'text-white' : 'text-[var(--primary)]',
                      })}
                      <span className="text-[10px] font-semibold leading-tight truncate w-full">
                        {preset.label}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="px-5 pt-3.5 pb-[max(2rem,calc(env(safe-area-inset-bottom,0px)+1.25rem))] sm:pb-5 border-t border-[var(--border-color)] bg-[var(--bg-surface)] flex items-center gap-2.5 shrink-0">
          {editingTag && onDelete && (
            <button
              type="button"
              onClick={() => {
                onDelete(editingTag);
                onClose();
              }}
              className="h-11 px-3.5 rounded-xl bg-[var(--rose-bg)] border border-[var(--rose-border)] text-[#F43F5E] text-xs font-semibold inline-flex items-center gap-1.5 active:scale-95 transition-transform"
            >
              <Trash2 size={15} strokeWidth={2} />
              <span>Excluir</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="flex-1 h-11 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-sm font-semibold active:scale-95 transition-all"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            className="flex-[1.5] h-11 rounded-xl bg-[var(--primary)] hover:bg-[var(--primary-dark)] text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition-all"
          >
            <Check size={16} strokeWidth={2.5} />
            <span>{editingTag ? 'Atualizar' : 'Salvar'}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

export function TagIconPickerModal({
  isOpen,
  editingTag,
  initialName = '',
  initialIconKey = 'car',
  onClose,
  onSave,
  onDelete,
}: TagIconPickerModalProps) {
  if (!isOpen) return null;

  const instanceKey = editingTag
    ? `edit:${editingTag.id}`
    : `new:${initialName}:${initialIconKey}`;

  return (
    <TagIconPickerContent
      key={instanceKey}
      editingTag={editingTag}
      initialName={initialName}
      initialIconKey={initialIconKey}
      onClose={onClose}
      onSave={onSave}
      onDelete={onDelete}
    />
  );
}
