import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, Monitor, Moon, Sun } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { THEME_OPTIONS, type ThemePreference } from '../utils/theme';

interface ThemeToggleProps {
  variant?: 'dropdown' | 'segmented';
  align?: 'left' | 'right';
  compactLabel?: boolean;
  className?: string;
}

function ThemeIcon({
  id,
  className = 'h-4 w-4',
}: {
  id: ThemePreference;
  className?: string;
}) {
  if (id === 'light') return <Sun className={className} aria-hidden="true" />;
  if (id === 'dark') return <Moon className={className} aria-hidden="true" />;
  return <Monitor className={className} aria-hidden="true" />;
}

export function ThemeToggle({
  variant = 'dropdown',
  align = 'right',
  compactLabel = false,
  className = '',
}: ThemeToggleProps) {
  const { preference, resolvedTheme, systemTheme, setPreference } = useTheme();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open || variant !== 'dropdown') return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, variant]);

  const currentOption =
    THEME_OPTIONS.find((opt) => opt.id === preference) ?? THEME_OPTIONS[1];

  const resolvedLabel =
    preference === 'system'
      ? `System (${resolvedTheme === 'dark' ? 'Dark' : 'Light'})`
      : currentOption.label;

  if (variant === 'segmented') {
    return (
      <div
        role="radiogroup"
        aria-label="Theme appearance"
        className={`grid grid-cols-3 gap-1 rounded-xl border border-slate-300/80 bg-slate-100/90 p-1 dark:border-white/12 dark:bg-white/[0.04] ${className}`}
      >
        {THEME_OPTIONS.map((opt) => {
          const active = preference === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={active}
              title={`${opt.label} — ${opt.description}`}
              aria-label={
                opt.id === 'system'
                  ? `${opt.label} (device is ${systemTheme})`
                  : opt.label
              }
              onClick={() => setPreference(opt.id)}
              className={`inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7] dark:focus-visible:ring-[#00D9FF] cursor-pointer ${
                active
                  ? 'bg-[#0284C7] text-white shadow-sm dark:bg-[#00D9FF] dark:text-[#030712]'
                  : 'text-slate-600 hover:bg-white hover:text-slate-950 dark:text-[#94A3B8] dark:hover:bg-white/[0.06] dark:hover:text-white'
              }`}
            >
              <ThemeIcon id={opt.id} className="h-3.5 w-3.5 shrink-0" />
              <span>{opt.shortLabel}</span>
            </button>
          );
        })}
      </div>
    );
  }

  const handleMenuKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const activeIndex = itemRefs.current.findIndex(
      (el) => el === document.activeElement
    );
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = (activeIndex + 1) % THEME_OPTIONS.length;
      itemRefs.current[next]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev =
        (activeIndex - 1 + THEME_OPTIONS.length) % THEME_OPTIONS.length;
      itemRefs.current[prev]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      itemRefs.current[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      itemRefs.current[THEME_OPTIONS.length - 1]?.focus();
    }
  };

  return (
    <div ref={containerRef} className={`relative inline-block ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          setOpen((prev) => {
            const next = !prev;
            if (next) {
              window.setTimeout(() => {
                const idx = THEME_OPTIONS.findIndex((o) => o.id === preference);
                itemRefs.current[Math.max(0, idx)]?.focus();
              }, 10);
            }
            return next;
          });
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Change color theme (current: ${resolvedLabel})`}
        title={`Theme: ${resolvedLabel}`}
        className="inline-flex h-9 sm:h-9 items-center gap-1.5 rounded-lg border border-slate-300/90 bg-white/85 px-2.5 text-xs font-semibold text-slate-800 shadow-xs transition-colors hover:border-[#0284C7]/60 hover:text-[#0284C7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7] dark:border-white/15 dark:bg-white/[0.05] dark:text-[#E2E8F0] dark:hover:border-[#00D9FF]/50 dark:hover:text-[#00D9FF] dark:focus-visible:ring-[#00D9FF] cursor-pointer"
      >
        <ThemeIcon
          id={preference}
          className="h-4 w-4 shrink-0 text-[#0284C7] dark:text-[#00D9FF]"
        />
        <span className={compactLabel ? 'hidden sm:inline' : 'inline'}>
          {currentOption.shortLabel}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 opacity-70 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Theme options"
          onKeyDown={handleMenuKeyDown}
          className={`absolute top-full mt-2 z-50 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-white/15 dark:bg-[#071022] ${
            align === 'left' ? 'left-0' : 'right-0'
          }`}
        >
          {THEME_OPTIONS.map((opt, index) => {
            const selected = preference === opt.id;
            return (
              <button
                key={opt.id}
                ref={(el) => {
                  itemRefs.current[index] = el;
                }}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => {
                  setPreference(opt.id);
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7] dark:focus-visible:ring-[#00D9FF] cursor-pointer ${
                  selected
                    ? 'bg-sky-50 font-semibold text-[#0369A1] dark:bg-[#00D9FF]/14 dark:text-[#7DD3FC]'
                    : 'font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-950 dark:text-[#CBD5E1] dark:hover:bg-white/[0.06] dark:hover:text-white'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <ThemeIcon
                    id={opt.id}
                    className={`h-4 w-4 shrink-0 ${
                      selected
                        ? 'text-[#0284C7] dark:text-[#00D9FF]'
                        : 'text-slate-500 dark:text-[#94A3B8]'
                    }`}
                  />
                  <span className="min-w-0">
                    <span className="block truncate">{opt.label}</span>
                    {opt.id === 'system' && (
                      <span className="block text-[10px] font-normal text-slate-500 dark:text-[#94A3B8]">
                        Device: {systemTheme === 'dark' ? 'Dark' : 'Light'}
                      </span>
                    )}
                  </span>
                </span>
                {selected && (
                  <Check
                    className="h-3.5 w-3.5 shrink-0 text-[#0284C7] dark:text-[#00D9FF]"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
