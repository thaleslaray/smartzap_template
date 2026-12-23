/**
 * Autenticidade das chamadas da Meta (header X-Hub-Signature-256).
 *
 * O App Secret vem de META_APP_SECRET ou da linha `metaAppSecret` em settings.
 * Sem nenhum dos dois não há como conferir assinatura. Recusar tudo pararia as
 * instalações existentes, então o webhook passa a aceitar apenas eventos da
 * conta de WhatsApp Business configurada, e avisa no log e na tela.
 */
import { createHmac, timingSafeEqual } from 'crypto'
import { supabase } from '@/lib/supabase'
import { getWhatsAppCredentials } from '@/lib/whatsapp-credentials'

/** `undefined` = não deu para ler o banco. */
async function readSetting(key: string): Promise<string | undefined> {
  try {
    const { data, error } = await supabase.from('settings').select('value').eq('key', key).maybeSingle()
    if (error) return undefined
    return String(data?.value || '').trim()
  } catch {
    return undefined
  }
}

async function getAppSecrets(): Promise<string[] | null> {
  const env = String(process.env.META_APP_SECRET || '').trim()
  const stored = await readSetting('metaAppSecret')
  const secrets = [env, stored || ''].filter(Boolean)
  if (secrets.length) return secrets
  return stored === undefined ? null : []
}

function sign(secret: string, rawBody: string): string {
  return `sha256=${createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')}`
}

export type MetaSignature = 'valid' | 'invalid' | 'no-secret' | 'unavailable'

export async function checkMetaSignature(header: string | null, rawBody: string): Promise<MetaSignature> {
  const secrets = await getAppSecrets()
  if (!secrets) return 'unavailable'
  if (!secrets.length) return 'no-secret'

  const provided = Buffer.from(header || '')
  const ok = secrets.some((secret) => {
    const expected = Buffer.from(sign(secret, rawBody))
    return provided.length === expected.length && timingSafeEqual(provided, expected)
  })
  return ok ? 'valid' : 'invalid'
}

export async function hasMetaAppSecret(): Promise<boolean> {
  return Boolean((await getAppSecrets())?.length)
}

export async function verifyMetaWebhook(
  header: string | null,
  rawBody: string
): Promise<'accepted' | 'rejected' | 'unavailable'> {
  const signature = await checkMetaSignature(header, rawBody)
  if (signature === 'valid') return 'accepted'
  if (signature === 'invalid') return 'rejected'
  if (signature === 'unavailable') return 'unavailable'

  console.warn(
    '[Webhook] SEM App Secret: a assinatura da Meta NÃO está sendo conferida. ' +
    'Configure a variável META_APP_SECRET.'
  )
  const wabaId = (await getWhatsAppCredentials())?.businessAccountId
  if (!wabaId) return 'rejected'
  try {
    const entries = (JSON.parse(rawBody) as { entry?: Array<{ id?: unknown }> }).entry
    const sameAccount = Array.isArray(entries) && entries.length > 0 &&
      entries.every((entry) => String(entry?.id) === wabaId)
    return sameAccount ? 'accepted' : 'rejected'
  } catch {
    return 'rejected'
  }
}
