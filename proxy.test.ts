import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/user-auth', () => ({
  isSessionTokenValid: vi.fn(async (token?: string | null) => token === 'sessao-boa'),
}))

import { proxy, config } from './proxy'

function req(path: string, init: { method?: string; cookie?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...init.headers }
  if (init.cookie) headers.cookie = `smartzap_session=${init.cookie}`
  return new NextRequest(`https://app.example.com${path}`, { method: init.method, headers })
}

const passes = (res: Response) => res.headers.get('x-middleware-next') === '1'
const toLogin = (res: Response) => res.headers.get('location')?.includes('/login') ?? false

describe('proxy instalado', () => {
  beforeEach(() => {
    vi.stubEnv('MASTER_PASSWORD', 'senha-de-teste')
    vi.stubEnv('SETUP_COMPLETE', 'true')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://projeto.example.com')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'chave-de-teste')
    vi.stubEnv('SMARTZAP_API_KEY', 'api-de-teste')
  })
  afterEach(() => vi.unstubAllEnvs())

  it.each([
    '/api/contacts', '/api/webhook/info', '/api/account/alerts', '/api/system', '/api/health',
    '/api/auth/setup', '/api/setup/complete-setup', '/api/setup/migrate', '/api/setup/env-status',
  ])('nega %s sem sessão e com cookie inventado', async (path) => {
    expect((await proxy(req(path, { method: 'POST' }))).status).toBe(401)
    expect((await proxy(req(path, { method: 'POST', cookie: 'inventado' }))).status).toBe(401)
  })

  it('aceita sessão válida ou chave de API', async () => {
    expect(passes(await proxy(req('/api/contacts', { cookie: 'sessao-boa' })))).toBe(true)
    expect(passes(await proxy(req('/api/contacts', { headers: { 'x-api-key': 'api-de-teste' } })))).toBe(true)
  })

  it.each(['/api/webhook', '/api/campaign/workflow'])('deixa %s passar (verificação na rota)', async (path) => {
    expect(passes(await proxy(req(path, { method: 'POST' })))).toBe(true)
  })

  it.each(['/', '/contacts', '/setup/start', '/setup/wizard'])('manda %s para o login com cookie inventado', async (path) => {
    expect(toLogin(await proxy(req(path, { cookie: 'inventado' })))).toBe(true)
  })

  it('não deixa server action entrar por página pública', async () => {
    expect(toLogin(await proxy(req('/login', { method: 'POST', headers: { 'next-action': 'abc' } })))).toBe(true)
    expect(passes(await proxy(req('/login')))).toBe(true)
    expect(config.matcher).toContain('/api/:path*')
  })

  it('mantém o que o instalador chama logo depois do redeploy', async () => {
    expect(passes(await proxy(req('/api/setup/save-env')))).toBe(true)
    expect(passes(await proxy(req('/api/setup/init-company')))).toBe(true)
    expect(passes(await proxy(req('/setup/deploying')))).toBe(true)
  })

  it('sem SETUP_COMPLETE, o login continua acessível', async () => {
    vi.stubEnv('SETUP_COMPLETE', '')
    expect(passes(await proxy(req('/login')))).toBe(true)
  })
})

describe('proxy antes da instalação', () => {
  beforeEach(() => vi.stubEnv('MASTER_PASSWORD', ''))
  afterEach(() => vi.unstubAllEnvs())

  it('deixa o instalador aberto', async () => {
    expect(passes(await proxy(req('/setup/start')))).toBe(true)
    expect(passes(await proxy(req('/api/setup/save-env', { method: 'POST' })))).toBe(true)
  })
})
