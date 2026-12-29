-- J11 B1: canal informativo de solicitação, sem coleta de documentos, identidade ou assinatura.
-- Flag de banco fechada; sem RPC de habilitação, sem concessão de alçada.
-- Uma revisão monotônica da alçada invalida capacidades anteriores, inclusive se o
-- administrador reautoriza em transação antiga (now() não representa ordem de commit).
alter table privado.locacao_credito_alcadas add column revisao bigint not null default 1 check(revisao>0);
create function privado.locacao_credito_alcada_revisar() returns trigger
language plpgsql set search_path='' as $$
begin
 new.revisao:=old.revisao+1;return new;
end; $$;
revoke all on function privado.locacao_credito_alcada_revisar() from public,anon,authenticated;
create trigger locacao_credito_alcada_revisar before update on privado.locacao_credito_alcadas
for each row execute function privado.locacao_credito_alcada_revisar();

create table privado.locacao_solicitacao_config (
 unica boolean primary key default true check(unica), habilitada boolean not null default false
);
insert into privado.locacao_solicitacao_config(unica) values(true);
alter table privado.locacao_solicitacao_config enable row level security;
revoke all on privado.locacao_solicitacao_config from public,anon,authenticated;
comment on table privado.locacao_solicitacao_config is 'B1 fechado até revisão do canal; sem coleta de dados; acesso só por função.';

create table privado.locacao_solicitacoes (
 id uuid primary key default gen_random_uuid(),
 contrato_id uuid not null references public.locacao_contratos(id),
 organizacao_id uuid not null references public.organizacoes(id),
 unidade_id uuid not null, foreign key(unidade_id,organizacao_id) references public.unidades(id,organizacao_id),
 vinculo_id uuid not null references public.vinculos(id),
 alcada_revisao bigint check(alcada_revisao>0),
 criado_por uuid not null references public.perfis_usuario(id),
 etag text not null check(etag ~ '^[0-9a-f]{32}$'),
 token_hash text not null unique check(token_hash ~ '^[0-9a-f]{64}$'),
 sessao_hash text unique check(sessao_hash ~ '^[0-9a-f]{64}$'),
 criado_em timestamptz not null default clock_timestamp(), expira_em timestamptz not null,
 consumido_em timestamptz, revogado_em timestamptz,
 finalidade text not null check(finalidade='informacao-solicitacao-v1'),
 aviso text not null check(aviso='canal-sem-coleta-v1'),
 ciencia_em timestamptz,
 check(expira_em>criado_em and expira_em<=criado_em+interval '30 minutes'),
 check((consumido_em is null)=(sessao_hash is null) and (consumido_em is null)=(ciencia_em is null))
);
create unique index locacao_solicitacao_uma_aberta on privado.locacao_solicitacoes(contrato_id) where revogado_em is null;
create index locacao_solicitacao_org on privado.locacao_solicitacoes(organizacao_id);
create index locacao_solicitacao_unidade on privado.locacao_solicitacoes(unidade_id,organizacao_id);
create index locacao_solicitacao_vinculo on privado.locacao_solicitacoes(vinculo_id);
create index locacao_solicitacao_ator on privado.locacao_solicitacoes(criado_por);
alter table privado.locacao_solicitacoes enable row level security;
revoke all on privado.locacao_solicitacoes from public,anon,authenticated;
comment on table privado.locacao_solicitacoes is 'Acesso só por função. Somente hashes e vínculo à proposta; ciência do aviso não autentica cliente nem constitui assinatura ou consentimento para coleta.';

-- OFF é revogação definitiva de todas as capacidades existentes. A trava da linha
-- de configuração antecede as linhas de solicitações (também nas RPCs de emissão/troca).
create function privado.locacao_solicitacao_desligar() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if old.habilitada and not new.habilitada then
  update privado.locacao_solicitacoes set revogado_em=clock_timestamp() where revogado_em is null;
 end if;
 return new;
end; $$;
revoke all on function privado.locacao_solicitacao_desligar() from public,anon,authenticated;
create trigger locacao_solicitacao_desligar after update on privado.locacao_solicitacao_config
for each row execute function privado.locacao_solicitacao_desligar();


-- A autoridade emissora ainda precisa existir: uma alçada revogada encerra acesso, sem tocar na proposta.
create function privado.locacao_solicitacao_valida(s privado.locacao_solicitacoes)
returns boolean language sql volatile security definer set search_path='' as $$
 select coalesce(s.revogado_em is null and s.expira_em>clock_timestamp()
 and exists(select 1 from privado.locacao_solicitacao_config x where x.unica and x.habilitada)
 and exists(select 1 from public.locacao_contratos c join public.unidades u on u.id=c.unidade_id and u.status='ativa'
 join public.organizacoes o on o.id=c.organizacao_id and o.status='ativa'
 where c.id=s.contrato_id and c.organizacao_id=s.organizacao_id and c.unidade_id=s.unidade_id and c.situacao='proposta'
 and md5(privado.locacao_credito_condicoes(c)::text)=s.etag)
 and exists(select 1 from public.vinculos v join public.perfis_usuario p on p.id=v.usuario_id and p.status='ativo'
 join public.papeis pa on pa.codigo=v.papel and pa.ativo
 where v.id=s.vinculo_id and v.usuario_id=s.criado_por and v.organizacao_id=s.organizacao_id
 and v.inicio<=clock_timestamp() and (v.fim is null or v.fim>clock_timestamp())
 and (v.escopo='organizacao' or (v.escopo='unidade' and v.unidade_id=s.unidade_id))
 and ((v.papel='dono' and v.escopo='organizacao' and s.alcada_revisao is null) or (v.papel='gerente' and s.alcada_revisao is not null and exists(
 select 1 from privado.locacao_credito_alcadas a where a.vinculo_id=v.id and a.unidade_id=s.unidade_id and a.organizacao_id=s.organizacao_id and a.ativo and a.revisao=s.alcada_revisao)))),false);
$$;
revoke all on function privado.locacao_solicitacao_valida(privado.locacao_solicitacoes) from public,anon,authenticated;

-- Emissão/revogação exige mesma proposta, loja, ator vigente e autenticação recente.
create function public.locacao_solicitacao_criar(p_contrato uuid,p_unidade uuid,p_etag text,p_token_hash text,p_ttl int)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare c public.locacao_contratos; v uuid; ator uuid:=(select auth.uid()); instante timestamptz; revisao_alcada bigint; papel text;
begin
 if ator is null or p_unidade is distinct from (select public.unidade_atual()) then raise exception 'Solicitação indisponível' using errcode='42501'; end if;
 select * into c from public.locacao_contratos where id=p_contrato and unidade_id=p_unidade;
 if not found then raise exception 'Solicitação indisponível' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(privado.trava_da_chave('equipe_caixa',c.organizacao_id,ator::text));
 select * into c from public.locacao_contratos where id=p_contrato and unidade_id=p_unidade for update;
 v:=privado.locacao_credito_autoridade(c.organizacao_id,c.unidade_id);
 if v is null then raise exception 'Solicitação indisponível' using errcode='42501';end if;
 perform privado.exigir_autenticacao_recente();
 perform 1 from privado.locacao_solicitacao_config x where x.unica and x.habilitada for share;
 if not found then return false;end if;
 select w.papel into papel from public.vinculos w where w.id=v;
 if papel='gerente' then
  select a.revisao into revisao_alcada from privado.locacao_credito_alcadas a
  where a.vinculo_id=v and a.unidade_id=c.unidade_id and a.organizacao_id=c.organizacao_id and a.ativo for share;
  if revisao_alcada is null then return false; end if;
 elsif papel is distinct from 'dono' then return false;end if;
 if c.situacao<>'proposta' or p_etag is distinct from md5(privado.locacao_credito_condicoes(c)::text)
 or coalesce(p_token_hash,'') !~ '^[0-9a-f]{64}$' or coalesce(p_ttl,0) not between 5 and 30 then return false;end if;
 instante:=clock_timestamp();
 update privado.locacao_solicitacoes s set revogado_em=instante where s.contrato_id=c.id and s.revogado_em is null;
 insert into privado.locacao_solicitacoes(contrato_id,organizacao_id,unidade_id,vinculo_id,alcada_revisao,criado_por,etag,token_hash,criado_em,expira_em,finalidade,aviso)
 values(c.id,c.organizacao_id,c.unidade_id,v,revisao_alcada,ator,p_etag,p_token_hash,instante,instante+make_interval(mins=>p_ttl),'informacao-solicitacao-v1','canal-sem-coleta-v1');
 insert into public.auditoria(usuario_id,unidade_id,organizacao_id,acao,alvo_tipo,alvo_id,depois,motivo,origem)
 values(ator,c.unidade_id,c.organizacao_id,'locacao.solicitacao_criada','locacao',c.id::text,jsonb_build_object('estado','informativo'),'Canal informativo sem coleta','aplicacao');
 return true;
end; $$;
create function public.locacao_solicitacao_revogar(p_contrato uuid,p_unidade uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare c public.locacao_contratos; ator uuid:=(select auth.uid());
begin
 if ator is null or p_unidade is distinct from (select public.unidade_atual()) then raise exception 'Solicitação indisponível' using errcode='42501'; end if;
 select * into c from public.locacao_contratos where id=p_contrato and unidade_id=p_unidade;
 if not found then raise exception 'Solicitação indisponível' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(privado.trava_da_chave('equipe_caixa',c.organizacao_id,ator::text));
 select * into c from public.locacao_contratos where id=p_contrato and unidade_id=p_unidade for update;
 if privado.locacao_credito_autoridade(c.organizacao_id,c.unidade_id) is null then raise exception 'Solicitação indisponível' using errcode='42501'; end if;
 perform privado.exigir_autenticacao_recente();
 update privado.locacao_solicitacoes s set revogado_em=clock_timestamp() where s.contrato_id=c.id and s.revogado_em is null;
 if found then
 insert into public.auditoria(usuario_id,unidade_id,organizacao_id,acao,alvo_tipo,alvo_id,depois,motivo,origem)
 values(ator,c.unidade_id,c.organizacao_id,'locacao.solicitacao_revogada','locacao',c.id::text,jsonb_build_object('estado','revogada'),'Canal informativo revogado','aplicacao');
 end if;
 return true;
end; $$;

-- RPCs de capacidade, exclusivas do visitante anônimo: não retornam identificador ou informações do contrato.
-- Hashes são credenciais de alta entropia, acesso direto à tabela negado; sem armazenamento de senha/PII.
create function public.locacao_solicitacao_abrir(p_token_hash text,p_sessao_hash text,p_aviso text)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare s privado.locacao_solicitacoes;
begin
 if coalesce(p_token_hash,'') !~ '^[0-9a-f]{64}$' or coalesce(p_sessao_hash,'') !~ '^[0-9a-f]{64}$'
 or p_sessao_hash=p_token_hash or p_aviso is distinct from 'canal-sem-coleta-v1' then return false;end if;
 perform 1 from privado.locacao_solicitacao_config x where x.unica and x.habilitada for share;
 if not found then return false;end if;
 select * into s from privado.locacao_solicitacoes x where x.token_hash=p_token_hash for update;
 if not found or s.consumido_em is not null or not privado.locacao_solicitacao_valida(s) then return false;end if;
 update privado.locacao_solicitacoes x set sessao_hash=p_sessao_hash,consumido_em=clock_timestamp(),ciencia_em=clock_timestamp()
 where x.id=s.id and x.consumido_em is null;return found;
end; $$;
create function public.locacao_solicitacao_sessao(p_sessao_hash text)
returns boolean language sql volatile security definer set search_path='' as $$
 select coalesce((select privado.locacao_solicitacao_valida(s) from privado.locacao_solicitacoes s
 where p_sessao_hash ~ '^[0-9a-f]{64}$' and s.sessao_hash=p_sessao_hash and s.consumido_em is not null),false);
$$;
revoke all on function public.locacao_solicitacao_criar(uuid,uuid,text,text,int),public.locacao_solicitacao_revogar(uuid,uuid),
 public.locacao_solicitacao_abrir(text,text,text),public.locacao_solicitacao_sessao(text) from public,anon,authenticated;
grant execute on function public.locacao_solicitacao_criar(uuid,uuid,text,text,int),public.locacao_solicitacao_revogar(uuid,uuid) to authenticated;
grant execute on function public.locacao_solicitacao_abrir(text,text,text),public.locacao_solicitacao_sessao(text) to anon;
