-- Simula, para os testes, o que o Supabase já traz pronto: papéis da API,
-- esquema auth com auth.uid()/auth.jwt() e os privilégios padrão do esquema
-- public (que a migration precisa revogar). NÃO é aplicado no Supabase real.
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key, email text, banned_until timestamptz);
-- Sessões do Auth: o login cria a linha; sair ou revogar apaga. Só as colunas que o banco lê.
create table auth.sessions (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  not_after timestamptz
);
-- Fatores do segundo fator (MFA) do Auth (ORG-007a): só as colunas que o banco lê, com os tipos do Supabase. No
-- Supabase real a API do Auth grava aqui (cadastrar, conferir, tirar); o banco do sistema só lê.
create type auth.factor_type as enum ('totp', 'webauthn', 'phone', 'recovery_code');
create type auth.factor_status as enum ('unverified', 'verified');
create table auth.mfa_factors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  friendly_name text,
  factor_type auth.factor_type not null,
  status auth.factor_status not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create function auth.jwt() returns jsonb
language sql stable
as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;

create function auth.uid() returns uuid
language sql stable
as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;

grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

-- Storage (só o que as migrations usam): buckets, objetos com RLS e storage.foldername().
-- No Supabase real o envio do arquivo passa pela API do Storage, que grava em storage.objects
-- como o usuário logado; a política de RLS decide quem pode.
create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (
  id text primary key, name text not null, public boolean not null default false,
  file_size_limit bigint, allowed_mime_types text[], created_at timestamptz not null default now()
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text not null,
  owner uuid, metadata jsonb, created_at timestamptz not null default now(), unique (bucket_id, name)
);
alter table storage.objects enable row level security;
grant select, insert, update, delete on storage.objects to authenticated;
-- O visitante também tem o privilégio de leitura, como no Supabase; quem decide o que ele alcança é o RLS (a vitrine
-- da loja online, ONLINE-a, é a única política para ele).
grant select on storage.objects to anon;
grant select on storage.buckets to authenticated;
create function storage.foldername(name text) returns text[] language sql immutable
as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;

-- Agendador (Supabase Cron, a extensão pg_cron; lote ROT-a, ADR-011): só o que as migrations usam, com as colunas do
-- pg_cron. No Supabase real a extensão cria o esquema cron, guarda as tarefas em cron.job, roda cada uma na hora marcada
-- e anota cada rodada em cron.job_run_details. Aqui nada roda sozinho: os testes chamam a rotina direto e conferem o
-- que ficou agendado.
create schema cron;
create table cron.job (
  jobid bigserial primary key, schedule text not null, command text not null, nodename text not null default 'localhost',
  nodeport int not null default 5432, database text not null default current_database(),
  username text not null default current_user, active boolean not null default true, jobname text,
  unique (jobname, username)
);
create table cron.job_run_details (
  jobid bigint, runid bigserial primary key, job_pid int, database text, username text, command text, status text,
  return_message text, start_time timestamptz, end_time timestamptz
);
-- Como no pg_cron: agendar de novo pelo mesmo nome atualiza a tarefa.
create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql
as $$
  insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
  on conflict (jobname, username) do update set schedule = excluded.schedule, command = excluded.command, active = true
  returning jobid
$$;
create function cron.unschedule(job_name text) returns boolean language sql
as $$ with apagada as (delete from cron.job where jobname = job_name and username = current_user returning 1) select exists (select 1 from apagada) $$;

-- Cofre (Supabase Vault, a extensão supabase_vault 0.3.1 do ora5g-dev; ADR-026): só o que as migrations usam, com as
-- colunas, as assinaturas e os privilégios conferidos no catálogo do ora5g-dev em 03/12/2026 (a chave secreta e o postgres
-- leem e apagam; o anônimo e o usuário logado não alcançam nada). No Supabase real o segredo fica cifrado em
-- vault.secrets e só a visão vault.decrypted_secrets o devolve aberto. Aqui a "cifra" é o base64, de mentira: serve para
-- os testes conferirem que o valor só sai pela visão, nunca por uma tabela do sistema.
create schema vault;
create table vault.secrets (
  id uuid primary key default gen_random_uuid(),
  name text,
  description text not null default '',
  secret text not null,
  key_id uuid,
  nonce bytea,
  created_at timestamptz not null default current_timestamp,
  updated_at timestamptz not null default current_timestamp
);
create unique index secrets_name_idx on vault.secrets (name) where name is not null;
create view vault.decrypted_secrets as
  select s.id, s.name, s.description, s.secret, convert_from(decode(s.secret, 'base64'), 'utf8') as decrypted_secret,
         s.key_id, s.nonce, s.created_at, s.updated_at
  from vault.secrets s;
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare novo uuid;
begin
  insert into vault.secrets (secret, name, description, key_id)
  values (encode(convert_to(new_secret, 'utf8'), 'base64'), new_name, coalesce(new_description, ''), new_key_id)
  returning id into novo;
  return novo;
end;
$$;
create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null,
  new_key_id uuid default null)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  update vault.secrets s
  set secret = coalesce(encode(convert_to(new_secret, 'utf8'), 'base64'), s.secret), name = coalesce(new_name, s.name),
      description = coalesce(new_description, s.description), key_id = coalesce(new_key_id, s.key_id), updated_at = current_timestamp
  where s.id = secret_id;
end;
$$;
revoke all on schema vault from public;
revoke all on vault.secrets, vault.decrypted_secrets from public, anon, authenticated;
revoke all on function vault.create_secret(text, text, text, uuid), vault.update_secret(uuid, text, text, text, uuid) from public, anon, authenticated;
grant usage on schema vault to service_role;
grant select, delete on vault.secrets to service_role;
grant select on vault.decrypted_secrets to service_role;
grant execute on function vault.create_secret(text, text, text, uuid), vault.update_secret(uuid, text, text, text, uuid) to service_role;

-- =============================================================================
-- Trigger: previne UPDATE/DELETE em tabelas que usam bloquear_alteracao()
-- Referenciado por: cobrancas_acoes (FIN-007b)
-- =============================================================================
create schema if not exists privado;

create or replace function privado.bloquear_alteracao()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'Registro não pode ser alterado ou removido.' using errcode = '42501';
end;
$$;

revoke all on function privado.bloquear_alteracao() from public, anon, authenticated;
