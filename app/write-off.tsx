'use client'

import { useState, useTransition } from 'react'
import { adjustStockAction } from './actions'

export function WriteOff({ batchId, quantity, label }: { batchId: number; quantity: number; label: string }) {
  const [error, setError] = useState('')
  const [pending, start] = useTransition()
  return (
    <>
      <button className="plain" disabled={pending} onClick={() => {
        if (!confirm(`Write off all ${quantity} units of ${label}?`)) return
        start(async () => {
          const r = await adjustStockAction({ batchId, change: -quantity, reason: 'Expired' })
          setError(r.ok ? '' : r.message)
        })
      }}>Write off</button>
      {error && <p className="bad" role="alert">{error}</p>}
    </>
  )
}
