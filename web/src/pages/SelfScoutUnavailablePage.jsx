export default function SelfScoutUnavailablePage({ onReturnToLanding }) {
  return (
    <main className="relative min-h-screen flex items-center justify-center bg-[#041120] px-5 py-12 text-[#D3E4F8]">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            'radial-gradient(ellipse 75% 58% at 90% -4%, rgba(62, 206, 236, 0.18) 0%, rgba(20, 118, 168, 0.18) 28%, rgba(7, 50, 88, 0.55) 60%, #041120 100%)',
        }}
      />
      <section className="relative z-10 w-full max-w-2xl border-t border-white/10 py-8">
        <p className="text-[11px] font-semibold tracking-[0.16em] uppercase text-[#6BF0CC]">
          Self-scout · VCT aggregate
        </p>
        <h1 className="mt-3 font-display text-3xl sm:text-4xl font-bold tracking-tight text-white">
          Cloud9 · Pearl
        </h1>
        <p className="mt-4 text-sm sm:text-base leading-relaxed text-[#CBD5E1]">
          No license-safe Cloud9 self-scout aggregate is available in this repository. No Cloud9
          match statistics are shown here; import your locally parsed GRID match to review Cloud9
          tendencies and switch between Attack and Defense.
        </p>
        <button
          type="button"
          onClick={onReturnToLanding}
          className="mt-6 inline-flex items-center gap-2 border-b border-[#6BF0CC]/40 pb-1 text-sm font-semibold text-[#6BF0CC] hover:border-[#6BF0CC] hover:text-white transition-colors cursor-pointer"
        >
          Import a local match
          <span aria-hidden="true">→</span>
        </button>
      </section>
    </main>
  )
}