import type { Metadata } from 'next'
import { Nav } from '@/components/nav'
import { allowed } from '@/lib/auth'
import { currentUser } from '@/lib/session'
import { signOutAction } from './actions'
import './globals.css'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Avalon Pharmacy' }

export default async function Layout({ children }: { children: React.ReactNode }) {
  const user = await currentUser()
  const links: [string, string][] = !user ? [] : [
    ...(allowed(user, 'pharmacist') ? [['/', 'Today']] : []),
    ['/pos', 'New bill'], ['/sales', 'Bills'], ['/shelf', 'Refill shelf'],
    ...(allowed(user, 'pharmacist') ? [['/orders', 'Orders'], ['/purchases', 'Purchases'], ['/stock', 'Stock'], ['/returns', 'Returns'], ['/medicines', 'Medicines'], ['/gst', 'GST rates'], ['/accounts', 'Accounts'], ['/reports', 'Reports']] : []),
    ...(allowed(user, 'owner') ? [['/backup', 'Backup'], ['/settings', 'Settings']] : []),
  ] as [string, string][]
  return (
    <html lang="en-IN">
      <body className={user ? 'signed-in' : undefined}>
        {user && (
          <header>
            <strong>Avalon Pharmacy</strong>
            <Nav links={links} />
            <form action={signOutAction} className="who">
              <span>{user.name}</span>
              <button className="plain">Sign out</button>
            </form>
          </header>
        )}
        <main>{children}</main>
      </body>
    </html>
  )
}
