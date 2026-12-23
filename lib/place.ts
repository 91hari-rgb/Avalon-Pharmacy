interface Placed { rack: string | null; quantity: number; storeRoom: number }

/** A batch sits in its medicine's usual rack unless it was given its own. */
export const rackOf = (batch: Placed, usual: string | null) => batch.rack ?? usual

/** "Rack A1: 40, store room: 200" */
export function whereIs(batch: Placed, usual: string | null) {
  const rack = rackOf(batch, usual)
  const shelf = batch.quantity - batch.storeRoom
  return [
    (shelf > 0 || !batch.storeRoom) && `${rack ? `Rack ${rack}` : 'Shelf'}: ${shelf}`,
    batch.storeRoom > 0 && `store room: ${batch.storeRoom}`,
  ].filter(Boolean).join(', ').replace(/^s/, 'S')
}

/** Where to pick `wanted` units from. The shelf is used first. */
export function pickFrom(batch: Placed, usual: string | null, wanted: number) {
  const rack = rackOf(batch, usual)
  const store = Math.max(0, wanted - (batch.quantity - batch.storeRoom))
  return [wanted > store && rack && `Rack ${rack}`, store > 0 && `${store} from store room`].filter(Boolean).join(', ')
}
