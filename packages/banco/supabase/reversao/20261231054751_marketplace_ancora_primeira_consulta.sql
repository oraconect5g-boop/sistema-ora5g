-- Restaura a projeção anterior; não altera contas, auditoria ou checkpoint.
create or replace function public.marketplace_worker_contas(p_canal text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'conta_externa', c.conta_externa, 'cifra_da_loja', c.cifra_da_loja, 'situacao', c.situacao,
    'acesso_cifrado', c.acesso_cifrado, 'renovacao_cifrado', c.renovacao_cifrado, 'acesso_vence_em', c.acesso_vence_em,
    'renovacao_vence_em', c.renovacao_vence_em, 'consultado_ate', c.consultado_ate) order by c.conectada_em), '[]'::jsonb)
  from privado.marketplace_contas c where c.canal = p_canal;
$$;
