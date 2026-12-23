import { describe, it, expect, vi, afterEach } from 'vitest'
import { createHmac } from 'crypto'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
  },
}))
vi.mock('@/lib/whatsapp-credentials', () => ({
  getWhatsAppCredentials: vi.fn(async () => ({ businessAccountId: '111' })),
}))

import { POST } from './route'

const body = (waba: string) =>
  JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: waba, changes: [] }] })

const send = (raw: string, signature?: string) =>
  POST(new NextRequest('https://app.example.com/api/webhook', {
    method: 'POST',
    headers: signature ? { 'x-hub-signature-256': signature } : {},
    body: raw,
  }))

describe('webhook da Meta', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('com App Secret, exige assinatura', async () => {
    vi.stubEnv('META_APP_SECRET', 'segredo-de-teste')
    const raw = body('111')
    const good = `sha256=${createHmac('sha256', 'segredo-de-teste').update(raw).digest('hex')}`
    expect((await send(raw)).status).toBe(401)
    expect((await send(raw, 'sha256=errada')).status).toBe(401)
    expect((await send(raw, good)).status).toBe(200)
  })

  it('sem App Secret, só aceita a conta configurada', async () => {
    vi.stubEnv('META_APP_SECRET', '')
    expect((await send(body('999'))).status).toBe(401)
    expect((await send(body('111'))).status).toBe(200)
  })
})
