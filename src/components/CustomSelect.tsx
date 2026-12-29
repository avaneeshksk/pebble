import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export interface CustomSelectOption {
  value: string;
  label: string;
  sublabel?: string;
  badge?: string;
  badgeTone?: 'indigo' | 'jade' | 'amber' | 'neutral';
}

interface CustomSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: CustomSelectOption[];
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  disabled?: boolean;
  align?: 'left' | 'right';
}

interface MenuPosition {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

const BADGE_CLASSES: Record<NonNullable<CustomSelectOption['badgeTone']>, string> = {
  indigo: 'bg-indigo-soft text-indigo-accent',
  jade: 'bg-jade-soft text-jade',
  amber: 'bg-amber-soft text-amber-accent',
  neutral: 'bg-surface-muted text-ink-secondary',
};

/**
 * Compact Pebble-styled dropdown rendered in a portal so it never clips inside
 * scrollable modals and avoids Android WebView's oversized native <select> popup.
 */
export function CustomSelect({
  value,
  onChange,
  options,
  placeholder = 'Select...',
  ariaLabel,
  className = '',
  disabled = false,
  align = 'left',
}: CustomSelectProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<MenuPosition | null>(null);

  const selected = options.find((o) => o.value === value) ?? null;

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;

    function computePosition() {
      const btn = triggerRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 12;
      const gap = 6;

      // Ensure menu is wide enough for readable compact options, capped to viewport.
      const desiredWidth = Math.min(vw - margin * 2, Math.max(rect.width, 220));
      let left = align === 'right' ? rect.right - desiredWidth : rect.left;
      if (left + desiredWidth > vw - margin) left = vw - margin - desiredWidth;
      if (left < margin) left = margin;

      const spaceBelow = vh - rect.bottom - margin - gap;
      const spaceAbove = rect.top - margin - gap;
      const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
      const maxHeight = Math.max(120, Math.min(260, openUp ? spaceAbove : spaceBelow));

      if (openUp) {
        setPos({ bottom: vh - rect.top + gap, left, width: desiredWidth, maxHeight });
      } else {
        setPos({ top: rect.bottom + gap, left, width: desiredWidth, maxHeight });
      }
    }

    computePosition();
    window.addEventListener('resize', computePosition);
    window.addEventListener('scroll', computePosition, true);
    return () => {
      window.removeEventListener('resize', computePosition);
      window.removeEventListener('scroll', computePosition, true);
    };
  }, [open, align]);

  useEffect(() => {
    if (!open) return;

    function onPointerDown(e: MouseEvent | TouchEvent) {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((prev) => !prev)}
        className={`flex items-center justify-between gap-2 text-left transition outline-none disabled:opacity-50 ${className}`}
      >
        <span className={`min-w-0 flex-1 truncate ${selected ? '' : 'text-ink-muted'}`}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-ink-muted transition-transform duration-150 ${
            open ? 'rotate-180 text-ink' : ''
          }`}
        />
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={{
              position: 'fixed',
              top: pos.top,
              bottom: pos.bottom,
              left: pos.left,
              width: pos.width,
              maxHeight: pos.maxHeight,
              zIndex: 80,
            }}
            className="overflow-y-auto rounded-xl border border-border-subtle bg-surface p-1 shadow-[0_12px_32px_-8px_rgba(20,32,27,0.22)] soft-scroll"
          >
            {options.map((opt) => {
              const isSelected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] transition ${
                    isSelected
                      ? 'bg-jade-soft/75 font-semibold text-jade'
                      : 'text-ink hover:bg-surface-muted/70'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate tabular-nums">{opt.label}</span>
                      {opt.badge && (
                        <span
                          className={`shrink-0 rounded px-1 py-px text-[9px] font-bold ${
                            BADGE_CLASSES[opt.badgeTone ?? 'neutral']
                          }`}
                        >
                          {opt.badge}
                        </span>
                      )}
                    </div>
                    {opt.sublabel && (
                      <div className="truncate text-[10px] font-normal text-ink-muted tabular-nums">
                        {opt.sublabel}
                      </div>
                    )}
                  </div>
                  {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-jade" />}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
