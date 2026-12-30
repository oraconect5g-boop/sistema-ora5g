-- Pagamentos manuais com origem indeterminada; não cria adquirente fictícia, não muda histórico.
create table privado.pagamento_origem (
  pagamento_id uuid primary key references public.venda_pagamentos(id),
  organizacao_id uuid not null references public.organizacoes(id),
  unidade_id uuid not null references public.unidades(id),
  provedor text not null check (provedor in ('picpay','pagbank','mercado_pago')),
  data_origem date not null,
  familia text not null check (familia in ('cartao','pix')),
  referencia text not null check (length(referencia) between 4 and 80),
  associado_por uuid not null references public.perfis_usuario(id),
  associado_em timestamptz not null default now()
);
create index pagamento_origem_organizacao on privado.pagamento_origem(organizacao_id);
create index pagamento_origem_unidade on privado.pagamento_origem(unidade_id);
create index pagamento_origem_ator on privado.pagamento_origem(associado_por);
create unique index pagamento_origem_ref_unica on privado.pagamento_origem(organizacao_id,unidade_id,provedor,data_origem,familia,lower(referencia));
alter table privado.pagamento_origem enable row level security;
revoke all on privado.pagamento_origem from public, anon, authenticated, service_role;
comment on table privado.pagamento_origem is 'Evidência gerencial da origem do pagamento manual indeterminado. Fato de venda, provedor contabilizado e liquidação não mudam; escrita só por função.';

-- NSU não é global. Sem terminal comprovado, conflito no mesmo provedor/loja/data/família exige evidência distinta.
create or replace function privado.ref_manual(p text)
returns text language sql immutable set search_path='' as $$
  select nullif(lower(regexp_replace(trim(coalesce(p,'')), '\s+', ' ', 'g')), '')
$$;
create or replace function privado.familia_manual(p text)
returns text language sql immutable set search_path='' as $$
  select case when p in ('cartao_picpay','cartao_pagseguro','cartao_mercado_pago','cartao_indeterminado') then 'cartao'
    when p in ('pix_picpay','pix_mercado_pago','pix_maquininha_indeterminado') then 'pix' end
$$;
create or replace function privado.travar_evidencia_manual(p_org uuid,p_unidade uuid,p_provedor text,p_data date,p_familia text,p_ref text)
returns void language sql volatile set search_path='' as $$
  select pg_advisory_xact_lock(hashtextextended(concat_ws('|','origem-manual',p_org,p_unidade,p_provedor,p_data,p_familia,privado.ref_manual(p_ref)),0))
$$;
create or replace function privado.conflito_origem_conhecida(p_pagamento uuid,p_org uuid,p_unidade uuid,p_provedor text,p_data date,p_familia text,p_ref text)
returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from public.venda_pagamentos p join public.vendas v on v.id=p.venda_id
    where p.id<>p_pagamento and p.organizacao_id=p_org and v.organizacao_id=p_org and v.unidade_id=p_unidade
      and (v.concluida_em at time zone 'America/Sao_Paulo')::date=p_data
      and privado.meio_provedor(p.meio)=p_provedor and privado.familia_manual(p.meio)=p_familia
      and privado.ref_manual(p.comprovante)=privado.ref_manual(p_ref))
$$;
create or replace function privado.provedor_efetivo_manual(p_pagamento uuid,p_org uuid,p_unidade uuid,p_meio text)
returns text language sql stable set search_path='' as $$
  select case when p_meio in ('cartao_indeterminado','pix_maquininha_indeterminado')
    then (select o.provedor from privado.pagamento_origem o where o.pagamento_id=p_pagamento and o.organizacao_id=p_org and o.unidade_id=p_unidade and o.familia=privado.familia_manual(p_meio))
    else coalesce(privado.meio_provedor(p_meio),case when p_meio='pix_direto' then 'conta' end) end
$$;
-- Apenas correspondência da forma do extrato; não confirma liquidação nem infere vínculo por valor/data.
create or replace function privado.meio_do_extrato_manual(p_pagamento uuid,p_org uuid,p_unidade uuid,p_meio text,p_meios text[])
returns boolean language sql stable set search_path='' as $$
  select case when p_meio not in ('cartao_indeterminado','pix_maquininha_indeterminado') then p_meio=any(p_meios)
    else coalesce((select (case when p_meio='cartao_indeterminado' then
      case o.provedor when 'picpay' then 'cartao_picpay' when 'pagbank' then 'cartao_pagseguro' when 'mercado_pago' then 'cartao_mercado_pago' end
      else case o.provedor when 'picpay' then 'pix_picpay' when 'mercado_pago' then 'pix_mercado_pago' end end)=any(p_meios)
      from privado.pagamento_origem o join public.venda_pagamentos p on p.id=o.pagamento_id join public.vendas v on v.id=p.venda_id
      where o.pagamento_id=p_pagamento and o.organizacao_id=p_org and o.unidade_id=p_unidade
        and p.meio=p_meio and p.organizacao_id=p_org and v.organizacao_id=p_org and v.unidade_id=p_unidade
        and o.familia=privado.familia_manual(p_meio)
        and not privado.conflito_origem_conhecida(o.pagamento_id,o.organizacao_id,o.unidade_id,o.provedor,o.data_origem,o.familia,o.referencia)),false) end
$$;
revoke all on function privado.ref_manual(text),privado.familia_manual(text),privado.travar_evidencia_manual(uuid,uuid,text,date,text,text),
  privado.conflito_origem_conhecida(uuid,uuid,uuid,text,date,text,text),privado.provedor_efetivo_manual(uuid,uuid,uuid,text),
  privado.meio_do_extrato_manual(uuid,uuid,uuid,text,text[]) from public,anon,authenticated,service_role;

create or replace function public.pagamento_origem_associar(p_pagamento uuid,p_provedor text,p_referencia text)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare
  pgto public.venda_pagamentos;
  venda public.vendas;
  anterior privado.pagamento_origem;
  ref text:=regexp_replace(trim(coalesce(p_referencia,'')), '\s+', ' ', 'g');
  v_data_origem date;
  v_familia text;
begin
  select * into pgto from public.venda_pagamentos p where p.id=p_pagamento for no key update;
  select * into venda from public.vendas v where v.id=pgto.venda_id;
  if pgto.id is null or venda.organizacao_id is distinct from pgto.organizacao_id
     or venda.unidade_id is distinct from (select public.unidade_atual())
     or not coalesce(public.tem_permissao('pagamento.conciliar',venda.unidade_id),false) then
    raise exception 'Pagamento não encontrado para você' using errcode='P0002';
  end if;
  if pgto.meio not in ('cartao_indeterminado','pix_maquininha_indeterminado') or (pgto.situacao<>'confirmado' and not (pgto.situacao='estorno_pendente' and exists (select 1 from public.estornos_externos e where e.pagamento_id=pgto.id and e.venda_id=venda.id and e.organizacao_id=venda.organizacao_id and e.unidade_id=venda.unidade_id and e.meio=pgto.meio and e.situacao='pendente')))
     or p_provedor is null or p_provedor not in ('picpay','pagbank','mercado_pago') or length(ref) not between 4 and 80 then
    raise exception 'Informe a origem comprovada e referência do pagamento' using errcode='22023';
  end if;
  v_data_origem:=(venda.concluida_em at time zone 'America/Sao_Paulo')::date;
  v_familia:=privado.familia_manual(pgto.meio);
  if v_data_origem is null then raise exception 'Venda sem data comprovada' using errcode='22023'; end if;
  perform privado.travar_evidencia_manual(venda.organizacao_id,venda.unidade_id,p_provedor,v_data_origem,v_familia,ref);
  select * into anterior from privado.pagamento_origem o where o.pagamento_id=pgto.id;
  if found then
    if anterior.provedor=p_provedor and privado.ref_manual(anterior.referencia)=privado.ref_manual(ref) then return false; end if;
    raise exception 'Origem já registrada; não sobrescreva a evidência' using errcode='22023';
  end if;
  if privado.conflito_origem_conhecida(pgto.id,venda.organizacao_id,venda.unidade_id,p_provedor,v_data_origem,v_familia,ref) then
    raise exception 'Evidência corresponde a pagamento conhecido nesta loja/data/provedor. Confira uma referência distinta.' using errcode='22023';
  end if;
  if exists(select 1 from privado.pagamento_origem o where o.organizacao_id=venda.organizacao_id and o.unidade_id=venda.unidade_id and o.provedor=p_provedor and o.data_origem=v_data_origem and o.familia=v_familia and privado.ref_manual(o.referencia)=privado.ref_manual(ref)) then
    raise exception 'Evidência já associada a outro pagamento nesta loja/data/provedor' using errcode='23505';
  end if;
  insert into privado.pagamento_origem(pagamento_id,organizacao_id,unidade_id,provedor,data_origem,familia,referencia,associado_por)
  values(pgto.id,venda.organizacao_id,venda.unidade_id,p_provedor,v_data_origem,v_familia,ref,(select auth.uid()));
  insert into public.auditoria(usuario_id,unidade_id,organizacao_id,acao,alvo_tipo,alvo_id,depois,origem)
  values((select auth.uid()),venda.unidade_id,venda.organizacao_id,'pagamento.origem_associada','venda_pagamentos',pgto.id::text,jsonb_build_object('provedor',p_provedor,'referencia',ref),'aplicacao');
  return true;
end;
$$;
revoke all on function public.pagamento_origem_associar(uuid,text,text) from public,anon;
grant execute on function public.pagamento_origem_associar(uuid,text,text) to authenticated;

alter table public.venda_pagamentos drop constraint venda_pagamentos_parcelas_so_no_que_parcela;
alter table public.venda_pagamentos drop constraint venda_pagamentos_detalhe_cartao_manual;
alter table public.venda_pagamentos add constraint venda_pagamentos_parcelas_so_no_que_parcela check (
  parcelas is null or privado.meio_financeira(meio) or meio in ('cartao_picpay', 'cartao_pagseguro', 'cartao_mercado_pago', 'cartao_indeterminado'));
alter table public.venda_pagamentos add constraint venda_pagamentos_detalhe_cartao_manual check (
  (modalidade_cartao is null and bandeira_cartao is null and acrescimo_cliente_centavos is null)
  or (
    meio in ('cartao_picpay', 'cartao_pagseguro', 'cartao_mercado_pago', 'cartao_indeterminado')
    and (modalidade_cartao is null or modalidade_cartao in ('credito', 'debito'))
    and (bandeira_cartao is null or bandeira_cartao in ('visa', 'mastercard', 'elo', 'amex', 'hipercard', 'simp', 'outra'))
    and (acrescimo_cliente_centavos is null or acrescimo_cliente_centavos between 0 and 9007199254740991 - valor_centavos)
  )
);

create or replace function privado.meio_valido(p_meio text)
returns boolean language sql immutable set search_path = ''
as $$ select p_meio in ('dinheiro', 'pix_direto', 'pix_picpay', 'cartao_picpay', 'cartao_pagseguro', 'pix_mercado_pago', 'cartao_mercado_pago', 'link_pagamento', 'payjoy', 'aiva', 'vale_troca', 'pix_asaas', 'cartao_asaas', 'cartao_indeterminado', 'pix_maquininha_indeterminado'); $$;

create or replace function privado.meio_liquidavel(p_meio text)
returns boolean language sql immutable set search_path = ''
as $$ select p_meio in ('pix_direto', 'pix_picpay', 'cartao_picpay', 'cartao_pagseguro', 'pix_mercado_pago', 'cartao_mercado_pago', 'cartao_indeterminado', 'pix_maquininha_indeterminado'); $$;

create or replace function privado.validar_tender_manual(p jsonb, meio text, principal bigint, parcelas int)
returns void language plpgsql immutable set search_path = ''
as $$
declare
  cartao boolean := meio in ('cartao_picpay', 'cartao_pagseguro', 'cartao_mercado_pago', 'cartao_indeterminado');
  modalidade text := p ->> 'modalidade_cartao';
  bandeira text := p ->> 'bandeira_cartao';
  juros text := p ->> 'acrescimo_cliente_centavos';
  vezes int := coalesce(parcelas, 1);
  acrescimo bigint;
begin
  -- Só a validação de uma NOVA venda: o meio histórico continua em extratos, estornos e relatórios.
  if meio = 'pix_picpay' or (meio in ('payjoy','aiva') and p ->> 'meio_entrada' = 'pix_picpay') then
    raise exception 'Pix na maquininha: somente Mercado Pago; Pix direto é outra forma' using errcode = 'OR009';
  end if;
  if (cartao or meio in ('pix_mercado_pago','pix_maquininha_indeterminado'))
     and nullif(trim(p->>'comprovante'),'') is not null and length(trim(p->>'comprovante')) not between 4 and 60 then
    raise exception 'Comprovante informado inválido' using errcode='OR009';
  end if;
  if not cartao then
    if modalidade is not null or bandeira is not null or juros is not null then
      raise exception 'Bandeira, modalidade e acréscimo só no cartão manual' using errcode = 'OR009';
    end if;
    return;
  end if;

  -- Formato legado conhecido com NSU continua válido; nova linha simplificada exige modalidade e parcelas.
  if (modalidade is null and (bandeira is not null or meio in ('cartao_mercado_pago','cartao_indeterminado')
       or length(trim(coalesce(p->>'comprovante',''))) < 4))
      or (modalidade is not null and parcelas is null and (meio='cartao_indeterminado' or length(trim(coalesce(p->>'comprovante',''))) < 4))
      or (modalidade is not null and modalidade not in ('credito', 'debito'))
      or (bandeira is not null and bandeira not in ('visa', 'mastercard', 'elo', 'amex', 'hipercard', 'simp', 'outra'))
      or (bandeira = 'simp' and (meio <> 'cartao_mercado_pago' or modalidade <> 'credito')) then
    raise exception 'Bandeira ou modalidade de cartão inválida' using errcode = 'OR009';
  end if;
  if meio = 'cartao_indeterminado' and nullif(p->>'terminal','') is not null then
    raise exception 'Identifique o provedor antes de informar terminal' using errcode='OR009';
  end if;
  if vezes not between 1 and (case when modalidade = 'debito' then 1 when bandeira = 'simp' then 6 else 18 end) then
    raise exception 'Quantidade de parcelas fora do limite do cartão' using errcode = 'OR009';
  end if;
  if juros is not null and (jsonb_typeof(p -> 'acrescimo_cliente_centavos') <> 'number' or juros !~ '^[0-9]{1,16}$') then
    raise exception 'Acréscimo da maquininha inválido' using errcode = 'OR009';
  end if;
  acrescimo := coalesce(juros::bigint, 0);
  if (acrescimo > 0 and acrescimo > 9007199254740991 - principal)
     or (bandeira is distinct from 'simp' and (acrescimo > 0) <> (vezes >= 13)) then
    raise exception 'Confira o acréscimo da maquininha' using errcode = 'OR009';
  end if;
end;
$$;

create or replace function public.concluir_venda(p_venda uuid, p_pagamentos jsonb, p_cliente jsonb, p_chave text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  usuario uuid := (select auth.uid());
  unidade uuid := (select public.unidade_atual());
  organizacao uuid;
  conteudo text;
  venda public.vendas;
  caixa public.caixas;
  item public.venda_itens;
  pagamento jsonb;
  ordem int := 0;
  meio text;
  valor bigint;
  entrada bigint;
  meio_entrada text;
  comprovante text;
  subtotal numeric := 0;
  descontos numeric := 0;
  total numeric;
  recebido numeric := 0;
  total_cobrado numeric := 0;
  a_receber numeric := 0;
  em_dinheiro numeric := 0;
  excedente numeric;
  troco numeric;
  email text := nullif(lower(trim(coalesce(p_cliente ->> 'email', ''))), '');
  nome text := nullif(trim(coalesce(p_cliente ->> 'nome', '')), '');
  cliente_rede uuid; -- L5a
  terminal_escolhido uuid; -- L7a
  parcelas int; -- PDV-c
  tem_financeira boolean; -- PDV-c
  financiado numeric := 0; -- PDV-c
  valor_aparelhos numeric := 0; -- PDV-c
  pagamento_id uuid;
  reserva public.estoque_reservas;
  os_da_venda public.ordens_servico; -- L12c
  orcamento_da_os public.os_orcamentos; -- L12c
  do_site public.loja_pagamentos; -- PAY-014b
  pago_pelo_site bigint := 0; -- PAY-014b
  pix public.caixa_pix; -- PAY-015a
  pix_pagos numeric := 0; -- PAY-015a
  cartao public.caixa_cartao; -- PAY-015b
  cartao_pagos numeric := 0; -- PAY-015b
begin
  if unidade is null or not (select public.tem_permissao('venda.registrar', unidade)) then
    raise exception 'Sem permissão para vender nesta loja' using errcode = '42501';
  end if;
  if p_chave is null or length(trim(p_chave)) = 0 then
    raise exception 'Chave de idempotência obrigatória' using errcode = '22023';
  end if;
  -- PAY-014b: a lista pode vir vazia quando o pedido pago pelo site cobre a venda (conferido depois de ler a venda).
  if p_pagamentos is null or jsonb_typeof(p_pagamentos) <> 'array' then
    raise exception 'Informe ao menos um pagamento' using errcode = 'OR009';
  end if;
  select u.organizacao_id into organizacao from public.unidades u where u.id = unidade;
  conteudo := md5(concat_ws('|', p_venda, p_pagamentos::text, coalesce(p_cliente, '{}'::jsonb)::text));

  -- (0) chave: a repetição devolve o mesmo resultado; outro conteúdo, OR004
  perform pg_advisory_xact_lock(privado.trava_da_chave('vendas_conclusao', organizacao, p_chave));
  select * into venda from public.vendas v where v.organizacao_id = organizacao and v.chave_conclusao = p_chave;
  if found then
    if venda.conteudo_conclusao <> conteudo or venda.vendedor_id <> usuario then
      raise exception 'Chave de idempotência já usada em outra operação' using errcode = 'OR004';
    end if;
    return jsonb_build_object('venda', venda.id, 'numero', venda.numero, 'total', venda.total_centavos, 'troco', venda.troco_centavos,
                              'recebido', venda.recebido_centavos, 'a_receber', venda.a_receber_centavos, 'repetida', true);
  end if;

  -- Decisão de 15/12: impedir novas contratações, sem invalidar reenvios históricos.
  if exists (select 1 from jsonb_array_elements(p_pagamentos) p where p ->> 'meio' in ('payjoy', 'aiva')) then
    raise exception 'Novas contratações PayJoy e Aiva encerradas' using errcode = 'OR093';
  end if;

  -- (1) venda, (2) caixa
  venda := privado.minha_venda_aberta(p_venda);
  if venda.situacao = 'aguardando_aprovacao' then
    raise exception 'Há desconto aguardando aprovação' using errcode = 'OR010';
  end if;
  if not exists (select 1 from public.venda_itens i where i.venda_id = venda.id) then
    raise exception 'A venda não tem itens' using errcode = '22023';
  end if;
  -- PAY-014b: o pedido pago pelo site que esta venda atende. A trava segura até o fim da conclusão o estorno que chega
  -- pelo worker (ele trava o pagamento antes de mexer no resto).
  select pg.* into do_site from public.loja_pagamentos pg
  where pg.pedido_id in (select p.id from public.loja_pedidos p where p.venda_id = venda.id) and pg.situacao = 'pago'
  for update;
  pago_pelo_site := coalesce(do_site.valor_centavos, 0);
  -- PAY-015a: os Pix pela Asaas da venda, travados até o fim da conclusão (o worker trava o QR antes de mexer). Um QR que
  -- ainda espera segura a conclusão: ou ele é pago, ou cancelado.
  perform 1 from public.caixa_pix x where x.venda_id = venda.id order by x.id for update;
  if exists (select 1 from public.caixa_pix x where x.venda_id = venda.id and x.situacao in ('criando', 'aguardando', 'cancelando')) then
    raise exception 'Há um Pix pela Asaas esperando: espere o pagamento ou cancele o QR Code' using errcode = 'OR059';
  end if;
  select coalesce(sum(x.valor_centavos), 0) into pix_pagos from public.caixa_pix x where x.venda_id = venda.id and x.situacao = 'pago';
  -- PAY-015b: os links do cartão pela Asaas, do mesmo jeito (travados; o que espera segura a conclusão).
  perform 1 from public.caixa_cartao x where x.venda_id = venda.id order by x.id for update;
  if exists (select 1 from public.caixa_cartao x where x.venda_id = venda.id and x.situacao in ('criando', 'aguardando', 'cancelando')) then
    raise exception 'Há um cartão pela Asaas esperando: espere o pagamento ou cancele o link' using errcode = 'OR059';
  end if;
  select coalesce(sum(x.valor_centavos), 0) into cartao_pagos from public.caixa_cartao x where x.venda_id = venda.id and x.situacao = 'pago';
  if jsonb_array_length(p_pagamentos) = 0 and pago_pelo_site = 0 and pix_pagos = 0 and cartao_pagos = 0 then
    raise exception 'Informe ao menos um pagamento' using errcode = 'OR009';
  end if;
  caixa := privado.meu_caixa_aberto();
  if email is not null and email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'E-mail do cliente inválido' using errcode = '22023';
  end if;
  -- L5a: cliente da rede escolhido na venda pela busca exata; o nome e o e-mail digitados seguem como origem.
  if nullif(p_cliente ->> 'id', '') is not null then
    begin
      cliente_rede := (p_cliente ->> 'id')::uuid;
    exception when others then
      raise exception 'Cliente inválido' using errcode = '22023';
    end;
    if not public.tem_permissao('cliente.buscar', unidade) or not exists (
         select 1 from public.clientes c where c.id = cliente_rede and c.organizacao_id = organizacao and c.situacao = 'ativo') then
      raise exception 'Cliente não encontrado nesta rede' using errcode = '22023';
    end if;
  end if;

  -- (3) itens serializados em ordem de id
  perform 1 from public.itens_serializados s
  where s.id in (select i.item_serializado_id from public.venda_itens i where i.venda_id = venda.id and i.item_serializado_id is not null)
  order by s.id for update;
  -- L12c: as OS cobradas por esta venda, travadas em ordem de id (duas vendas com a mesma OS não concluem juntas).
  perform 1 from public.ordens_servico o
  where o.id in (select i.os_id from public.venda_itens i where i.venda_id = venda.id and i.os_id is not null)
  order by o.id for update;

  for item in select * from public.venda_itens i where i.venda_id = venda.id order by i.criado_em, i.id loop
    if item.os_id is not null then
      -- L12c: o conserto da OS vale o orçamento aprovado (não tem preço de catálogo) e só é cobrado uma vez.
      select * into os_da_venda from public.ordens_servico o where o.id = item.os_id;
      if os_da_venda.venda_id is not null then
        raise exception 'Esta ordem de serviço já foi cobrada (venda nº %)', (select v.numero from public.vendas v where v.id = os_da_venda.venda_id)
          using errcode = 'OR032';
      end if;
      if os_da_venda.situacao <> 'aberta' or os_da_venda.servico <> 'concluido' or os_da_venda.local <> 'loja'
         or os_da_venda.unidade_id <> venda.unidade_id then
        raise exception 'A ordem de serviço mudou: tire o conserto do carrinho e cobre de novo pela OS' using errcode = 'OR007';
      end if;
      orcamento_da_os := privado.os_orcamento_aprovado(item.os_id);
      if orcamento_da_os.total_centavos is distinct from item.preco_unitario_centavos then
        raise exception 'O preço de um item mudou: confira o carrinho' using errcode = 'OR007';
      end if;
    elsif item.loja_reserva_id is not null then
      -- PAY-014b: o item do pedido pago vale o preço pago (o da reserva do site), enquanto o pagamento estiver pago.
      if do_site.id is null then
        raise exception 'O pagamento pelo site deste pedido foi estornado: tire os itens do pedido e cobre pelo PDV' using errcode = 'OR007';
      end if;
      if item.preco_unitario_centavos is distinct from (
           select r.preco_centavos from public.loja_reservas r where r.id = item.loja_reserva_id and r.pedido_id = do_site.pedido_id) then
        raise exception 'O preço de um item mudou: confira o carrinho' using errcode = 'OR007';
      end if;
    elsif public.preco_vigente(item.variante_id, venda.unidade_id, case venda.canal when 'online' then 'online' else 'loja' end)
       is distinct from coalesce(item.preco_tabela_centavos, item.preco_unitario_centavos) then
      raise exception 'O preço de um item mudou: confira o carrinho' using errcode = 'OR007';
    end if;
    if (item.desconto_centavos > privado.maximo_sem_aprovacao(item) or privado.abaixo_do_custo(item)) and not exists (
         select 1 from public.aprovacoes_desconto a
         where a.item_id = item.id and a.situacao = 'aprovada' and a.conteudo = privado.conteudo_do_item(item) and a.expira_em > now()) then
      raise exception 'Desconto sem aprovação válida' using errcode = 'OR010';
    end if;
    if item.reserva_id is not null then
      select * into reserva from public.estoque_reservas r where r.id = item.reserva_id;
      if reserva.situacao <> 'ativa' or reserva.expira_em <= now() then
        -- 27/12 (achado 8): o item do pedido pago pelo site não sai da venda (OR048); "tire e coloque de novo" era
        -- impossível. A orientação certa é o caminho do reembolso; o prazo de retirada não muda.
        if item.loja_reserva_id is not null then
          raise exception 'O prazo de retirada deste pedido pago pelo site venceu: a venda não se conclui' using errcode = 'OR094';
        end if;
        raise exception 'A reserva de um item venceu: tire e coloque de novo' using errcode = 'OR002';
      end if;
    end if;
    subtotal := subtotal + item.preco_unitario_centavos::numeric * item.quantidade;
    descontos := descontos + item.desconto_centavos;
    -- PDV-c: o valor do celular (o que a PayJoy e a Aiva podem financiar). PAY-014b: o celular já pago pelo site, não.
    if item.tipo = 'aparelho' and item.loja_reserva_id is null then
      valor_aparelhos := valor_aparelhos + item.preco_unitario_centavos::numeric * item.quantidade - item.desconto_centavos;
    end if;
  end loop;
  total := subtotal - descontos;
  -- Limite técnico já adotado por lerReais/vNF (13 inteiros reais + 2 decimais), não um teto comercial.
  if greatest(subtotal, descontos, total) > 999999999999999 or total < 0 then
    raise exception 'Valor total acima do limite técnico de centavos' using errcode = 'OR096';
  end if;

  -- Pagamentos: a mesma regra de packages/dominio/src/pagamento.ts
  tem_financeira := exists (select 1 from jsonb_array_elements(p_pagamentos) e
                           where jsonb_typeof(e) = 'object' and e ->> 'meio' in ('payjoy', 'aiva'));
  -- Ordem estável das travas de evidência: duas vendas mistas não as pedem em ordem inversa.
  for pagamento in select value from jsonb_array_elements(p_pagamentos)
    where privado.meio_provedor(value->>'meio') is not null and privado.ref_manual(value->>'comprovante') is not null
    order by privado.meio_provedor(value->>'meio'),privado.familia_manual(value->>'meio'),privado.ref_manual(value->>'comprovante')
  loop
    perform privado.travar_evidencia_manual(venda.organizacao_id,venda.unidade_id,privado.meio_provedor(pagamento->>'meio'),
      (now() at time zone 'America/Sao_Paulo')::date,privado.familia_manual(pagamento->>'meio'),pagamento->>'comprovante');
  end loop;
  for pagamento in select value from jsonb_array_elements(p_pagamentos) loop
    meio := pagamento ->> 'meio';
    if meio is null or not privado.meio_valido(meio) then
      raise exception 'Meio de pagamento desconhecido' using errcode = 'OR009';
    end if;
    -- PDV-c (pedido do proprietário de 18/11): a quantidade de parcelas em todos os casos que parcelam (a PayJoy, a Aiva
    -- e o cartão) e a entrada do financiamento como um lançamento separado, na mesma venda, em dinheiro, Pix ou cartão.
    if (pagamento ? 'parcelas' and jsonb_typeof(pagamento -> 'parcelas') not in ('number', 'null'))
       or (pagamento ->> 'parcelas' is not null and pagamento ->> 'parcelas' !~ '^[0-9]{1,2}$')
       or (pagamento ? 'entrada_do_financiamento' and jsonb_typeof(pagamento -> 'entrada_do_financiamento') not in ('boolean', 'null')) then
      raise exception 'Parcelas ou entrada em formato inválido' using errcode = 'OR009';
    end if;
    parcelas := (pagamento ->> 'parcelas')::int;
    if privado.meio_financeira(meio) and (parcelas is null or parcelas not between 1 and 48) then
      raise exception 'Informe em quantas parcelas a % financiou (de 1 a 48)', case meio when 'payjoy' then 'PayJoy' else 'Aiva' end
        using errcode = 'OR009';
    end if;
    if not privado.meio_financeira(meio) and meio not in ('cartao_picpay', 'cartao_pagseguro', 'cartao_mercado_pago', 'cartao_indeterminado') and coalesce(parcelas, 1) <> 1 then
      raise exception 'Só o cartão, a PayJoy e a Aiva têm parcelas' using errcode = 'OR009';
    end if;
    if coalesce((pagamento ->> 'entrada_do_financiamento')::boolean, false) then
      if privado.meio_financeira(meio) or meio in ('vale_troca', 'link_pagamento') then
        raise exception 'A entrada do financiamento é paga em dinheiro, Pix ou cartão' using errcode = 'OR009';
      end if;
      if not tem_financeira then
        raise exception 'A entrada só existe numa venda com a PayJoy ou a Aiva' using errcode = 'OR009';
      end if;
    end if;
    if meio = 'link_pagamento' then
      raise exception 'O link de pagamento é só do pagamento pelo site (o banco põe a linha dele): use outro meio' using errcode = 'OR009';
    end if;
    -- PAY-015a: o Pix pela Asaas também entra sozinho (o banco põe a linha de cada QR pago).
    if meio = 'pix_asaas' then
      raise exception 'O Pix pela Asaas entra sozinho quando o QR Code é pago: use outro meio' using errcode = 'OR009';
    end if;
    -- PAY-015b: o cartão pela Asaas também (o banco põe a linha de cada link pago).
    if meio = 'cartao_asaas' then
      raise exception 'O cartão pela Asaas entra sozinho quando o link é pago: use outro meio' using errcode = 'OR009';
    end if;
    begin
      valor := (pagamento ->> 'valor')::bigint;
      entrada := coalesce((pagamento ->> 'entrada')::bigint, 0);
    exception when others then
      raise exception 'Valor de pagamento inválido' using errcode = 'OR009';
    end;
    if valor is null or valor <= 0 or entrada < 0 or entrada > valor then
      raise exception 'Valor de pagamento inválido' using errcode = 'OR009';
    end if;
    if valor > 999999999999999 then
      raise exception 'Valor do pagamento acima do limite técnico de centavos' using errcode = 'OR096';
    end if;
    if privado.meio_com_comprovante(meio) and meio not in ('cartao_picpay','cartao_pagseguro','cartao_mercado_pago','pix_mercado_pago')
       and length(trim(coalesce(pagamento ->> 'comprovante', ''))) < 4 then
      raise exception 'Informe o código do comprovante' using errcode = 'OR009';
    end if;
    perform privado.validar_tender_manual(pagamento, meio, valor, parcelas);
    if valor::numeric + coalesce((pagamento->>'acrescimo_cliente_centavos')::numeric,0) > 999999999999999 then
      raise exception 'Total cobrado na maquininha acima do limite técnico de centavos' using errcode = 'OR096';
    end if;
    total_cobrado := total_cobrado + valor::numeric + coalesce((pagamento->>'acrescimo_cliente_centavos')::numeric,0);
    -- L7a: maquininha usada (obrigatória quando a loja tem maquininha ativa daquele provedor).
    perform privado.terminal_do_pagamento(venda.unidade_id, meio, pagamento ->> 'terminal');
    if privado.meio_financeira(meio) then
      -- 16/11/2026: o e-mail do cliente é opcional também na PayJoy (regra do proprietário de 12/11, #76; DEC-U30
      -- substituída). Exigência de um parceiro só com o contrato dele comprovado, no adaptador e só na operação dele.
      meio_entrada := case when entrada > 0 then coalesce(pagamento ->> 'meio_entrada', 'dinheiro') end;
      if meio_entrada is not null and (not privado.meio_valido(meio_entrada) or privado.meio_financeira(meio_entrada)
                                       or meio_entrada in ('link_pagamento', 'vale_troca', 'pix_asaas', 'cartao_asaas')) then
        raise exception 'Meio da entrada inválido' using errcode = 'OR009';
      end if;
      -- Entrada por Pix ou cartão também precisa do comprovante (REV-044, #46).
      if meio_entrada is not null and privado.meio_com_comprovante(meio_entrada)
         and length(trim(coalesce(pagamento ->> 'comprovante', ''))) < 4 then
        raise exception 'Informe o código do comprovante da entrada' using errcode = 'OR009';
      end if;
      recebido := recebido + entrada;
      a_receber := a_receber + valor - entrada;
      financiado := financiado + valor - entrada; -- PDV-c
      -- Troco só sai de linha em dinheiro (REV-046, #48), como em packages/dominio/src/pagamento.ts:
      -- crédito da financeira acima do preço nunca vira dinheiro na mão do cliente.
    else
      if entrada <> 0 then
        raise exception 'Entrada só existe em financiamento' using errcode = 'OR009';
      end if;
      recebido := recebido + valor;
      if meio = 'dinheiro' then
        em_dinheiro := em_dinheiro + valor;
      end if;
    end if;
  end loop;
  -- PAY-014b: o pago pelo site entra como recebido (o dinheiro está com a Asaas; o repasse é da conciliação). O pedido
  -- pago sai pelo preço pago: o desconto que deixe o total abaixo do pago é recusado.
  if pago_pelo_site > total then
    raise exception 'O pedido foi pago pelo site pelo preço anunciado: tire o desconto dos itens dele' using errcode = 'OR009';
  end if;
  -- 27/12 (achado 5): a regra vale por item, não só pelo total. Com outro item do balcão no total, o desconto no item pago
  -- passava, e a devolução dele reembolsava o preço pago (R$ 79) com a linha valendo menos (R$ 76).
  if pago_pelo_site > 0 and exists (select 1 from public.venda_itens i
                                     where i.venda_id = venda.id and i.loja_reserva_id is not null and i.desconto_centavos > 0) then
    raise exception 'O pedido foi pago pelo site pelo preço anunciado: tire o desconto dos itens dele' using errcode = 'OR009';
  end if;
  -- PAY-015a: o Pix pela Asaas pago entra como recebido (o dinheiro está com a Asaas; o repasse é da conciliação). Ele não
  -- dá troco: o que passar do total volta pela Asaas.
  if pago_pelo_site + pix_pagos > total then
    raise exception 'O Pix pela Asaas pago passa do total da venda: devolva a diferença pela Asaas ou ponha o item de volta' using errcode = 'OR009';
  end if;
  -- PAY-015b: o cartão pela Asaas pago, do mesmo jeito (sem troco: o que passar do total volta pela Asaas).
  if pago_pelo_site + pix_pagos + cartao_pagos > total then
    raise exception 'O cartão pela Asaas pago passa do total da venda: devolva a diferença pela Asaas ou ponha o item de volta' using errcode = 'OR009';
  end if;
  recebido := recebido + pago_pelo_site + pix_pagos + cartao_pagos;
  total_cobrado := total_cobrado + pago_pelo_site + pix_pagos + cartao_pagos;
  if greatest(recebido, a_receber, recebido + a_receber, em_dinheiro, total_cobrado) > 999999999999999 then
    raise exception 'Soma dos pagamentos acima do limite técnico de centavos' using errcode = 'OR096';
  end if;
  excedente := greatest(0, recebido + a_receber - total);
  troco := least(excedente, em_dinheiro);
  if excedente > troco then
    raise exception 'Pagamento maior que o total sem dinheiro para dar troco' using errcode = 'OR009';
  end if;
  if recebido + a_receber < total then
    raise exception 'Falta pagar %', total - recebido - a_receber using errcode = 'OR009';
  end if;
  -- PDV-c: a PayJoy e a Aiva financiam só o celular. O chip, os acessórios e os serviços entram na mesma venda e são
  -- pagos à parte (a entrada também é um lançamento à parte).
  if financiado > valor_aparelhos then
    if valor_aparelhos = 0 then
      raise exception 'A PayJoy e a Aiva financiam só o celular: esta venda não tem celular' using errcode = 'OR009';
    end if;
    raise exception 'A PayJoy e a Aiva financiam só o valor do celular: o chip, os acessórios e os serviços são pagos à parte'
      using errcode = 'OR009';
  end if;

  -- Estoque: consome as reservas e lança a saída "venda" (reserva e saldo vêm depois dos itens)
  for item in select * from public.venda_itens i where i.venda_id = venda.id order by i.criado_em, i.id loop
    if item.reserva_id is not null then
      perform privado.encerrar_reserva(item.reserva_id, 'consumida');
    end if;
    if item.tipo in ('aparelho', 'chip', 'acessorio') then
      perform privado.lancar_movimento(venda.unidade_id, item.variante_id, -item.quantidade, 'venda', item.item_serializado_id,
        null, 'venda', venda.id::text, 'venda:' || venda.id || ':item:' || item.id, usuario);
    end if;
  end loop;

  -- Pagamentos, caixa e valores a receber
  -- PAY-014b: a linha "pago pelo site" (o link de pagamento da Asaas), gravada pelo banco e sempre a primeira. Como o
  -- cartão, entra no caixa como recebimento do seu meio (o fechamento conta só o dinheiro).
  if do_site.id is not null then
    ordem := ordem + 1;
    insert into public.venda_pagamentos (organizacao_id, venda_id, ordem, meio, valor_centavos, entrada_centavos, comprovante, confirmacao,
                                         confirmado_por, loja_pagamento_id)
    values (venda.organizacao_id, venda.id, ordem, 'link_pagamento', do_site.valor_centavos, 0, do_site.id_no_provedor, 'provedor',
            usuario, do_site.id)
    returning id into pagamento_id;
    insert into public.caixa_movimentos (organizacao_id, caixa_id, tipo, meio, valor_centavos, venda_id, pagamento_id, usuario_id, chave_idempotencia)
    values (venda.organizacao_id, caixa.id, 'recebimento', 'link_pagamento', do_site.valor_centavos, venda.id, pagamento_id, usuario,
            'venda:' || venda.id || ':pagamento:' || ordem);
  end if;
  -- PAY-015a: as linhas "Pix pela Asaas" (uma por QR pago), gravadas pelo banco depois da do site. Como o cartão, entram
  -- no caixa como recebimento do seu meio (o fechamento conta só o dinheiro).
  for pix in select x.* from public.caixa_pix x where x.venda_id = venda.id and x.situacao = 'pago' order by x.numero loop
    ordem := ordem + 1;
    insert into public.venda_pagamentos (organizacao_id, venda_id, ordem, meio, valor_centavos, entrada_centavos, comprovante, confirmacao,
                                         confirmado_por, caixa_pix_id)
    values (venda.organizacao_id, venda.id, ordem, 'pix_asaas', pix.valor_centavos, 0, pix.id_no_provedor, 'provedor', usuario, pix.id)
    returning id into pagamento_id;
    insert into public.caixa_movimentos (organizacao_id, caixa_id, tipo, meio, valor_centavos, venda_id, pagamento_id, usuario_id, chave_idempotencia)
    values (venda.organizacao_id, caixa.id, 'recebimento', 'pix_asaas', pix.valor_centavos, venda.id, pagamento_id, usuario,
            'venda:' || venda.id || ':pagamento:' || ordem);
  end loop;
  -- PAY-015b: as linhas "Cartão pela Asaas" (uma por link pago), depois das do Pix. No caixa, recebimento do seu meio.
  for cartao in select x.* from public.caixa_cartao x where x.venda_id = venda.id and x.situacao = 'pago' order by x.numero loop
    ordem := ordem + 1;
    insert into public.venda_pagamentos (organizacao_id, venda_id, ordem, meio, valor_centavos, entrada_centavos, comprovante, confirmacao,
                                         confirmado_por, caixa_cartao_id)
    values (venda.organizacao_id, venda.id, ordem, 'cartao_asaas', cartao.valor_centavos, 0, cartao.id_no_provedor, 'provedor', usuario, cartao.id)
    returning id into pagamento_id;
    insert into public.caixa_movimentos (organizacao_id, caixa_id, tipo, meio, valor_centavos, venda_id, pagamento_id, usuario_id, chave_idempotencia)
    values (venda.organizacao_id, caixa.id, 'recebimento', 'cartao_asaas', cartao.valor_centavos, venda.id, pagamento_id, usuario,
            'venda:' || venda.id || ':pagamento:' || ordem);
  end loop;
  for pagamento in select value from jsonb_array_elements(p_pagamentos) loop
    ordem := ordem + 1;
    meio := pagamento ->> 'meio';
    valor := (pagamento ->> 'valor')::bigint;
    entrada := coalesce((pagamento ->> 'entrada')::bigint, 0);
    meio_entrada := case when privado.meio_financeira(meio) and entrada > 0 then coalesce(pagamento ->> 'meio_entrada', 'dinheiro') end;
    comprovante := nullif(trim(coalesce(pagamento ->> 'comprovante', '')), '');
    terminal_escolhido := privado.terminal_do_pagamento(venda.unidade_id, meio, pagamento ->> 'terminal'); -- L7a
    parcelas := (pagamento ->> 'parcelas')::int; -- PDV-c
    insert into public.venda_pagamentos (organizacao_id, venda_id, ordem, meio, valor_centavos, entrada_centavos, meio_entrada, comprovante, confirmacao, confirmado_por,
                                         terminal_id, parcelas, entrada_do_financiamento, modalidade_cartao, bandeira_cartao, acrescimo_cliente_centavos)
    values (venda.organizacao_id, venda.id, ordem, meio, valor, entrada, meio_entrada, comprovante,
            case when meio = 'dinheiro' then 'caixa' when privado.meio_financeira(meio) then 'financeira' else 'manual' end, usuario,
            terminal_escolhido,
            case when privado.meio_financeira(meio) or meio in ('cartao_picpay', 'cartao_pagseguro', 'cartao_mercado_pago', 'cartao_indeterminado') then coalesce(parcelas, 1) end,
            coalesce((pagamento ->> 'entrada_do_financiamento')::boolean, false),
            pagamento ->> 'modalidade_cartao', pagamento ->> 'bandeira_cartao', (pagamento ->> 'acrescimo_cliente_centavos')::bigint)
    returning id into pagamento_id;
    if privado.meio_financeira(meio) then
      if entrada > 0 then
        insert into public.caixa_movimentos (organizacao_id, caixa_id, tipo, meio, valor_centavos, venda_id, pagamento_id, usuario_id, chave_idempotencia)
        values (venda.organizacao_id, caixa.id, 'recebimento', meio_entrada, entrada, venda.id, pagamento_id, usuario, 'venda:' || venda.id || ':pagamento:' || ordem);
      end if;
      if valor - entrada > 0 then
        insert into public.contas_a_receber (organizacao_id, unidade_id, venda_id, pagamento_id, devedor, valor_centavos)
        values (venda.organizacao_id, venda.unidade_id, venda.id, pagamento_id, meio, valor - entrada);
      end if;
    else
      insert into public.caixa_movimentos (organizacao_id, caixa_id, tipo, meio, valor_centavos, venda_id, pagamento_id, usuario_id, chave_idempotencia)
      values (venda.organizacao_id, caixa.id, 'recebimento', meio, valor, venda.id, pagamento_id, usuario, 'venda:' || venda.id || ':pagamento:' || ordem);
    end if;
  end loop;
  if troco > 0 then
    insert into public.caixa_movimentos (organizacao_id, caixa_id, tipo, meio, valor_centavos, venda_id, usuario_id, chave_idempotencia)
    values (venda.organizacao_id, caixa.id, 'troco', 'dinheiro', -troco, venda.id, usuario, 'venda:' || venda.id || ':troco');
  end if;

  update public.vendas v
  set situacao = 'concluida', concluida_em = now(), subtotal_centavos = subtotal, desconto_centavos = descontos, total_centavos = total,
      troco_centavos = troco, recebido_centavos = recebido - troco, a_receber_centavos = a_receber, caixa_id = caixa.id,
      chave_conclusao = p_chave, conteudo_conclusao = conteudo,
      cliente_nome = coalesce(nome, v.cliente_nome), cliente_email = coalesce(email, v.cliente_email),
      cliente_id = coalesce(cliente_rede, v.cliente_id) -- L5a
  where v.id = venda.id
  returning * into venda;
  -- L12c: a OS fica cobrada por esta venda, com o evento na trilha (a produção é a da venda, uma vez).
  for os_da_venda in select o.* from public.ordens_servico o
                     where o.id in (select i.os_id from public.venda_itens i where i.venda_id = venda.id and i.os_id is not null)
                     order by o.id loop
    update public.ordens_servico o set venda_id = venda.id, cobrada_em = now(), atualizada_em = now() where o.id = os_da_venda.id;
    perform privado.os_evento(os_da_venda, 'cobrada', null, null, 'Venda nº ' || venda.numero, false, venda.unidade_id);
  end loop;
  return jsonb_build_object('venda', venda.id, 'numero', venda.numero, 'total', total, 'troco', troco,
                            'recebido', recebido - troco, 'a_receber', a_receber, 'pago_pelo_site', pago_pelo_site, 'pago_no_pix', pix_pagos, 'pago_no_cartao', cartao_pagos, 'repetida', false);
end;
$$;

create or replace function public.previsao_de_caixa(p_semanas integer default 8, p_unidade uuid default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_org uuid := (select u.organizacao_id from public.unidades u where u.id = (select public.unidade_atual()));
  v_base date;
  v_inicio timestamptz;
  v_fim timestamptz;
  resultado jsonb;
begin
  -- Todas as partes, em papel de organização: sem uma delas, a regra de leitura esconderia parte dos fatos.
  if v_org is null or exists (
    -- FIN-007b: o prazo de repasse das financeiras só é lido por quem concilia; sem essa permissão a regra de leitura
    -- esconderia os prazos, e toda conta a receber apareceria sem data.
    select 1 from unnest(array['previsao.ver', 'venda.ver_todas', 'conta_pagar.gerir', 'caixa.conferir', 'pagamento.conciliar']) as p (codigo)
    where v_org not in (select privado.organizacoes_com_permissao(p.codigo))
  ) then
    raise exception 'Sem permissão para ver a previsão de caixa' using errcode = '42501';
  end if;
  if p_unidade is not null and not exists (select 1 from public.unidades u where u.id = p_unidade and u.organizacao_id = v_org) then
    raise exception 'Sem permissão para ver a previsão desta loja' using errcode = '42501';
  end if;
  if p_semanas is null or p_semanas not between 1 and 13 then
    raise exception 'Horizonte inválido: de 1 a 13 semanas' using errcode = '22023';
  end if;
  v_base := v_hoje - 56;
  v_inicio := v_base::timestamp at time zone 'America/Sao_Paulo';
  v_fim := v_hoje::timestamp at time zone 'America/Sao_Paulo';

  with
  semanas as (
    select g.i, v_hoje + 7 * g.i as inicio, v_hoje + 7 * g.i + 6 as fim from generate_series(0, p_semanas - 1) as g (i)
  ),
  abertas as (
    select c.vencimento, c.valor_centavos as valor
    from public.contas_a_pagar c
    where c.organizacao_id = v_org and c.situacao = 'aberta'
      and (p_unidade is null or c.unidade_id = p_unidade)
      and c.vencimento < v_hoje + 7 * p_semanas
  ),
  -- FIN-007b: as contas a receber das financeiras em aberto, com o vencimento pelo prazo de repasse em vigor (o dia da
  -- venda, em São Paulo, mais o prazo; sem prazo gravado, sem data), como em public.repasses_atrasados.
  a_receber as (
    select c.valor_centavos - c.parcial_centavos as valor,
      (v.concluida_em at time zone 'America/Sao_Paulo')::date + (
        select p.dias from public.prazos_de_repasse p
        where p.organizacao_id = c.organizacao_id and p.devedor = c.devedor
        order by p.criado_em desc, p.id desc limit 1) as vencimento
    from public.contas_a_receber c
    join public.vendas v on v.id = c.venda_id
    where c.organizacao_id = v_org and (p_unidade is null or c.unidade_id = p_unidade) and c.situacao = 'aberta'
  ),
  base as (
    select g.k, v_base + 7 * g.k as inicio, v_base + 7 * g.k + 6 as fim from generate_series(0, 7) as g (k)
  ),
  -- O recebido na loja (P1), pela data do registro do pagamento.
  recebimentos as (
    select (p.criado_em at time zone 'America/Sao_Paulo')::date as dia,
      case
        -- Financeiras (a mesma lista de privado.meio_financeira, que o teste confere): só a entrada.
        when p.meio in ('payjoy', 'aiva') then p.entrada_centavos
        when p.meio = 'vale_troca' then 0
        -- O troco sai do primeiro pagamento em dinheiro da venda, como no financeiro.
        when p.meio = 'dinheiro' and p.ordem = (
          select min(p2.ordem) from public.venda_pagamentos p2 where p2.venda_id = p.venda_id and p2.meio = 'dinheiro'
        ) then p.valor_centavos - coalesce(v.troco_centavos, 0)
        else p.valor_centavos
      end as valor
    from public.venda_pagamentos p
    join public.vendas v on v.id = p.venda_id
    where v.organizacao_id = v_org and (p_unidade is null or v.unidade_id = p_unidade)
      -- O pagamento de venda cancelada depois continua recebido na semana em que entrou (o dinheiro entrou);
      -- a devolução dele sai em "devolvido" quando o dinheiro sai (#82).
      and p.situacao in ('confirmado', 'estorno_pendente', 'estornado') and p.criado_em >= v_inicio and p.criado_em < v_fim
  ),
  -- Devolvido (#82, REV-PLAN-001): só o dinheiro que saiu, na data em que saiu. Dinheiro: o estorno lançado no
  -- caixa (devolução ou cancelamento). Pix e cartão: o estorno externo confirmado com o comprovante, na data da
  -- confirmação; o pedido de estorno ainda pendente não sai (fica em estornos_a_confirmar). Financeira (a mesma
  -- lista de privado.meio_financeira, que o teste confere): o contrato se cancela na financeira, sem sair dinheiro
  -- da loja; a entrada paga em Pix ou cartão volta pelo meio dela. Vale-troca é crédito, não dinheiro.
  reembolsos as (
    select (m.ocorrido_em at time zone 'America/Sao_Paulo')::date as dia, -m.valor_centavos as valor
    from public.caixa_movimentos m
    join public.caixas c on c.id = m.caixa_id
    where m.organizacao_id = v_org and (p_unidade is null or c.unidade_id = p_unidade)
      and m.tipo = 'estorno' and m.meio = 'dinheiro' and m.ocorrido_em >= v_inicio and m.ocorrido_em < v_fim
    union all
    select (e.confirmado_em at time zone 'America/Sao_Paulo')::date, e.valor_centavos
    from public.estornos_externos e
    where e.organizacao_id = v_org and (p_unidade is null or e.unidade_id = p_unidade)
      and e.situacao = 'confirmado' and e.meio not in ('payjoy', 'aiva')
      and e.confirmado_em >= v_inicio and e.confirmado_em < v_fim
  ),
  saidas as (
    select (s.decidida_em at time zone 'America/Sao_Paulo')::date as dia, s.valor_centavos as valor
    from public.caixa_saidas s
    where s.organizacao_id = v_org and (p_unidade is null or s.unidade_id = p_unidade)
      and s.situacao = 'autorizada' and s.decidida_em >= v_inicio and s.decidida_em < v_fim
  )
  select jsonb_build_object(
    'hoje', v_hoje,
    'unidade', p_unidade,
    'semanas', (
      select jsonb_agg(jsonb_build_object('inicio', s.inicio, 'fim', s.fim,
               'contas', coalesce((select sum(a.valor) from abertas a where a.vencimento between s.inicio and s.fim), 0),
               'quantidade', (select count(*) from abertas a where a.vencimento between s.inicio and s.fim),
               -- FIN-007b: o que as financeiras devem e vence na semana, pelo prazo de repasse.
               'financeiras', coalesce((select sum(x.valor) from a_receber x where x.vencimento between s.inicio and s.fim), 0),
               'financeiras_quantidade', (select count(*) from a_receber x where x.vencimento between s.inicio and s.fim)) order by s.i)
      from semanas s),
    'vencidas', (select jsonb_build_object('valor', coalesce(sum(a.valor), 0), 'quantidade', count(*)) from abertas a where a.vencimento < v_hoje),
    'base', (
      select jsonb_agg(jsonb_build_object('inicio', b.inicio, 'fim', b.fim,
               'recebido', coalesce((select sum(x.valor) from recebimentos x where x.dia between b.inicio and b.fim), 0),
               'devolvido', coalesce((select sum(x.valor) from reembolsos x where x.dia between b.inicio and b.fim), 0),
               'saidas_caixa', coalesce((select sum(x.valor) from saidas x where x.dia between b.inicio and b.fim), 0)) order by b.k)
      from base b),
    -- Pedidos de estorno de Pix e cartão ainda sem comprovante: devem sair, mas ainda não saíram (#82).
    'estornos_a_confirmar', (
      select jsonb_build_object('valor', coalesce(sum(e.valor_centavos), 0), 'quantidade', count(*))
      from public.estornos_externos e
      where e.organizacao_id = v_org and (p_unidade is null or e.unidade_id = p_unidade)
        and e.situacao = 'pendente' and e.meio not in ('payjoy', 'aiva')),
    -- FIN-007b: o total em aberto, como antes, e as quatro partes dele: o que já passou do prazo, o que vence dentro
    -- das semanas pedidas, o que vence depois delas e o que não tem prazo gravado (sem data).
    'financeiras', (
      select jsonb_build_object('valor', coalesce(sum(x.valor), 0), 'quantidade', count(*),
        'atrasadas', jsonb_build_object('valor', coalesce(sum(x.valor) filter (where x.vencimento < v_hoje), 0),
                                        'quantidade', count(*) filter (where x.vencimento < v_hoje)),
        'no_periodo', jsonb_build_object('valor', coalesce(sum(x.valor) filter (where x.vencimento >= v_hoje and x.vencimento < v_hoje + 7 * p_semanas), 0),
                                         'quantidade', count(*) filter (where x.vencimento >= v_hoje and x.vencimento < v_hoje + 7 * p_semanas)),
        'depois', jsonb_build_object('valor', coalesce(sum(x.valor) filter (where x.vencimento >= v_hoje + 7 * p_semanas), 0),
                                     'quantidade', count(*) filter (where x.vencimento >= v_hoje + 7 * p_semanas)),
        'sem_prazo', jsonb_build_object('valor', coalesce(sum(x.valor) filter (where x.vencimento is null), 0),
                                        'quantidade', count(*) filter (where x.vencimento is null)))
      from a_receber x),
    'a_conciliar', (
      select jsonb_build_object('valor', coalesce(sum(p.valor_centavos), 0), 'quantidade', count(*))
      from public.venda_pagamentos p
      join public.vendas v on v.id = p.venda_id
      -- Os meios que se conciliam com o extrato: a mesma lista de privado.meio_liquidavel (que o teste confere).
      where v.organizacao_id = v_org and (p_unidade is null or v.unidade_id = p_unidade)
        and p.situacao = 'confirmado' and p.conciliado_em is null
        and p.meio in ('pix_direto', 'pix_picpay', 'cartao_picpay', 'cartao_pagseguro', 'pix_mercado_pago', 'cartao_mercado_pago', 'cartao_indeterminado', 'pix_maquininha_indeterminado')
        and p.criado_em >= (v_hoje - 60)::timestamp at time zone 'America/Sao_Paulo'),
    'gavetas', (
      select jsonb_build_object('valor', coalesce(sum(m.valor_centavos), 0), 'caixas', count(distinct c.id))
      from public.caixas c
      left join public.caixa_movimentos m on m.caixa_id = c.id and m.meio = 'dinheiro'
      where c.organizacao_id = v_org and (p_unidade is null or c.unidade_id = p_unidade) and c.situacao = 'aberto'),
    'lojas', coalesce((
      select jsonb_agg(jsonb_build_object('id', u.id, 'nome', u.nome) order by u.nome, u.id)
      from public.unidades u where u.organizacao_id = v_org and u.status = 'ativa'), '[]'::jsonb)
  ) into resultado;

  return resultado;
end;
$$;

create or replace function public.resultado_do_mes(p_mes date, p_unidade uuid default null, p_meses integer default 6)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_mes_atual date := date_trunc('month', (now() at time zone 'America/Sao_Paulo'))::date;
  v_mes date := date_trunc('month', p_mes)::date;
  v_org uuid := (select u.organizacao_id from public.unidades u where u.id = (select public.unidade_atual()));
  v_primeiro date;
  v_depois date;
  v_inicio timestamptz;
  v_fim timestamptz;
  resultado jsonb;
begin
  -- Todas as partes, em papel de organização: sem uma delas, a regra de leitura esconderia parte dos
  -- números e o resultado sairia errado sem aviso.
  if v_org is null or exists (
    select 1 from unnest(array['resultado.ver', 'venda.ver_todas', 'custo.ver', 'conta_pagar.gerir', 'caixa.conferir']) as p (codigo)
    where v_org not in (select privado.organizacoes_com_permissao(p.codigo))
  ) then
    raise exception 'Sem permissão para ver o resultado do mês' using errcode = '42501';
  end if;
  if p_unidade is not null and not exists (select 1 from public.unidades u where u.id = p_unidade and u.organizacao_id = v_org) then
    raise exception 'Sem permissão para ver o resultado desta loja' using errcode = '42501';
  end if;
  if p_mes is null or v_mes > v_mes_atual or v_mes < (v_mes_atual - interval '24 months')::date then
    raise exception 'Mês inválido: do mês atual até 24 meses atrás' using errcode = '22023';
  end if;
  if p_meses is null or p_meses not between 1 and 12 then
    raise exception 'Série inválida: de 1 a 12 meses' using errcode = '22023';
  end if;
  v_primeiro := (v_mes - make_interval(months => p_meses - 1))::date;
  v_depois := (v_mes + interval '1 month')::date;
  v_inicio := v_primeiro::timestamp at time zone 'America/Sao_Paulo';
  v_fim := v_depois::timestamp at time zone 'America/Sao_Paulo';

  with
  meses as (
    select (v_primeiro + make_interval(months => g.i))::date as mes from generate_series(0, p_meses - 1) as g (i)
  ),
  -- Os fatos de venda da rede inteira (a divisão das despesas da rede precisa de todas as lojas).
  concluidas as (
    select v.id, v.unidade_id, date_trunc('month', v.concluida_em at time zone 'America/Sao_Paulo')::date as mes,
      v.total_centavos, coalesce(v.desconto_centavos, 0) as desconto
    from public.vendas v
    where v.organizacao_id = v_org and v.concluida_em >= v_inicio and v.concluida_em < v_fim
  ),
  canceladas as (
    select v.id, v.unidade_id, date_trunc('month', v.cancelada_em at time zone 'America/Sao_Paulo')::date as mes, v.total_centavos
    from public.vendas v
    where v.organizacao_id = v_org and v.situacao = 'cancelada' and v.concluida_em is not null
      and v.cancelada_em >= v_inicio and v.cancelada_em < v_fim
  ),
  devolucoes as (
    select d.id, v.unidade_id, date_trunc('month', d.criado_em at time zone 'America/Sao_Paulo')::date as mes, d.valor_centavos
    from public.venda_devolucoes d
    join public.vendas v on v.id = d.venda_id
    where v.organizacao_id = v_org and d.criado_em >= v_inicio and d.criado_em < v_fim
  ),
  vendas_mes as (
    select c.mes, c.unidade_id, count(*) as vendas, sum(c.total_centavos) as vendido, sum(c.desconto) as descontos
    from concluidas c group by 1, 2
  ),
  canceladas_mes as (select x.mes, x.unidade_id, sum(x.total_centavos) as valor from canceladas x group by 1, 2),
  devolucoes_mes as (select d.mes, d.unidade_id, sum(d.valor_centavos) as valor from devolucoes d group by 1, 2),
  -- Custo gravado no item quando ele entrou na venda (como margem_painel).
  custos_vendidos as (
    select c.mes, c.unidade_id,
      coalesce(sum(k.custo_unitario_centavos * i.quantidade), 0) as custo,
      coalesce(sum(i.preco_unitario_centavos * i.quantidade - i.desconto_centavos) filter (where k.item_id is not null), 0) as com_custo,
      coalesce(sum(i.preco_unitario_centavos * i.quantidade - i.desconto_centavos) filter (where k.item_id is null), 0) as sem_custo,
      coalesce(sum(i.quantidade) filter (where k.item_id is null), 0) as itens_sem_custo
    from concluidas c
    join public.venda_itens i on i.venda_id = c.id
    left join public.venda_itens_custos k on k.item_id = i.id
    group by 1, 2
  ),
  custos_cancelados as (
    select x.mes, x.unidade_id, sum(k.custo_unitario_centavos * i.quantidade) as custo
    from canceladas x
    join public.venda_itens i on i.venda_id = x.id
    join public.venda_itens_custos k on k.item_id = i.id
    group by 1, 2
  ),
  custos_devolvidos as (
    select d.mes, d.unidade_id, sum(k.custo_unitario_centavos * di.quantidade) as custo
    from devolucoes d
    join public.venda_devolucao_itens di on di.devolucao_id = d.id
    join public.venda_itens_custos k on k.item_id = di.venda_item_id
    group by 1, 2
  ),
  -- Os meios que se conciliam com o extrato: a mesma lista de privado.meio_liquidavel (que o teste confere).
  taxas_mes as (
    select c.mes, c.unidade_id,
      coalesce(sum(p.valor_centavos - p.valor_liquido_centavos) filter (where p.conciliado_em is not null), 0) as taxas,
      count(*) filter (where p.conciliado_em is not null) as conciliados,
      count(*) filter (where p.conciliado_em is null) as a_conciliar,
      coalesce(sum(p.valor_centavos) filter (where p.conciliado_em is null), 0) as a_conciliar_valor
    from concluidas c
    join public.venda_pagamentos p on p.venda_id = c.id
    where p.situacao = 'confirmado' and p.meio in ('pix_direto', 'pix_picpay', 'cartao_picpay', 'cartao_pagseguro', 'pix_mercado_pago', 'cartao_mercado_pago', 'cartao_indeterminado', 'pix_maquininha_indeterminado')
    group by 1, 2
  ),
  -- FIN-002a: a taxa das financeiras (PayJoy, Aiva) observada no repasse: o valor financiado menos o que a financeira
  -- repassou, nas contas com o repasse registrado, no mês da venda (como a de cartão e Pix). A conta ainda sem repasse é
  -- contada à parte (a taxa dela ainda não se conhece). A venda cancelada sai, como no cartão e no Pix: o pagamento
  -- dela não está mais "confirmado", e o acerto com a financeira fica no estorno.
  financeiras_mes as (
    select c.mes, c.unidade_id,
      coalesce(sum(r.valor_centavos - r.valor_recebido_centavos) filter (where r.situacao = 'recebida'), 0) as taxas_financeiras,
      count(*) filter (where r.situacao = 'recebida') as recebidas,
      count(*) filter (where r.situacao = 'aberta') as a_receber,
      coalesce(sum(r.valor_centavos - r.parcial_centavos) filter (where r.situacao = 'aberta'), 0) as a_receber_valor
    from concluidas c
    join public.contas_a_receber r on r.venda_id = c.id
    join public.venda_pagamentos p on p.id = r.pagamento_id
    where p.situacao = 'confirmado' and r.situacao in ('aberta', 'recebida')
    group by 1, 2
  ),
  -- Contas a pagar pelo mês do vencimento: a paga pelo valor pago, a aberta pelo valor; cancelada não entra.
  contas as (
    select date_trunc('month', c.vencimento)::date as mes, c.unidade_id, c.categoria_id, k.nome as categoria, k.entra_no_resultado as entra,
      c.situacao, case when c.situacao = 'paga' then c.valor_pago_centavos else c.valor_centavos end as valor
    from public.contas_a_pagar c
    join public.contas_pagar_categorias k on k.id = c.categoria_id
    where c.organizacao_id = v_org and c.situacao <> 'cancelada' and c.vencimento >= v_primeiro and c.vencimento < v_depois
  ),
  despesas_mes as (
    select x.mes, x.unidade_id, sum(x.valor) as valor, coalesce(sum(x.valor) filter (where x.situacao = 'aberta'), 0) as em_aberto
    from contas x where x.entra and x.unidade_id is not null group by 1, 2
  ),
  rede_mes as (
    select m.mes,
      coalesce(sum(x.valor), 0) as despesas_rede,
      coalesce(sum(x.valor) filter (where x.situacao = 'aberta'), 0) as rede_em_aberto
    from meses m left join contas x on x.mes = m.mes and x.entra and x.unidade_id is null
    group by m.mes
  ),
  saidas_mes as (
    select date_trunc('month', s.decidida_em at time zone 'America/Sao_Paulo')::date as mes, s.unidade_id,
      count(*) as quantidade, sum(s.valor_centavos) as valor
    from public.caixa_saidas s
    where s.organizacao_id = v_org and s.situacao = 'autorizada' and s.decidida_em >= v_inicio and s.decidida_em < v_fim
    group by 1, 2
  ),
  perdas_mes as (
    select date_trunc('month', p.ocorrido_em at time zone 'America/Sao_Paulo')::date as mes,
      p.unidade_id, sum(p.quantidade::bigint * p.custo_unitario_centavos) as custo
    from public.perdas_avaria p
    where p.organizacao_id=v_org and p.movimento_id is not null and p.ocorrido_em>=v_inicio and p.ocorrido_em<v_fim
    group by 1,2
  ),
  chaves as (
    select mes, unidade_id from vendas_mes
    union select mes, unidade_id from canceladas_mes
    union select mes, unidade_id from devolucoes_mes
    union select mes, unidade_id from despesas_mes
    union select mes, unidade_id from saidas_mes
    union select mes, unidade_id from perdas_mes
  ),
  lojas_mes as (
    select k.mes, k.unidade_id,
      coalesce(v.vendas, 0) as vendas,
      coalesce(v.vendido, 0) + coalesce(v.descontos, 0) as bruto,
      coalesce(v.descontos, 0) as descontos,
      coalesce(v.vendido, 0) as vendido,
      coalesce(d.valor, 0) as devolvido,
      coalesce(x.valor, 0) as cancelado,
      coalesce(v.vendido, 0) - coalesce(d.valor, 0) - coalesce(x.valor, 0) as receita_liquida,
      coalesce(cv.custo, 0) as custo_vendido,
      coalesce(cd.custo, 0) as custo_devolvido,
      coalesce(cc.custo, 0) as custo_cancelado,
      coalesce(cv.custo, 0) - coalesce(cd.custo, 0) - coalesce(cc.custo, 0) as cmv,
      coalesce(cv.com_custo, 0) as vendido_com_custo,
      coalesce(cv.sem_custo, 0) as vendido_sem_custo,
      coalesce(cv.itens_sem_custo, 0) as itens_sem_custo,
      -- As taxas do mês: as de cartão e Pix (na conciliação) e as das financeiras (no repasse).
      coalesce(t.taxas, 0) + coalesce(f.taxas_financeiras, 0) as taxas,
      coalesce(t.taxas, 0) as taxas_cartao_pix,
      coalesce(f.taxas_financeiras, 0) as taxas_financeiras,
      coalesce(f.recebidas, 0) as financeiras_recebidas,
      coalesce(f.a_receber, 0) as financeiras_a_receber,
      coalesce(f.a_receber_valor, 0) as financeiras_a_receber_valor,
      coalesce(t.conciliados, 0) as pagamentos_conciliados,
      coalesce(t.a_conciliar, 0) as a_conciliar,
      coalesce(t.a_conciliar_valor, 0) as a_conciliar_valor,
      coalesce(e.valor, 0) as despesas,
      coalesce(e.em_aberto, 0) as despesas_em_aberto,
      coalesce(s.quantidade, 0) as saidas_quantidade,
      coalesce(s.valor, 0) as saidas_caixa,
      coalesce(pe.custo, 0) as perda_avaria
    from chaves k
    left join vendas_mes v on v.mes = k.mes and v.unidade_id = k.unidade_id
    left join devolucoes_mes d on d.mes = k.mes and d.unidade_id = k.unidade_id
    left join canceladas_mes x on x.mes = k.mes and x.unidade_id = k.unidade_id
    left join custos_vendidos cv on cv.mes = k.mes and cv.unidade_id = k.unidade_id
    left join custos_devolvidos cd on cd.mes = k.mes and cd.unidade_id = k.unidade_id
    left join custos_cancelados cc on cc.mes = k.mes and cc.unidade_id = k.unidade_id
    left join taxas_mes t on t.mes = k.mes and t.unidade_id = k.unidade_id
    left join financeiras_mes f on f.mes = k.mes and f.unidade_id = k.unidade_id
    left join despesas_mes e on e.mes = k.mes and e.unidade_id = k.unidade_id
    left join saidas_mes s on s.mes = k.mes and s.unidade_id = k.unidade_id
    left join perdas_mes pe on pe.mes=k.mes and pe.unidade_id=k.unidade_id
  ),
  -- Divisão das despesas da rede pela receita líquida de cada loja no mês, em centavos, fechando exata.
  pesos_mes as (
    select l.mes, sum(greatest(l.receita_liquida, 0)) as total from lojas_mes l group by l.mes
  ),
  partes as (
    select l.mes, l.unidade_id, greatest(l.receita_liquida, 0) as peso, p.total, r.despesas_rede,
      case when p.total > 0 then div(r.despesas_rede::numeric * greatest(l.receita_liquida, 0), p.total) else 0 end as piso,
      case when p.total > 0 then mod(r.despesas_rede::numeric * greatest(l.receita_liquida, 0), p.total) else 0 end as resto
    from lojas_mes l
    join pesos_mes p on p.mes = l.mes
    join rede_mes r on r.mes = l.mes
  ),
  rateio as (
    select q.mes, q.unidade_id, q.peso,
      (q.piso + case when q.total > 0 and q.posicao <= q.sobra then 1 else 0 end)::bigint as rateio
    from (
      select x.*, row_number() over (partition by x.mes order by x.resto desc, x.unidade_id) as posicao,
        x.despesas_rede - sum(x.piso) over (partition by x.mes) as sobra
      from partes x
    ) q
  ),
  lojas as (
    select l.*, a.peso, a.rateio,
      l.receita_liquida - l.cmv as margem_bruta,
      l.receita_liquida - l.cmv - l.taxas - l.despesas - l.saidas_caixa - l.perda_avaria - a.rateio as resultado
    from lojas_mes l
    join rateio a on a.mes = l.mes and a.unidade_id = l.unidade_id
  ),
  -- O escopo pedido, mês a mês (meses sem fato saem com zeros).
  escopo as (
    select m.mes,
      coalesce(sum(l.vendas), 0) as vendas, coalesce(sum(l.bruto), 0) as bruto, coalesce(sum(l.descontos), 0) as descontos,
      coalesce(sum(l.vendido), 0) as vendido, coalesce(sum(l.devolvido), 0) as devolvido, coalesce(sum(l.cancelado), 0) as cancelado,
      coalesce(sum(l.receita_liquida), 0) as receita_liquida,
      coalesce(sum(l.custo_vendido), 0) as custo_vendido, coalesce(sum(l.custo_devolvido), 0) as custo_devolvido,
      coalesce(sum(l.custo_cancelado), 0) as custo_cancelado, coalesce(sum(l.cmv), 0) as cmv,
      coalesce(sum(l.margem_bruta), 0) as margem_bruta,
      coalesce(sum(l.perda_avaria), 0) as perda_avaria,
      coalesce(sum(l.vendido_com_custo), 0) as vendido_com_custo, coalesce(sum(l.vendido_sem_custo), 0) as vendido_sem_custo,
      coalesce(sum(l.itens_sem_custo), 0) as itens_sem_custo,
      coalesce(sum(l.taxas), 0) as taxas, coalesce(sum(l.taxas_cartao_pix), 0) as taxas_cartao_pix,
      coalesce(sum(l.taxas_financeiras), 0) as taxas_financeiras, coalesce(sum(l.financeiras_recebidas), 0) as financeiras_recebidas,
      coalesce(sum(l.financeiras_a_receber), 0) as financeiras_a_receber,
      coalesce(sum(l.financeiras_a_receber_valor), 0) as financeiras_a_receber_valor,
      coalesce(sum(l.pagamentos_conciliados), 0) as pagamentos_conciliados,
      coalesce(sum(l.a_conciliar), 0) as a_conciliar, coalesce(sum(l.a_conciliar_valor), 0) as a_conciliar_valor,
      coalesce(sum(l.despesas), 0) as despesas, coalesce(sum(l.despesas_em_aberto), 0) as despesas_em_aberto,
      coalesce(sum(l.saidas_quantidade), 0) as saidas_quantidade, coalesce(sum(l.saidas_caixa), 0) as saidas_caixa,
      coalesce(sum(l.rateio), 0) as rateio, coalesce(sum(l.peso), 0) as peso
    from meses m
    left join lojas l on l.mes = m.mes and (p_unidade is null or l.unidade_id = p_unidade)
    group by m.mes
  ),
  final as (
    select e.*,
      case when p_unidade is null then r.despesas_rede else e.rateio end as rede,
      case when p_unidade is null then r.rede_em_aberto else 0 end as rede_em_aberto,
      case when p_unidade is null then r.despesas_rede - e.rateio else 0 end as nao_dividido,
      coalesce(p.total, 0) as peso_da_rede,
      e.margem_bruta - e.taxas - e.despesas - e.saidas_caixa - e.perda_avaria - case when p_unidade is null then r.despesas_rede else e.rateio end as resultado
    from escopo e
    join rede_mes r on r.mes = e.mes
    left join pesos_mes p on p.mes = e.mes
  )
  select jsonb_build_object(
    'mes', v_mes,
    'hoje', v_hoje,
    'em_andamento', v_mes = v_mes_atual,
    'unidade', p_unidade,
    'linhas', (select to_jsonb(f) - 'mes' - 'rateio' from final f where f.mes = v_mes),
    'meses', (select jsonb_agg(jsonb_build_object('mes', f.mes, 'receita_liquida', f.receita_liquida, 'cmv', f.cmv, 'taxas', f.taxas,
                'despesas', f.despesas, 'saidas_caixa', f.saidas_caixa, 'perda_avaria', f.perda_avaria, 'rede', f.rede, 'resultado', f.resultado) order by f.mes)
              from final f),
    'por_categoria', coalesce((
      select jsonb_agg(jsonb_build_object('categoria', x.categoria_id, 'nome', x.categoria, 'valor', x.valor, 'em_aberto', x.em_aberto)
                       order by x.valor desc, x.categoria)
      from (
        select c.categoria_id, c.categoria, sum(c.valor) as valor, coalesce(sum(c.valor) filter (where c.situacao = 'aberta'), 0) as em_aberto
        from contas c
        where c.mes = v_mes and c.entra and (case when p_unidade is null then true else c.unidade_id = p_unidade end)
        group by 1, 2
      ) x), '[]'::jsonb),
    'fora_do_resultado', coalesce((
      select jsonb_agg(jsonb_build_object('categoria', x.categoria_id, 'nome', x.categoria, 'valor', x.valor) order by x.valor desc, x.categoria)
      from (
        select c.categoria_id, c.categoria, sum(c.valor) as valor
        from contas c
        where c.mes = v_mes and not c.entra and (case when p_unidade is null then true else c.unidade_id = p_unidade end)
        group by 1, 2
      ) x), '[]'::jsonb),
    'por_loja', case when p_unidade is null then coalesce((
      select jsonb_agg(jsonb_build_object('unidade', l.unidade_id, 'nome', u.nome, 'receita_liquida', l.receita_liquida, 'cmv', l.cmv,
                         'margem_bruta', l.margem_bruta, 'taxas', l.taxas, 'taxas_cartao_pix', l.taxas_cartao_pix,
                         'taxas_financeiras', l.taxas_financeiras, 'despesas', l.despesas, 'saidas_caixa', l.saidas_caixa,
                         'rede', l.rateio, 'perda_avaria', l.perda_avaria, 'resultado', l.resultado)
                       order by l.resultado desc, u.nome, l.unidade_id)
      from lojas l left join public.unidades u on u.id = l.unidade_id
      where l.mes = v_mes), '[]'::jsonb) else '[]'::jsonb end,
    'lojas', coalesce((
      select jsonb_agg(jsonb_build_object('id', u.id, 'nome', u.nome) order by u.nome, u.id)
      from public.unidades u where u.organizacao_id = v_org and u.status = 'ativa'), '[]'::jsonb)
  ) into resultado;

  return resultado;
end;
$$;

create or replace function public.extrato_conciliar_certas(p_extrato uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s record;
  conciliadas int := 0;
begin
  for s in
    with sugestoes as (select * from public.extrato_sugestoes(p_extrato)),
    por_linha as (select x.linha_id, count(*) as n from sugestoes x group by x.linha_id),
    por_pagamento as (select x.pagamento_id, count(*) as n from sugestoes x group by x.pagamento_id)
    select x.linha_id, x.pagamento_id
    from sugestoes x
    join por_linha pl on pl.linha_id = x.linha_id and pl.n = 1
    join por_pagamento pp on pp.pagamento_id = x.pagamento_id and pp.n = 1
    join public.extrato_linhas l on l.id = x.linha_id
    where x.pela_referencia and x.meio not in ('cartao_indeterminado', 'pix_maquininha_indeterminado')
      and coalesce(l.data_liquidacao, l.data) <= (now() at time zone 'America/Sao_Paulo')::date
  loop
    perform public.extrato_conciliar(s.linha_id, s.pagamento_id);
    conciliadas := conciliadas + 1;
  end loop;
  return jsonb_build_object('conciliadas', conciliadas);
end;
$$;

create or replace function public.pagamentos_do_periodo(p_inicio date, p_fim date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
begin
  if v_unidade is null or not public.tem_permissao('pagamento.conciliar', v_unidade) then
    raise exception 'Sem permissão para conciliar pagamentos nesta loja' using errcode = '42501';
  end if;
  if p_inicio is null or p_fim is null or p_fim < p_inicio or p_fim - p_inicio > 62 then
    raise exception 'Escolha um período de até 62 dias' using errcode = '22023';
  end if;
  return (
    with pags as (
      select p.*, v.numero as venda_numero, v.concluida_em, privado.situacao_do_dinheiro(p) as dinheiro, t.apelido as terminal
      from public.venda_pagamentos p join public.vendas v on v.id = p.venda_id left join public.terminais t on t.id = p.terminal_id
      where v.unidade_id = v_unidade and v.concluida_em >= (p_inicio::timestamp at time zone 'America/Sao_Paulo')
        and v.concluida_em < ((p_fim + 1)::timestamp at time zone 'America/Sao_Paulo'))
    select jsonb_build_object(
      'totais', coalesce((select jsonb_object_agg(x.dinheiro, jsonb_build_object('quantidade', x.n, 'valor', x.valor, 'liquido', x.liquido))
                          from (select dinheiro, count(*) as n, sum(valor_centavos - entrada_centavos) as valor, sum(valor_liquido_centavos) as liquido
                                from pags group by dinheiro) x), '{}'::jsonb),
      'pagamentos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'venda_id', p.venda_id, 'venda_numero', p.venda_numero, 'concluida_em', p.concluida_em,
                                'meio', p.meio, 'valor', p.valor_centavos, 'comprovante', p.comprovante, 'terminal', p.terminal, 'dinheiro', p.dinheiro,
                                'liquidado_em', p.liquidado_em, 'valor_liquido', p.valor_liquido_centavos, 'referencia', p.referencia_conciliacao,
                                'pode_associar_estorno', (p.situacao='estorno_pendente' and exists (select 1 from public.estornos_externos s where s.pagamento_id=p.id and s.venda_id=p.venda_id and s.situacao='pendente' and s.meio=p.meio)),
                                'origem_associada', (select jsonb_build_object('provedor', o.provedor, 'referencia', o.referencia) from privado.pagamento_origem o where o.pagamento_id=p.id))
                              order by p.concluida_em, p.ordem)
                              from pags p where privado.meio_liquidavel(p.meio)), '[]'::jsonb)));
end;
$$;

create or replace function public.pagamento_conciliar(p_pagamento uuid, p_referencia text, p_valor_liquido bigint, p_liquidado_em date)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_p public.venda_pagamentos;
  v_venda public.vendas;
  v_referencia text := regexp_replace(trim(coalesce(p_referencia, '')), '\s+', ' ', 'g');
  origem privado.pagamento_origem;
  provedor_efetivo text;
  familia_efetiva text;
  data_venda date;
begin
  select * into v_p from public.venda_pagamentos p where p.id = p_pagamento for no key update;
  select * into v_venda from public.vendas v where v.id = v_p.venda_id;
  if v_p.id is null or not public.tem_permissao('pagamento.conciliar', v_venda.unidade_id) then
    raise exception 'Pagamento não encontrado para você' using errcode = 'P0002';
  end if;
  if not privado.meio_liquidavel(v_p.meio) or v_p.situacao <> 'confirmado' then
    raise exception 'Só se concilia pagamento de cartão ou Pix confirmado' using errcode = '22023';
  end if;
  if length(v_referencia) not between 3 and 80 then
    raise exception 'Informe a referência do extrato (de 3 a 80 letras): NSU, código ou linha do extrato' using errcode = '22023';
  end if;
  if p_valor_liquido is null or p_valor_liquido < 0 or p_valor_liquido > v_p.valor_centavos then
    raise exception 'Valor líquido entre zero e o valor do pagamento' using errcode = '22023';
  end if;
  if p_liquidado_em is null or p_liquidado_em < (v_venda.concluida_em at time zone 'America/Sao_Paulo')::date
     or p_liquidado_em > (now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'A data em que o dinheiro caiu vai do dia da venda até hoje' using errcode = '22023';
  end if;
  if v_p.conciliado_em is not null then
    if v_p.referencia_conciliacao = v_referencia and v_p.valor_liquido_centavos = p_valor_liquido and v_p.liquidado_em = p_liquidado_em then
      return false;
    end if;
    raise exception 'Pagamento já conciliado: desfaça a conciliação antes de mudar' using errcode = 'OR030';
  end if;
  provedor_efetivo:=privado.provedor_efetivo_manual(v_p.id,v_venda.organizacao_id,v_venda.unidade_id,v_p.meio);
  familia_efetiva:=coalesce(privado.familia_manual(v_p.meio),v_p.meio);
  data_venda:=(v_venda.concluida_em at time zone 'America/Sao_Paulo')::date;
  if v_p.meio in ('cartao_indeterminado','pix_maquininha_indeterminado') then
    select * into origem from privado.pagamento_origem o where o.pagamento_id=v_p.id and o.organizacao_id=v_venda.organizacao_id and o.unidade_id=v_venda.unidade_id;
    if origem.pagamento_id is null then raise exception 'Identifique a origem com evidência antes de conciliar' using errcode='22023'; end if;
    perform privado.travar_evidencia_manual(origem.organizacao_id,origem.unidade_id,origem.provedor,origem.data_origem,origem.familia,origem.referencia);
    if privado.conflito_origem_conhecida(v_p.id,origem.organizacao_id,origem.unidade_id,origem.provedor,origem.data_origem,origem.familia,origem.referencia) then
      raise exception 'Evidência corresponde a pagamento conhecido nesta loja/data/provedor. Confira uma referência distinta.' using errcode='22023';
    end if;
  elsif provedor_efetivo is not null and privado.ref_manual(v_p.comprovante) is not null then
    perform privado.travar_evidencia_manual(v_venda.organizacao_id,v_venda.unidade_id,provedor_efetivo,data_venda,familia_efetiva,v_p.comprovante);
    if exists(select 1 from privado.pagamento_origem o join public.venda_pagamentos p on p.id=o.pagamento_id
      where o.organizacao_id=v_venda.organizacao_id and o.unidade_id=v_venda.unidade_id and o.provedor=provedor_efetivo
        and o.data_origem=data_venda and o.familia=familia_efetiva and privado.ref_manual(o.referencia)=privado.ref_manual(v_p.comprovante)
        and p.conciliado_em is not null) then
      raise exception 'Evidência já liquidada em outro pagamento; confira antes de conciliar' using errcode='22023';
    end if;
  end if;
  -- Referência de liquidação não é NSU global; não bloquear outro provedor/família/dia legítimos.
  perform pg_advisory_xact_lock(hashtextextended(concat_ws('|','liquidacao-manual',v_venda.organizacao_id,v_venda.unidade_id,provedor_efetivo,familia_efetiva,p_liquidado_em,privado.ref_manual(v_referencia)),0));
  if exists(select 1 from public.venda_pagamentos p join public.vendas v on v.id=p.venda_id
    where p.id<>v_p.id and v.organizacao_id=v_venda.organizacao_id and v.unidade_id=v_venda.unidade_id
      and p.conciliado_em is not null and p.liquidado_em=p_liquidado_em and privado.ref_manual(p.referencia_conciliacao)=privado.ref_manual(v_referencia)
      and privado.provedor_efetivo_manual(p.id,v.organizacao_id,v.unidade_id,p.meio)=provedor_efetivo
      and coalesce(privado.familia_manual(p.meio),p.meio)=familia_efetiva
      and (p.meio in ('cartao_indeterminado','pix_maquininha_indeterminado') or v_p.meio in ('cartao_indeterminado','pix_maquininha_indeterminado'))) then
    raise exception 'Referência já conciliada neste provedor/loja/data' using errcode='22023';
  end if;
  perform set_config('ora.motivo', 'Conciliação manual com o extrato: ' || v_referencia, true);
  update public.venda_pagamentos p set liquidado_em = p_liquidado_em, valor_liquido_centavos = p_valor_liquido, referencia_conciliacao = v_referencia,
    conciliado_em = now(), conciliado_por = (select auth.uid())
  where p.id = v_p.id;
  return true;
end;
$$;

create or replace function public.recebiveis_painel(p_unidade uuid default null, p_dias int default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_permitidas uuid[];
  v_lojas uuid[];
begin
  if p_dias is null or p_dias not between 7 and 90 then
    raise exception 'Escolha de 7 a 90 dias para o recebido' using errcode = '22023';
  end if;
  v_permitidas := array(select u from privado.unidades_com_permissao('pagamento.conciliar') u);
  if cardinality(v_permitidas) = 0 or (p_unidade is not null and not (p_unidade = any (v_permitidas))) then
    raise exception 'Sem permissão para ver os recebíveis desta loja' using errcode = '42501';
  end if;
  v_lojas := case when p_unidade is null then v_permitidas else array[p_unidade] end;
  return (
    with pags as (
      -- Cartão e Pix: o que se concilia com o extrato (privado.meio_liquidavel, a mesma regra da conciliação).
      select p.id, p.venda_id, v.numero as venda_numero, v.unidade_id, v.concluida_em,
        case when p.meio in ('cartao_indeterminado','pix_maquininha_indeterminado') then 'indeterminada' else coalesce(privado.meio_provedor(p.meio), 'conta') end as adquirente, p.valor_centavos as valor, p.situacao,
        p.terminal_id, t.apelido as terminal, p.conciliado_em, p.liquidado_em, p.valor_liquido_centavos as liquido,
        v_hoje - (v.concluida_em at time zone 'America/Sao_Paulo')::date as dias
      from public.venda_pagamentos p
      join public.vendas v on v.id = p.venda_id
      left join public.terminais t on t.id = p.terminal_id
      where v.unidade_id = any (v_lojas) and v.concluida_em is not null and privado.meio_liquidavel(p.meio)
    ),
    contas as (
      select c.id, c.venda_id, v.numero as venda_numero, v.unidade_id, v.concluida_em, c.devedor as adquirente,
        c.valor_centavos as valor, c.parcial_centavos as parcial, c.situacao, c.recebido_em, c.valor_recebido_centavos as recebido,
        v.situacao = 'cancelada' as venda_cancelada,
        v_hoje - (v.concluida_em at time zone 'America/Sao_Paulo')::date as dias
      from public.contas_a_receber c
      join public.vendas v on v.id = c.venda_id
      where v.unidade_id = any (v_lojas) and v.concluida_em is not null
    ),
    a_receber as (
      select 'pagamento'::text as tipo, p.id, p.venda_id, p.venda_numero, p.unidade_id, p.concluida_em, p.adquirente, p.valor, p.dias, p.terminal
      from pags p where p.situacao = 'confirmado' and p.conciliado_em is null
      union all
      select 'financeira', c.id, c.venda_id, c.venda_numero, c.unidade_id, c.concluida_em, c.adquirente, c.valor - c.parcial, c.dias, null
      from contas c where c.situacao = 'aberta' and not c.venda_cancelada -- venda cancelada: a financeira não deve (#83)
    ),
    -- O que caiu na conta na janela: pela data em que o dinheiro caiu (a da conciliação ou a do repasse).
    recebidos as (
      select p.unidade_id, p.adquirente, p.valor, p.liquido from pags p
      where p.conciliado_em is not null and p.liquidado_em > v_hoje - p_dias
      union all
      select c.unidade_id, c.adquirente, c.valor - c.parcial, c.recebido - c.parcial from contas c
      where c.situacao = 'recebida' and c.recebido_em > v_hoje - p_dias
      union all
      -- Cada repasse parcial efetivamente registrado cai na sua própria data. Nenhuma tarifa presumida.
      select c.unidade_id, c.adquirente, r.valor_centavos, r.valor_centavos from contas c
      join privado.repasses_das_financeiras r on r.conta_id = c.id
      where r.tarifa_centavos is null and r.desfeito_em is null and r.recebido_em > v_hoje - p_dias
    ),
    ar as (
      select a.unidade_id, a.adquirente, count(*) as quantidade, sum(a.valor) as valor,
        coalesce(sum(a.valor) filter (where a.dias <= 7), 0) as ate_7,
        coalesce(sum(a.valor) filter (where a.dias between 8 and 30), 0) as de_8_a_30,
        coalesce(sum(a.valor) filter (where a.dias > 30), 0) as mais_de_30,
        max(a.dias) as mais_antiga
      from a_receber a group by a.unidade_id, a.adquirente
    ),
    rc as (
      select r.unidade_id, r.adquirente, count(*) as quantidade, sum(r.valor) as bruto, sum(r.liquido) as liquido
      from recebidos r group by r.unidade_id, r.adquirente
    ),
    es as (
      select p.unidade_id, p.adquirente, count(*) as quantidade, sum(p.valor) as valor
      from pags p where p.situacao = 'estorno_pendente' group by p.unidade_id, p.adquirente
    ),
    grupos as (
      select x.unidade_id, x.adquirente from ar x union select y.unidade_id, y.adquirente from rc y union select z.unidade_id, z.adquirente from es z
    )
    select jsonb_build_object(
      'hoje', v_hoje,
      'dias', p_dias,
      'unidade', p_unidade,
      'lojas', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'nome', u.nome) order by u.nome, u.id)
                         from public.unidades u where u.id = any (v_permitidas)), '[]'::jsonb),
      'linhas', coalesce((
        select jsonb_agg(jsonb_build_object(
          'unidade', g.unidade_id, 'adquirente', g.adquirente,
          'a_receber', coalesce(ar.quantidade, 0), 'valor_a_receber', coalesce(ar.valor, 0),
          'ate_7_dias', coalesce(ar.ate_7, 0), 'de_8_a_30_dias', coalesce(ar.de_8_a_30, 0), 'mais_de_30_dias', coalesce(ar.mais_de_30, 0),
          'mais_antiga_dias', ar.mais_antiga,
          'recebidos', coalesce(rc.quantidade, 0), 'recebido_bruto', coalesce(rc.bruto, 0), 'recebido_liquido', coalesce(rc.liquido, 0),
          'estornos_a_confirmar', coalesce(es.quantidade, 0), 'valor_estornos_a_confirmar', coalesce(es.valor, 0)
        ) order by u.nome, u.id, array_position(array['picpay', 'pagbank', 'conta', 'payjoy', 'aiva'], g.adquirente))
        from grupos g
        join public.unidades u on u.id = g.unidade_id
        left join ar on ar.unidade_id = g.unidade_id and ar.adquirente = g.adquirente
        left join rc on rc.unidade_id = g.unidade_id and rc.adquirente = g.adquirente
        left join es on es.unidade_id = g.unidade_id and es.adquirente = g.adquirente), '[]'::jsonb),
      'total_a_receber', (select jsonb_build_object('quantidade', count(*), 'valor', coalesce(sum(a.valor), 0)) from a_receber a),
      'mais_antigos', coalesce((
        select jsonb_agg(jsonb_build_object(
          'tipo', m.tipo, 'id', m.id, 'venda_id', m.venda_id, 'venda_numero', m.venda_numero, 'unidade', m.unidade_id,
          'adquirente', m.adquirente, 'valor', m.valor, 'dias', m.dias, 'terminal', m.terminal
        ) order by m.dias desc, m.concluida_em, m.id)
        from (select * from a_receber a order by a.dias desc, a.concluida_em, a.id limit 20) m), '[]'::jsonb),
      'pendencias', jsonb_build_object(
        'sem_maquininha', (
          select jsonb_build_object('quantidade', count(*), 'valor', coalesce(sum(p.valor), 0)) from pags p
          where p.situacao = 'confirmado' and p.conciliado_em is null and p.adquirente <> 'conta' and p.terminal_id is null),
        'entradas_na_maquininha', (
          select jsonb_build_object('quantidade', count(*), 'valor', coalesce(sum(p.entrada_centavos), 0))
          from public.venda_pagamentos p join public.vendas v on v.id = p.venda_id
          where v.unidade_id = any (v_lojas) and v.concluida_em is not null and p.situacao = 'confirmado'
            and privado.meio_financeira(p.meio) and p.entrada_centavos > 0 and privado.meio_liquidavel(p.meio_entrada)),
        'financeira_de_venda_cancelada', (
          select jsonb_build_object('quantidade', count(*), 'valor', coalesce(sum(coalesce(c.recebido, c.parcial)), 0)) from contas c
          where (c.situacao = 'recebida' or c.parcial > 0) and c.venda_cancelada)
      )
    )
  );
end;
$$;


create or replace function public.extrato_importar(
  p_unidade uuid, p_tipo text, p_fonte text, p_meios text[], p_arquivo text, p_impressao text, p_linhas jsonb, p_mapeamento jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  usuario uuid := (select auth.uid());
  organizacao uuid;
  v_fonte text := regexp_replace(btrim(coalesce(p_fonte, '')), '\s+', ' ', 'g');
  v_arquivo text := left(btrim(coalesce(p_arquivo, '')), 200);
  v_meios text[] := (select array_agg(distinct m order by m) from unnest(p_meios) m);
  existente public.extratos;
  v_extrato public.extratos;
  invalidas int;
begin
  if p_unidade is null then
    select u.organizacao_id into organizacao from public.unidades u where u.id = (select public.unidade_atual());
  else
    select u.organizacao_id into organizacao from public.unidades u where u.id = p_unidade;
  end if;
  if usuario is null or organizacao is null or not (select privado.extrato_e_meu(organizacao, p_unidade)) then
    raise exception 'Sem permissão para conciliar pagamentos aqui' using errcode = '42501';
  end if;
  if p_tipo is null or p_tipo not in ('maquininha', 'banco') or length(v_fonte) not between 2 and 80
     or length(v_arquivo) = 0 or coalesce(p_impressao, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Extrato inválido' using errcode = '22023';
  end if;
  -- Os meios que o extrato cobre: cartão e Pix (os que se conciliam), ao menos um.
  if v_meios is null or exists (select 1 from unnest(v_meios) m where m is null or m in ('cartao_indeterminado','pix_maquininha_indeterminado') or not privado.meio_liquidavel(m)) then
    raise exception 'Escolha os meios de pagamento do extrato: Pix ou cartão' using errcode = '22023';
  end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) not between 1 and 5000 then
    raise exception 'O extrato leva de 1 a 5.000 linhas' using errcode = '22023';
  end if;
  -- O mesmo arquivo (a mesma impressão digital) devolve o mesmo extrato.
  perform pg_advisory_xact_lock(privado.trava_da_chave('extratos', organizacao, p_impressao));
  select * into existente from public.extratos e where e.organizacao_id = organizacao and e.impressao = p_impressao;
  if found then
    if existente.unidade_id is distinct from p_unidade then
      raise exception 'Este arquivo já foi importado em outro lugar (outra loja ou a rede)' using errcode = '22023';
    end if;
    return jsonb_build_object('extrato', existente.id, 'numero', existente.numero, 'linhas', existente.linhas, 'repetido', true);
  end if;
  -- Cada linha: número, data, valor com sinal (diferente de zero) e os opcionais no formato.
  select count(*) into invalidas
  from jsonb_array_elements(p_linhas) l
  where jsonb_typeof(l) <> 'object'
     or coalesce(l ->> 'numero', '') !~ '^[1-9][0-9]{0,5}$'
     or coalesce(l ->> 'data', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     or coalesce(l ->> 'valor', '') !~ '^-?[1-9][0-9]{0,11}$'
     or (l ? 'taxa' and l ->> 'taxa' is not null and l ->> 'taxa' !~ '^[0-9]{1,12}$')
     or (l ? 'liquido' and l ->> 'liquido' is not null and l ->> 'liquido' !~ '^-?[0-9]{1,12}$')
     or (l ? 'data_liquidacao' and l ->> 'data_liquidacao' is not null and l ->> 'data_liquidacao' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
     or length(coalesce(l ->> 'referencia', '')) > 80 or length(coalesce(l ->> 'terminal', '')) > 40
     or length(coalesce(l ->> 'descricao', '')) > 200;
  if invalidas > 0 then
    raise exception 'Linha do extrato fora do formato' using errcode = '22023';
  end if;
  if (select count(distinct (l ->> 'numero')::int) from jsonb_array_elements(p_linhas) l) <> jsonb_array_length(p_linhas) then
    raise exception 'Linha repetida no extrato' using errcode = '22023';
  end if;
  perform set_config('ora.motivo', 'Extrato importado: ' || v_fonte, true);
  insert into public.extratos (organizacao_id, unidade_id, tipo, fonte, meios, arquivo, impressao, periodo_inicio, periodo_fim, linhas,
    mapeamento, importado_por)
  select organizacao, p_unidade, p_tipo, v_fonte, v_meios, v_arquivo, p_impressao, min((l ->> 'data')::date), max((l ->> 'data')::date),
    jsonb_array_length(p_linhas), case when jsonb_typeof(p_mapeamento) = 'object' then p_mapeamento else '{}'::jsonb end, usuario
  from jsonb_array_elements(p_linhas) l
  returning * into v_extrato;
  insert into public.extrato_linhas (extrato_id, organizacao_id, numero, data, valor_centavos, taxa_centavos, liquido_centavos,
    data_liquidacao, referencia, terminal, descricao)
  select v_extrato.id, organizacao, (l ->> 'numero')::int, (l ->> 'data')::date, (l ->> 'valor')::bigint,
    nullif(l ->> 'taxa', '')::bigint, nullif(l ->> 'liquido', '')::bigint, nullif(l ->> 'data_liquidacao', '')::date,
    nullif(btrim(regexp_replace(coalesce(l ->> 'referencia', ''), '\s+', ' ', 'g')), ''),
    nullif(btrim(regexp_replace(coalesce(l ->> 'terminal', ''), '\s+', ' ', 'g')), ''),
    nullif(btrim(regexp_replace(coalesce(l ->> 'descricao', ''), '\s+', ' ', 'g')), '')
  from jsonb_array_elements(p_linhas) l;
  return jsonb_build_object('extrato', v_extrato.id, 'numero', v_extrato.numero, 'linhas', v_extrato.linhas, 'repetido', false);
exception when invalid_datetime_format or datetime_field_overflow then
  raise exception 'Data fora do calendário no extrato' using errcode = '22023';
end;
$$;

create or replace function public.extrato_sugestoes(p_extrato uuid)
returns table (linha_id uuid, pagamento_id uuid, venda_numero bigint, meio text, valor_centavos bigint, concluida_em timestamptz,
  loja text, terminal text, pela_referencia boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  e public.extratos;
begin
  select * into e from public.extratos x where x.id = p_extrato;
  if not found or not (select privado.extrato_e_meu(e.organizacao_id, e.unidade_id)) then
    raise exception 'Extrato não encontrado para você' using errcode = '42501';
  end if;
  return query
  select l.id, p.id, v.numero, p.meio, p.valor_centavos, v.concluida_em, u.nome, t.identificador,
    (l.referencia is not null and p.comprovante is not null and l.referencia = btrim(p.comprovante))
  from public.extrato_linhas l
  join public.venda_pagamentos p on p.valor_centavos = l.valor_centavos
  join public.vendas v on v.id = p.venda_id
  join public.unidades u on u.id = v.unidade_id
  left join public.terminais t on t.id = p.terminal_id
  where l.extrato_id = e.id and l.situacao = 'pendente' and l.valor_centavos > 0
    and v.organizacao_id = e.organizacao_id and (e.unidade_id is null or v.unidade_id = e.unidade_id)
    and v.unidade_id in (select privado.unidades_com_permissao('pagamento.conciliar'))
    and privado.meio_do_extrato_manual(p.id,v.organizacao_id,v.unidade_id,p.meio,e.meios) and p.situacao = 'confirmado' and p.conciliado_em is null
    and v.situacao = 'concluida'
    and (v.concluida_em at time zone 'America/Sao_Paulo')::date between l.data - 1 and l.data + 1
    and (l.terminal is null or t.identificador is null or t.identificador = l.terminal)
    and not exists (select 1 from public.extrato_linhas o where o.pagamento_id = p.id and o.situacao = 'conciliada')
  order by l.numero, (l.referencia is not null and p.comprovante is not null and l.referencia = btrim(p.comprovante)) desc, v.concluida_em;
end;
$$;

create or replace function public.extrato_conciliar(p_linha uuid, p_pagamento uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  l public.extrato_linhas;
  e public.extratos;
  v_venda public.vendas;
  v_pagamento public.venda_pagamentos;
  v_data date;
  v_liquido bigint;
begin
  select * into l from public.extrato_linhas x where x.id = p_linha for update;
  select * into e from public.extratos x where x.id = l.extrato_id;
  if l.id is null or not (select privado.extrato_e_meu(e.organizacao_id, e.unidade_id)) then
    raise exception 'Linha do extrato não encontrada para você' using errcode = '42501';
  end if;
  select * into v_pagamento from public.venda_pagamentos p where p.id = p_pagamento;
  select * into v_venda from public.vendas v where v.id = v_pagamento.venda_id;
  if v_pagamento.id is null or v_venda.organizacao_id <> e.organizacao_id or (e.unidade_id is not null and v_venda.unidade_id <> e.unidade_id)
     or not (select public.tem_permissao('pagamento.conciliar', v_venda.unidade_id)) then
    raise exception 'Pagamento não encontrado para você' using errcode = '42501';
  end if;
  if l.situacao = 'conciliada' and l.pagamento_id = p_pagamento then
    return jsonb_build_object('conciliada', true, 'repetida', true);
  end if;
  -- AUD-c: a linha que é o recebimento de um repasse não concilia uma venda (a mesma trava de casar o repasse).
  if l.situacao = 'repasse' or exists (select 1 from public.marketplace_repasses r where r.linha_id = l.id) then
    raise exception 'Esta linha é o recebimento de um repasse de marketplace: desfaça o repasse antes' using errcode = 'OR046';
  end if;
  -- FIN-006a: a linha que é o depósito de uma maquininha também já tem o uso dela.
  if l.situacao = 'deposito' then
    raise exception 'Esta linha é o depósito de uma maquininha: desfaça o depósito antes' using errcode = 'OR046';
  end if;
  if l.situacao <> 'pendente' then
    raise exception 'Esta linha do extrato já foi decidida: desfaça antes' using errcode = '22023';
  end if;
  if not (privado.meio_do_extrato_manual(v_pagamento.id,v_venda.organizacao_id,v_venda.unidade_id,v_pagamento.meio,e.meios)) then
    raise exception 'Este pagamento não é de um meio deste extrato' using errcode = '22023';
  end if;
  if l.valor_centavos <> v_pagamento.valor_centavos then
    raise exception 'O valor da linha não é o do pagamento' using errcode = '22023';
  end if;
  if exists (select 1 from public.extrato_linhas o where o.pagamento_id = p_pagamento and o.situacao = 'conciliada' and o.id <> l.id) then
    raise exception 'Este pagamento já está conciliado com outra linha de extrato' using errcode = '22023';
  end if;
  -- A data em que o dinheiro caiu: a do repasse (ou a da linha), nunca antes do dia da venda.
  v_data := greatest(coalesce(l.data_liquidacao, l.data), (v_venda.concluida_em at time zone 'America/Sao_Paulo')::date);
  if v_data > (now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'O dinheiro desta linha ainda não caiu: concilie no dia do repasse' using errcode = '22023';
  end if;
  v_liquido := coalesce(l.liquido_centavos, l.valor_centavos - coalesce(l.taxa_centavos, 0));
  -- A conciliação de sempre (L7a), com a referência (a da linha, ou o número do extrato e da linha), o líquido e a data.
  perform public.pagamento_conciliar(p_pagamento,
    case when length(l.referencia) >= 3 then l.referencia else format('Extrato %s, linha %s', e.numero, l.numero) end, v_liquido, v_data);
  update public.extrato_linhas x set situacao = 'conciliada', pagamento_id = p_pagamento, decidida_por = (select auth.uid()), decidida_em = now()
  where x.id = l.id;
  return jsonb_build_object('conciliada', true, 'repetida', false);
end;
$$;

create or replace function public.extrato_sugestoes_de_estorno(p_extrato uuid)
returns table (linha_id uuid, estorno_id uuid, estorno_numero bigint, venda_id uuid, venda_numero bigint, meio text, valor_centavos bigint,
  situacao text, solicitado_em timestamptz, confirmado_em timestamptz, comprovante text, loja text, de_devolucao boolean,
  pela_referencia boolean, pode_confirmar boolean, na_loja_do_turno boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  e public.extratos;
  v_atual uuid := (select public.unidade_atual());
begin
  select * into e from public.extratos x where x.id = p_extrato;
  if not found or not (select privado.extrato_e_meu(e.organizacao_id, e.unidade_id)) then
    raise exception 'Extrato não encontrado para você' using errcode = '42501';
  end if;
  return query
  select l.id, s.id, s.numero, v.id, v.numero, s.meio, s.valor_centavos, s.situacao, s.solicitado_em, s.confirmado_em, s.comprovante, u.nome,
    s.devolucao_id is not null,
    (l.referencia is not null and s.comprovante is not null and l.referencia = btrim(s.comprovante)),
    -- Confirmar o estorno pendente é da gerência da loja da venda (venda.cancelar), na loja do turno.
    (select public.tem_permissao('venda.cancelar', s.unidade_id)),
    s.unidade_id is not distinct from v_atual
  from public.extrato_linhas l
  join public.estornos_externos s on s.valor_centavos = -l.valor_centavos
  join public.vendas v on v.id = s.venda_id
  join public.unidades u on u.id = s.unidade_id
  where l.extrato_id = e.id and l.situacao = 'pendente' and l.valor_centavos < 0
    and s.organizacao_id = e.organizacao_id and (e.unidade_id is null or s.unidade_id = e.unidade_id)
    and s.unidade_id in (select privado.unidades_com_permissao('pagamento.conciliar'))
    and privado.meio_do_extrato_manual(s.pagamento_id,s.organizacao_id,s.unidade_id,s.meio,e.meios)
    and l.data <= (now() at time zone 'America/Sao_Paulo')::date
    and l.data >= (v.concluida_em at time zone 'America/Sao_Paulo')::date
    and l.data between (s.solicitado_em at time zone 'America/Sao_Paulo')::date - 60 and (s.solicitado_em at time zone 'America/Sao_Paulo')::date + 60
    and not exists (select 1 from public.extrato_linhas o where o.estorno_id = s.id)
  order by l.numero, (l.referencia is not null and s.comprovante is not null and l.referencia = btrim(s.comprovante)) desc,
    abs(l.data - (s.solicitado_em at time zone 'America/Sao_Paulo')::date), s.numero;
end;
$$;

create or replace function public.extrato_casar_estorno(p_linha uuid, p_estorno uuid, p_chargeback boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  l public.extrato_linhas;
  e public.extratos;
  s public.estornos_externos;
  v public.vendas;
  v_chargeback boolean := coalesce(p_chargeback, false);
  v_confirmou boolean := false;
  v_codigo text;
begin
  -- A trava da linha vem primeiro (a ordem dos extratos).
  select * into l from public.extrato_linhas x where x.id = p_linha for update;
  select * into e from public.extratos x where x.id = l.extrato_id;
  if l.id is null or not (select privado.extrato_e_meu(e.organizacao_id, e.unidade_id)) then
    raise exception 'Linha do extrato não encontrada para você' using errcode = '42501';
  end if;
  select * into s from public.estornos_externos x where x.id = p_estorno;
  if s.id is null or s.organizacao_id <> e.organizacao_id or (e.unidade_id is not null and s.unidade_id <> e.unidade_id)
     or not (select public.tem_permissao('pagamento.conciliar', s.unidade_id)) then
    raise exception 'Estorno não encontrado para você' using errcode = '42501';
  end if;
  select * into v from public.vendas x where x.id = s.venda_id;
  -- O mesmo pedido de novo devolve o que já estava gravado.
  if l.situacao = 'estorno' and l.estorno_id = s.id then
    return jsonb_build_object('ligada', true, 'repetida', true, 'confirmou', l.confirmou_o_estorno, 'chargeback', l.chargeback, 'estorno', s.numero, 'venda', v.numero);
  end if;
  if l.situacao <> 'pendente' then
    raise exception 'Esta linha do extrato já foi decidida: desfaça antes' using errcode = '22023';
  end if;
  if l.valor_centavos >= 0 then
    raise exception 'Só um débito do extrato é o estorno de uma venda' using errcode = '22023';
  end if;
  -- Linha → venda → estorno → pagamento → evidência, na mesma ordem da confirmação/associação.
  -- A associação (inclusive replay) trava o pagamento antes da evidência; não inverta essa ordem.
  select * into v from public.vendas x where x.id=s.venda_id for update;
  select * into s from public.estornos_externos x where x.id=p_estorno for update;
  select * into e from public.extratos x where x.id=l.extrato_id;
  if s.id is null or v.id is null or s.venda_id is distinct from v.id or s.organizacao_id<>e.organizacao_id
     or (e.unidade_id is not null and s.unidade_id<>e.unidade_id)
     or not (select privado.extrato_e_meu(e.organizacao_id,e.unidade_id))
     or not (select public.tem_permissao('pagamento.conciliar',s.unidade_id)) then
    raise exception 'Estorno não encontrado para você' using errcode='42501';
  end if;
  if s.pagamento_id is not null then
    perform 1 from public.venda_pagamentos p where p.id=s.pagamento_id and p.venda_id=v.id and p.organizacao_id=s.organizacao_id for no key update;
    if not found then raise exception 'Pagamento do estorno não encontrado' using errcode='22023'; end if;
  end if;
  if s.meio in ('cartao_indeterminado','pix_maquininha_indeterminado') then
    perform privado.travar_evidencia_manual(o.organizacao_id,o.unidade_id,o.provedor,o.data_origem,o.familia,o.referencia)
      from privado.pagamento_origem o where o.pagamento_id=s.pagamento_id and o.organizacao_id=s.organizacao_id and o.unidade_id=s.unidade_id;
  end if;
  if not (privado.meio_do_extrato_manual(s.pagamento_id,s.organizacao_id,s.unidade_id,s.meio,e.meios)) then
    raise exception 'O meio do estorno não é deste extrato' using errcode = '22023';
  end if;
  if s.valor_centavos <> -l.valor_centavos then
    raise exception 'O débito não tem o valor do estorno' using errcode = '22023';
  end if;
  if l.data > (now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'O débito desta linha ainda não aconteceu: ligue no dia dele' using errcode = '22023';
  end if;
  if l.data < (v.concluida_em at time zone 'America/Sao_Paulo')::date then
    raise exception 'O débito é de antes da venda: não é o estorno dela' using errcode = '22023';
  end if;
  if exists (select 1 from public.extrato_linhas o where o.estorno_id = s.id and o.id <> l.id) then
    raise exception 'Este estorno já tem o débito dele em outra linha de extrato' using errcode = '22023';
  end if;
  if s.situacao = 'pendente' then
    -- Confirmar continua sendo da gerência da loja da venda, na loja do turno: a função de sempre confere de novo.
    if not (select public.tem_permissao('venda.cancelar', s.unidade_id)) then
      raise exception 'Confirmar o estorno é da gerência da loja da venda' using errcode = '42501';
    end if;
    if s.unidade_id is distinct from (select public.unidade_atual()) then
      raise exception 'Para confirmar o estorno, entre na loja da venda' using errcode = '22023';
    end if;
    v_codigo := case when length(l.referencia) between 4 and 60 then l.referencia else format('EXTRATO-%s-L%s', e.numero, l.numero) end;
    -- A marca de chargeback fica só na linha (onde pode ser corrigida); a observação do estorno, que é fixa, não a repete.
    perform public.confirmar_estorno_externo(s.id, v_codigo,
      left(format('Confirmado pelo débito do extrato nº %s (%s), linha %s, de %s', e.numero, e.fonte, l.numero, to_char(l.data, 'DD/MM/YYYY')), 500));
    v_confirmou := true;
  end if;
  perform set_config('ora.motivo', format('Débito do extrato ligado ao estorno nº %s da venda nº %s%s%s', s.numero, v.numero,
    case when v_confirmou then ' (o débito confirmou o estorno)' else ' (o estorno já estava confirmado)' end,
    case when v_chargeback then '; chargeback' else '' end), true);
  update public.extrato_linhas x
  set situacao = 'estorno', estorno_id = s.id, confirmou_o_estorno = v_confirmou, chargeback = v_chargeback,
      decidida_por = (select auth.uid()), decidida_em = now()
  where x.id = l.id;
  return jsonb_build_object('ligada', true, 'repetida', false, 'confirmou', v_confirmou, 'chargeback', v_chargeback, 'estorno', s.numero, 'venda', v.numero);
end;
$$;
