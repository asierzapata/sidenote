const base = {
  width: 15,
  height: 15,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.85,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
}

export const Check = ({ size = 14 }: { size?: number }) => (
  <svg {...base} width={size} height={size} strokeWidth={2.5}><path d="M5 12l5 5L20 7" /></svg>
)

export const Clock = ({ size = 14 }: { size?: number }) => (
  <svg {...base} width={size} height={size}><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2.5" /></svg>
)

export const Plus = ({ size = 18 }: { size?: number }) => (
  <svg {...base} width={size} height={size}><path d="M12 5v14M5 12h14" /></svg>
)

export const Back = () => (
  <svg {...base} width={16} height={16}><path d="M15 6l-6 6 6 6" /></svg>
)

export const Pencil = ({ size = 13 }: { size?: number }) => (
  <svg {...base} width={size} height={size}><path d="M4 20h4L19 9l-4-4L4 16v4z" /></svg>
)

export const Calendar = ({ size = 16 }: { size?: number }) => (
  <svg {...base} width={size} height={size}><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M9 3v4M15 3v4" /></svg>
)

export const Chevron = ({ open }: { open: boolean }) => (
  <svg {...base} width={16} height={16} style={{ transform: open ? 'rotate(180deg)' : undefined, transition: 'transform 160ms var(--ease-out)' }}>
    <path d="M6 9l6 6 6-6" />
  </svg>
)

export const Search = ({ size = 16 }: { size?: number }) => (
  <svg {...base} width={size} height={size}><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
)

export const Desk = ({ size = 16 }: { size?: number }) => (
  <svg {...base} width={size} height={size}>
    <rect x="4" y="4" width="16" height="16" rx="2.5" />
    <path d="M8 9h8M8 13h5M8 17h3" />
  </svg>
)

export const AgentsIcon = ({ size = 16 }: { size?: number }) => (
  <svg {...base} width={size} height={size}>
    <circle cx="9" cy="8.5" r="3" />
    <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
    <circle cx="17.5" cy="9.5" r="2.2" />
    <path d="M16 14.5a4 4 0 0 1 4.5 4.5" />
  </svg>
)

export const Sliders = ({ size = 16 }: { size?: number }) => (
  <svg {...base} width={size} height={size}>
    <path d="M4 7h16M4 17h16" />
    <circle cx="9" cy="7" r="2.2" fill="var(--color-background)" />
    <circle cx="15" cy="17" r="2.2" fill="var(--color-background)" />
  </svg>
)

export const SidebarIcon = ({ size = 16 }: { size?: number }) => (
  <svg {...base} width={size} height={size}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
    <path d="M9.5 4.5v15" />
  </svg>
)

export const Close = ({ size = 16 }: { size?: number }) => (
  <svg {...base} width={size} height={size}><path d="M6 6l12 12M18 6L6 18" /></svg>
)

export const Hash = ({ size = 14 }: { size?: number }) => (
  <svg {...base} width={size} height={size}><path d="M5 9h14M5 15h14M10 4L8 20M16 4l-2 16" /></svg>
)

export const Bell = ({ size = 15 }: { size?: number }) => (
  <svg {...base} width={size} height={size}>
    <path d="M6 16h12l-1.5-2.5V10a4.5 4.5 0 1 0-9 0v3.5L6 16z" />
    <path d="M10 19a2 2 0 0 0 4 0" />
  </svg>
)

export const ArrowDown = ({ size = 14 }: { size?: number }) => (
  <svg {...base} width={size} height={size}><path d="M12 5v14M7 14l5 5 5-5" /></svg>
)
