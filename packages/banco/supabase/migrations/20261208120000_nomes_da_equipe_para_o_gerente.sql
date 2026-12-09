-- =============================================================================
-- O nome da equipe para o gerente (achado 18 da bateria de testes de 06/12/2026; aceite da cópia testável de 07/12)
--
-- O gerente não lia o nome das outras pessoas da própria loja. No Caixa, no lugar de quem abriu ou fechou o caixa e de
-- quem pediu a saída, aparecia "nome indisponível"; no relatório do Ora Connect, "Pessoa sem nome"; na ordem de
-- serviço, "aberta por —"; no Financeiro (coluna Vendedor) e na Auditoria, "Pessoa de fora da sua equipe". A regra de
-- leitura de perfis_usuario (perfis_ler, da 20261107151305) abre o perfil dos outros só a quem gere usuários
-- (privado.perfis_que_gero: dono e administrador). Alargar essa regra não serve: a linha do perfil traz também o
-- e-mail, a situação e o último acesso, dados pessoais (LGPD) que essas telas não usam.
--
-- public.nomes_da_equipe(p_pessoas): só id e nome, como a public.ranking_nomes (G1), de cada pessoa da lista que quem
-- chama pode ver:
--   * o próprio perfil, com a pessoa ativa (o mesmo da perfis_ler);
--   * quem ele gere (privado.perfis_que_gero; o mesmo da perfis_ler): para o dono e o administrador nada muda;
--   * a equipe das lojas em que ele vê as vendas da loja (venda.ver_unidade, por privado.unidades_com_permissao: papel
--     de loja só na loja do turno, papel da rede em todas as lojas dela; é a permissão que já abre ao gerente as vendas
--     de cada vendedor da loja, na vendas_ler): quem tem ou já teve vínculo com a loja (quem saiu continua com o nome
--     no histórico; quem ainda vai começar fica fora) e quem tem ou teve vínculo com a rede inteira (o dono e o
--     administrador, que também agem na loja).
-- O vendedor e o técnico não têm venda.ver_unidade e continuam lendo só o próprio nome: o nome dos colegas para o
-- vendedor depende da decisão P3 (ADR-002, seção 5, pergunta 2; D-014), ainda aberta. O gerente de outra loja não lê
-- quem está só nesta. A tabela, a perfis_ler, os papéis e as permissões não mudam; nenhum dado muda.
-- Reversão: supabase/reversao/<mesmo nome>.sql (o app volta a ler o nome pela perfis_ler quando a função não existe).
-- =============================================================================

create function public.nomes_da_equipe(p_pessoas uuid[])
returns table (id uuid, nome text)
language sql
stable
security definer
set search_path = ''
as $$
  with lojas as (
    -- A mesma regra de tem_permissao: papel de loja só na loja do turno; papel da rede, em todas as lojas dela.
    select u.id, u.organizacao_id
    from public.unidades u
    where u.id in (select privado.unidades_com_permissao('venda.ver_unidade'))
  )
  select p.id, p.nome
  from public.perfis_usuario p
  where p.id = any (p_pessoas)
    and (
      (p.id = (select auth.uid()) and (select privado.usuario_ativo()))
      or p.id in (select privado.perfis_que_gero())
      or exists (
        select 1
        from public.vinculos v
        join lojas l on l.organizacao_id = v.organizacao_id and (v.unidade_id = l.id or v.escopo = 'organizacao')
        where v.usuario_id = p.id and v.inicio <= now()
      )
    );
$$;

comment on function public.nomes_da_equipe(uuid[]) is
  'Achado 18 (06/12): id e nome de cada pessoa pedida que quem chama pode ver: o próprio, quem ele gere (usuarios.gerir) e, nas lojas em que vê as vendas (venda.ver_unidade), quem tem ou teve vínculo com a loja ou com a rede. Não devolve e-mail, situação nem último acesso.';

revoke all on function public.nomes_da_equipe(uuid[]) from public, anon;
grant execute on function public.nomes_da_equipe(uuid[]) to authenticated;
