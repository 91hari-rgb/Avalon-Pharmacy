/** Next.js calls this once when the app starts. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const [{ startAutoBackup }, { getDb }] = await Promise.all([import('./lib/backup'), import('./lib/db')])
  startAutoBackup(getDb)
}
