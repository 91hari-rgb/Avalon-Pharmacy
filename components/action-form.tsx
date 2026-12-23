'use client'

import { useState, useTransition } from 'react'
import type { Result } from '@/app/actions'

/** A form that keeps what was typed when saving fails, and clears it when saving works. */
export function ActionForm({ action, button, children, keep, confirm: question, className = 'row', plain }: {
  action: (f: FormData) => Promise<Result>
  button: string
  children?: React.ReactNode
  /** Keep the values after saving, for forms that edit something. */
  keep?: boolean
  confirm?: string
  className?: string
  plain?: boolean
}) {
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [pending, start] = useTransition()
  return (
    <form onSubmit={(e) => {
      e.preventDefault()
      if (question && !confirm(question)) return
      const form = e.currentTarget
      const data = new FormData(form)
      start(async () => {
        const r = await action(data)
        if (r.ok && !keep) form.reset()
        setMessage(r.ok ? { ok: true, text: r.data } : { ok: false, text: r.message })
      })
    }}>
      <div className={className}>
        {children}
        <button className={plain ? 'plain' : undefined} disabled={pending}>{pending ? 'Saving…' : button}</button>
      </div>
      <Message value={message} />
    </form>
  )
}

export function Message({ value }: { value?: { ok: boolean; text: string } }) {
  return <p role="status" className={`message ${value?.ok ? 'good' : 'bad'}`}>{value?.text}</p>
}
