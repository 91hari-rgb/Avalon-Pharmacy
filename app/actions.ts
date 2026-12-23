'use server'

import { revalidatePath } from 'next/cache'
import { ZodError, type z } from 'zod'
import { today } from '@/lib/config'
import { getDb } from '@/lib/db'
import { UserError } from '@/lib/sale-math'
import {
  addMedicine, adjustStock, receivePurchase, recordSale, searchSellable,
  type adjustmentInput, type medicineInput, type purchaseInput, type saleInput,
} from '@/lib/stock'

export type Result<T = null> = { ok: true; data: T } | { ok: false; message: string }

async function run<T>(work: () => Promise<T>): Promise<Result<T>> {
  try {
    const data = await work()
    revalidatePath('/', 'layout')
    return { ok: true, data }
  } catch (e) {
    if (e instanceof UserError) return { ok: false, message: e.message }
    if (e instanceof ZodError) return { ok: false, message: `${e.issues[0].message} (${e.issues[0].path.join(' ')})` }
    console.error(e)
    return { ok: false, message: 'Something went wrong and nothing was saved. Please try again.' }
  }
}

export async function addMedicineAction(input: z.input<typeof medicineInput>) {
  return run(async () => { await addMedicine(getDb(), input); return null })
}
export async function receivePurchaseAction(input: z.input<typeof purchaseInput>) {
  return run(async () => { await receivePurchase(getDb(), input, today()); return null })
}
export async function recordSaleAction(input: z.input<typeof saleInput>) {
  return run(async () => (await recordSale(getDb(), input, today())).id)
}
export async function adjustStockAction(input: z.input<typeof adjustmentInput>) {
  return run(async () => { await adjustStock(getDb(), input); return null })
}
export async function searchAction(query: string) {
  return searchSellable(getDb(), String(query), today())
}
