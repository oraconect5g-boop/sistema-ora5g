-- Tira o livro da carteira Mercado Pago (20261226123000). Recusa (55000) se já houver movimento registrado: o livro só
-- aceita inserção e não se perde histórico por reversão (exporte e decida com o proprietário antes).
-- Um bloco só, atômico: a trava exclusiva vem antes da conferência, então nenhuma inserção concorrente entra depois dela;
-- se recusar, nada é removido.
do $$
begin
  lock table public.carteira_movimentos in access exclusive mode;
  if exists (select 1 from public.carteira_movimentos) then
    raise exception 'A carteira já tem movimentos registrados: a reversão apagaria o histórico. Exporte e decida antes.' using errcode = '55000';
  end if;
  drop function if exists public.carteira_saldo(text);
  drop function if exists public.carteira_registrar(text, text, bigint, text, date, text);
  drop table public.carteira_movimentos;
end;
$$;
