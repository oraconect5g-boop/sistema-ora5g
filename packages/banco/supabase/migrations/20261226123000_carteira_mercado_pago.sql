-- =============================================================================
-- Carteira Mercado Pago (S3, plano de 26/12/2026): livro MANUAL e parcial, sem API
--
-- O dinheiro da maquininha Mercado Pago cai no saldo da conta Mercado Pago (a "carteira") e só depois é transferido ao
-- banco. Até aqui isso não era modelado (20261126224500 deixou o depósito agrupado de fora). Aqui só o livro da carteira:
--   * public.carteira_movimentos: cada liberação (dinheiro que ficou disponível na carteira, +) e cada transferência ao
--     banco (−), com a referência do próprio Mercado Pago, única por rede e carteira. Só inserção (privado.so_insercao):
--     não se altera nem apaga; um lançamento errado não tem correção nesta versão (pendente: lançamento de estorno);
--   * public.carteira_registrar: quem concilia pela rede (pagamento.conciliar no papel da rede) registra; a mesma
--     referência com o mesmo conteúdo devolve o mesmo registro (reenvio não duplica), com outro conteúdo é OR004; a
--     transferência maior que o saldo é recusada (OR061), com a trava da carteira contra registros simultâneos;
--   * public.carteira_saldo: liberado, transferido e saldo (ex.: 58 + 92 liberados, 100 transferidos, saldo 50).
-- Não é receita nem entra no resultado, na previsão, nos recebíveis ou na conciliação: a receita é a venda (já contada);
-- a liberação e a transferência só mudam onde o dinheiro está. Fora desta versão (registrado): a ligação da liberação
-- às linhas do extrato e aos pagamentos das vendas, as taxas e as parcelas; ficam para o extrato real homologado.
-- Reversão: supabase/reversao/<mesmo nome>.sql (recusa se já houver movimento registrado).
-- =============================================================================

create table public.carteira_movimentos (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references public.organizacoes (id),
  carteira text not null check (carteira in ('mercado_pago')),
  tipo text not null check (tipo in ('liberacao', 'transferencia_banco')),
  valor_centavos bigint not null check (valor_centavos > 0 and valor_centavos <= 100000000000),
  referencia text not null check (length(referencia) between 1 and 80 and referencia = btrim(referencia)),
  ocorrido_em date not null,
  motivo text not null check (length(motivo) between 3 and 200),
  registrado_por uuid not null references public.perfis_usuario (id),
  registrado_em timestamptz not null default now(),
  unique (organizacao_id, carteira, referencia)
);
create index carteira_movimentos_registrado_por on public.carteira_movimentos (registrado_por);
create trigger carteira_movimentos_sem_alteracao before update or delete on public.carteira_movimentos
  for each row execute function privado.so_insercao();
create trigger carteira_movimentos_sem_truncate before truncate on public.carteira_movimentos
  for each statement execute function privado.so_insercao();
create trigger carteira_movimentos_auditar after insert on public.carteira_movimentos
  for each row execute function privado.auditar_mudanca();

alter table public.carteira_movimentos enable row level security;
revoke all on public.carteira_movimentos from anon, authenticated;
grant select on public.carteira_movimentos to authenticated;
create policy carteira_movimentos_ler on public.carteira_movimentos for select to authenticated
  using (organizacao_id in (select privado.organizacoes_com_permissao('pagamento.conciliar')));

create or replace function public.carteira_registrar(
  p_carteira text, p_tipo text, p_valor_centavos bigint, p_referencia text, p_ocorrido_em date, p_motivo text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_org uuid := (select u.organizacao_id from public.unidades u where u.id = (select public.unidade_atual()));
  v_ref text := btrim(coalesce(p_referencia, ''));
  v_motivo text;
  v_existente public.carteira_movimentos;
  v_saldo bigint;
  v_id uuid;
begin
  if v_org is null or v_org not in (select privado.organizacoes_com_permissao('pagamento.conciliar')) then
    raise exception 'Só quem concilia pela rede registra a carteira' using errcode = '42501';
  end if;
  v_motivo := privado.exigir_motivo(p_motivo);
  if p_carteira is distinct from 'mercado_pago' or p_tipo is null or p_tipo not in ('liberacao', 'transferencia_banco')
     or p_valor_centavos is null or p_valor_centavos <= 0 or v_ref = '' or length(v_ref) > 80 or p_ocorrido_em is null then
    raise exception 'Movimento da carteira inválido' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(privado.trava_da_chave('carteira_movimentos', v_org, p_carteira));
  select * into v_existente from public.carteira_movimentos m
  where m.organizacao_id = v_org and m.carteira = p_carteira and m.referencia = v_ref;
  if found then
    if v_existente.tipo = p_tipo and v_existente.valor_centavos = p_valor_centavos and v_existente.ocorrido_em = p_ocorrido_em then
      return jsonb_build_object('id', v_existente.id, 'repetida', true);
    end if;
    raise exception 'Referência da carteira já usada em outro movimento' using errcode = 'OR004';
  end if;
  if p_tipo = 'transferencia_banco' then
    select coalesce(sum(case when m.tipo = 'liberacao' then m.valor_centavos else -m.valor_centavos end), 0) into v_saldo
    from public.carteira_movimentos m where m.organizacao_id = v_org and m.carteira = p_carteira;
    if p_valor_centavos > v_saldo then
      raise exception 'A transferência passa do saldo da carteira' using errcode = 'OR061';
    end if;
  end if;
  perform set_config('ora.motivo', v_motivo, true);
  insert into public.carteira_movimentos (organizacao_id, carteira, tipo, valor_centavos, referencia, ocorrido_em, motivo, registrado_por)
  values (v_org, p_carteira, p_tipo, p_valor_centavos, v_ref, p_ocorrido_em, v_motivo, (select auth.uid()))
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'repetida', false);
end;
$$;

create or replace function public.carteira_saldo(p_carteira text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid := (select u.organizacao_id from public.unidades u where u.id = (select public.unidade_atual()));
begin
  if v_org is null or v_org not in (select privado.organizacoes_com_permissao('pagamento.conciliar')) then
    raise exception 'Só quem concilia pela rede vê a carteira' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'liberado', coalesce(sum(m.valor_centavos) filter (where m.tipo = 'liberacao'), 0),
      'transferido', coalesce(sum(m.valor_centavos) filter (where m.tipo = 'transferencia_banco'), 0),
      'saldo', coalesce(sum(case when m.tipo = 'liberacao' then m.valor_centavos else -m.valor_centavos end), 0))
    from public.carteira_movimentos m where m.organizacao_id = v_org and m.carteira = p_carteira
  );
end;
$$;

revoke all on function public.carteira_registrar(text, text, bigint, text, date, text), public.carteira_saldo(text) from public, anon;
grant execute on function public.carteira_registrar(text, text, bigint, text, date, text), public.carteira_saldo(text) to authenticated;
