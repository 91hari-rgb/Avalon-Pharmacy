import { addSupplierAction } from '@/app/actions'
import { ActionForm } from './action-form'

export const SupplierForm = () => (
  <ActionForm action={addSupplierAction} button="Add supplier">
    <label>Name<input name="name" required /></label>
    <label>GSTIN<input name="gstin" maxLength={15} /></label>
    <label>Phone<input name="phone" /></label>
    <label>Already owed (₹)<input name="openingBalance" className="short" inputMode="decimal" /></label>
  </ActionForm>
)
