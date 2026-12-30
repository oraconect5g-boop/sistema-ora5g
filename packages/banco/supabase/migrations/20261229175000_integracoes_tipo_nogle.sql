-- Central Nogle: preserva cofre, RBAC e autenticação recente; somente valida tipo antes de gravar.
create or replace function public.integracoes_gravar_chave(p_nome text, p_valor text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ator uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_nome text := upper(trim(coalesce(p_nome, '')));
  v_valor text := trim(coalesce(p_valor, ''));
  v_no_cofre text;
  v_segredo uuid;
  v_final text;
  v_trocada boolean;
  v_agora timestamptz := now();
begin
  perform privado.exigir_autenticacao_recente(); -- ORG-006b: senha (ou código) digitada há pouco (ADR-002 §2.6)
  if v_ator is null or v_unidade is null or not (select public.tem_permissao('integracoes.chaves', v_unidade)) then
    raise exception 'Só o Dono cola as chaves das integrações' using errcode = '42501';
  end if;
  if not privado.integracoes_nome_valido(v_nome) then
    raise exception 'Nome de variável fora da lista da central' using errcode = '22023';
  end if;
  if length(v_valor) = 0 or length(v_valor) > 8192 or v_valor ~ '[[:cntrl:]]' then
    raise exception 'Cole o valor inteiro, numa linha só (até 8.192 caracteres)' using errcode = '22023';
  end if;
  if v_nome = 'NOGLE_AUTH_KEY_TYPE' and v_valor not in ('marca', 'franquia', 'pdv') then
    raise exception 'Tipo da chave da Nogle fora da lista' using errcode = '22023';
  end if;
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  -- Uma gravação por vez em cada nome: duas abas ao mesmo tempo não criam dois segredos.
  perform pg_advisory_xact_lock(privado.trava_da_chave('integracoes.chaves', v_organizacao, v_nome));
  v_no_cofre := 'ora.integracoes.' || v_organizacao::text || '.' || v_nome;
  v_final := case when v_nome <> 'NOGLE_AUTH_KEY_TYPE' and length(v_valor) >= 8 then right(v_valor, 4) end;
  select exists (select 1 from privado.integracoes_chaves c where c.organizacao_id = v_organizacao and c.nome = v_nome) into v_trocada;
  -- Pelo nome no cofre: um segredo que ficou de antes (uma reversão, por exemplo) é trocado, não repetido.
  select s.id into v_segredo from vault.secrets s where s.name = v_no_cofre;
  if v_segredo is null then
    v_segredo := vault.create_secret(v_valor, v_no_cofre, 'Chave colada pelo Dono na central de integrações (ADR-026)');
  else
    perform vault.update_secret(v_segredo, v_valor);
  end if;
  insert into privado.integracoes_chaves (organizacao_id, nome, segredo_id, final, gravada_por, gravada_em)
  values (v_organizacao, v_nome, v_segredo, v_final, v_ator, v_agora)
  on conflict (organizacao_id, nome) do update
    set segredo_id = excluded.segredo_id, final = excluded.final, gravada_por = excluded.gravada_por, gravada_em = excluded.gravada_em;
  -- A auditoria guarda quem, quando e o nome. Nunca o valor nem o final.
  insert into public.auditoria (usuario_id, unidade_id, organizacao_id, acao, alvo_tipo, alvo_id, depois, origem)
  values (v_ator, null, v_organizacao, case when v_trocada then 'integracoes.chave_trocada' else 'integracoes.chave_gravada' end,
          'integracoes_chaves', v_nome, jsonb_build_object('nome', v_nome), 'aplicacao');
  return jsonb_build_object('nome', v_nome, 'final', v_final, 'gravada_em', v_agora, 'trocada', v_trocada);
end;
$$;
