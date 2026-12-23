import type { Metadata } from 'next'
import Link from 'next/link'
import { pharmacyName } from '@/lib/config'
import './globals.css'

export const dynamic = 'force-dynamic'
export const generateMetadata = (): Metadata => ({ title: pharmacyName() })

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header>
          <strong>{pharmacyName()}</strong>
          <nav>
            <Link href="/">Today</Link>
            <Link href="/pos">New sale</Link>
            <Link href="/purchases">Receive stock</Link>
            <Link href="/medicines">Medicines</Link>
          </nav>
        </header>
        <main>{children}</main>
      </body>
    </html>
  )
}
