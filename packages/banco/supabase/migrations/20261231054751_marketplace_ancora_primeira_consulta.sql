-- J12: a primeira conexão auditada é imutável, inclusive quando a conta reconecta.
-- O índice auditoria_alvo permite ler apenas os eventos da conta; sem evento não há âncora presumida.
create or replace function public.marketplace_worker_contas(p_canal text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'conta_externa', c.conta_externa, 'cifra_da_loja', c.cifra_da_loja, 'situacao', c.situacao,
    'acesso_cifrado', c.acesso_cifrado, 'renovacao_cifrado', c.renovacao_cifrado, 'acesso_vence_em', c.acesso_vence_em,
    'renovacao_vence_em', c.renovacao_vence_em, 'consultado_ate', c.consultado_ate,
    'consulta_inicial_desde', case when c.consultado_ate is null then (
      select a.ocorrido_em - interval '24 hours' from public.auditoria a
      where a.alvo_tipo = 'marketplace_contas' and a.alvo_id = c.id::text
        and a.organizacao_id = c.organizacao_id and a.acao = 'marketplace_contas.conectada'
        and a.origem = 'worker' and a.depois ->> 'canal' = c.canal and a.depois ->> 'conta_externa' = c.conta_externa
        and isfinite(a.ocorrido_em) and a.ocorrido_em <= now()
      order by a.ocorrido_em asc limit 1
    ) end) order by c.conectada_em), '[]'::jsonb)
  from privado.marketplace_contas c where c.canal = p_canal;
$$;
