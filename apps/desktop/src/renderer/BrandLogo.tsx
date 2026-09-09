import logo from './assets/aivoya-logo.svg'
import lightLogo from './assets/aivoya-logo-light.svg'

export function BrandLogo({
  className,
  variant = 'dark',
}: {
  readonly className?: string
  readonly variant?: 'dark' | 'light'
}) {
  return <img
    className={className}
    src={variant === 'light' ? lightLogo : logo}
    alt=""
    aria-hidden="true"
    draggable="false"
  />
}
