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
  <svg {...base} width={16} height={16} style={{ transform: open ? 'rotate(180deg)' : undefined, transition: 'transform var(--motion-fast) var(--ease-out)' }}>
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

export const CompassIcon = ({ size = 16 }: { size?: number }) => (
  <svg {...base} width={size} height={size}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="m15.2 8.8-1.9 4.5-4.5 1.9 1.9-4.5z" />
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

/** Attention: a few staves with marks on them, like the score. */
export const AttentionIcon = ({ size = 16 }: { size?: number }) => (
  <svg {...base} width={size} height={size}>
    <path d="M3 7h3M9 7h8M5 12h4M13 12h7M3 17h9M15 17h3" />
  </svg>
)

export const Sliders = ({ size = 16 }: { size?: number }) => (
  <svg {...base} width={size} height={size}>
    <path d="M4 7h16M4 17h16" />
    <circle cx="9" cy="7" r="2.2" fill="var(--color-background)" />
    <circle cx="15" cy="17" r="2.2" fill="var(--color-background)" />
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

export const MoreIcon = ({ size = 15 }: { size?: number }) => (
  <svg {...base} width={size} height={size}>
    <circle cx="6" cy="12" r="1.25" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.25" fill="currentColor" stroke="none" />
    <circle cx="18" cy="12" r="1.25" fill="currentColor" stroke="none" />
  </svg>
)

export const UndoIcon = ({ size = 13 }: { size?: number }) => (
  <svg {...base} width={size} height={size}>
    <path d="M9 14L4 9l5-5" />
    <path d="M4 9h10a5 5 0 0 1 0 10h-2" />
  </svg>
)

export const TrashIcon = ({ size = 14 }: { size?: number }) => (
  <svg {...base} width={size} height={size}>
    <path d="M4 7h16" />
    <path d="M9 7V4h6v3" />
    <path d="M6 7l1 13h10l1-13" />
  </svg>
)

export const MailUnreadIcon = ({ size = 14 }: { size?: number }) => (
  <svg {...base} width={size} height={size}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M3 7l9 6 9-6" />
  </svg>
)

export const ListIcon = ({ size = 14 }: { size?: number }) => (
  <svg {...base} width={size} height={size}>
    <path d="M8 6h12M8 12h12M8 18h8" />
    <circle cx="4" cy="6" r="1" fill="currentColor" stroke="none" />
    <circle cx="4" cy="12" r="1" fill="currentColor" stroke="none" />
    <circle cx="4" cy="18" r="1" fill="currentColor" stroke="none" />
  </svg>
)

export const CopyIcon = ({ size = 14 }: { size?: number }) => (
  <svg {...base} width={size} height={size}>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
)

export const LinkIcon = ({ size = 14 }: { size?: number }) => (
  <svg {...base} width={size} height={size}>
    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
  </svg>
)

export const ImageIcon = ({ size = 14 }: { size?: number }) => (
  <svg {...base} width={size} height={size}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <circle cx="8.5" cy="9.5" r="1.5" fill="currentColor" stroke="none" />
    <path d="m21 15-4.5-4.5L9 18" />
  </svg>
)
