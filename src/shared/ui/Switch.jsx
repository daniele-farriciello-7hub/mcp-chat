/**
 * An on/off switch. By default a card with the label and a description under it; `compact` draws the switch alone
 * (the label then only names it for assistive technology), for a row that already says what it is.
 */
export default function Switch({ checked, onChange, label, description, compact = false }) {
  const toggle = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-pill transition ${compact ? '' : 'mt-0.5'} ${checked ? 'bg-brand-500' : 'bg-line'}`}
    >
      <span
        className={`absolute top-0.5 h-4 w-4 rounded-pill bg-white shadow-soft transition-all ${
          checked ? 'left-[18px]' : 'left-0.5'
        }`}
      />
    </button>
  );
  if (compact) return toggle;
  return (
    <div className="flex items-start justify-between gap-3 rounded-xl border border-line p-3">
      <span className="min-w-0">
        <span className="block text-fs-12 font-semibold text-ink">{label}</span>
        <span className="mt-1 block text-fs-11 leading-snug text-slate-soft">{description}</span>
      </span>
      {toggle}
    </div>
  );
}
