import { SNIPER_WEAPON_LABELS, normalizeSniperWeapon } from '../data/dataAdapter'

const WEAPON_IMAGE_PATHS = {
  operator: '/weapons/operator.png',
  outlaw: '/weapons/outlaw.png',
  marshal: '/weapons/marshal.png',
}

/**
 * Horizontal Chamber Tour de Force sniper rifle SVG silhouette matching the
 * 512x96 proportions of official VALORANT killfeed PNGs in #F8FAFC with
 * subtle #EAB308 gilded chassis rail accents.
 */
function TourDeForceSilhouette({ label, className = '' }) {
  return (
    <svg
      viewBox="0 0 256 48"
      role="img"
      aria-label={label}
      className={`aspect-[256/48] h-8 sm:h-9 w-auto max-w-[170px] shrink-0 select-none ${className}`}
      fill="none"
    >
      <title>{label}</title>

      {/* Main precision chassis, skeletal thumbhole stock, grip, mag & forward grip */}
      <path
        fill="#F8FAFC"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M6 19.5 L13 18.2 L54 18.2 L60 15.6 L155 15.6 L161 18.0 L167 20.4 L156 26.8 L146.5 30.2 L139.5 30.2 L135 26.8 L108 26.8 L104.5 34.8 L86.5 36.2 L83.5 26.8 L79.5 26.8 L78.5 34.2 L67 34.2 L64.5 42.4 L53 41.4 L56 29.6 L44 34.4 L14 38.4 L6 37.5 Z M11.5 22.8 L19.5 22.6 L17.5 34.0 L11.0 34.4 Z M24.5 22.3 L51.5 21.8 L49.0 29.6 L22.0 33.4 Z M67.5 26.8 L76.8 26.8 L76.0 32.2 L67.8 32.2 Z M114 20.4 L146 20.4 L143.5 22.2 L114 22.2 Z"
      />
      <path
        d="M71.8 26.8 C71.5 29.0 72.3 30.6 73.4 31.4"
        stroke="#F8FAFC"
        strokeWidth="1.2"
        strokeLinecap="round"
      />

      {/* Sculpted low-profile holographic sniper optic */}
      <path
        fill="#F8FAFC"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M63.5 10.6 L68.5 6.4 L120 6.4 L126.5 11.4 L123.5 13.6 L114 13.6 L114 16.0 L107.5 16.0 L107.5 13.6 L79 13.6 L79 16.0 L72.5 16.0 L72.5 13.6 L65.5 13.6 Z M74.5 8.8 L114.5 8.8 L117.5 11.5 L72.5 11.5 Z"
      />

      {/* Extended heavy fluted split-rail barrel & recessed angular muzzle brake */}
      <path
        fill="#F8FAFC"
        d="M153 17.4 L224 17.4 L224 19.6 L153 19.6 Z M159 21.4 L224 21.4 L224 23.4 L159 23.4 Z M176 19.2 L180 19.2 L180 21.8 L176 21.8 Z M204 19.2 L208 19.2 L208 21.8 L204 21.8 Z M224 16.0 L231 16.0 L231 24.6 L224 24.6 Z M231 16.0 L250 16.0 L246.5 19.1 L231 19.1 Z M231 21.5 L246.0 21.5 L249.0 24.6 L231 24.6 Z"
      />

      {/* Restrained Chamber gilded gold trim */}
      <line x1="63" y1="16.8" x2="150" y2="16.8" stroke="#EAB308" strokeWidth="1.05" strokeLinecap="round" strokeOpacity="0.9" />
      <path d="M84.5 23.6 H105 L110.5 18.6" stroke="#EAB308" strokeWidth="1.0" strokeLinecap="round" strokeLinejoin="round" strokeOpacity="0.88" />
      <line x1="71.5" y1="7.4" x2="117" y2="7.4" stroke="#EAB308" strokeWidth="0.95" strokeLinecap="round" strokeOpacity="0.85" />
      <line x1="161" y1="20.5" x2="174.5" y2="20.5" stroke="#EAB308" strokeWidth="0.95" strokeLinecap="round" strokeOpacity="0.85" />
      <line x1="181.5" y1="20.5" x2="202.5" y2="20.5" stroke="#EAB308" strokeWidth="0.95" strokeLinecap="round" strokeOpacity="0.85" />
      <line x1="209.5" y1="20.5" x2="222.5" y2="20.5" stroke="#EAB308" strokeWidth="0.95" strokeLinecap="round" strokeOpacity="0.85" />
      <rect x="226.4" y="16.3" width="1.5" height="8.0" fill="#EAB308" fillOpacity="0.9" />
    </svg>
  )
}

/**
 * Official VALORANT sniper killfeed PNGs & horizontal Tour de Force SVG silhouette,
 * oriented right-facing in crisp uniform pure white.
 */
export default function SniperWeaponSilhouette({ weapon = 'operator', className = '' }) {
  const canonical = normalizeSniperWeapon(weapon, 'operator')
  const label = SNIPER_WEAPON_LABELS[canonical] || 'Operator'

  if (canonical === 'tour_de_force') {
    return <TourDeForceSilhouette label={label} className={className} />
  }

  const src = WEAPON_IMAGE_PATHS[canonical] || WEAPON_IMAGE_PATHS.operator
  return (
    <img
      src={src}
      alt={label}
      draggable={false}
      className={`h-8 sm:h-9 w-auto max-w-[170px] shrink-0 object-contain -scale-x-100 brightness-0 invert opacity-95 select-none ${className}`}
    />
  )
}
