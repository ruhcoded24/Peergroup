import { HOW_IT_WORKS_STEPS } from '../utils/peergroup';

export function HowItWorksSection() {
  return (
    <section
      id="how-it-works"
      aria-labelledby="how-it-works-heading"
      className="relative border-t border-slate-200 bg-white py-24 sm:py-28 lg:py-32 dark:border-white/10 dark:bg-[#050A14]"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <p className="font-mono-num text-xs font-medium tracking-[0.2em] text-[#0369A1] dark:text-[#7DD3FC] uppercase">
            How it works
          </p>
          <h2
            id="how-it-works-heading"
            className="mt-4 font-display text-3xl font-bold tracking-tight text-slate-950 dark:text-[#F8FAFC] sm:text-4xl lg:text-5xl"
            style={{ textWrap: 'balance' }}
          >
            One peer profile to learn, share, and host.
          </h2>
        </div>

        <ol className="mt-16 grid grid-cols-1 gap-8 md:grid-cols-3 md:gap-10">
          {HOW_IT_WORKS_STEPS.map((step, index) => (
            <li
              key={step.number}
              className="group relative flex flex-col border-t border-slate-200 pt-8 transition-colors hover:border-[#0284C7] dark:border-white/15 dark:hover:border-[#00D9FF]/60"
            >
              <div className="flex items-baseline gap-3">
                <span className="font-mono-num text-sm font-semibold text-[#0284C7] dark:text-[#00D9FF]">
                  {step.number}
                </span>
                <span className="text-slate-400 dark:text-[#94A3B8]" aria-hidden="true">
                  —
                </span>
                <h3 className="font-display text-2xl font-bold tracking-tight text-slate-950 dark:text-[#F8FAFC]">
                  {step.title}
                </h3>
              </div>

              <p className="mt-4 text-base leading-relaxed text-slate-600 dark:text-[#94A3B8]">
                {step.description}
              </p>

              <div className="mt-8 flex items-center gap-2 text-xs text-[#0369A1] dark:text-[#7DD3FC]/70">
                <span className="font-mono-num">Step 0{index + 1}</span>
                <span aria-hidden="true">·</span>
                <span>{step.detail}</span>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
