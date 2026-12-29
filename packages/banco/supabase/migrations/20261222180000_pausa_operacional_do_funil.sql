-- ORA-CRM-004: pausa as três portas de criação e movimentação, inclusive as
-- chamadas do atendimento WhatsApp, sem mudar assinaturas, permissões, tabelas
-- ou dados. Agenda, anotações, mesclagem de clientes e relatórios seguem ativos.

create or replace function public.oportunidade_registrar(p_cliente uuid, p_dados jsonb, p_chave text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  raise exception 'Funil pausado: criação e movimentação de oportunidades suspensas'
    using errcode = '42501';
end;
$$;

create or replace function public.oportunidade_mover(p_oportunidade uuid, p_etapa text, p_dados jsonb)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  raise exception 'Funil pausado: criação e movimentação de oportunidades suspensas'
    using errcode = '42501';
end;
$$;

create or replace function public.oportunidade_atribuir(p_oportunidade uuid, p_responsavel uuid, p_motivo text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  raise exception 'Funil pausado: criação e movimentação de oportunidades suspensas'
    using errcode = '42501';
end;
$$;
