import { SNIPER_WEAPON_LABELS, normalizeSniperWeapon } from '../data/dataAdapter'

const WEAPON_IMAGE_PATHS = {
  operator: '/weapons/operator.png',
  outlaw: '/weapons/outlaw.png',
  marshal: '/weapons/marshal.png',
  tour_de_force: '/weapons/tour_de_force.png',
}

/**
 * Official VALORANT sniper killfeed & Chamber Ultimate silhouettes stored locally in
 * web/public/weapons/, oriented right-facing in crisp uniform pure white.
 */
export default function SniperWeaponSilhouette({ weapon = 'operator', className = '' }) {
  const canonical = normalizeSniperWeapon(weapon, 'operator')
  const label = SNIPER_WEAPON_LABELS[canonical] || 'Operator'
  const src = WEAPON_IMAGE_PATHS[canonical] || WEAPON_IMAGE_PATHS.operator

  if (canonical === 'tour_de_force') {
    return (
      <img
        src={src}
        alt={label}
        draggable={false}
        className={`h-8 w-8 shrink-0 object-contain opacity-95 select-none ${className}`}
        style={{
          filter: 'brightness(0) invert(1) drop-shadow(0 0 6px rgba(94, 234, 212, 0.35))',
        }}
      />
    )
  }

  return (
    <img
      src={src}
      alt={label}
      draggable={false}
      className={`h-8 sm:h-9 w-auto max-w-[170px] shrink-0 object-contain -scale-x-100 brightness-0 invert opacity-95 select-none ${className}`}
    />
  )
}
