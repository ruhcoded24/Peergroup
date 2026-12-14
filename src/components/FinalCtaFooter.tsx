import { ArrowRight } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { PeerGroupLogoMark } from './Navbar';
import type { ModalTrigger } from '../utils/peergroup';

interface FinalCtaFooterProps {
  onOpenModal: (trigger: ModalTrigger) => void;
  earlyAccessCount: number;
}

export function FinalCtaFooter({ onOpenModal, earlyAccessCount }: FinalCtaFooterProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';

  const scrollToSection = (sectionId: string) => {
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <>
      {/* Final Call-To-Action Section */}
      <section
        aria-labelledby="final-cta-heading"
        className="relative overflow-hidden border-t border-slate-200 bg-white py-28 sm:py-32 lg:py-36 dark:border-white/10 dark:bg-[#050A14]"
      >
        {/* Subtle Cyan Radial Backdrop Glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background: isDark
              ? 'radial-gradient(ellipse 60% 55% at 50% 50%, rgba(0, 217, 255, 0.14) 0%, rgba(37, 99, 235, 0.08) 42%, rgba(5, 10, 20, 0) 74%)'
              : 'radial-gradient(ellipse 60% 55% at 50% 50%, rgba(2, 132, 199, 0.10) 0%, rgba(56, 189, 248, 0.07) 42%, rgba(255, 255, 255, 0) 74%)',
          }}
        />

        <div className="relative z-10 mx-auto max-w-4xl px-4 text-center sm:px-6 lg:px-8">
          <p className="font-mono-num text-xs font-medium tracking-[0.2em] text-[#0369A1] dark:text-[#7DD3FC] uppercase">
            Learn from peers. Share what you know. Grow together.
          </p>

          <h2
            id="final-cta-heading"
            className="mt-5 font-display text-4xl font-bold leading-[1.08] tracking-tight text-slate-950 dark:text-[#F8FAFC] sm:text-5xl lg:text-6xl"
            style={{ textWrap: 'balance' }}
          >
            <span className="block">Your next breakthrough</span>
            <span className="mt-2 block pg-cyan-glow-text">
              could start with one conversation.
            </span>
          </h2>

          <p className="mx-auto mt-6 max-w-xl text-base leading-relaxed text-slate-700 dark:text-[#CBD5E1] sm:text-lg">
            One flexible Peer profile for everything—join open sessions, host your own rooms, follow peers, and share skills together.
          </p>

          <div className="mt-10 flex flex-col items-center justify-center gap-4">
            <button
              type="button"
              onClick={() => onOpenModal('join')}
              className="inline-flex min-h-[52px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#0284C7] px-8 py-3.5 text-base font-semibold text-white shadow-[0_12px_30px_rgba(2,132,199,0.28)] transition-all hover:bg-[#0369A1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7] dark:bg-[#00D9FF] dark:text-[#030712] dark:shadow-[0_0_36px_rgba(0,217,255,0.32)] dark:hover:bg-[#3BE3FF] dark:focus-visible:ring-white cursor-pointer"
            >
              <span>Join PeerGroup</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>

            {earlyAccessCount > 0 && (
              <p className="text-xs text-[#0369A1] dark:text-[#7DD3FC]" role="status">
                You have registered{' '}
                <span className="font-mono-num font-semibold">{earlyAccessCount}</span>{' '}
                early access {earlyAccessCount === 1 ? 'request' : 'requests'} this session.
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Minimal Footer */}
      <footer className="border-t border-slate-200 bg-[#F4F7FB] py-12 dark:border-white/10 dark:bg-[#030712]">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-8 px-4 sm:px-6 md:flex-row md:items-center lg:px-8">
          <div className="flex items-center gap-2.5">
            <PeerGroupLogoMark className="h-6 w-6" />
            <span className="font-display text-base font-bold tracking-tight text-slate-950 dark:text-[#F8FAFC]">
              PeerGroup
            </span>
          </div>

          <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-6 text-sm text-slate-600 dark:text-[#94A3B8]">
            <a
              href="#session-types"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('session-types');
              }}
              className="transition-colors hover:text-[#0284C7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7] dark:hover:text-[#00D9FF] dark:focus-visible:ring-[#00D9FF] rounded"
            >
              Explore
            </a>
            <a
              href="#how-it-works"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('how-it-works');
              }}
              className="transition-colors hover:text-[#0284C7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7] dark:hover:text-[#00D9FF] dark:focus-visible:ring-[#00D9FF] rounded"
            >
              How it works
            </a>
            <a
              href="#storytelling"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('storytelling');
              }}
              className="transition-colors hover:text-[#0284C7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7] dark:hover:text-[#00D9FF] dark:focus-visible:ring-[#00D9FF] rounded"
            >
              Community
            </a>
            <button
              type="button"
              onClick={() => onOpenModal('join')}
              className="transition-colors hover:text-[#0284C7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7] dark:hover:text-[#00D9FF] dark:focus-visible:ring-[#00D9FF] rounded cursor-pointer"
            >
              Early Access
            </button>
          </nav>

          <p className="text-xs text-slate-600 dark:text-[#94A3B8]">
            © {new Date().getFullYear()} PeerGroup. All rights reserved.
          </p>
        </div>
      </footer>
    </>
  );
}
