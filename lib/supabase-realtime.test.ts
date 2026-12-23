import { describe, it, expect } from 'vitest'
import { matchesChange } from './supabase-realtime'

describe('matchesChange', () => {
  const change = { table: 'campaign_contacts', eventType: 'UPDATE' as const, row: { id: '1', campaign_id: 'c_1' } }

  it('filtra por tabela, evento e coluna', () => {
    expect(matchesChange(change, 'campaign_contacts', '*', 'campaign_id=eq.c_1')).toBe(true)
    expect(matchesChange(change, 'campaign_contacts', '*', 'campaign_id=eq.c_2')).toBe(false)
    expect(matchesChange(change, 'campaigns', '*')).toBe(false)
    expect(matchesChange(change, 'campaign_contacts', 'INSERT')).toBe(false)
  })
})
