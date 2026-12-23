import { saveShopAction } from '@/app/actions'
import type { Shop } from '@/lib/stock'
import { ActionForm } from './action-form'

export function ShopForm({ shop }: { shop: Shop | null }) {
  return (
    <ActionForm action={saveShopAction} button="Save shop details" className="stack" keep>
      <label>Shop name, as on the licence<input name="name" defaultValue={shop?.name} required /></label>
      <label>Address<input name="address" defaultValue={shop?.address} required /></label>
      <label>Phone<input name="phone" defaultValue={shop?.phone ?? ''} /></label>
      <label>GST registration
        <select name="gstScheme" defaultValue={shop?.gstScheme ?? 'regular'}>
          <option value="regular">Regular: collects GST and claims it back on purchases</option>
          <option value="composition">Composition: does not show GST on bills</option>
          <option value="unregistered">Not registered</option>
        </select>
      </label>
      <label>GSTIN<input name="gstin" defaultValue={shop?.gstin ?? ''} maxLength={15} /></label>
      <label>Drug licence numbers<input name="drugLicence" defaultValue={shop?.drugLicence ?? ''} /></label>
      <label>Letters at the start of bill numbers (up to 3)<input name="invoicePrefix" defaultValue={shop?.invoicePrefix ?? 'AP'} maxLength={3} required /></label>
    </ActionForm>
  )
}
