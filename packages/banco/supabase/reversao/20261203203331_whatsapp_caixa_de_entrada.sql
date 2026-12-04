-- Reversão do lote WHATS-b (o WhatsApp oficial e a caixa de entrada). As funções e as tabelas novas saem; a impressão do
-- segredo do aviso sai dos segredos das rotinas; os consentimentos "servico" saem e a regra da finalidade volta à do L5a;
-- cliente_consentir volta à do L5a (20261111191909) e nota_enviar_whatsapp e whatsapp_worker_reivindicar, às do INTEG-c
-- (20261117135133), copiadas de lá.
drop function public.whatsapp_aviso_receber(text, text, text);
drop function public.atendimento_caixa(text, uuid);
drop function public.atendimento_conversa(uuid);
drop function public.atendimento_atribuir(uuid, uuid, text);
drop function public.atendimento_transferir(uuid, uuid, text);
drop function public.atendimento_responder(uuid, text, text);
drop function public.atendimento_enviar_modelo(uuid, uuid, jsonb, text);
drop function public.atendimento_iniciar(uuid, uuid, jsonb, text);
drop function public.atendimento_etiquetar(uuid, uuid, boolean);
drop function public.atendimento_encerrar(uuid);
drop function public.atendimento_vincular_cliente(uuid, uuid);
drop function public.atendimento_ajustes();
drop function public.atendimento_ajustar(jsonb);
drop function public.atendimento_modelo_finalidade(uuid, text);
drop function public.atendimento_etiqueta_salvar(uuid, text, text, boolean);
drop function public.atendimento_resposta_salvar(uuid, text, text, boolean, boolean);
drop function public.whatsapp_worker_ligar(text, text);
drop function public.whatsapp_worker_modelos(text, jsonb);
drop function public.whatsapp_worker_avisos(int);
drop function public.whatsapp_worker_aviso_aplicar(bigint, jsonb);
drop function public.whatsapp_worker_saidas(text, int);
drop function public.whatsapp_worker_saida_resultado(bigint, jsonb);
drop function public.whatsapp_worker_limpar();
drop function privado.whatsapp_mensagem_da_chave(uuid, text, uuid);
drop function privado.whatsapp_modelo_na_fila(privado.whatsapp_conversas, uuid, jsonb, text);
drop function privado.whatsapp_conversa_para_agir(privado.whatsapp_conversas);
drop function privado.whatsapp_conversa_de_quem_chama(uuid);
drop function privado.whatsapp_conversa_evento(privado.whatsapp_conversas, text, text, text, text);
drop function privado.whatsapp_contato(uuid, text, text, text);
drop function privado.whatsapp_rotear(uuid, uuid, uuid);
drop function privado.whatsapp_pede_humano(text, text[]);
drop function privado.whatsapp_nome(uuid);
drop function privado.whatsapp_ajustes_da_rede(uuid);
drop function privado.whatsapp_telefone_do_wa_id(text);
drop table privado.whatsapp_conversa_etiquetas, privado.whatsapp_etiquetas, privado.whatsapp_conversa_eventos, privado.whatsapp_mensagens,
  privado.whatsapp_modelos, privado.whatsapp_conversas, privado.whatsapp_contatos, privado.whatsapp_respostas_rapidas,
  privado.whatsapp_configuracoes, privado.whatsapp_numeros, privado.whatsapp_avisos;
delete from privado.segredos_de_rotina where nome = 'whatsapp_aviso';
-- A finalidade "servico" deixa de existir: os consentimentos dela saem antes da regra antiga voltar.
delete from public.cliente_consentimentos where finalidade = 'servico';
alter table public.cliente_consentimentos drop constraint cliente_consentimentos_finalidade_check;
alter table public.cliente_consentimentos add constraint cliente_consentimentos_finalidade_check
  check (finalidade in ('ofertas', 'pos_venda'));

create or replace function public.cliente_consentir(p_cliente uuid, p_canal text, p_finalidade text, p_concedido boolean, p_fonte text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unidade uuid;
  v_organizacao uuid;
  v_cliente public.clientes;
  v_situacao text := case when p_concedido then 'concedido' else 'retirado' end;
begin
  select c.unidade_id, c.organizacao_id into v_unidade, v_organizacao from privado.cliente_contexto('cliente.cadastrar') c;
  select * into v_cliente from public.clientes c where c.id = p_cliente and c.organizacao_id = v_organizacao for no key update;
  if not found then
    raise exception 'Cliente não encontrado' using errcode = 'P0002';
  end if;
  if p_concedido is null or p_canal is null or p_canal not in ('whatsapp', 'sms', 'email', 'ligacao')
     or p_finalidade is null or p_finalidade not in ('ofertas', 'pos_venda') or p_fonte is null or p_fonte not in ('loja', 'whatsapp', 'online', 'telefone') then
    raise exception 'Canal, finalidade ou origem do consentimento inválidos' using errcode = '22023';
  end if;
  if p_concedido and v_cliente.situacao <> 'ativo' then
    raise exception 'Cliente inativo não recebe mensagens' using errcode = '22023';
  end if;
  if p_concedido and ((p_canal = 'email' and v_cliente.email_mascara is null) or (p_canal <> 'email' and v_cliente.telefone_mascara is null)) then
    raise exception 'Cadastre o contato deste canal antes de registrar o consentimento' using errcode = '22023';
  end if;
  if coalesce((select k.situacao from public.cliente_consentimentos k where k.cliente_id = v_cliente.id and k.canal = p_canal
               and k.finalidade = p_finalidade order by k.id desc limit 1), 'retirado') = v_situacao then
    return false;
  end if;
  perform set_config('ora.motivo', format('Consentimento %s: %s por %s', v_situacao, p_finalidade, p_canal), true);
  insert into public.cliente_consentimentos (organizacao_id, cliente_id, canal, finalidade, situacao, fonte, unidade_id, registrado_por)
  values (v_organizacao, v_cliente.id, p_canal, p_finalidade, v_situacao, p_fonte, v_unidade, (select auth.uid()));
  return true;
end;
$$;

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
  if pedido.id is null or venda.id is null or venda.unidade_id is distinct from (select public.unidade_atual())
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
  select d.id into v_documento from public.notas_documentos d where d.pedido_id = pedido.id and d.tipo = 'pdf' and d.substituido_em is null;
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
begin
  -- Envio que não terminou (o worker parou entre pegar e registrar): a Meta pode ter recebido.
  for envio in
    select * from public.whatsapp_envios e where e.situacao = 'enviando' and e.enviando_desde < now() - interval '5 minutes'
    for update skip locked
  loop
    update public.whatsapp_envios e set situacao = 'desconhecido', enviando_desde = null, atualizado_em = now() where e.id = envio.id;
    perform privado.whatsapp_evento(envio, 'desconhecido', 'O envio não terminou: conferir com a Meta antes de reenviar', 'worker');
  end loop;
  for envio in
    select * from public.whatsapp_envios e where e.situacao = 'na_fila'
    order by e.pedido_em, e.id
    limit greatest(1, least(coalesce(p_limite, 5), 20))
    for update skip locked
  loop
    -- #101 (INTEG-c): a fila de antes da correção também confere a identidade comprovada do destinatário.
    if not exists (select 1 from public.notas_pedidos p where p.id = envio.pedido_id and p.cliente_origem is not null) then
      update public.whatsapp_envios e
      set situacao = 'falhou', erro = 'A identidade do destinatário desta nota não está comprovada: nada foi enviado; a gerência confere a nota e pede de novo', atualizado_em = now()
      where e.id = envio.id;
      perform privado.whatsapp_evento(envio, 'falhou', 'Conferido antes do envio: a identidade do destinatário não está comprovada; nada foi enviado', 'worker');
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
