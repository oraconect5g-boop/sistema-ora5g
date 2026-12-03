-- Controle da exigência no Ora, sem alterar fatores ou configuração do Auth.
-- Seguro por padrão: a pausa é uma decisão separada de publicação, não da migração.
create table privado.politica_segundo_fator_ora (
  unica boolean primary key default true check (unica),
  exigido boolean not null default true
);
alter table privado.politica_segundo_fator_ora enable row level security;
comment on table privado.politica_segundo_fator_ora is
  'Leitura só pela função privada ora_exige_segundo_fator; alteração restrita à administração do banco.';
revoke all on table privado.politica_segundo_fator_ora from public, anon, authenticated;
insert into privado.politica_segundo_fator_ora (unica, exigido) values (true, true);

create function privado.ora_exige_segundo_fator()
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce((select p.exigido from privado.politica_segundo_fator_ora p where p.unica), true);
$$;
revoke all on function privado.ora_exige_segundo_fator() from public, anon, authenticated;

create or replace function privado.segundo_fator_em_dia()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not (select privado.ora_exige_segundo_fator())
      or coalesce((select auth.jwt() ->> 'aal'), 'aal1') = 'aal2'
      or not exists (
        select 1 from auth.mfa_factors f
        where f.user_id = (select auth.uid()) and f.status = 'verified'
      );
$$;
revoke all on function privado.segundo_fator_em_dia() from public, anon, authenticated;

-- NULL significa pausa explícita; boolean continua a significar fator pendente ou não.
create or replace function public.situacao_da_sessao()
returns table (usuario_ativo boolean, sessao_no_turno boolean, unidade_id uuid, unidade_nome text, turno_termina_em timestamptz,
               segundo_fator_pendente boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select (select privado.usuario_ativo()),
         (select privado.sessao_no_turno()),
         u.id,
         u.nome,
         (select privado.fim_do_turno(s.created_at)
          from auth.sessions s
          where s.id = (select privado.sessao_atual()) and s.user_id = (select auth.uid())),
         case when (select privado.ora_exige_segundo_fator())
              then not (select privado.segundo_fator_em_dia()) end
  from (select (select public.unidade_atual()) as atual) a
  left join public.unidades u on u.id = a.atual;
$$;
revoke all on function public.situacao_da_sessao() from public, anon;
grant execute on function public.situacao_da_sessao() to authenticated;
