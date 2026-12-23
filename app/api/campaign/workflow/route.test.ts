import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/qstash-auth', () => ({ verifyQstashSignature: vi.fn(async () => false) }))

import { POST } from './route'

describe('campaign/workflow', () => {
  it('nega chamada sem assinatura válida', async () => {
    const res = await POST(new Request('https://app.example.com/api/campaign/workflow', {
      method: 'POST',
      headers: { 'upstash-signature': 'inventada' },
      body: '{}',
    }))
    expect(res.status).toBe(401)
  })
})
