-- J06: conferência humana explícita do PDF vigente; não é autenticidade/assinatura fiscal.
alter table public.notas_pedidos add column conferencia_pdf_revisao bigint not null default 1 check(conferencia_pdf_revisao>0);
create table public.notas_pdf_conferencias(
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null,
  unidade_id uuid not null,
  pedido_id uuid not null references public.notas_pedidos(id),
  documento_id uuid not null references public.notas_documentos(id),
  cliente_id uuid not null references public.clientes(id),
  revisao bigint not null check(revisao>0),
  sha256 text not null check(sha256 ~ '^[0-9a-f]{64}$'),
  chave_acesso text not null check(chave_acesso ~ '^[0-9]{44}$'),
  conferido_por uuid not null references public.perfis_usuario(id),
  conferido_em timestamptz not null default clock_timestamp(),
  foreign key(unidade_id,organizacao_id) references public.unidades(id,organizacao_id),
  unique(pedido_id,revisao,documento_id)
);
create index notas_pdf_conf_doc on public.notas_pdf_conferencias(documento_id);
create index notas_pdf_conf_cliente on public.notas_pdf_conferencias(cliente_id);
create index notas_pdf_conf_ator on public.notas_pdf_conferencias(conferido_por);
create index notas_pdf_conf_unidade on public.notas_pdf_conferencias(unidade_id,organizacao_id);
-- O pedido de envio conserva a prova exata do momento da solicitação; legado fica NULL.
alter table public.whatsapp_envios add column conferencia_pdf_id uuid references public.notas_pdf_conferencias(id);
create index whatsapp_envios_conferencia_pdf on public.whatsapp_envios(conferencia_pdf_id);

alter table public.notas_pdf_conferencias enable row level security;
revoke all on public.notas_pdf_conferencias from public,anon,authenticated,service_role;
-- Apenas a existência da conferência/revisão para o documento visível, sem dados do cliente, ator ou digest.
grant select(pedido_id,documento_id,revisao) on public.notas_pdf_conferencias to authenticated;
create policy notas_pdf_conf_ler on public.notas_pdf_conferencias for select to authenticated
using(pedido_id in(select p.id from public.notas_pedidos p));
create trigger notas_pdf_conf_sem_update before update on public.notas_pdf_conferencias for each row execute function privado.so_insercao();
create trigger notas_pdf_conf_sem_delete before delete on public.notas_pdf_conferencias for each row execute function privado.so_insercao();
create trigger notas_pdf_conf_sem_truncate before truncate on public.notas_pdf_conferencias for each statement execute function privado.so_insercao();

-- Não ressurge conferência após A→B→A: revisão da nota avança também quando muda o cliente da venda.
create function privado.nota_pdf_revisar() returns trigger language plpgsql set search_path='' as $$
begin
  if new.chave_acesso is distinct from old.chave_acesso or new.cliente_id is distinct from old.cliente_id then
    new.conferencia_pdf_revisao:=old.conferencia_pdf_revisao+1;
  end if;
  return new;
end $$;
revoke all on function privado.nota_pdf_revisar() from public,anon,authenticated,service_role;
create trigger notas_pdf_revisar_chave_cliente before update of chave_acesso,cliente_id on public.notas_pedidos for each row execute function privado.nota_pdf_revisar();
create function privado.nota_pdf_revisar_venda() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.cliente_id is distinct from old.cliente_id then
    update public.notas_pedidos p set conferencia_pdf_revisao=p.conferencia_pdf_revisao+1 where p.venda_id=new.id;
  end if;
  return new;
end $$;
revoke all on function privado.nota_pdf_revisar_venda() from public,anon,authenticated,service_role;
create trigger vendas_pdf_revisar_cliente after update of cliente_id on public.vendas for each row execute function privado.nota_pdf_revisar_venda();

create function privado.nota_pdf_conferencia_atual(p_pedido uuid,p_documento uuid) returns uuid
language sql stable security definer set search_path='' as $$
  select c.id from public.notas_pdf_conferencias c
    join public.notas_pedidos p on p.id=c.pedido_id
    join public.vendas v on v.id=p.venda_id
    join public.notas_documentos d on d.id=c.documento_id and d.pedido_id=p.id
    where c.pedido_id=p_pedido and c.documento_id=p_documento
      and p.situacao='emitida' and p.tipo='venda' and p.cliente_origem is not null
      and c.organizacao_id=p.organizacao_id and c.unidade_id=p.unidade_id
      and v.organizacao_id=p.organizacao_id and v.unidade_id=p.unidade_id
      and d.organizacao_id=p.organizacao_id and d.unidade_id=p.unidade_id
      and d.tipo='pdf' and d.substituido_em is null and c.sha256=d.sha256
      and c.chave_acesso=p.chave_acesso and d.chave_acesso_no_vinculo=p.chave_acesso
      and c.cliente_id=p.cliente_id and c.cliente_id=v.cliente_id
      and c.revisao=p.conferencia_pdf_revisao;
$$;
revoke all on function privado.nota_pdf_conferencia_atual(uuid,uuid) from public,anon,authenticated,service_role;

-- Mesmos métodos e janela da reautenticação ORG-006b, medidos após as travas.
create function privado.nota_pdf_autenticacao_recente(p_agora timestamptz) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1
    from jsonb_array_elements(case when jsonb_typeof((select auth.jwt())->'amr')='array' then (select auth.jwt())->'amr' else '[]'::jsonb end) a
    where a->>'method' in ('password','totp','otp','recovery','magiclink','invite')
      and (a->>'timestamp') ~ '^[0-9]{1,12}$'
      and to_timestamp((a->>'timestamp')::bigint)>=p_agora-interval '30 minutes'
  );
$$;
revoke all on function privado.nota_pdf_autenticacao_recente(timestamptz) from public,anon,authenticated,service_role;

create function public.nota_conferir_pdf(p_pedido uuid,p_documento uuid,p_sha256 text,p_chave_acesso text,p_cliente uuid,p_revisao bigint,p_conferi boolean)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare
  v_usuario uuid:=(select auth.uid());
  v_sessao uuid:=(select privado.sessao_atual());
  v_agora timestamptz;
  v_turno uuid;
  v_org uuid;
  v_venda uuid;
  venda public.vendas;
  pedido public.notas_pedidos;
  documento public.notas_documentos;
  v_ator uuid;
  novo uuid;
begin
  select u.id,u.organizacao_id into v_turno,v_org
  from public.contexto_sessao cs join public.unidades u on u.id=cs.unidade_atual_id
  where cs.sessao_id=(select privado.sessao_atual()) and cs.usuario_id=v_usuario
    and u.id=(select public.unidade_atual()) and u.status='ativa' for share of cs,u;
  if v_turno is null or not coalesce(public.tem_permissao('nota.aprovar',v_turno),false) then
    raise exception 'Somente Dono da loja pode conferir PDF' using errcode='42501';
  end if;
  select x.id into v_ator from public.vinculos x join public.perfis_usuario f on f.id=x.usuario_id and f.status='ativo'
    join public.papeis pa on pa.codigo=x.papel and pa.ativo
    join public.organizacoes o on o.id=x.organizacao_id and o.status='ativa'
    where x.usuario_id=v_usuario and x.organizacao_id=v_org and x.papel='dono' and x.escopo='organizacao'
      and x.inicio<=clock_timestamp() and (x.fim is null or x.fim>clock_timestamp())
    order by x.id limit 1 for share of x,f,pa,o;
  if v_ator is null then raise exception 'Somente Dono da loja pode conferir PDF' using errcode='42501'; end if;
  select p.venda_id into v_venda from public.notas_pedidos p where p.id=p_pedido and p.organizacao_id=v_org and p.unidade_id=v_turno;
  select * into venda from public.vendas v where v.id=v_venda for share;
  select * into pedido from public.notas_pedidos p where p.id=p_pedido for update;
  if pedido.id is null or venda.id is null or pedido.venda_id is distinct from venda.id
      or pedido.organizacao_id is distinct from v_org or pedido.unidade_id is distinct from v_turno
      or venda.organizacao_id is distinct from v_org or venda.unidade_id is distinct from v_turno then
    raise exception 'Nota não encontrada nesta loja' using errcode='42501';
  end if;
  select * into documento from public.notas_documentos d where d.id=p_documento and d.pedido_id=pedido.id for share;
  if p_conferi is distinct from true or p_cliente is null or pedido.tipo<>'venda' or pedido.situacao<>'emitida'
     or pedido.cliente_origem is null or pedido.cliente_id is distinct from p_cliente or venda.cliente_id is distinct from p_cliente
     or pedido.conferencia_pdf_revisao is distinct from p_revisao or p_chave_acesso is null or pedido.chave_acesso is distinct from p_chave_acesso
     or documento.id is null or documento.tipo<>'pdf' or documento.substituido_em is not null
     or documento.organizacao_id is distinct from v_org or documento.unidade_id is distinct from v_turno
     or documento.chave_acesso_no_vinculo is distinct from p_chave_acesso or p_sha256 is null or documento.sha256 is distinct from p_sha256 then
    raise exception 'Confira novamente o PDF vigente e o destinatário; a conferência não foi registrada' using errcode='OR004';
  end if;
  perform 1 from public.clientes c where c.id=p_cliente and c.organizacao_id=v_org and c.situacao='ativo' for share;
  if not found then
    raise exception 'Cliente da nota indisponível para conferir PDF' using errcode='22023';
  end if;
  -- Uma revogação/expiração durante qualquer espera anterior nunca autoriza a declaração.
  perform 1 from auth.sessions a where a.id=v_sessao and a.user_id=v_usuario for share;
  v_agora:=clock_timestamp();
  if not found or not exists(select 1 from auth.sessions a where a.id=v_sessao and a.user_id=v_usuario
      and privado.turno_valido(a.created_at,v_agora) and (a.not_after is null or a.not_after>v_agora))
    or not exists(select 1 from public.vinculos x where x.id=v_ator and x.usuario_id=v_usuario and x.organizacao_id=v_org
      and x.papel='dono' and x.escopo='organizacao' and x.inicio<=v_agora and (x.fim is null or x.fim>v_agora))
    or not coalesce(public.tem_permissao('nota.aprovar',v_turno),false) then
    raise exception 'A sessão ou autoridade do Dono não está mais vigente' using errcode='42501';
  end if;
  if not privado.nota_pdf_autenticacao_recente(v_agora) then
    raise exception 'Confirme a senha para continuar' using errcode='OR033';
  end if;
  insert into public.notas_pdf_conferencias(organizacao_id,unidade_id,pedido_id,documento_id,cliente_id,revisao,sha256,chave_acesso,conferido_por)
  values(v_org,v_turno,pedido.id,documento.id,p_cliente,p_revisao,p_sha256,p_chave_acesso,v_usuario)
  on conflict (pedido_id,revisao,documento_id) do nothing returning id into novo;
  if novo is not null then
    insert into public.auditoria(usuario_id,unidade_id,organizacao_id,acao,alvo_tipo,alvo_id,motivo,origem)
    values(v_usuario,v_turno,v_org,'notas_pdf.conferida','notas_pedidos',pedido.id::text,'Conferência humana do PDF vigente e destinatário; não autentica documento fiscal','nota_conferir_pdf');
  end if;
  return privado.nota_pdf_conferencia_atual(pedido.id,documento.id) is not null;
end $$;
revoke all on function public.nota_conferir_pdf(uuid,uuid,text,text,uuid,bigint,boolean) from public,anon,service_role;
grant execute on function public.nota_conferir_pdf(uuid,uuid,text,text,uuid,bigint,boolean) to authenticated;

create or replace function public.nota_enviar_whatsapp(p_pedido uuid, p_chave text, p_motivo text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  usuario uuid := (select auth.uid());
  pedido public.notas_pedidos;
  venda public.vendas;
  v_documento uuid;
  v_conferencia uuid;
  v_telefone text;
  existente public.whatsapp_envios;
  v_motivo text := nullif(regexp_replace(trim(coalesce(p_motivo, '')), '\s+', ' ', 'g'), '');
  novo public.whatsapp_envios;
begin
  if p_chave is null or length(trim(p_chave)) not between 8 and 80 then
    raise exception 'Chave do formulário obrigatória' using errcode = '22023';
  end if;
  select * into pedido from public.notas_pedidos p where p.id = p_pedido;
  select * into venda from public.vendas v where v.id = pedido.venda_id for share;
  select * into pedido from public.notas_pedidos p where p.id=p_pedido for update;
  if pedido.id is null or venda.id is null or pedido.venda_id is distinct from venda.id or venda.unidade_id is distinct from (select public.unidade_atual())
     or not (select public.tem_permissao('nota.solicitar', venda.unidade_id))
     or not (venda.vendedor_id = usuario or (select public.tem_permissao('nota.aprovar', venda.unidade_id))) then
    raise exception 'Nota não encontrada' using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock(privado.trava_da_chave('whatsapp_envios', pedido.organizacao_id, pedido.id::text));
  select * into existente from public.whatsapp_envios e where e.organizacao_id = pedido.organizacao_id and e.chave = trim(p_chave);
  if found then
    if existente.pedido_id <> pedido.id then
      raise exception 'Chave de idempotência já usada em outro envio' using errcode = 'OR004';
    end if;
    return existente.id;
  end if;
  if pedido.tipo <> 'venda' or pedido.situacao <> 'emitida' then
    raise exception 'Só a nota emitida vai ao cliente pelo WhatsApp' using errcode = '22023';
  end if;
  select d.id into v_documento from public.notas_documentos d
  where d.pedido_id=pedido.id and d.organizacao_id=pedido.organizacao_id and d.unidade_id=pedido.unidade_id
    and d.tipo='pdf' and d.substituido_em is null;
  if v_documento is null then
    raise exception 'Guarde o PDF da nota antes de enviar pelo WhatsApp' using errcode = '22023';
  end if;
  -- #88: a nota vai só ao cliente que estava na venda quando ela foi pedida, e só se a venda ainda é dele: trocar o
  -- cliente da venda depois não manda o documento de um cliente para outro.
  if pedido.cliente_id is null then
    raise exception 'A nota foi pedida sem o cliente da rede na venda: o envio pelo WhatsApp vale para a nota pedida com o cliente ligado à venda' using errcode = '22023';
  end if;
  -- #101 (INTEG-c): só com a identidade do destinatário comprovada: no pedido, pelo destinatário guardado ou pela
  -- conferência da gerência. A nota antiga, emitida sem essa prova, não é atribuída ao cliente de hoje da venda.
  if pedido.cliente_origem is null then
    raise exception 'A identidade do destinatário desta nota não está comprovada: a gerência confere o documento da nota e confirma o cliente antes do envio' using errcode = 'OR037';
  end if;
  if venda.cliente_id is distinct from pedido.cliente_id then
    raise exception 'O cliente da venda mudou depois do pedido da nota: a nota é de outro cliente; confira a venda e a nota antes de enviar' using errcode = '22023';
  end if;
  select d.telefone into v_telefone from public.clientes c join privado.cliente_dados d on d.cliente_id = c.id
  where c.id = pedido.cliente_id and c.situacao = 'ativo';
  if v_telefone is null then
    raise exception 'O cliente da venda não tem WhatsApp no cadastro: complete o cadastro' using errcode = '22023';
  end if;
  -- WHATS-b: só com o consentimento dos avisos do serviço pelo WhatsApp (a Meta pede o consentimento antes de mandar).
  if not privado.cliente_pode_contatar(pedido.cliente_id, 'whatsapp', 'servico') then
    raise exception 'O cliente não autorizou receber a nota e os avisos pelo WhatsApp: registre o consentimento na ficha do cliente' using errcode = 'OR072';
  end if;
  if not exists(select 1 from public.notas_documentos d where d.id=v_documento and d.chave_acesso_no_vinculo=pedido.chave_acesso) then
    raise exception 'O PDF guardado não tem vínculo comprovado com a chave atual da nota; confira outro documento' using errcode='22023';
  end if;
  v_conferencia:=privado.nota_pdf_conferencia_atual(pedido.id,v_documento);
  if v_conferencia is null then
    raise exception 'O Dono precisa conferir o PDF vigente com o destinatário antes do envio' using errcode='22023';
  end if;
  -- O último envio desta nota decide: em andamento devolve ele mesmo; desconhecido espera a conferência; terminado,
  -- reenviar pede motivo (fica no histórico).
  select * into existente from public.whatsapp_envios e where e.pedido_id = pedido.id order by e.pedido_em desc, e.numero desc limit 1;
  if found then
    if existente.situacao in ('na_fila', 'enviando') then
      return existente.id;
    end if;
    if existente.situacao = 'desconhecido' then
      raise exception 'O último envio está com resultado desconhecido: aguarde a conferência com o WhatsApp antes de reenviar' using errcode = '22023';
    end if;
    if v_motivo is null or length(v_motivo) not between 3 and 200 then
      raise exception 'Para reenviar a nota, informe o motivo (de 3 a 200 letras)' using errcode = '22023';
    end if;
  end if;
  perform set_config('ora.motivo', coalesce(v_motivo, 'Envio da nota ao cliente pelo WhatsApp'), true);
  insert into public.whatsapp_envios (organizacao_id, unidade_id, pedido_id, documento_id, venda_id, cliente_id, destino_mascarado, motivo, chave, pedido_por, conferencia_pdf_id)
  values (pedido.organizacao_id, pedido.unidade_id, pedido.id, v_documento, venda.id, pedido.cliente_id, privado.mascara_telefone(v_telefone),
          case when existente.id is not null then v_motivo end, trim(p_chave), usuario,v_conferencia)
  returning * into novo;
  insert into privado.whatsapp_destinos (envio_id, telefone) values (novo.id, v_telefone);
  perform privado.whatsapp_evento(novo, 'na_fila', case when existente.id is not null then 'Reenvio: ' || v_motivo end, 'pedido');
  return novo.id;
end;
$$;

create or replace function public.whatsapp_worker_reivindicar(p_limite int)
returns table (envio_id uuid, organizacao_id uuid, telefone text, documento_caminho text, nota_numero bigint, nota_serie int, chave_acesso text, cliente_nome text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  envio public.whatsapp_envios;
  candidato record;
begin
  -- Envio que não terminou (o worker parou entre pegar e registrar): a Meta pode ter recebido.
  for envio in
    select * from public.whatsapp_envios e where e.situacao = 'enviando' and e.enviando_desde < now() - interval '5 minutes'
    for update skip locked
  loop
    update public.whatsapp_envios e set situacao = 'desconhecido', enviando_desde = null, atualizado_em = now() where e.id = envio.id;
    perform privado.whatsapp_evento(envio, 'desconhecido', 'O envio não terminou: conferir com a Meta antes de reenviar', 'worker');
  end loop;
  -- A mesma nota é travada antes de sua fila, como a correção da chave.
  for candidato in
    select e.id as id from public.whatsapp_envios e join public.notas_pedidos p on p.id=e.pedido_id
    where e.situacao='na_fila'
    order by e.pedido_em,e.id
    limit greatest(1,least(coalesce(p_limite,5),20))
    for update of p skip locked
  loop
    select * into envio from public.whatsapp_envios e where e.id=candidato.id and e.situacao='na_fila' for update skip locked;
    if not found then continue; end if;
    -- #101 (INTEG-c): a fila de antes da correção também confere a identidade comprovada do destinatário.
    if not exists (select 1 from public.notas_pedidos p where p.id = envio.pedido_id and p.cliente_origem is not null) then
      update public.whatsapp_envios e
      set situacao = 'falhou', erro = 'A identidade do destinatário desta nota não está comprovada: nada foi enviado; a gerência confere a nota e pede de novo', atualizado_em = now()
      where e.id = envio.id;
      perform privado.whatsapp_evento(envio, 'falhou', 'Conferido antes do envio: a identidade do destinatário não está comprovada; nada foi enviado', 'worker');
      continue;
    end if;
    -- WHATS-b: o consentimento dos avisos do serviço, conferido de novo antes de expedir (retirado depois do pedido: nada sai).
    if not privado.cliente_pode_contatar(envio.cliente_id, 'whatsapp', 'servico') then
      update public.whatsapp_envios e
      set situacao = 'falhou', erro = 'Sem o consentimento do cliente para receber a nota pelo WhatsApp: nada foi enviado', atualizado_em = now()
      where e.id = envio.id;
      perform privado.whatsapp_evento(envio, 'falhou', 'Conferido antes do envio: sem o consentimento dos avisos do serviço; nada foi enviado', 'worker');
      continue;
    end if;
    -- #88: confere o destinatário de novo antes de expedir: a nota ainda emitida, o mesmo PDF, o cliente do pedido, da
    -- venda e do envio iguais, o cadastro ativo e o mesmo WhatsApp. Se algo mudou, nada sai: o envio falha com o motivo
    -- e a loja confere e pede de novo.
    if not exists (
      select 1
      from public.notas_pedidos p
      join public.vendas v on v.id = p.venda_id
      join public.notas_documentos doc on doc.id = envio.documento_id and doc.substituido_em is null
      join public.clientes c on c.id = envio.cliente_id and c.situacao = 'ativo'
      join privado.cliente_dados dados on dados.cliente_id = c.id
      join privado.whatsapp_destinos w on w.envio_id = envio.id and w.telefone = dados.telefone
      where p.id = envio.pedido_id and p.situacao = 'emitida' and p.cliente_id = envio.cliente_id and v.cliente_id = envio.cliente_id
    ) then
      update public.whatsapp_envios e
      set situacao = 'falhou', erro = 'O destinatário mudou depois do pedido (nota, cliente da venda, cadastro ou WhatsApp): nada foi enviado', atualizado_em = now()
      where e.id = envio.id;
      perform privado.whatsapp_evento(envio, 'falhou', 'Conferido antes do envio: o destinatário não confere mais; nada foi enviado', 'worker');
      continue;
    end if;
    -- Snapshot ausente ou divergente nunca autoriza saída. A fila ainda não foi enviada.
    if not exists (
      select 1 from public.notas_pedidos p
      join public.notas_documentos d on d.id=envio.documento_id and d.pedido_id=p.id
        and d.organizacao_id=p.organizacao_id and d.unidade_id=p.unidade_id
        and d.tipo='pdf' and d.substituido_em is null and d.chave_acesso_no_vinculo=p.chave_acesso
      where p.id=envio.pedido_id and p.organizacao_id=envio.organizacao_id and p.unidade_id=envio.unidade_id
        and p.venda_id=envio.venda_id and p.situacao='emitida'
    ) then
      update public.whatsapp_envios e set situacao='falhou',erro='PDF sem vínculo comprovado com a chave atual da nota; nada foi enviado',atualizado_em=now() where e.id=envio.id;
      perform privado.whatsapp_evento(envio,'falhou','PDF sem vínculo comprovado com a chave atual da nota; nada foi enviado','worker');
      continue;
    end if;
    if envio.conferencia_pdf_id is null or envio.conferencia_pdf_id is distinct from privado.nota_pdf_conferencia_atual(envio.pedido_id,envio.documento_id) then
      update public.whatsapp_envios e set situacao='falhou',erro='Conferência vinculada ao envio ausente ou desatualizada; nada foi enviado',atualizado_em=now() where e.id=envio.id;
      perform privado.whatsapp_evento(envio,'falhou','Conferência vinculada ao envio ausente ou desatualizada; nada foi enviado','worker');
      continue;
    end if;
    update public.whatsapp_envios e set situacao = 'enviando', enviando_desde = now(), tentativas = e.tentativas + 1, atualizado_em = now()
    where e.id = envio.id;
    perform privado.whatsapp_evento(envio, 'enviando', null, 'worker');
    return query
      select envio.id, envio.organizacao_id, d.telefone, doc.caminho, p.numero_documento, p.serie, p.chave_acesso, c.nome
      from privado.whatsapp_destinos d
      join public.notas_documentos doc on doc.id = envio.documento_id
      join public.notas_pedidos p on p.id = envio.pedido_id
      join public.clientes c on c.id = envio.cliente_id
      where d.envio_id = envio.id;
  end loop;
end;
$$;
