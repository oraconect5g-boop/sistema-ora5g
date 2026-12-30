-- J06: não expedir PDF cujo vínculo não corresponde à chave vigente.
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
  insert into public.whatsapp_envios (organizacao_id, unidade_id, pedido_id, documento_id, venda_id, cliente_id, destino_mascarado, motivo, chave, pedido_por)
  values (pedido.organizacao_id, pedido.unidade_id, pedido.id, v_documento, venda.id, pedido.cliente_id, privado.mascara_telefone(v_telefone),
          case when existente.id is not null then v_motivo end, trim(p_chave), usuario)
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

create or replace function public.notas_corrigir_chave(p_pedido uuid, p_chave_acesso text, p_motivo text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  pedido public.notas_pedidos := privado.nota_para_aprovar(p_pedido);
  v_chave text := regexp_replace(coalesce(p_chave_acesso, ''), '[^0-9]', '', 'g');
  v_motivo text := trim(coalesce(p_motivo, ''));
  v_cnpj text;
begin
  if pedido.situacao <> 'emitida' then
    raise exception 'Só a chave da nota emitida se corrige' using errcode = '22023';
  end if;
  if length(v_motivo) not between 10 and 300 then
    raise exception 'Informe o motivo da correção (de 10 a 300 letras)' using errcode = '22023';
  end if;
  if v_chave = pedido.chave_acesso then
    return false;
  end if;
  if not privado.chave_de_acesso_valida(v_chave) then
    raise exception 'Chave de acesso inválida: confira os 44 dígitos' using errcode = '22023';
  end if;
  select coalesce(u.cnpj, e.cnpj) into v_cnpj
  from public.unidades u left join public.unidades e on e.id = u.unidade_emissora_id
  where u.id = pedido.unidade_id;
  if v_cnpj is null or substr(v_chave, 7, 14) <> v_cnpj then
    raise exception 'A chave de acesso não é do CNPJ desta loja' using errcode = '22023';
  end if;
  -- Mesmo lock da nota no claim; depois de um claim, não presume o resultado externo.
  if exists(select 1 from public.whatsapp_envios e where e.pedido_id=pedido.id and e.situacao in ('enviando','desconhecido')) then
    raise exception 'Envio da nota em andamento ou com resultado desconhecido; confira antes de corrigir a chave' using errcode='22023';
  end if;
  if exists (select 1 from public.notas_documentos d where d.pedido_id = pedido.id and d.tipo = 'xml' and d.substituido_em is null) then
    raise exception 'O XML guardado confirma a chave registrada: se a nota é outra, cancele esta no fisco e registre a certa' using errcode = '22023';
  end if;
  begin
    update public.notas_pedidos p
    set chave_acesso = v_chave, modelo = substr(v_chave, 21, 2), serie = substr(v_chave, 23, 3)::int,
        numero_documento = substr(v_chave, 26, 9)::bigint, protocolo = null, atualizado_em = now()
    where p.id = pedido.id;
  exception when unique_violation then
    raise exception 'Esta chave de acesso já está registrada em outro pedido' using errcode = '22023';
  end;
  perform privado.nota_evento(pedido, 'chave_corrigida', 'Chave anterior ' || pedido.chave_acesso || ': ' || v_motivo);
  return true;
end;
$$;
