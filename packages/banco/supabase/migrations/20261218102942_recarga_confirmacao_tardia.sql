create or replace function public.connect_worker_registrar_consulta(p_operacao uuid, p_evidencia jsonb)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  op public.connect_operacoes;
  tipo_evidencia text := p_evidencia ->> 'evidencia';
  novo text;
  tentativas int;
  espera interval;
  debitado bigint := case when coalesce(p_evidencia ->> 'valor_debitado_centavos', '') ~ '^[0-9]{1,12}$'
                          then (p_evidencia ->> 'valor_debitado_centavos')::bigint end;
  numero_evidencia text := nullif(regexp_replace(coalesce(p_evidencia ->> 'numero', ''), '[^0-9]', '', 'g'), '');
  chave_evidencia text;
  conferir text;
  pago boolean := false;
begin
  if tipo_evidencia is null or tipo_evidencia not in ('confirmada', 'negada', 'em_andamento', 'erro_operadora', 'sem_evidencia',
                                            'consulta_bloqueada', 'falha_consulta', 'ambigua',
                                            'pago', 'pago_sem_prova_da_linha', 'sem_prova_da_linha') then
    raise exception 'Evidência inválida' using errcode = '22023';
  end if;
  select * into op from public.connect_operacoes o where o.id = p_operacao for update;
  if not found then
    raise exception 'Operação não encontrada' using errcode = 'P0002';
  end if;
  -- Consulta já em voo no encerramento manual. A trava acima serializa respostas repetidas.
  -- Apenas sinalizar a conferência, sem reativar a recarga ou gerar produção.
  if op.situacao = 'cancelada' and op.tipo = 'recarga' and op.metodo_pagamento = 'LINK'
     and tipo_evidencia = 'confirmada' and op.resolvida_por is not null
     and (op.evidencia ->> 'conferencia_tardia') is distinct from 'true'
     and exists (select 1 from public.connect_eventos e where e.operacao_id = op.id
                 and e.tipo = 'cancelada' and e.situacao_anterior = 'aguardando_operadora')
     and (case when p_evidencia #>> '{dados,uuid}' is not null then
            p_evidencia #>> '{dados,uuid}' = op.uuid_externo and nullif(trim(p_evidencia #>> '{dados,data_pagamento}'), '') is not null
          else p_evidencia #>> '{dados,data_cadastro}' = op.data_cadastro_externa
            and nullif(trim(p_evidencia #>> '{dados,data_recarga}'), '') is not null end) then
    update public.connect_operacoes set evidencia = coalesce(op.evidencia, '{}'::jsonb)
      || jsonb_build_object('conferencia_tardia', true, 'conferencia_tardia_em', now()), atualizado_em = now()
    where id = op.id;
    perform privado.connect_evento(op, 'conferencia', 'cancelada', 'cancelada', null,
      'Resposta positiva após encerramento. Confira a recarga na Nogle antes de repetir.');
  end if;
  if op.situacao not in ('aguardando_operadora', 'resultado_desconhecido') then
    return op.situacao;
  end if;
  tentativas := op.tentativas_consulta + 1;
  espera := case when tentativas <= 3 then interval '2 minutes' when tentativas <= 6 then interval '10 minutes'
                 when tentativas <= 12 then interval '1 hour' else interval '6 hours' end;
  novo := case when op.situacao = 'aguardando_operadora' and tipo_evidencia in ('confirmada', 'negada', 'erro_operadora')
               then tipo_evidencia else op.situacao end;
  if numero_evidencia is not null and not privado.linha_valida(numero_evidencia) then
    numero_evidencia := null;
  end if;
  -- AUD-f (auditoria de e7f55b2): o pagamento confirmado da ATIVAÇÃO não é a linha ativa. "pago" (pelo uuid da própria
  -- operação, com a data do pagamento) guarda o pagamento e segue esperando a prova da linha (o ICCID ativo, com o número);
  -- "pago_sem_prova_da_linha" e "sem_prova_da_linha" (o eSIM sem ICCID) vão para a gerência conferir (resultado desconhecido,
  -- que o connect_resolver decide). Ativação só confirma com o número ativado na prova da linha.
  if tipo_evidencia in ('pago', 'pago_sem_prova_da_linha') then
    if op.tipo <> 'ativacao' or op.uuid_externo is null or p_evidencia #>> '{dados,uuid}' is distinct from op.uuid_externo
       or nullif(p_evidencia #>> '{dados,data_pagamento}', '') is null then
      tipo_evidencia := 'sem_evidencia';
    else
      pago := true;
    end if;
  end if;
  if tipo_evidencia in ('pago_sem_prova_da_linha', 'sem_prova_da_linha') and op.tipo = 'ativacao' and op.situacao = 'aguardando_operadora' then
    novo := 'resultado_desconhecido';
    conferir := case when pago then 'Ativação paga na Nogle, sem ICCID para provar a linha: a gerência confere na Nogle e registra o desfecho'
                     else 'Sem ICCID para o servidor provar a linha: a gerência confere na Nogle e registra o desfecho' end;
  end if;
  if op.tipo = 'ativacao' and novo = 'confirmada' and numero_evidencia is null then
    novo := op.situacao;
  end if;
  -- Recarga: uma evidência do histórico confirma UMA operação (REV-056, #59). A data de cadastro
  -- sozinha não é chave única garantida pela Nogle. Histórico com duas recargas iguais, outra
  -- operação da linha com a mesma data, ou recarga do histórico já usada por outra operação: a
  -- gerência confere (resultado desconhecido → connect_resolver). Sem data de cadastro e de
  -- realização, não confirma.
  -- Consulta pelo uuid da própria operação (GET /consultaPagamento, resposta da Nogle de 10/11/2026):
  -- a evidência é da operação exata. Confirma só com o mesmo uuid e a data do pagamento; uuid de outra
  -- operação ou sem data não confirma.
  if op.situacao = 'aguardando_operadora' and tipo_evidencia = 'confirmada' and op.tipo = 'recarga'
     and nullif(p_evidencia #>> '{dados,uuid}', '') is not null then
    if p_evidencia #>> '{dados,uuid}' = op.uuid_externo and nullif(p_evidencia #>> '{dados,data_pagamento}', '') is not null then
      chave_evidencia := 'uuid|' || op.uuid_externo;
    else
      novo := op.situacao;
    end if;
  elsif op.tipo = 'recarga' and op.situacao = 'aguardando_operadora' and tipo_evidencia in ('confirmada', 'ambigua') then
    if tipo_evidencia = 'ambigua' then
      conferir := 'Mais de uma recarga com a mesma data de cadastro no histórico da linha';
    elsif nullif(p_evidencia #>> '{dados,data_cadastro}', '') is null or nullif(p_evidencia #>> '{dados,data_recarga}', '') is null then
      novo := op.situacao;
    else
      chave_evidencia := concat_ws('|', 'recarga', op.linha, p_evidencia #>> '{dados,data_cadastro}', p_evidencia #>> '{dados,data_recarga}',
                                   coalesce(p_evidencia #>> '{dados,plano}', ''));
      if exists (select 1 from public.connect_operacoes x
                 where x.organizacao_id = op.organizacao_id and x.id <> op.id and x.tipo = 'recarga' and x.linha = op.linha
                   and x.data_cadastro_externa = op.data_cadastro_externa and x.situacao not in ('recusada', 'cancelada', 'nao_recebida')) then
        conferir := 'Outra operação da mesma linha tem a mesma data de cadastro: a evidência não diz de qual é';
      elsif exists (select 1 from public.connect_operacoes x
                    where x.organizacao_id = op.organizacao_id and x.id <> op.id and x.evidencia_chave = chave_evidencia) then
        conferir := 'Esta recarga do histórico já confirmou outra operação';
      end if;
    end if;
    if conferir is not null then
      chave_evidencia := null;
      -- Uma recarga em curso por linha (índice connect_uma_recarga_em_curso): se outra da linha já
      -- espera a gerência, esta continua aguardando e é consultada de novo depois.
      novo := case when exists (select 1 from public.connect_operacoes x
                                where x.organizacao_id = op.organizacao_id and x.id <> op.id and x.tipo = 'recarga' and x.linha = op.linha
                                  and x.situacao in ('registrada', 'enviando', 'resultado_desconhecido'))
                   then op.situacao else 'resultado_desconhecido' end;
    end if;
  end if;
  update public.connect_operacoes o
  set situacao = novo,
      evidencia = p_evidencia - 'dados' - 'valor_debitado_centavos' || jsonb_build_object('consultado_em', now()),
      numero_ativado = case when novo = 'confirmada' and o.tipo = 'ativacao' then coalesce(numero_evidencia, o.numero_ativado) else o.numero_ativado end,
      tentativas_consulta = tentativas,
      evidencia_chave = case when novo = 'confirmada' and chave_evidencia is not null then chave_evidencia else o.evidencia_chave end,
      proxima_consulta_em = case when novo in ('confirmada', 'negada', 'erro_operadora') or novo = 'resultado_desconhecido' and conferir is not null
                                 then null when pago and novo = 'aguardando_operadora' then now() + interval '1 minute' else now() + espera end,
      pagamento_confirmado_em = case when pago then coalesce(o.pagamento_confirmado_em, now()) else o.pagamento_confirmado_em end,
      concluida_em = case when novo in ('confirmada', 'negada') then now() else o.concluida_em end,
      atualizado_em = now()
  where o.id = op.id;
  -- Débito da carteira é custo (REV-053, #56): só na tabela lida com custo.ver.
  if novo = 'confirmada' and debitado is not null then
    insert into public.connect_operacoes_custos (operacao_id, organizacao_id, unidade_id, valor_debitado_centavos)
    values (op.id, op.organizacao_id, op.unidade_id, debitado)
    on conflict (operacao_id) do update set valor_debitado_centavos = excluded.valor_debitado_centavos, atualizado_em = now();
  end if;
  if novo = 'confirmada' then
    insert into public.connect_producao (organizacao_id, unidade_id, vendedor_id, operacao_id, tipo, valor_face_centavos, origem)
    values (op.organizacao_id, op.unidade_id, op.vendedor_id, op.id, op.tipo, op.valor_face_centavos, 'evidencia_da_operadora')
    on conflict (operacao_id) do nothing;
  end if;
  perform privado.connect_evento(op, case when conferir is not null then 'conferencia' when novo <> op.situacao then novo
                                      when pago and op.pagamento_confirmado_em is null then 'pagamento_confirmado' else 'consulta' end,
    op.situacao, novo, null, coalesce(conferir, p_evidencia ->> 'mensagem'), p_evidencia - 'mensagem' - 'valor_debitado_centavos');
  return novo;
end;
$$;
