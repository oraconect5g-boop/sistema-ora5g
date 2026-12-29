-- Executado pelo psql na própria sessão que receberá o SQL do pg_restore.
-- A transação só é confirmada depois que a leitura integral do arquivo termina bem.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL row_security = off;
SELECT set_config('ora_restauro.identidade', :'identidade', true),
       set_config('ora_restauro.dados', :'tabelas', true);

DO $guarda$
DECLARE
  identificador text;
  tabela record;
  tem_linhas boolean;
BEGIN
  SELECT system_identifier::text || ':' || d.oid::text INTO STRICT identificador
    FROM pg_control_system(), pg_database d WHERE d.datname = current_database();
  IF inet_server_addr() IS NOT NULL OR identificador IS DISTINCT FROM current_setting('ora_restauro.identidade') THEN
    RAISE EXCEPTION 'Identidade do destino isolado divergente';
  END IF;
  -- São permitidos somente os componentes de Auth/Storage do bootstrap.
  IF EXISTS (SELECT FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname NOT IN ('public','information_schema','auth','storage'))
     OR EXISTS (SELECT FROM pg_class WHERE relnamespace = 'public'::regnamespace)
     OR EXISTS (SELECT FROM pg_proc WHERE pronamespace = 'public'::regnamespace)
     OR EXISTS (SELECT FROM pg_type WHERE typnamespace = 'public'::regnamespace)
     OR EXISTS (SELECT FROM pg_largeobject_metadata)
     OR EXISTS (SELECT FROM pg_class WHERE relnamespace IN (to_regnamespace('auth'),to_regnamespace('storage')) AND relkind IN ('f','m'))
     OR EXISTS (SELECT FROM (VALUES ('auth.users'),('auth.identities'),('storage.buckets'),('storage.objects')) AS core(nome)
                WHERE NOT EXISTS (SELECT FROM pg_class WHERE oid = to_regclass(core.nome) AND relkind IN ('r','p'))) THEN
    RAISE EXCEPTION 'O destino não contém exclusivamente o bootstrap esperado';
  END IF;
  FOR tabela IN SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                WHERE n.nspname IN ('auth','storage') AND c.relkind IN ('r','p') ORDER BY n.nspname,c.relname
  LOOP
    IF NOT (tabela.nspname || '.' || tabela.relname = ANY(string_to_array(current_setting('ora_restauro.dados'), ','))) THEN
      RAISE EXCEPTION 'Falta a seção de dados de uma tabela do bootstrap';
    END IF;
    EXECUTE format('LOCK TABLE ONLY %I.%I IN SHARE MODE NOWAIT', tabela.nspname, tabela.relname);
    EXECUTE format('SELECT EXISTS (SELECT FROM ONLY %I.%I LIMIT 1)', tabela.nspname, tabela.relname) INTO tem_linhas;
    IF tem_linhas THEN RAISE EXCEPTION 'O destino contém dados'; END IF;
  END LOOP;
END
$guarda$;
