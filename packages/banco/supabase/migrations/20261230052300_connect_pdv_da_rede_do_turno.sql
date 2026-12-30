-- PDV externo é único por rede; preservar permissão, assinatura, estoque e idempotência.
create function privado.connect_ligar_pdv_no_turno(p_unidade_esperada uuid, p_legado boolean, p_pdv int, p_unidade uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_turno uuid;
  v_pdv public.connect_pdvs;
  v_unidade public.unidades;
  v_outro int;
begin
  -- O PDV externo só é único dentro da organização. Trava o turno identificado pela sessão
  -- e a unidade ativa; o parâmetro de loja destino nunca escolhe a rede.
  select u.organizacao_id,u.id into v_org,v_turno
  from public.contexto_sessao cs join public.unidades u on u.id=cs.unidade_atual_id
  where cs.sessao_id=(select privado.sessao_atual()) and cs.usuario_id=(select auth.uid())
    and u.id=(select public.unidade_atual()) and u.status='ativa'
  for share of cs,u;
  if v_org is null then
    raise exception 'Escolha a loja ativa do turno' using errcode='42501';
  end if;
  if not p_legado and p_unidade_esperada is distinct from v_turno then
    raise exception 'A loja do turno mudou; confira o destino' using errcode='42501';
  end if;
  -- Uma tela antiga não confirmou a rede do destino. Só admite número inequívoco entre PDVs visíveis.
  if p_legado and (select count(*) from public.connect_pdvs p where p.pdv_id=p_pdv and
    (p.organizacao_id in (select privado.organizacoes_com_permissao('connect.gerir'))
      or p.organizacao_id in (select privado.organizacoes_com_permissao('integracoes.gerir'))
      or p.unidade_id in (select privado.unidades_com_permissao('connect.operar')))) > 1 then
    raise exception 'PDV ambíguo entre redes; reabra a tela' using errcode='42501';
  end if;
  select p.* into v_pdv from public.connect_pdvs p
  where p.pdv_id = p_pdv and p.organizacao_id = v_org
    and (p.organizacao_id in (select privado.organizacoes_com_permissao('connect.gerir'))
         or p.organizacao_id in (select privado.organizacoes_com_permissao('integracoes.gerir')))
  for update;
  if not found then
    raise exception 'Sem permissão para ligar este PDV da Nogle, ou PDV desconhecido' using errcode = '42501';
  end if;
  if p_unidade is not null then
    select u.* into v_unidade from public.unidades u where u.id = p_unidade and u.organizacao_id = v_org and u.status='ativa' for share;
    if not found or v_unidade.tipo <> 'loja_fisica' then
      raise exception 'Só uma loja física da rede se liga a um PDV da Nogle' using errcode = '22023';
    end if;
    if not v_pdv.ativo and v_pdv.unidade_id is distinct from p_unidade then
      raise exception 'PDV inativo não recebe nova ligação' using errcode='22023';
    end if;
    select p.pdv_id into v_outro from public.connect_pdvs p
    where p.organizacao_id = v_pdv.organizacao_id and p.unidade_id = p_unidade and p.pdv_id <> p_pdv;
    if found then
      raise exception 'Essa loja já está ligada ao PDV % da Nogle: desligue aquele antes', v_outro using errcode = 'OR051';
    end if;
  end if;
  if v_pdv.unidade_id is not distinct from p_unidade then
    return jsonb_build_object('pdv', p_pdv, 'unidade', p_unidade, 'mudou', false);
  end if;
  perform set_config('ora.motivo', case when p_unidade is null
    then format('PDV %s da Nogle (%s) desligado da loja', p_pdv, v_pdv.nome)
    else format('PDV %s da Nogle (%s) ligado à loja %s', p_pdv, v_pdv.nome, v_unidade.nome) end, true);
  update public.connect_pdvs p set unidade_id = p_unidade where p.id = v_pdv.id;
  return jsonb_build_object('pdv', p_pdv, 'unidade', p_unidade, 'mudou', true);
end;
$$;

create function privado.connect_transferir_chips_no_turno(p_unidade_esperada uuid, p_legado boolean, p_tipo text, p_pdv int, p_chave text, p_iccid text,
  p_iccid_final text, p_quantidade int, p_motivo text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_pdv public.connect_pdvs;
  v_org uuid;
  v_turno uuid;
  v_iccid text := nullif(regexp_replace(coalesce(p_iccid, ''), '[^0-9]', '', 'g'), '');
  v_final text := nullif(regexp_replace(coalesce(p_iccid_final, ''), '[^0-9]', '', 'g'), '');
  v_motivo text := nullif(trim(coalesce(p_motivo, '')), '');
  v_qtd int;
  v_livres int;
  v_conteudo text;
  v_existente public.connect_transferencias_chips;
  v_id uuid;
  v_numero bigint;
begin
  -- O PDV externo só é único dentro da organização. Trava o turno identificado pela sessão
  -- e a unidade ativa; o parâmetro de loja destino nunca escolhe a rede.
  select u.organizacao_id,u.id into v_org,v_turno
  from public.contexto_sessao cs join public.unidades u on u.id=cs.unidade_atual_id
  where cs.sessao_id=(select privado.sessao_atual()) and cs.usuario_id=(select auth.uid())
    and u.id=(select public.unidade_atual()) and u.status='ativa'
  for share of cs,u;
  if v_org is null then
    raise exception 'Escolha a loja ativa do turno' using errcode='42501';
  end if;
  if not p_legado and p_unidade_esperada is distinct from v_turno then
    raise exception 'A loja do turno mudou; confira o destino' using errcode='42501';
  end if;
  -- Uma tela antiga não confirmou a rede do destino. Só admite número inequívoco entre PDVs visíveis.
  if p_legado and (select count(*) from public.connect_pdvs p where p.pdv_id=p_pdv and
    (p.organizacao_id in (select privado.organizacoes_com_permissao('connect.gerir'))
      or p.organizacao_id in (select privado.organizacoes_com_permissao('integracoes.gerir'))
      or p.unidade_id in (select privado.unidades_com_permissao('connect.operar')))) > 1 then
    raise exception 'PDV ambíguo entre redes; reabra a tela' using errcode='42501';
  end if;
  select p.* into v_pdv from public.connect_pdvs p
  where p.pdv_id = p_pdv and p.organizacao_id = v_org
    and p.organizacao_id in (select privado.organizacoes_com_permissao('connect.gerir'))
  for share;
  if not found then
    raise exception 'Só o dono pede transferência de chips, para um PDV da rede' using errcode = '42501';
  end if;
  if p_tipo is null or p_tipo not in ('esim', 'unidade', 'lote') then
    raise exception 'Tipo de transferência desconhecido: esim, unidade ou lote' using errcode = '22023';
  end if;
  if p_chave is null or length(trim(p_chave)) not between 1 and 120 then
    raise exception 'Chave do pedido inválida' using errcode = '22023';
  end if;
  if v_motivo is not null and length(v_motivo) > 200 then
    raise exception 'O motivo vai até 200 caracteres' using errcode = '22023';
  end if;

  -- O clique repetido (a mesma chave) devolve o pedido que já existe, antes das conferências do estoque.
  v_conteudo := md5(concat_ws('|', p_tipo, p_pdv, v_iccid, v_final, case when p_tipo = 'esim' then p_quantidade end, v_motivo));
  perform pg_advisory_xact_lock(privado.trava_da_chave('connect_transferencias', v_org, p_chave));
  select t.* into v_existente from public.connect_transferencias_chips t where t.organizacao_id = v_org and t.chave = p_chave;
  if found then
    if v_existente.conteudo <> v_conteudo then
      raise exception 'Chave de idempotência já usada em outro pedido' using errcode = 'OR004';
    end if;
    return jsonb_build_object('id', v_existente.id, 'numero', v_existente.numero, 'situacao', v_existente.situacao,
      'quantidade', v_existente.quantidade, 'repetido', true);
  end if;

  if not v_pdv.ativo then
    raise exception 'Este PDV não está mais na lista da Nogle' using errcode = '22023';
  end if;
  -- Um pedido por vez na rede: dois pedidos ao mesmo tempo não contam o mesmo estoque livre.
  perform pg_advisory_xact_lock(privado.trava_da_chave('connect_transferencias', v_org, 'estoque livre'));
  if p_tipo = 'esim' then
    if p_quantidade is null or p_quantidade not between 1 and 500 or v_iccid is not null or v_final is not null then
      raise exception 'Para eSIM, só a quantidade (de 1 a 500)' using errcode = '22023';
    end if;
    v_qtd := p_quantidade;
    select count(*) into v_livres from public.connect_chips_nogle c
    where c.organizacao_id = v_org and c.pdv_id is null and c.tipo = 'esim';
    v_livres := v_livres - coalesce((select sum(t.quantidade) from public.connect_transferencias_chips t
      where t.organizacao_id = v_org and t.tipo = 'esim' and t.situacao in ('registrada', 'enviando')), 0);
    if v_qtd > v_livres then
      raise exception 'O estoque geral da Ora tem % eSIM livres na última leitura (fora os já pedidos)', greatest(v_livres, 0)
        using errcode = 'OR052';
    end if;
  else
    if v_iccid is null or v_iccid !~ '^89[0-9]{17,18}$' then
      raise exception 'Informe o ICCID completo (19 ou 20 dígitos, começando com 89)' using errcode = '22023';
    end if;
    if p_tipo = 'unidade' then
      if v_final is not null then
        raise exception 'Para um chip, só o ICCID' using errcode = '22023';
      end if;
      if not exists (select 1 from public.connect_chips_nogle c
                     where c.organizacao_id = v_org and c.iccid = v_iccid and c.pdv_id is null and c.tipo = 'fisico') then
        raise exception 'Este chip não está livre no estoque geral da Ora na última leitura (já está num PDV, é eSIM ou não existe)'
          using errcode = 'OR052';
      end if;
      v_qtd := 1;
    else
      if v_final is null or v_final !~ '^89[0-9]{17,18}$' or length(v_final) <> length(v_iccid) or v_iccid > v_final then
        raise exception 'Para um lote, o primeiro e o último ICCID, do mesmo tamanho e em ordem' using errcode = '22023';
      end if;
      select count(*) into v_qtd from public.connect_chips_nogle c
      where c.organizacao_id = v_org and c.pdv_id is null and c.tipo = 'fisico' and length(c.iccid) = length(v_iccid)
        and left(c.iccid, -1) between left(v_iccid, -1) and left(v_final, -1);
      if v_qtd = 0 then
        raise exception 'Nenhum chip físico livre nesse intervalo na última leitura' using errcode = 'OR052';
      end if;
      if v_qtd > 500 then
        raise exception 'Um lote vai até 500 chips (há % no intervalo)', v_qtd using errcode = '22023';
      end if;
    end if;
    if exists (select 1 from public.connect_transferencias_chips t
               where t.organizacao_id = v_org and t.situacao in ('registrada', 'enviando') and t.tipo in ('unidade', 'lote')
                 and length(t.iccid) = length(v_iccid)
                 and left(t.iccid, -1) <= left(coalesce(v_final, v_iccid), -1)
                 and left(coalesce(t.iccid_final, t.iccid), -1) >= left(v_iccid, -1)) then
      raise exception 'Algum desses chips já está num pedido em andamento' using errcode = 'OR053';
    end if;
  end if;

  perform set_config('ora.motivo', format('Pedido de transferência de %s chip(s) (%s) para o PDV %s da Nogle (%s)%s', v_qtd, p_tipo,
    p_pdv, v_pdv.nome, case when v_motivo is not null then ': ' || v_motivo else '' end), true);
  insert into public.connect_transferencias_chips (organizacao_id, chave, conteudo, tipo, pdv_id, iccid, iccid_final, quantidade,
    motivo, pedida_por)
  values (v_org, p_chave, v_conteudo, p_tipo, p_pdv, v_iccid, v_final, v_qtd, v_motivo, (select auth.uid()))
  returning id, numero into v_id, v_numero;
  return jsonb_build_object('id', v_id, 'numero', v_numero, 'situacao', 'registrada', 'quantidade', v_qtd, 'repetido', false);
end;
$$;

revoke all on function privado.connect_ligar_pdv_no_turno(uuid,boolean,int,uuid),
  privado.connect_transferir_chips_no_turno(uuid,boolean,text,int,text,text,text,int,text)
from public,anon,authenticated,service_role;

-- Compatibilidade durante a publicação: a função antiga nunca escolhe um PDV arbitrário.
create or replace function public.connect_ligar_pdv(p_pdv int, p_unidade uuid default null)
returns jsonb language sql volatile security definer set search_path='' as $$
  select privado.connect_ligar_pdv_no_turno(null,true,p_pdv,p_unidade);
$$;

create or replace function public.connect_transferir_chips(p_tipo text, p_pdv int, p_chave text, p_iccid text default null,
  p_iccid_final text default null, p_quantidade int default null, p_motivo text default null)
returns jsonb language sql volatile security definer set search_path='' as $$
  select privado.connect_transferir_chips_no_turno(null,true,p_tipo,p_pdv,p_chave,p_iccid,p_iccid_final,p_quantidade,p_motivo);
$$;

-- A tela nova confirma a unidade esperada dentro da mesma transação e trava do turno.
create function public.connect_ligar_pdv_no_turno(p_unidade_esperada uuid,p_pdv int,p_unidade uuid default null)
returns jsonb language sql volatile security definer set search_path='' as $$
  select privado.connect_ligar_pdv_no_turno(p_unidade_esperada,false,p_pdv,p_unidade);
$$;

create function public.connect_transferir_chips_no_turno(p_unidade_esperada uuid,p_tipo text,p_pdv int,p_chave text,p_iccid text default null,
  p_iccid_final text default null,p_quantidade int default null,p_motivo text default null)
returns jsonb language sql volatile security definer set search_path='' as $$
  select privado.connect_transferir_chips_no_turno(p_unidade_esperada,false,p_tipo,p_pdv,p_chave,p_iccid,p_iccid_final,p_quantidade,p_motivo);
$$;
revoke all on function public.connect_ligar_pdv_no_turno(uuid,int,uuid),
  public.connect_transferir_chips_no_turno(uuid,text,int,text,text,text,int,text) from public,anon,authenticated;
grant execute on function public.connect_ligar_pdv_no_turno(uuid,int,uuid),
  public.connect_transferir_chips_no_turno(uuid,text,int,text,text,text,int,text) to authenticated;

-- Confirma o turno das ações sem mudar assinatura ou conteúdo da fila.
create or replace function public.connect_pedir_acao(p_tipo text, p_chave text, p_motivo text, p_parametros jsonb default '{}'::jsonb,
  p_dados jsonb default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_usuario uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_org uuid;
  v_legado boolean := true;
  v_par jsonb := coalesce(p_parametros, '{}'::jsonb);
  v_dados jsonb;
  v_motivo text := nullif(trim(coalesce(p_motivo, '')), '');
  v_linha text;
  v_doadora text;
  v_plano text;
  v_qtd int;
  v_pdv int;
  v_alvo text;
  v_metodo text;
  v_senha text;
  v_usuario_pdv jsonb;
  v_conteudo text;
  v_existente public.connect_acoes;
  v_id uuid;
  v_numero bigint;
begin
  if v_usuario is null or v_unidade is null or not coalesce((select public.tem_permissao('connect.gerir', v_unidade)), false) then
    raise exception 'As ações na Nogle são do dono e dos gerentes, na loja do turno' using errcode = '42501';
  end if;
  select u.organizacao_id into v_org
  from public.contexto_sessao cs join public.unidades u on u.id=cs.unidade_atual_id
  where cs.sessao_id=(select privado.sessao_atual()) and cs.usuario_id=v_usuario
    and u.id=v_unidade and u.id=(select public.unidade_atual()) and u.status='ativa'
  for share of cs,u;
  if v_org is null then raise exception 'Escolha a loja ativa do turno' using errcode='42501'; end if;
  -- Metadado interno opcional da tela nova, comparado sob a trava. Nunca integra conteúdo, hash ou fila.
  if jsonb_typeof(v_par)='object' and v_par ? 'unidade_do_turno' then
    v_legado:=false;
    if v_par->>'unidade_do_turno' is distinct from v_unidade::text then
      raise exception 'A loja do turno mudou; confira o destino' using errcode='42501';
    end if;
    p_parametros:=p_parametros - 'unidade_do_turno';
    v_par:=v_par - 'unidade_do_turno';
  end if;
  if p_tipo is null or p_tipo not in ('linha_bloquear', 'linha_desbloquear', 'recarga_automatica_bloquear', 'recarga_automatica_desbloquear',
      'linha_apelido', 'portabilidade_reenviar_sms', 'recarga_programar', 'compra_chip', 'cliente_cadastrar', 'cliente_atualizar',
      'pdv_cadastrar', 'pdv_atualizar', 'pdv_inativar', 'pdv_usuario') then
    raise exception 'Ação desconhecida' using errcode = '22023';
  end if;
  if v_motivo is null or length(v_motivo) not between 3 and 300 then
    raise exception 'Escreva o motivo (de 3 a 300 letras; fica na auditoria)' using errcode = '22023';
  end if;
  if jsonb_typeof(v_par) <> 'object' or (p_dados is not null and jsonb_typeof(p_dados) <> 'object') then
    raise exception 'Pedido inválido' using errcode = '22023';
  end if;
  if p_chave is null or length(trim(p_chave)) not between 1 and 120 then
    raise exception 'Chave do pedido inválida' using errcode = '22023';
  end if;

  -- As ações numa linha: o número com DDD.
  if p_tipo in ('linha_bloquear', 'linha_desbloquear', 'recarga_automatica_bloquear', 'recarga_automatica_desbloquear', 'linha_apelido',
                'portabilidade_reenviar_sms', 'recarga_programar') then
    v_linha := regexp_replace(coalesce(v_par ->> 'linha', ''), '[^0-9]', '', 'g');
    if not privado.linha_valida(v_linha) then
      raise exception 'Linha: 11 dígitos com DDD' using errcode = '22023';
    end if;
    v_alvo := v_linha;
    v_par := jsonb_build_object('linha', v_linha);
  end if;

  if p_tipo = 'linha_bloquear' then
    if coalesce(p_parametros ->> 'motivo_bloqueio', '') not in ('PERDA', 'ROUBO', 'TROCA', 'BLOQUEIO DE IMEI', 'INADIMPLÊNCIA') then
      raise exception 'Motivo do bloqueio: perda, roubo, troca, bloqueio de IMEI ou inadimplência' using errcode = '22023';
    end if;
    v_par := v_par || jsonb_build_object('motivo_bloqueio', p_parametros ->> 'motivo_bloqueio');
  elsif p_tipo = 'linha_apelido' then
    v_par := v_par || jsonb_build_object('apelido', privado.connect_texto(p_parametros, 'apelido', 'o apelido', 60));
  elsif p_tipo = 'portabilidade_reenviar_sms' then
    v_doadora := regexp_replace(coalesce(p_parametros ->> 'linha_doadora', ''), '[^0-9]', '', 'g');
    if not privado.linha_valida(v_doadora) or v_doadora = v_linha then
      raise exception 'A linha doadora (a da outra operadora), com DDD, diferente da linha Ora' using errcode = '22023';
    end if;
    v_par := v_par || jsonb_build_object('linha_doadora', v_doadora);
  elsif p_tipo in ('recarga_programar', 'compra_chip') then
    v_plano := trim(coalesce(p_parametros ->> 'plano', ''));
    if not (p_tipo = 'compra_chip' and v_plano = '88888')
       and not exists (select 1 from public.connect_referencias r
                       where r.organizacao_id = v_org and r.tipo = 'plano' and r.codigo = v_plano and r.ativo) then
      raise exception 'Plano fora da lista da Nogle' using errcode = 'P0002';
    end if;
    begin
      v_qtd := nullif(trim(coalesce(p_parametros ->> 'quantidade', '')), '')::int;
    exception when others then
      raise exception 'Quantidade inválida' using errcode = '22023';
    end;
    if p_tipo = 'recarga_programar' then
      if v_qtd is not null and v_qtd not between 1 and 60 then
        raise exception 'Quantidade de recargas: de 1 a 60 (ou vazia, sem fim)' using errcode = '22023';
      end if;
      v_par := v_par || jsonb_build_object('plano', v_plano, 'quantidade', v_qtd);
    else
      v_qtd := coalesce(v_qtd, 1);
      if v_qtd not between 1 and 15 then
        raise exception 'Quantidade de chips: de 1 a 15 por pedido' using errcode = '22023';
      end if;
      v_metodo := upper(trim(coalesce(p_parametros ->> 'metodo', '')));
      if v_metodo not in ('LINK', 'SALDO') then
        raise exception 'Forma de pagamento: LINK (o cliente paga pelo link) ou SALDO (a carteira da Ora)' using errcode = '22023';
      end if;
      v_dados := privado.connect_cliente_da_acao(v_org, p_dados, false);
      v_par := jsonb_build_object('plano', v_plano, 'quantidade', v_qtd, 'metodo', v_metodo);
    end if;
  elsif p_tipo in ('cliente_cadastrar', 'cliente_atualizar') then
    v_dados := privado.connect_cliente_da_acao(v_org, p_dados, p_tipo = 'cliente_cadastrar');
  elsif p_tipo = 'pdv_cadastrar' then
    if coalesce(p_parametros ->> 'uf', '') !~ '^[A-Z]{2}$' then
      raise exception 'UF do PDV: duas letras' using errcode = '22023';
    end if;
    v_par := jsonb_build_object('nome', privado.connect_texto(p_parametros, 'nome', 'o nome do PDV', 250), 'uf', p_parametros ->> 'uf',
                                'cidade', privado.connect_texto(p_parametros, 'cidade', 'a cidade do PDV', 80));
    v_alvo := v_par ->> 'nome';
  elsif p_tipo in ('pdv_atualizar', 'pdv_inativar', 'pdv_usuario') then
    begin
      v_pdv := (p_parametros ->> 'pdv')::int;
    exception when others then
      raise exception 'PDV inválido' using errcode = '22023';
    end;
    -- Tela antiga não confirmou a rede do PDV. Se o número for ambíguo entre redes visíveis, recusa.
    if v_legado and (select count(*) from public.connect_pdvs p where p.pdv_id=v_pdv and
      (p.organizacao_id in (select privado.organizacoes_com_permissao('connect.gerir'))
        or p.organizacao_id in (select privado.organizacoes_com_permissao('integracoes.gerir'))
        or p.unidade_id in (select privado.unidades_com_permissao('connect.operar')))) > 1 then
      raise exception 'PDV ambíguo entre redes; reabra a tela' using errcode='42501';
    end if;
    -- Mantém a alçada anterior, mas fixa o alvo autorizado no escopo durante a gravação.
    perform 1 from public.connect_pdvs p where p.organizacao_id=v_org and p.pdv_id=v_pdv
      and (v_org in (select privado.organizacoes_com_permissao('connect.gerir'))
        or (p.unidade_id is not null and (select public.tem_permissao('connect.gerir',p.unidade_id)))) for share;
    if not found then raise exception 'PDV fora da sua gestão' using errcode='42501'; end if;
    v_par := jsonb_build_object('pdv', v_pdv);
    v_alvo := 'PDV ' || v_pdv;
  end if;

  -- Os dados do PDV (contatos, endereço e o usuário com a senha), sensíveis: conferidos aqui e guardados à parte.
  if p_tipo in ('pdv_cadastrar', 'pdv_atualizar', 'pdv_usuario') then
    v_usuario_pdv := case when p_tipo = 'pdv_usuario' then p_dados else p_dados -> 'usuario' end;
    if p_tipo = 'pdv_usuario' or (v_usuario_pdv is not null and jsonb_typeof(v_usuario_pdv) = 'object') then
      v_senha := v_usuario_pdv ->> 'senha';
      if v_senha is null or length(v_senha) not between 8 and 64 then
        raise exception 'A senha do usuário do PDV: de 8 a 64 caracteres' using errcode = '22023';
      end if;
      if coalesce(lower(trim(v_usuario_pdv ->> 'email')), '') !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
        raise exception 'E-mail do usuário do PDV inválido' using errcode = '22023';
      end if;
      v_usuario_pdv := jsonb_build_object('nome', privado.connect_texto(v_usuario_pdv, 'nome', 'o nome do usuário', 120),
                                          'email', lower(trim(v_usuario_pdv ->> 'email')), 'senha', v_senha);
    else
      v_usuario_pdv := null;
    end if;
    if p_tipo = 'pdv_usuario' then
      v_dados := v_usuario_pdv;
    else
      v_dados := jsonb_strip_nulls(jsonb_build_object(
        'nome', case when p_tipo = 'pdv_atualizar' then privado.connect_texto(coalesce(p_dados, '{}'::jsonb), 'nome', 'o nome do PDV', 250, false) end,
        'razao_social', privado.connect_texto(coalesce(p_dados, '{}'::jsonb), 'razao_social', 'a razão social', 250, false),
        'cnpj', nullif(regexp_replace(coalesce(p_dados ->> 'cnpj', ''), '[^0-9]', '', 'g'), ''),
        'cpf', nullif(regexp_replace(coalesce(p_dados ->> 'cpf', ''), '[^0-9]', '', 'g'), ''),
        'contato_email', lower(nullif(trim(p_dados ->> 'contato_email'), '')),
        'contato_celular', nullif(regexp_replace(coalesce(p_dados ->> 'contato_celular', ''), '[^0-9]', '', 'g'), ''),
        'endereco', case when jsonb_typeof(p_dados -> 'endereco') = 'object' then jsonb_strip_nulls(jsonb_build_object(
          'rua', privado.connect_texto(p_dados -> 'endereco', 'rua', 'a rua', 120, false),
          'numero', nullif(regexp_replace(coalesce(p_dados #>> '{endereco,numero}', ''), '[^0-9]', '', 'g'), ''),
          'cep', nullif(regexp_replace(coalesce(p_dados #>> '{endereco,cep}', ''), '[^0-9]', '', 'g'), ''),
          'bairro', privado.connect_texto(p_dados -> 'endereco', 'bairro', 'o bairro', 80, false),
          'complemento', privado.connect_texto(p_dados -> 'endereco', 'complemento', 'o complemento', 80, false),
          'uf', nullif(trim(p_dados #>> '{endereco,uf}'), ''),
          'cidade', privado.connect_texto(p_dados -> 'endereco', 'cidade', 'a cidade', 80, false))) end,
        'usuario', v_usuario_pdv));
      if (v_dados ? 'cnpj' and not privado.cnpj_valido(v_dados ->> 'cnpj')) or (v_dados ? 'cpf' and not privado.cpf_valido(v_dados ->> 'cpf')) then
        raise exception 'CPF ou CNPJ do PDV inválido' using errcode = '22023';
      end if;
      if v_dados ? 'contato_celular' and v_dados ->> 'contato_celular' !~ '^[1-9]{2}[0-9]{9}$' then
        raise exception 'Celular do PDV com DDD: 11 dígitos' using errcode = '22023';
      end if;
      if p_tipo = 'pdv_atualizar' and v_dados = '{}'::jsonb then
        raise exception 'Diga o que muda no PDV' using errcode = '22023';
      end if;
      if v_dados = '{}'::jsonb then
        v_dados := null;
      end if;
    end if;
  end if;

  -- O cliente aparece na lista só com o documento mascarado.
  if v_dados ? 'cpf' and p_tipo in ('compra_chip', 'cliente_cadastrar', 'cliente_atualizar') then
    v_alvo := '•••.•••.' || substr(v_dados ->> 'cpf', 7, 3) || '-' || right(v_dados ->> 'cpf', 2);
  elsif v_dados ? 'cnpj' and p_tipo in ('compra_chip', 'cliente_cadastrar', 'cliente_atualizar') then
    v_alvo := '••.•••.•••/' || substr(v_dados ->> 'cnpj', 9, 4) || '-' || right(v_dados ->> 'cnpj', 2);
  end if;

  -- O clique repetido (a mesma chave) devolve o mesmo pedido; com outro conteúdo, OR004. A senha não entra na conta.
  v_conteudo := md5(p_tipo || ':' || v_par::text || ':' || coalesce(((v_dados #- '{usuario,senha}'::text[]) - 'senha'::text)::text, ''));
  perform pg_advisory_xact_lock(privado.trava_da_chave('connect_acoes', v_org, p_chave));
  select a.* into v_existente from public.connect_acoes a where a.organizacao_id = v_org and a.chave = p_chave;
  if found then
    if v_existente.conteudo <> v_conteudo or v_existente.pedida_por <> v_usuario then
      raise exception 'Chave de idempotência já usada em outro pedido' using errcode = 'OR004';
    end if;
    return jsonb_build_object('id', v_existente.id, 'numero', v_existente.numero, 'situacao', v_existente.situacao, 'repetido', true);
  end if;
  perform set_config('ora.motivo', v_motivo, true);
  insert into public.connect_acoes (organizacao_id, unidade_id, pedida_por, chave, conteudo, tipo, alvo, parametros, motivo)
  values (v_org, v_unidade, v_usuario, p_chave, v_conteudo, p_tipo, v_alvo, v_par, v_motivo)
  returning id, numero into v_id, v_numero;
  if v_dados is not null then
    insert into privado.connect_acoes_dados (acao_id, dados) values (v_id, v_dados);
  end if;
  return jsonb_build_object('id', v_id, 'numero', v_numero, 'situacao', 'registrada');
end;
$$;
