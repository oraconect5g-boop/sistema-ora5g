-- =============================================================================
-- O preço de venda da Ora na ativação (T3f, ORA-CAT-004; versão única de 15/12/2026)
--
-- O proprietário quer cobrar no caixa um preço próprio pela ativação de cada plano da Nogle (por exemplo, o plano de
-- 10 GB: R$ 54,90 na Nogle e R$ 49,90 na Ora), sem mudar a lista de planos da Nogle (connect_referencias, que só o
-- worker grava). A tabela de preço da Ora é a dos preços de rede do serviço "Ativação Ora Connect" de cada plano (a
-- variação ATV-<código do plano>), que já tem histórico, auditoria e permissão: public.precos, public.preco_definir e
-- preco.alterar (o dono, na tela de preços, para a rede inteira ou para uma loja).
-- Antes, public.connect_worker_planos_no_caixa (do worker, a cada leitura das listas da Nogle, --listas) encerrava
-- qualquer preço de rede diferente do valor de face e gravava o valor de face de novo: o preço de rede que o dono pusesse
-- na ativação sumia na leitura seguinte, e uma campanha de rede na ativação fazia a função cair (o preço novo batia no
-- preço aberto, precos_um_aberto).
-- Agora, na ativação (ATV-), só o preço que veio da Nogle (origem importacao) segue o valor de face; o preço definido
-- pelo dono e a campanha ficam. A recarga (REC-) não muda: segue o valor de face, como antes. O plano que sai da lista
-- continua desativado, com os preços encerrados. O resto da função é o texto em vigor
-- (20261125130939_planos_e_chips_da_nogle_nas_lojas), sem outra mudança; a função continua só do servidor
-- (service_role). Nenhum dado muda nesta migration; a connect_referencias e o valor de face das operações também não.
-- Aplicar antes de o dono lançar os preços de rede da ativação: sem ela, a leitura seguinte das listas encerra o preço.
-- Reversão: supabase/reversao/<mesmo nome>.sql (a definição anterior, inteira).
-- =============================================================================

create or replace function public.connect_worker_planos_no_caixa(p_organizacao uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_recarga uuid;
  v_categoria uuid;
  v_ativacao uuid;
  v_plano record;
  v_prefixo text;
  v_variante uuid;
  v_preco public.precos;
  -- O relógio, não o início da transação: o preço encerrado agora termina depois de começar, mesmo se a mesma transação
  -- tiver gravado outro (o banco exige fim > início).
  v_agora timestamptz := clock_timestamp();
  v_criadas int := 0;
  v_precos int := 0;
  v_desativadas int := 0;
begin
  if p_organizacao is null or not exists (select 1 from public.organizacoes o where o.id = p_organizacao) then
    raise exception 'Rede desconhecida' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(privado.trava_da_chave('connect_planos_no_caixa', p_organizacao, 'planos'));
  -- O produto de cada serviço, pelo tipo (a rede tem um de cada; no ora5g-dev, a "Recarga Ora Connect").
  select p.id, p.categoria_id into v_recarga, v_categoria from public.produtos p
  where p.organizacao_id = p_organizacao and p.tipo = 'recarga' and p.ativo
  order by p.criado_em, p.id limit 1;
  if v_recarga is null then
    raise exception 'Não há produto de recarga ativo nesta rede' using errcode = 'P0002';
  end if;
  select p.id into v_ativacao from public.produtos p
  where p.organizacao_id = p_organizacao and p.tipo = 'ativacao' and p.ativo
  order by p.criado_em, p.id limit 1;
  if v_ativacao is null then
    perform set_config('ora.motivo', 'Ativação Ora Connect: o serviço vendável no caixa, pelos planos da Nogle (CONNECT-f)', true);
    insert into public.produtos (organizacao_id, tipo, nome, categoria_id, descricao, publicar_online)
    values (p_organizacao, 'ativacao', 'Ativação Ora Connect', v_categoria,
            'A ativação de uma linha Ora Connect no plano da Nogle, pelo valor de face do plano.', false)
    returning id into v_ativacao;
  end if;

  perform set_config('ora.motivo', 'Os planos da Nogle como serviços do caixa: o valor de face do plano (CONNECT-f)', true);
  for v_plano in
    select r.codigo, left(trim(r.nome), 120) as nome, r.valor_centavos from public.connect_referencias r
    where r.organizacao_id = p_organizacao and r.tipo = 'plano' and r.ativo and coalesce(r.valor_centavos, 0) > 0
    order by r.codigo
  loop
    foreach v_prefixo in array array['REC', 'ATV'] loop
      select v.id into v_variante from public.variantes v
      where v.organizacao_id = p_organizacao and v.sku = v_prefixo || '-' || v_plano.codigo;
      if v_variante is null then
        insert into public.variantes (organizacao_id, produto_id, sku, nome, ativa)
        values (p_organizacao, case v_prefixo when 'REC' then v_recarga else v_ativacao end, v_prefixo || '-' || v_plano.codigo,
                v_plano.nome, true)
        returning id into v_variante;
        v_criadas := v_criadas + 1;
      else
        update public.variantes v set nome = v_plano.nome, ativa = true
        where v.id = v_variante and (v.nome <> v_plano.nome or not v.ativa);
      end if;
      -- O preço da rede no caixa é o valor de face do plano: o vigente diferente é encerrado agora e um novo começa. T3f
      -- (ORA-CAT-004): na ativação (ATV-), só o preço que veio da Nogle (importacao) segue o valor de face; o preço da Ora
      -- (definido pelo dono) e a campanha ficam. A recarga (REC-) segue sempre o valor de face, como antes.
      select pr.* into v_preco from public.precos pr
      where pr.variante_id = v_variante and pr.unidade_id is null and pr.canal = 'loja' and pr.cancelado_em is null
        and pr.inicio <= v_agora and (pr.fim is null or pr.fim > v_agora)
      order by pr.inicio desc limit 1;
      if v_preco.id is null or (v_preco.valor_centavos <> v_plano.valor_centavos and (v_prefixo = 'REC' or v_preco.origem = 'importacao')) then
        if v_preco.id is not null then
          update public.precos pr set fim = v_agora where pr.id = v_preco.id;
        end if;
        insert into public.precos (organizacao_id, variante_id, unidade_id, canal, valor_centavos, inicio, origem, motivo)
        values (p_organizacao, v_variante, null, 'loja', v_plano.valor_centavos, v_agora, 'importacao',
                format('Plano %s da Nogle (%s): o valor de face', v_plano.codigo, v_plano.nome));
        v_precos := v_precos + 1;
      end if;
      v_variante := null;
    end loop;
  end loop;

  -- O que não é mais plano ativo (inclusive a variação de antes, sem preço): desativado, com o preço encerrado.
  for v_variante in
    select v.id from public.variantes v
    where v.organizacao_id = p_organizacao and v.produto_id in (v_recarga, v_ativacao) and v.ativa
      and not exists (select 1 from public.connect_referencias r
                      where r.organizacao_id = p_organizacao and r.tipo = 'plano' and r.ativo and coalesce(r.valor_centavos, 0) > 0
                        and v.sku in ('REC-' || r.codigo, 'ATV-' || r.codigo))
  loop
    update public.variantes v set ativa = false where v.id = v_variante;
    update public.precos pr set fim = v_agora
    where pr.variante_id = v_variante and pr.cancelado_em is null and pr.inicio < v_agora and (pr.fim is null or pr.fim > v_agora);
    v_desativadas := v_desativadas + 1;
  end loop;
  return jsonb_build_object('criadas', v_criadas, 'precos', v_precos, 'desativadas', v_desativadas);
end;
$$;
revoke all on function public.connect_worker_planos_no_caixa(uuid) from public, anon, authenticated;
grant execute on function public.connect_worker_planos_no_caixa(uuid) to service_role;
