-- =============================================================================
-- Central de integrações do Dono (INTEG-CENTRAL; ADR-026; aprovada pelo proprietário em 03/12/2026)
--
-- A tela /integracoes mostra ao Dono, por integração, a situação (aguardando chave, ligada ou com erro), o que falta (os
-- nomes das variáveis), a documentação oficial e um campo para colar cada chave. A chave colada vai para o Supabase
-- Vault (cifrada) por uma função SECURITY DEFINER que só o Dono executa e nunca volta ao navegador nem ao aplicativo: a
-- tela vê só os 4 últimos caracteres (de valor com 8 ou mais) e a data. Os workers leem o cofre com a chave secreta; o
-- aplicativo continua sem ela (ADR-002 §2.5).
--
--   * permissão integracoes.chaves, só do papel dono, a pedido do proprietário (03/12/2026). Emenda à matriz do ADR-002
--     ("Integrações e credenciais" era do administrador): o administrador segue com integracoes.gerir (habilitar as
--     operações da Ora Connect) e não cola nem vê chave nenhuma;
--   * privado.integracoes_chaves: uma linha por organização e nome de variável, com o id do segredo no Vault, o final
--     (os 4 últimos caracteres, só de valor com 8 ou mais), quem gravou e quando. Nunca o valor;
--   * privado.integracoes_relatos: o que o worker conferiu no ambiente dele (os nomes presentes, se cada integração liga
--     e o código do erro), por organização. Nunca valores;
--   * public.integracoes_gravar_chave(nome, valor): só o Dono (integracoes.chaves na loja do turno), com a senha
--     digitada há pouco (OR033, ADR-002 §2.6). Grava no Vault (cria ou troca; uma gravação por vez em cada nome) e na
--     auditoria (quem, quando e o nome; sem o valor nem o final). Devolve só o nome, o final e a data;
--   * public.integracoes_central(): o que a tela mostra (nomes, finais, datas e o último relato do worker). Só o Dono;
--   * public.integracoes_cofre_ler(organizacao, nomes): os valores, só para a chave secreta (o worker);
--   * public.integracoes_relatar(organizacao, relato): o worker grava o que conferiu; só a chave secreta.
-- A organização é a da loja do turno: as funções do Dono não recebem organização, e quem é dono de outra rede só alcança a
-- dele. Os nomes da infraestrutura (NEXT_PUBLIC_, SUPABASE_, ORA_, ...) ficam de fora: o worker precisa deles antes de
-- abrir o cofre. Reversão: supabase/reversao/<mesmo nome>.sql.
-- =============================================================================

do $$
begin
  perform set_config('ora.motivo', 'Central de integrações do Dono: colar as chaves (ADR-026, pedido do proprietário de 03/12/2026)', true);
  insert into public.permissoes (codigo, descricao, modulo) values
    ('integracoes.chaves', 'Colar e trocar as chaves das integrações (só o dono)', 'integracoes');
  insert into public.papel_permissoes (papel, permissao) values ('dono', 'integracoes.chaves');
end;
$$;

-- -----------------------------------------------------------------------------
-- 1. Tabelas (no esquema privado: a API não as alcança)
-- -----------------------------------------------------------------------------
create table privado.integracoes_chaves (
  organizacao_id uuid not null references public.organizacoes (id),
  nome text not null check (nome ~ '^[A-Z][A-Z0-9_]{2,62}$'),
  segredo_id uuid not null unique,
  final text check (final is null or length(final) = 4),
  gravada_por uuid not null references public.perfis_usuario (id),
  gravada_em timestamptz not null default now(),
  primary key (organizacao_id, nome)
);
create index integracoes_chaves_gravada_por on privado.integracoes_chaves (gravada_por);
alter table privado.integracoes_chaves enable row level security;
comment on table privado.integracoes_chaves is
  'As chaves coladas pelo Dono (ADR-026): o id do segredo no Vault, o final e quem gravou; nunca o valor. Lida e gravada só pelas funções integracoes_* (SECURITY DEFINER).';
revoke all on table privado.integracoes_chaves from public, anon, authenticated;

create table privado.integracoes_relatos (
  organizacao_id uuid primary key references public.organizacoes (id),
  relato jsonb not null,
  relatado_em timestamptz not null default now()
);
alter table privado.integracoes_relatos enable row level security;
comment on table privado.integracoes_relatos is
  'O que o worker conferiu no ambiente dele (ADR-026): os nomes presentes e a situação de cada integração; nunca valores. Gravada só pela função integracoes_relatar (chave secreta) e lida só pela integracoes_central.';
revoke all on table privado.integracoes_relatos from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. O nome que pode ir ao cofre: o formato das variáveis do .env.example, menos a infraestrutura (o endereço e a chave
--    secreta do Supabase, a organização do worker, o que vai ao navegador e as chaves geradas pelo próprio sistema)
-- -----------------------------------------------------------------------------
create function privado.integracoes_nome_valido(p_nome text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_nome is not null
     and p_nome ~ '^[A-Z][A-Z0-9_]{2,62}$'
     and p_nome !~ '^(NEXT_PUBLIC_|SUPABASE_|DATABASE_|ORA_|APP_|CRON_|NODE_|VERCEL_|WEB_PUSH_|LOJA_ONLINE_|PG)';
$$;
revoke all on function privado.integracoes_nome_valido(text) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Colar (ou trocar) uma chave: só o Dono, com a senha digitada há pouco
-- -----------------------------------------------------------------------------
create function public.integracoes_gravar_chave(p_nome text, p_valor text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ator uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_nome text := upper(trim(coalesce(p_nome, '')));
  v_valor text := trim(coalesce(p_valor, ''));
  v_no_cofre text;
  v_segredo uuid;
  v_final text;
  v_trocada boolean;
  v_agora timestamptz := now();
begin
  perform privado.exigir_autenticacao_recente(); -- ORG-006b: senha (ou código) digitada há pouco (ADR-002 §2.6)
  if v_ator is null or v_unidade is null or not (select public.tem_permissao('integracoes.chaves', v_unidade)) then
    raise exception 'Só o Dono cola as chaves das integrações' using errcode = '42501';
  end if;
  if not privado.integracoes_nome_valido(v_nome) then
    raise exception 'Nome de variável fora da lista da central' using errcode = '22023';
  end if;
  if length(v_valor) = 0 or length(v_valor) > 8192 or v_valor ~ '[[:cntrl:]]' then
    raise exception 'Cole o valor inteiro, numa linha só (até 8.192 caracteres)' using errcode = '22023';
  end if;
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  -- Uma gravação por vez em cada nome: duas abas ao mesmo tempo não criam dois segredos.
  perform pg_advisory_xact_lock(privado.trava_da_chave('integracoes.chaves', v_organizacao, v_nome));
  v_no_cofre := 'ora.integracoes.' || v_organizacao::text || '.' || v_nome;
  v_final := case when length(v_valor) >= 8 then right(v_valor, 4) end;
  select exists (select 1 from privado.integracoes_chaves c where c.organizacao_id = v_organizacao and c.nome = v_nome) into v_trocada;
  -- Pelo nome no cofre: um segredo que ficou de antes (uma reversão, por exemplo) é trocado, não repetido.
  select s.id into v_segredo from vault.secrets s where s.name = v_no_cofre;
  if v_segredo is null then
    v_segredo := vault.create_secret(v_valor, v_no_cofre, 'Chave colada pelo Dono na central de integrações (ADR-026)');
  else
    perform vault.update_secret(v_segredo, v_valor);
  end if;
  insert into privado.integracoes_chaves (organizacao_id, nome, segredo_id, final, gravada_por, gravada_em)
  values (v_organizacao, v_nome, v_segredo, v_final, v_ator, v_agora)
  on conflict (organizacao_id, nome) do update
    set segredo_id = excluded.segredo_id, final = excluded.final, gravada_por = excluded.gravada_por, gravada_em = excluded.gravada_em;
  -- A auditoria guarda quem, quando e o nome. Nunca o valor nem o final.
  insert into public.auditoria (usuario_id, unidade_id, organizacao_id, acao, alvo_tipo, alvo_id, depois, origem)
  values (v_ator, null, v_organizacao, case when v_trocada then 'integracoes.chave_trocada' else 'integracoes.chave_gravada' end,
          'integracoes_chaves', v_nome, jsonb_build_object('nome', v_nome), 'aplicacao');
  return jsonb_build_object('nome', v_nome, 'final', v_final, 'gravada_em', v_agora, 'trocada', v_trocada);
end;
$$;
revoke all on function public.integracoes_gravar_chave(text, text) from public, anon;
grant execute on function public.integracoes_gravar_chave(text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. O que a tela mostra: os nomes gravados (com o final e a data) e o último relato do worker. Só o Dono
-- -----------------------------------------------------------------------------
create function public.integracoes_central()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
begin
  if (select auth.uid()) is null or v_unidade is null or not (select public.tem_permissao('integracoes.chaves', v_unidade)) then
    raise exception 'Só o Dono vê a central de integrações' using errcode = '42501';
  end if;
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  return jsonb_build_object(
    'chaves', coalesce((
      select jsonb_agg(jsonb_build_object('nome', c.nome, 'final', c.final, 'gravada_em', c.gravada_em, 'gravada_por', p.nome) order by c.nome)
      from privado.integracoes_chaves c
      left join public.perfis_usuario p on p.id = c.gravada_por
      where c.organizacao_id = v_organizacao), '[]'::jsonb),
    'relato', (
      select jsonb_build_object('relatado_em', r.relatado_em, 'integracoes', r.relato -> 'integracoes')
      from privado.integracoes_relatos r
      where r.organizacao_id = v_organizacao));
end;
$$;
revoke all on function public.integracoes_central() from public, anon;
grant execute on function public.integracoes_central() to authenticated;

-- -----------------------------------------------------------------------------
-- 5. O worker: lê os valores (só os nomes pedidos, de uma organização) e relata o que conferiu. Só a chave secreta
-- -----------------------------------------------------------------------------
create function public.integracoes_cofre_ler(p_organizacao uuid, p_nomes text[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_organizacao is null or p_nomes is null or coalesce(array_length(p_nomes, 1), 0) > 200 then
    raise exception 'Peça até 200 nomes de uma organização' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_object_agg(c.nome, d.decrypted_secret)
    from privado.integracoes_chaves c
    join vault.decrypted_secrets d on d.id = c.segredo_id
    where c.organizacao_id = p_organizacao and c.nome = any (p_nomes) and d.decrypted_secret is not null), '{}'::jsonb);
end;
$$;
revoke all on function public.integracoes_cofre_ler(uuid, text[]) from public, anon, authenticated;
grant execute on function public.integracoes_cofre_ler(uuid, text[]) to service_role;

-- O relato: {"integracoes": [{"id": "nogle", "ligada": true, "presentes": ["NOGLE_ACCESS_KEY", ...], "erro": null}]}.
-- Só nomes e códigos curtos (o erro é um código, como "formato"): texto livre poderia carregar um valor.
create function public.integracoes_relatar(p_organizacao uuid, p_relato jsonb)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  item jsonb;
begin
  if p_organizacao is null or not exists (select 1 from public.organizacoes o where o.id = p_organizacao) then
    raise exception 'Organização desconhecida' using errcode = '22023';
  end if;
  if jsonb_typeof(p_relato) is distinct from 'object' or jsonb_typeof(p_relato -> 'integracoes') is distinct from 'array'
     or jsonb_array_length(p_relato -> 'integracoes') > 100
     or exists (select 1 from jsonb_object_keys(p_relato) k where k <> 'integracoes') then
    raise exception 'Relato fora da forma' using errcode = '22023';
  end if;
  for item in select x from jsonb_array_elements(p_relato -> 'integracoes') x loop
    if jsonb_typeof(item) is distinct from 'object'
       or exists (select 1 from jsonb_object_keys(item) k where k not in ('id', 'ligada', 'presentes', 'erro'))
       or coalesce(item ->> 'id', '') !~ '^[a-z][a-z0-9_-]{1,40}$'
       or jsonb_typeof(item -> 'ligada') is distinct from 'boolean'
       or jsonb_typeof(item -> 'presentes') is distinct from 'array'
       or jsonb_array_length(item -> 'presentes') > 60
       or exists (select 1 from jsonb_array_elements(item -> 'presentes') n
                  where jsonb_typeof(n) <> 'string' or (n #>> '{}') !~ '^[A-Z][A-Z0-9_]{1,62}$')
       or (jsonb_typeof(item -> 'erro') is not null and jsonb_typeof(item -> 'erro') <> 'null'
           and (jsonb_typeof(item -> 'erro') <> 'string' or (item ->> 'erro') !~ '^[a-z_]{3,30}$')) then
      raise exception 'Relato fora da forma' using errcode = '22023';
    end if;
  end loop;
  insert into privado.integracoes_relatos (organizacao_id, relato, relatado_em)
  values (p_organizacao, jsonb_build_object('integracoes', p_relato -> 'integracoes'), now())
  on conflict (organizacao_id) do update set relato = excluded.relato, relatado_em = excluded.relatado_em;
  return true;
end;
$$;
revoke all on function public.integracoes_relatar(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.integracoes_relatar(uuid, jsonb) to service_role;
