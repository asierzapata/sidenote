const base = { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true }

export const Check = ({ size = 14 }: { size?: number }) => (
  <svg {...base} width={size} height={size} strokeWidth={2.6}><path d="M5 12l5 5L20 7" /></svg>
)
export const Clock = () => (
  <svg {...base}><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2.5" /></svg>
)
export const Plus = ({ size = 18 }: { size?: number }) => (
  <svg {...base} width={size} height={size}><path d="M12 5v14M5 12h14" /></svg>
)
export const Back = () => (
  <svg {...base} width={16} height={16}><path d="M15 6l-6 6 6 6" /></svg>
)
export const Pencil = () => (
  <svg {...base} width={12} height={12}><path d="M4 20h4L19 9l-4-4L4 16v4z" /></svg>
)
export const Calendar = () => (
  <svg {...base} width={16} height={16}><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M9 3v4M15 3v4" /></svg>
)
export const Chevron = ({ open }: { open: boolean }) => (
  <svg {...base} width={16} height={16} style={{ transform: open ? 'rotate(180deg)' : undefined, transition: 'transform 150ms' }}>
    <path d="M6 9l6 6 6-6" />
  </svg>
)

export const Search = () => (
  <svg {...base} width={16} height={16}><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
)
