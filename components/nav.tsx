'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

export function Nav({ links }: { links: [href: string, label: string][] }) {
  const path = usePathname()
  return (
    <nav aria-label="Main">
      {links.map(([href, label]) => (
        <Link key={href} href={href} aria-current={(href === '/' ? path === '/' : path.startsWith(href)) ? 'page' : undefined}>{label}</Link>
      ))}
    </nav>
  )
}
