import type { ReactElement } from 'react'

export type StudioIconName =
  | 'magnet'
  | 'scissors'
  | 'freeze'
  | 'copy'
  | 'trash'
  | 'camera'
  | 'video'
  | 'clapper'
  | 'cube'
  | 'flag'
  | 'layers'
  | 'play'
  | 'pause'
  | 'prev'
  | 'next'
  | 'loop'
  | 'reverse'
  | 'pushIn'
  | 'pullOut'
  | 'orbitLeft'
  | 'orbitRight'
  | 'craneUp'
  | 'plus'
  | 'sun'
  | 'sunset'
  | 'cloud'
  | 'moon'
  | 'chevronDown'
  | 'eye'
  | 'eyeOff'
  | 'sparkles'
  | 'pin'
  | 'slideIn'
  | 'riseUp'
  | 'explode'

interface IconProps {
  name: StudioIconName
  size?: number
  className?: string
}

/** 统一极简线性矢量图标（1.45px 笔触，遵循 currentColor，彻底替代廉价彩色 Emoji） */
export function StudioIcon({ name, size = 13, className }: IconProps): ReactElement {
  const common = {
    viewBox: '0 0 16 16',
    width: size,
    height: size,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.45,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className: className ? `st-svg-ico ${className}` : 'st-svg-ico',
    'aria-hidden': true as const,
  }

  switch (name) {
    case 'magnet':
      return (
        <svg {...common}>
          <path d="M4 3v5a4 4 0 0 0 8 0V3" />
          <path d="M4 3h2.2v4.8a1.8 1.8 0 0 0 3.6 0V3H12" />
          <path d="M4 5.4h2.2M9.8 5.4H12" />
        </svg>
      )
    case 'scissors':
      return (
        <svg {...common}>
          <circle cx="4.3" cy="4.5" r="1.8" />
          <circle cx="4.3" cy="11.5" r="1.8" />
          <path d="M5.9 5.6 13 11.4M5.9 10.4 13 4.6" />
        </svg>
      )
    case 'freeze':
      return (
        <svg {...common}>
          <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
          <path d="M6.4 5.6v4.8M9.6 5.6v4.8" />
        </svg>
      )
    case 'copy':
      return (
        <svg {...common}>
          <rect x="5.5" y="5.5" width="8" height="8" rx="1.6" />
          <path d="M10.5 5.5V3.9A1.4 1.4 0 0 0 9.1 2.5H3.9A1.4 1.4 0 0 0 2.5 3.9v5.2a1.4 1.4 0 0 0 1.4 1.4h1.6" />
        </svg>
      )
    case 'trash':
      return (
        <svg {...common}>
          <path d="M2.8 4.4h10.4M6.2 4.4V3.1c0-.5.4-.9.9-.9h1.8c.5 0 .9.4.9.9v1.3" />
          <path d="M4.2 4.4l.7 8.4c.1.6.5 1 1.1 1h4c.6 0 1-.4 1.1-1l.7-8.4" />
          <path d="M6.8 7.2v4M9.2 7.2v4" />
        </svg>
      )
    case 'camera':
      return (
        <svg {...common}>
          <path d="M2.2 5.4A1.4 1.4 0 0 1 3.6 4h1.5l.9-1.4h4l.9 1.4h1.5a1.4 1.4 0 0 1 1.4 1.4v6.2a1.4 1.4 0 0 1-1.4 1.4H3.6a1.4 1.4 0 0 1-1.4-1.4V5.4Z" />
          <circle cx="8" cy="8.5" r="2.2" />
        </svg>
      )
    case 'video':
      return (
        <svg {...common}>
          <rect x="2" y="4.2" width="8.5" height="7.6" rx="1.6" />
          <path d="m10.5 7 3.5-2v6l-3.5-2" />
        </svg>
      )
    case 'clapper':
      return (
        <svg {...common}>
          <rect x="2.2" y="4.2" width="11.6" height="9" rx="1.6" />
          <path d="M2.2 7.2h11.6M5.2 4.2l1.6 3M9.2 4.2l1.6 3" />
        </svg>
      )
    case 'cube':
      return (
        <svg {...common}>
          <path d="M8 2 13.4 5v6L8 14 2.6 11V5L8 2Z" />
          <path d="M8 8v6M2.6 5 8 8l5.4-3" />
        </svg>
      )
    case 'flag':
      return (
        <svg {...common}>
          <path d="M3.6 13.8V2.8" />
          <path d="M3.6 3.2h8.6l-1.8 2.8 1.8 2.8H3.6" />
        </svg>
      )
    case 'layers':
      return (
        <svg {...common}>
          <path d="M8 2.4 13.6 5.4 8 8.4 2.4 5.4 8 2.4Z" />
          <path d="M2.4 8.2 8 11.2l5.6-3M2.4 10.9 8 13.9l5.6-3" />
        </svg>
      )
    case 'play':
      return (
        <svg {...common} fill="currentColor" stroke="none">
          <path d="M4.6 3.2 12.6 8l-8 4.8V3.2Z" />
        </svg>
      )
    case 'pause':
      return (
        <svg {...common} fill="currentColor" stroke="none">
          <rect x="4" y="3.2" width="2.8" height="9.6" rx="0.8" />
          <rect x="9.2" y="3.2" width="2.8" height="9.6" rx="0.8" />
        </svg>
      )
    case 'prev':
      return (
        <svg {...common} fill="currentColor" stroke="none">
          <rect x="3" y="3.5" width="1.8" height="9" rx="0.6" />
          <path d="M12.5 3.6 6 8l6.5 4.4V3.6Z" />
        </svg>
      )
    case 'next':
      return (
        <svg {...common} fill="currentColor" stroke="none">
          <rect x="11.2" y="3.5" width="1.8" height="9" rx="0.6" />
          <path d="M3.5 3.6 10 8l-6.5 4.4V3.6Z" />
        </svg>
      )
    case 'loop':
      return (
        <svg {...common}>
          <path d="M11.6 3.4 13.5 5.3l-1.9 1.9" />
          <path d="M3 7.5V6.6A1.3 1.3 0 0 1 4.3 5.3h9.2" />
          <path d="M4.4 12.6 2.5 10.7l1.9-1.9" />
          <path d="M13 8.5v.9a1.3 1.3 0 0 1-1.3 1.3H2.5" />
        </svg>
      )
    case 'reverse':
      return (
        <svg {...common}>
          <path d="M4.8 3.5 2.5 5.8l2.3 2.3M2.5 5.8h11" />
          <path d="m11.2 12.5 2.3-2.3-2.3-2.3M13.5 10.2h-11" />
        </svg>
      )
    case 'pushIn':
      return (
        <svg {...common}>
          <circle cx="7.2" cy="7.2" r="4.4" />
          <path d="m10.5 10.5 3 3M5.4 7.2h3.6M7.2 5.4v3.6" />
        </svg>
      )
    case 'pullOut':
      return (
        <svg {...common}>
          <circle cx="7.2" cy="7.2" r="4.4" />
          <path d="m10.5 10.5 3 3M5.4 7.2h3.6" />
        </svg>
      )
    case 'orbitLeft':
      return (
        <svg {...common}>
          <path d="M3.2 8a4.8 4.8 0 1 0 1.5-3.5L3 6.1" />
          <path d="M3 3.2v2.9h2.9" />
        </svg>
      )
    case 'orbitRight':
      return (
        <svg {...common}>
          <path d="M12.8 8a4.8 4.8 0 1 1-1.5-3.5L13 6.1" />
          <path d="M13 3.2v2.9h-2.9" />
        </svg>
      )
    case 'craneUp':
      return (
        <svg {...common}>
          <path d="M8 12.8V3.2M4.5 6.6 8 3.2l3.5 3.4" />
          <path d="M3.2 12.8h9.6" />
        </svg>
      )
    case 'plus':
      return (
        <svg {...common}>
          <path d="M8 3.2v9.6M3.2 8h9.6" />
        </svg>
      )
    case 'sun':
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="2.8" />
          <path d="M8 2v1.4M8 12.6V14M2 8h1.4M12.6 8H14M3.8 3.8l1 1M11.2 11.2l1 1M12.2 3.8l-1 1M4.8 11.2l-1 1" />
        </svg>
      )
    case 'sunset':
      return (
        <svg {...common}>
          <path d="M2.2 11.4h11.6M4.8 11.4a3.2 3.2 0 1 1 6.4 0" />
          <path d="M8 4.2v1.6M3.8 6.8l1.1 1.1M12.2 6.8l-1.1 1.1" />
        </svg>
      )
    case 'cloud':
      return (
        <svg {...common}>
          <path d="M4.6 12h6.8a2.5 2.5 0 0 0 .4-4.96A3.6 3.6 0 0 0 4.9 6.2a2.6 2.6 0 0 0-.3 5.8Z" />
        </svg>
      )
    case 'moon':
      return (
        <svg {...common}>
          <path d="M12.6 9.8A4.8 4.8 0 0 1 6.2 3.4a5 5 0 1 0 6.4 6.4Z" />
        </svg>
      )
    case 'chevronDown':
      return (
        <svg {...common}>
          <path d="m4.5 6.2 3.5 3.6 3.5-3.6" />
        </svg>
      )
    case 'eye':
      return (
        <svg {...common}>
          <path d="M1.8 8s2.4-4 6.2-4 6.2 4 6.2 4-2.4 4-6.2 4-6.2-4-6.2-4Z" />
          <circle cx="8" cy="8" r="1.7" />
        </svg>
      )
    case 'eyeOff':
      return (
        <svg {...common}>
          <path d="M2.2 2.2 13.8 13.8" />
          <path d="M6.4 4.3A6.5 6.5 0 0 1 14.2 8a7.4 7.4 0 0 1-1.9 2.3" />
          <path d="M4.1 5.4A7.5 7.5 0 0 0 1.8 8s2.4 4 6.2 4c1 0 1.9-.3 2.7-.7" />
        </svg>
      )
    case 'sparkles':
      return (
        <svg {...common}>
          <path d="m8 2 1.2 3.3L12.5 6.5l-3.3 1.2L8 11 6.8 7.7 3.5 6.5l3.3-1.2L8 2Z" />
          <path d="M12.6 10.6v2.8M11.2 12h2.8" />
        </svg>
      )
    case 'pin':
      return (
        <svg {...common}>
          <path d="m9.5 2.5 4 4-2.1 2.1.4 3.2-2.6-2.6-3.7 3.7-2.4-2.4 3.7-3.7-2.6-2.6 3.2.4 2.1-2.1Z" />
        </svg>
      )
    case 'slideIn':
      return (
        <svg {...common}>
          <path d="M2.2 8h9.6M8.8 5l3 3-3 3" />
          <path d="M13.5 3.2v9.6" />
        </svg>
      )
    case 'riseUp':
      return (
        <svg {...common}>
          <path d="M2.5 13h11M8 10.6V2.8M5 5.8 8 2.8l3 3" />
        </svg>
      )
    case 'explode':
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="1.8" />
          <path d="M8 2.2v2.2M8 11.6v2.2M2.2 8h2.2M11.6 8h2.2M3.8 3.8l1.6 1.6M10.6 10.6l1.6 1.6M12.2 3.8l-1.6 1.6M5.4 10.6l-1.6 1.6" />
        </svg>
      )
  }
}
