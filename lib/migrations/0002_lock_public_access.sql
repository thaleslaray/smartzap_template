-- =============================================================================
-- Fecha o banco para a chave pública (anon) e para authenticated.
--
-- O servidor usa a service_role, que ignora RLS e continua com acesso total.
-- O navegador deixa de ler tabelas: o tempo real passa a receber só um aviso
-- (tabela, ids e status) pelo Realtime Broadcast, e busca os dados pela API.
--
-- Pode ser executada mais de uma vez.
-- =============================================================================

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tablename);
  END LOOP;

  -- Funções da aplicação (as de extensões ficam como estão).
  FOR r IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.signature);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.signature);
  END LOOP;
END $$;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;

GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- Aviso de mudança para o navegador. Nunca leva nome, telefone ou conteúdo.
CREATE OR REPLACE FUNCTION public.smartzap_broadcast_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  linha jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN linha := to_jsonb(OLD); ELSE linha := to_jsonb(NEW); END IF;
  BEGIN
    PERFORM realtime.send(
      jsonb_build_object(
        'table', TG_TABLE_NAME,
        'eventType', TG_OP,
        'row', jsonb_strip_nulls(jsonb_build_object(
          'id', linha->'id',
          'campaign_id', linha->'campaign_id',
          'project_id', linha->'project_id',
          'status', linha->'status'
        ))
      ),
      'change',
      'smartzap-changes',
      false
    );
  EXCEPTION WHEN OTHERS THEN
    -- O aviso nunca pode impedir a gravação.
    NULL;
  END;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.smartzap_broadcast_change() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'campaigns', 'campaign_contacts', 'contacts', 'bot_conversations', 'bot_messages',
    'flows', 'flow_executions', 'template_projects', 'template_project_items'
  ] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS smartzap_broadcast ON public.%I', t);
      EXECUTE format(
        'CREATE TRIGGER smartzap_broadcast AFTER INSERT OR UPDATE OR DELETE ON public.%I '
        'FOR EACH ROW EXECUTE FUNCTION public.smartzap_broadcast_change()', t);
    END IF;
  END LOOP;
END $$;

-- A sessão podia ser lida com a chave pública: derruba a atual, só na primeira aplicação.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.settings WHERE key = 'public_access_locked') THEN
    DELETE FROM public.settings WHERE key = 'session_token';
    INSERT INTO public.settings (key, value) VALUES ('public_access_locked', 'true');
  END IF;
END $$;
