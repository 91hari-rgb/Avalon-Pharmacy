'use server'

import { revalidatePath } from 'next/cache'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { ZodError, type z } from 'zod'
import { addSupplier, customerByPhone, patientByAbha, recordPayment, saveShop, type shopInput } from '@/lib/accounts'
import { addUser, allowed, setActive, setPassword, signIn, signOut, type Role, type User } from '@/lib/auth'
import { showMoney, parseMoney } from '@/lib/money'
import { showDay, today } from '@/lib/dates'
import { getDb } from '@/lib/db'
import { UserError } from '@/lib/errors'
import { checkFolders, runBackup } from '@/lib/backup'
import { planInput, savePlan, succeeded } from '@/lib/backup-plan'
import { parseAbha } from '@/lib/abha'
import { parseRate } from '@/lib/gst'
import { refillShelf } from '@/lib/shelf'
import { addRate, applyDueRates, cancelRateChange, changeRate, removeRate, undoRateChange, type rateChangeInput } from '@/lib/gst-changes'
import { discardBill, holdBill, openHeldBill, type heldInput } from '@/lib/held'
import { parseImport } from '@/lib/import'
import { cancelOrder, createOrder, type orderInput } from '@/lib/orders'
import { COOKIE, currentUser } from '@/lib/session'
import { debitNotePath } from '@/lib/reasons'
import {
  adjustStock, getShop, importOpeningStock, placeBatch, receivePurchase, recordSale, returnSale, returnToSupplier, saveMedicine, searchSellable, sellableByIds,
  type adjustmentInput, type Context, type placeInput, type purchaseInput, type purchaseReturnInput, type saleInput, type saleReturnInput, type SellableMedicine,
} from '@/lib/stock'

export type Result<T = string> = { ok: true; data: T } | { ok: false; message: string }

async function attempt<T>(work: () => Promise<T>): Promise<Result<T>> {
  try {
    const data = await work()
    revalidatePath('/', 'layout')
    return { ok: true, data }
  } catch (e) {
    if (e instanceof UserError) return { ok: false, message: e.message }
    if (e instanceof ZodError) return { ok: false, message: `${e.issues[0].message}.` }
    console.error(e)
    return { ok: false, message: 'Something went wrong and nothing was saved. Please try again.' }
  }
}

/** Server actions can be called by anyone who can reach the app, so each one checks the role. */
async function need(role: Role): Promise<User> {
  const user = await currentUser()
  if (!user) throw new UserError('You have been signed out. Sign in again.')
  if (!allowed(user, role)) throw new UserError('Your login does not allow this. Ask the owner.')
  return user
}
const as = <T>(role: Role, work: (ctx: Context, user: User) => Promise<T>) => attempt(async () => {
  const user = await need(role)
  await applyDueRates(getDb(), today())
  return work({ userId: user.id, today: today() }, user)
})

const field = (f: FormData, name: string) => String(f.get(name) ?? '')
function moneyField(f: FormData, name: string, label: string) {
  const v = parseMoney(field(f, name) || '0')
  if (v === null) throw new UserError(`${label} must be an amount like 1250.50.`)
  return v
}

// ---------- Signing in ----------

async function startSession(username: string, password: string) {
  const { token, expiresAt } = await signIn(getDb(), username, password)
  const https = (await headers()).get('x-forwarded-proto') === 'https'
  ;(await cookies()).set(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: https, path: '/', expires: expiresAt })
}
export async function signInAction(f: FormData): Promise<Result> {
  const r = await attempt(async () => { await startSession(field(f, 'username'), field(f, 'password')); return '' })
  return r.ok ? redirect('/') : r
}
export async function signOutAction() {
  const jar = await cookies()
  const token = jar.get(COOKIE)?.value
  if (token) await signOut(getDb(), token)
  jar.delete(COOKIE)
  revalidatePath('/', 'layout')
  redirect('/login')
}
export async function setupOwnerAction(f: FormData): Promise<Result> {
  const r = await attempt(async () => {
    const [username, password] = [field(f, 'username'), field(f, 'password')]
    await addUser(getDb(), { username, password, name: field(f, 'name'), role: 'owner' }, true)
    await startSession(username, password)
    return ''
  })
  return r.ok ? redirect('/setup') : r
}

// ---------- Settings ----------

export async function saveShopAction(f: FormData) {
  return as('owner', async () => {
    await saveShop(getDb(), {
      name: field(f, 'name'), address: field(f, 'address'), phone: field(f, 'phone'), gstin: field(f, 'gstin'), drugLicence: field(f, 'drugLicence'),
      gstScheme: field(f, 'gstScheme') as z.input<typeof shopInput>['gstScheme'], invoicePrefix: field(f, 'invoicePrefix'),
      billPaper: field(f, 'billPaper') as z.input<typeof shopInput>['billPaper'],
    })
    return 'Shop details saved.'
  })
}
export async function addUserAction(f: FormData) {
  return as('owner', async () => {
    const u = await addUser(getDb(), { username: field(f, 'username'), password: field(f, 'password'), name: field(f, 'name'), role: field(f, 'role') as Role })
    return `${u.name} can now sign in as ${u.username}.`
  })
}
export async function setActiveAction(f: FormData) {
  return as('owner', async (_, me) => { await setActive(getDb(), me, Number(field(f, 'id')), field(f, 'active') === 'yes'); return 'Saved.' })
}
export async function setPasswordAction(f: FormData) {
  return as('owner', async () => { await setPassword(getDb(), Number(field(f, 'id')), field(f, 'password')); return 'Password changed.' })
}
export async function importAction(csv: string) {
  return as('owner', async (ctx) => {
    const { rows, errors } = parseImport(String(csv), (await getShop(getDb()))?.gstRates)
    if (errors.length) throw new UserError(`Nothing was imported. Fix these first:\n${errors.slice(0, 20).join('\n')}${errors.length > 20 ? `\n…and ${errors.length - 20} more` : ''}`)
    const r = await importOpeningStock(getDb(), ctx, rows)
    return `Imported ${r.batches} batches and added ${r.medicines} new medicines.`
  })
}

// ---------- Backups ----------

export async function saveBackupPlanAction(f: FormData) {
  return as('owner', async () => {
    const plan = {
      enabled: f.get('enabled') !== null, frequency: field(f, 'frequency') as 'daily', time: field(f, 'time'), weekday: Number(field(f, 'weekday')), monthDay: Number(field(f, 'monthDay')),
      folders: f.getAll('folder').map(String),
    }
    await checkFolders(planInput.parse(plan).folders)
    await savePlan(getDb(), plan)
    return plan.enabled ? 'Saved. All folders were tested and work.' : 'Saved. Automatic backup is off.'
  })
}
export async function backupNowAction() {
  return as('owner', async (ctx) => {
    const run = await runBackup(getDb(), 'manual', ctx.userId)
    revalidatePath('/', 'layout')
    if (!succeeded(run)) throw new UserError(run.error ?? run.results.map((r) => `${r.folder}: ${r.error ?? 'saved.'}`).join(' '))
    return `${run.fileName} is saved in ${run.results.length} folders.`
  })
}

// ---------- GST rates ----------

export async function changeRateAction(input: z.input<typeof rateChangeInput>) {
  return as('pharmacist', async (ctx) => {
    const r = await changeRate(getDb(), ctx, input)
    const what = `${r.count} medicine${r.count === 1 ? '' : 's'}`
    return r.applied ? `GST changed for ${what}. New bills use the new rate.` : `Planned for ${what}. The rate will change by itself on ${showDay(input.startsOn)}.`
  })
}
export async function cancelRateChangeAction(f: FormData) {
  return as('pharmacist', async () => { await cancelRateChange(getDb(), Number(field(f, 'id'))); return 'Cancelled.' })
}
export async function undoRateChangeAction(f: FormData) {
  return as('pharmacist', async () => { await undoRateChange(getDb(), Number(field(f, 'id'))); return 'Undone.' })
}
export async function addRateAction(f: FormData) {
  return as('pharmacist', async () => {
    const bps = parseRate(field(f, 'percent'))
    if (bps === null) throw new UserError('Enter the rate as a number, such as 5 or 12.5.')
    await addRate(getDb(), bps)
    return 'Added.'
  })
}
export async function removeRateAction(f: FormData) {
  return as('pharmacist', async () => { await removeRate(getDb(), Number(field(f, 'bps'))); return 'Removed.' })
}

// ---------- Stock and purchases ----------

export async function saveMedicineAction(f: FormData) {
  return as('pharmacist', async () => {
    const id = field(f, 'id')
    const m = await saveMedicine(getDb(), {
      name: field(f, 'name'), genericName: field(f, 'genericName'), manufacturer: field(f, 'manufacturer'), barcode: field(f, 'barcode'), rack: field(f, 'rack'),
      hsn: field(f, 'hsn'), taxBps: Number(field(f, 'taxBps')), schedule: field(f, 'schedule') as 'none',
      unitsPerPack: Number(field(f, 'unitsPerPack')), reorderLevel: Number(field(f, 'reorderLevel')), shelfLevel: Number(field(f, 'shelfLevel')),
    }, id ? Number(id) : undefined)
    return `${m.name} saved.`
  })
}
export async function addSupplierAction(f: FormData) {
  return as('pharmacist', async () => {
    const s = await addSupplier(getDb(), { name: field(f, 'name'), phone: field(f, 'phone'), gstin: field(f, 'gstin'), openingBalance: moneyField(f, 'openingBalance', 'Opening balance') })
    return `${s.name} added.`
  })
}
export async function receivePurchaseAction(input: z.input<typeof purchaseInput>) {
  return as('pharmacist', async (ctx) => { const p = await receivePurchase(getDb(), ctx, input); return `Invoice ${p.supplierInvoiceNo} saved and stock added.` })
}
export async function createOrderAction(input: z.input<typeof orderInput>) {
  return as('pharmacist', async (ctx) => (await createOrder(getDb(), ctx, input)).id)
}
export async function cancelOrderAction(f: FormData) {
  return as('pharmacist', async () => { await cancelOrder(getDb(), Number(field(f, 'id'))); return 'Order cancelled.' })
}
/** Gives back the address of the debit note, ready to print. */
export async function returnToSupplierAction(input: z.input<typeof purchaseReturnInput>) {
  return as('pharmacist', async (ctx) => { return debitNotePath((await returnToSupplier(getDb(), ctx, input)).debitNoteNo) })
}
export async function adjustStockAction(input: z.input<typeof adjustmentInput>) {
  return as('pharmacist', async (ctx) => { const b = await adjustStock(getDb(), ctx, input); return `Batch ${b.batchNo} now has ${b.quantity} units.` })
}

export async function placeBatchAction(input: z.input<typeof placeInput>) {
  return as('pharmacist', async (ctx) => { const b = await placeBatch(getDb(), ctx, input); return `Saved. Batch ${b.batchNo} has ${b.quantity - b.storeRoom} units on the shelf and ${b.storeRoom} in the store room.` })
}

export async function refillShelfAction(f: FormData) {
  return as('cashier', async (ctx) => {
    const b = await refillShelf(getDb(), ctx, { batchId: Number(field(f, 'batchId')), quantity: Number(field(f, 'quantity')) })
    return `Moved. ${b.storeRoom} left in the store room.`
  })
}

// ---------- Selling ----------

// The till does not need cost prices, so they never reach a cashier's browser.
const withoutCost = (found: SellableMedicine[]) => found.map((m) => ({ ...m, batches: m.batches.map((b) => ({ ...b, cost: 0, taxable: 0, tax: 0 })) }))

export async function searchAction(query: string) {
  await need('cashier')
  return withoutCost(await searchSellable(getDb(), String(query), today()))
}
/** Current stock and prices for the medicines on a bill. */
export async function refreshAction(ids: number[]) {
  await need('cashier')
  return withoutCost(await sellableByIds(getDb(), ids.map(Number), today()))
}
export async function holdAction(input: z.input<typeof heldInput>) {
  return as('cashier', async (ctx) => { await holdBill(getDb(), ctx, input); return 'Bill held.' })
}
export async function openHeldAction(id: string) {
  return as('cashier', async () => {
    const contents = await openHeldBill(getDb(), String(id))
    return { contents, medicines: withoutCost(await sellableByIds(getDb(), contents.lines.map((l) => l.medicineId), today())) }
  })
}
export async function discardHeldAction(id: string) {
  return as('cashier', async () => { await discardBill(getDb(), String(id)); return 'Held bill discarded.' })
}
export async function customerAction(phone: string) {
  await need('cashier')
  const c = await customerByPhone(getDb(), String(phone))
  return c && { name: c.name, address: c.address, gstin: c.gstin, abha: c.abha }
}
export async function patientAction(abha: string) {
  await need('cashier')
  const known = parseAbha(String(abha))
  return known && patientByAbha(getDb(), known)
}
export async function recordSaleAction(input: z.input<typeof saleInput>) {
  return as('cashier', async (ctx) => (await recordSale(getDb(), ctx, input)).id)
}
export async function returnSaleAction(input: z.input<typeof saleReturnInput>) {
  return as('pharmacist', async (ctx) => { const n = await returnSale(getDb(), ctx, input); return `Credit note ${n.creditNoteNo} made for ${showMoney(n.total)}.` })
}
export async function recordPaymentAction(f: FormData) {
  return as('pharmacist', async (ctx) => {
    const [party, id] = field(f, 'party').split(':')
    if (!id) throw new UserError('Choose who the payment is for.')
    const amount = moneyField(f, 'amount', 'Amount')
    await recordPayment(getDb(), ctx, { party: party as 'customer', partyId: Number(id), amount, method: field(f, 'method') as 'cash', paidOn: field(f, 'paidOn'), note: field(f, 'note') })
    return `Payment of ${showMoney(amount)} saved.`
  })
}
