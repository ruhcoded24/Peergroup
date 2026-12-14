import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { ImageGrid, type ImageValue } from './originkit/ImageGrid';
import { PeerGroupLogoMark } from './Navbar';

interface MatchingIntroOverlayProps {
  visible: boolean;
  reducedMotion?: boolean;
  images?: ImageValue[];
  onComplete: () => void;
}

const COMMUNITY_FALLBACK_IMAGES: ImageValue[] = [
  { src: '/assets/images/peer_maya_lin_1796937481261.jpg' },
  { src: '/assets/images/peer_arjun_mehta_1796937481174.jpg' },
  { src: '/assets/images/peer_sofia_alvarez_1796937482614.jpg' },
  { src: '/assets/images/peer_daniel_okafor_1796937483974.jpg' },
  { src: '/assets/images/peer_riya_kapoor_1796954431255.jpg' },
  { src: '/assets/images/masterclass_design_craft_1796938603336.jpg' },
  { src: '/assets/images/masterclass_react_systems_1796938603186.jpg' },
  { src: '/assets/images/project_collab_canvas_1796954429468.jpg' },
  { src: '/assets/images/project_design_system_1796954431270.jpg' },
  { src: '/assets/images/project_study_planner_1796954430723.jpg' },
];

export function MatchingIntroOverlay({
  visible,
  reducedMotion,
  images,
  onComplete,
}: MatchingIntroOverlayProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';
  const [closing, setClosing] = useState(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const dismissTimerRef = useRef<number | null>(null);

  const effectiveReducedMotion = useMemo(() => {
    if (typeof reducedMotion === 'boolean') return reducedMotion;
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    return false;
  }, [reducedMotion]);

  const gridImages = useMemo<ImageValue[]>(() => {
    const merged = new Set<string>();
    for (const item of images ?? []) {
      const src = typeof item === 'string' ? item : item?.src;
      if (src && src.startsWith('/')) {
        merged.add(src);
      }
    }
    for (const fallback of COMMUNITY_FALLBACK_IMAGES) {
      const src = typeof fallback === 'string' ? fallback : fallback?.src;
      if (src) merged.add(src);
    }
    return Array.from(merged).map((src) => ({ src }));
  }, [images]);

  const dismiss = () => {
    if (closing) return;
    setClosing(true);
    if (dismissTimerRef.current !== null) {
      window.clearTimeout(dismissTimerRef.current);
    }
    dismissTimerRef.current = window.setTimeout(() => {
      onCompleteRef.current();
    }, 320);
  };

  useEffect(() => {
    if (!visible) return;
    setClosing(false);
    const holdMs = effectiveReducedMotion ? 650 : 2500;
    const fadeTimer = window.setTimeout(() => {
      setClosing(true);
    }, holdMs);
    const doneTimer = window.setTimeout(() => {
      onCompleteRef.current();
    }, holdMs + 320);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        window.clearTimeout(fadeTimer);
        window.clearTimeout(doneTimer);
        setClosing(true);
        if (dismissTimerRef.current !== null) {
          window.clearTimeout(dismissTimerRef.current);
        }
        dismissTimerRef.current = window.setTimeout(() => onCompleteRef.current(), 220);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(doneTimer);
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [visible, effectiveReducedMotion]);

  if (!visible) return null;

  return (
    <div
      className={`fixed inset-0 z-[65] flex items-center justify-center overflow-hidden bg-[#F4F7FB] dark:bg-[#020617] transition-opacity duration-300 ${
        closing ? 'opacity-0' : 'opacity-100'
      }`}
      role="status"
      aria-live="polite"
      data-testid="matching-intro-overlay"
    >
      {/* Full-bleed WebGL Image Grid (pointer-interactive) */}
      <div className="absolute inset-0">
        <ImageGrid
          images={gridImages}
          cell={103}
          cardSize={40}
          magnify={8}
          radius={240}
          drain={10}
          assemble={!effectiveReducedMotion}
        />
      </div>

      {/* Measured vignette for crisp legibility without blocking cursor over the WebGL grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background: isDark
            ? 'radial-gradient(circle 420px at 50% 50%, rgba(2, 6, 23, 0.90) 0%, rgba(2, 6, 23, 0.56) 58%, rgba(2, 6, 23, 0.72) 100%)'
            : 'radial-gradient(circle 420px at 50% 50%, rgba(244, 247, 251, 0.92) 0%, rgba(244, 247, 251, 0.58) 58%, rgba(244, 247, 251, 0.75) 100%)',
        }}
      />

      {/* Centered PeerGroup Matching Engine HUD */}
      <div className="pointer-events-none relative z-10 flex max-w-lg flex-col items-center px-6 text-center">
        <div className="inline-flex h-14 w-14 items-center justify-center rounded-2xl border border-sky-200 bg-white shadow-xl dark:border-[#00D9FF]/45 dark:bg-[#041024]/95 dark:shadow-[0_0_40px_rgba(0,217,255,0.28)]">
          <PeerGroupLogoMark className="h-8 w-8" />
        </div>

        <p className="mt-5 font-mono-num text-[11px] uppercase tracking-[0.22em] text-[#0284C7] dark:text-[#00D9FF]">
          Peer matching engine
        </p>

        <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-slate-950 dark:text-white sm:text-3xl">
          Mapping your peer network…
        </h2>

        <p className="mt-2 text-xs tracking-wide text-slate-600 dark:text-[#94A3B8] sm:text-sm">
          Reciprocal skills · Learning goals · Live availability
        </p>

        <button
          type="button"
          onClick={dismiss}
          className="pointer-events-auto mt-6 inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-[#0284C7]/45 bg-white/95 px-4 text-xs font-semibold text-[#0369A1] shadow-sm transition-colors hover:border-[#0284C7] hover:bg-[#0284C7] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7] dark:border-[#00D9FF]/40 dark:bg-[#071022]/90 dark:text-[#7DD3FC] dark:hover:border-[#00D9FF] dark:hover:text-white dark:focus-visible:ring-[#00D9FF] cursor-pointer"
        >
          <span>Enter matching engine</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
