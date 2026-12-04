-- =============================================================================
-- Lote INTEG-MG (03/12/2026; ORA-META-005 e ORA-ONLINE-001 em parte; ADR-026): a medição dos anúncios (a API de
-- conversões da Meta e o Google Analytics 4) e o feed dos produtos (o Google Merchant Center e o catálogo da Meta),
-- escritos com o sim do proprietário de 03/12 e desligados até as chaves (o site e o worker leem as credenciais em
-- packages/dominio/src/integracoes/*/descricao.ts). Nada é mandado sem o consentimento registrado do visitante.
--
--   * privado.loja_medicao_consentimentos: a decisão de cada visitante da loja online (o identificador aleatório do
--     navegador, nunca o nome nem o WhatsApp), num registro que só cresce; vale a última. Retirar o consentimento grava
--     sempre; dar o consentimento tem limite por visitante e por hora;
--   * privado.loja_medicao_eventos: os eventos do site (visita ao produto, carrinho, início de compra e compra), cada um
--     com o identificador que vai como event_id. Só entram com o consentimento em vigor. O que identifica o navegador (o
--     endereço de internet, o navegador, o fbp, o fbc e a sessão) é apagado quando o envio termina; o evento sai em 8 dias;
--   * privado.loja_medicao_envios: o envio de cada evento a cada destino (meta e google): a situação e as tentativas;
--   * o visitante (sem login): public.loja_medicao_consentir (a decisão), public.loja_medicao_registrar (o evento; os
--     valores e os itens saem do banco, não do navegador) e public.loja_feed_produtos (o catálogo do site com estoque,
--     para os feeds; a mesma regra de ofertas da vitrine, privado.ofertas_dos_produtos, e só unidade nova);
--   * o worker (só a chave secreta do servidor): public.medicao_a_enviar (gera a compra do pedido atendido na loja ou
--     pago pelo site, vence o que passou do prazo do destino, deixa de fora quem retirou o consentimento e devolve os
--     pendentes) e public.medicao_resultado (o que o destino respondeu).
-- Reversão: supabase/reversao/<mesmo nome>.sql.
-- =============================================================================

-- 1) A decisão de cada visitante (só cresce).
create table privado.loja_medicao_consentimentos (
  id bigint generated always as identity primary key,
  organizacao_id uuid not null references public.organizacoes (id),
  visitante uuid not null,
  concedido boolean not null,
  versao text not null check (versao ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  registrado_em timestamptz not null default now()
);
create index loja_medicao_consentimentos_visitante on privado.loja_medicao_consentimentos (visitante, id);
create index loja_medicao_consentimentos_organizacao on privado.loja_medicao_consentimentos (organizacao_id, registrado_em);
alter table privado.loja_medicao_consentimentos enable row level security;
revoke all on privado.loja_medicao_consentimentos from public, anon, authenticated;
comment on table privado.loja_medicao_consentimentos is
  'INTEG-MG: a decisão de cada visitante da loja online sobre a medição dos anúncios (Meta e Google), num registro que só cresce; vale a última. Acesso só pelas funções da medição (RLS ligado, sem política).';

-- 2) Os eventos do site (a fila da medição).
create table privado.loja_medicao_eventos (
  id uuid primary key,
  organizacao_id uuid not null references public.organizacoes (id),
  visitante uuid not null,
  tipo text not null check (tipo in ('visita_produto', 'carrinho', 'inicio_compra', 'compra')),
  quando timestamptz not null default now(),
  url text not null check (url ~ '^https://[^[:space:]]+$' and length(url) <= 500),
  pedido_id uuid references public.loja_pedidos (id),
  valor_centavos bigint not null check (valor_centavos >= 0),
  itens jsonb not null check (jsonb_typeof(itens) = 'array' and jsonb_array_length(itens) between 1 and 10),
  ip text check (ip is null or length(ip) between 2 and 45),
  navegador text check (navegador is null or length(navegador) between 1 and 400),
  fbp text check (fbp is null or fbp ~ '^fb\.1\.[0-9]{13}\.[0-9]{1,20}$'),
  fbc text check (fbc is null or (fbc ~ '^fb\.1\.[0-9]{13}\.[A-Za-z0-9_-]+$' and length(fbc) <= 400)),
  sessao bigint check (sessao is null or sessao > 0),
  criado_em timestamptz not null default now(),
  constraint loja_medicao_evento_do_pedido check ((tipo in ('inicio_compra', 'compra')) = (pedido_id is not null))
);
create index loja_medicao_eventos_organizacao on privado.loja_medicao_eventos (organizacao_id, criado_em);
create index loja_medicao_eventos_visitante on privado.loja_medicao_eventos (visitante, criado_em);
-- Um início de compra e uma compra por pedido (os eventos sem pedido têm o pedido vazio, que não se repete no índice).
create unique index loja_medicao_um_por_pedido on privado.loja_medicao_eventos (pedido_id, tipo);
alter table privado.loja_medicao_eventos enable row level security;
revoke all on privado.loja_medicao_eventos from public, anon, authenticated;
comment on table privado.loja_medicao_eventos is
  'INTEG-MG: os eventos do site para a medição dos anúncios, só de quem consentiu; o que identifica o navegador some quando o envio termina, e o evento, em 8 dias. Acesso só pelas funções da medição (RLS ligado, sem política).';

-- 3) O envio de cada evento a cada destino.
create table privado.loja_medicao_envios (
  evento_id uuid not null references privado.loja_medicao_eventos (id) on delete cascade,
  destino text not null check (destino in ('meta', 'google')),
  situacao text not null default 'pendente' check (situacao in ('pendente', 'enviado', 'recusado', 'falhou', 'vencido', 'sem_consentimento')),
  tentativas int not null default 0 check (tentativas between 0 and 5),
  tentado_em timestamptz,
  motivo text check (motivo is null or length(motivo) between 1 and 300),
  atualizado_em timestamptz not null default now(),
  primary key (evento_id, destino)
);
create index loja_medicao_envios_pendentes on privado.loja_medicao_envios (destino, tentado_em) where situacao = 'pendente';
alter table privado.loja_medicao_envios enable row level security;
revoke all on privado.loja_medicao_envios from public, anon, authenticated;
comment on table privado.loja_medicao_envios is
  'INTEG-MG: o envio de cada evento da medição a cada destino (meta, google), com a situação e as tentativas. Acesso só pelas funções da medição (RLS ligado, sem política).';

-- -----------------------------------------------------------------------------
-- Auxiliares (sem acesso pela API)
-- -----------------------------------------------------------------------------
-- O consentimento em vigor do visitante: a última decisão; sem decisão, não.
create or replace function privado.medicao_consentida(p_organizacao uuid, p_visitante uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select k.concedido from privado.loja_medicao_consentimentos k
                   where k.visitante = p_visitante and k.organizacao_id = p_organizacao order by k.id desc limit 1), false);
$$;
revoke all on function privado.medicao_consentida(uuid, uuid) from public, anon, authenticated;

-- A loja online da empresa está no ar: há aparelho ou acessório marcado para o site.
create or replace function privado.loja_online_no_ar(p_organizacao uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.produtos p
                 where p.organizacao_id = p_organizacao and p.publicar_online and p.ativo and p.tipo in ('aparelho', 'acessorio'));
$$;
revoke all on function privado.loja_online_no_ar(uuid) from public, anon, authenticated;

-- O código de barras que é um GTIN de verdade (GTIN-8, 12, 13 ou 14 com o dígito do GS1). O de circulação restrita (o
-- EAN-13 e o UPC-12 que começam com 2: o código interno da loja) e o só de zeros não contam. Só esse vai ao feed.
create or replace function privado.gtin_valido(p_codigo text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_soma int := 0;
  v_peso int := 3;
  v_tamanho int;
begin
  if p_codigo is null or p_codigo !~ '^([0-9]{8}|[0-9]{12,14})$' or p_codigo ~ '^0+$' then
    return false;
  end if;
  v_tamanho := length(p_codigo);
  if v_tamanho in (12, 13) and left(p_codigo, 1) = '2' then
    return false;
  end if;
  for i in reverse v_tamanho - 1 .. 1 loop
    v_soma := v_soma + substr(p_codigo, i, 1)::int * v_peso;
    v_peso := 4 - v_peso;
  end loop;
  return (10 - v_soma % 10) % 10 = substr(p_codigo, v_tamanho, 1)::int;
end;
$$;
revoke all on function privado.gtin_valido(text) from public, anon, authenticated;

-- O que identifica o navegador some quando nenhum envio do evento está pendente. O início da compra guarda até a compra
-- do pedido ser gerada (ela leva os mesmos dados), o pedido ser cancelado, o visitante retirar o consentimento (a compra
-- não nasce mais) ou passar o prazo da Meta (7 dias).
create or replace function privado.medicao_apagar_identificadores()
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_apagados int;
begin
  update privado.loja_medicao_eventos e set ip = null, navegador = null, fbp = null, fbc = null, sessao = null
  where (e.ip is not null or e.navegador is not null or e.fbp is not null or e.fbc is not null or e.sessao is not null)
    and not exists (select 1 from privado.loja_medicao_envios s where s.evento_id = e.id and s.situacao = 'pendente')
    and (e.tipo <> 'inicio_compra' or e.criado_em <= now() - interval '167 hours'
         or exists (select 1 from privado.loja_medicao_eventos c where c.pedido_id = e.pedido_id and c.tipo = 'compra')
         or exists (select 1 from public.loja_pedidos p where p.id = e.pedido_id and p.situacao = 'cancelado')
         or not privado.medicao_consentida(e.organizacao_id, e.visitante));
  get diagnostics v_apagados = row_count;
  return v_apagados;
end;
$$;
revoke all on function privado.medicao_apagar_identificadores() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- O visitante (sem login)
-- -----------------------------------------------------------------------------
-- A decisão do visitante sobre a medição. Recusa (OR036) a empresa sem loja online no ar. A mesma decisão de antes não
-- grava de novo, e o "não" de quem nunca disse "sim" também não (sem decisão já é não). Retirar o consentimento grava
-- sempre; dar tem limite: 10 por visitante por hora e 20.000 por empresa por hora (passou, nada grava). true = gravou.
create or replace function public.loja_medicao_consentir(p_organizacao uuid, p_visitante uuid, p_concedido boolean, p_versao text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_organizacao is null or p_visitante is null or p_concedido is null or p_versao is null or p_versao !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'Decisão da medição fora do formato' using errcode = '22023';
  end if;
  if not privado.loja_online_no_ar(p_organizacao) then
    raise exception 'A loja online desta empresa não está no ar' using errcode = 'OR036';
  end if;
  if coalesce((select k.concedido = p_concedido and k.versao = p_versao from privado.loja_medicao_consentimentos k
               where k.visitante = p_visitante and k.organizacao_id = p_organizacao order by k.id desc limit 1), not p_concedido) then
    return false;
  end if;
  if p_concedido and (
    (select count(*) from privado.loja_medicao_consentimentos k where k.visitante = p_visitante and k.concedido and k.registrado_em > now() - interval '1 hour') >= 10
    or (select count(*) from privado.loja_medicao_consentimentos k where k.organizacao_id = p_organizacao and k.concedido and k.registrado_em > now() - interval '1 hour') >= 20000) then
    return false;
  end if;
  insert into privado.loja_medicao_consentimentos (organizacao_id, visitante, concedido, versao)
  values (p_organizacao, p_visitante, p_concedido, p_versao);
  return true;
end;
$$;

-- Um evento do site, só de quem consentiu (sem o consentimento em vigor: false, nada grava). O site manda o
-- identificador (o event_id), o tipo, o endereço da página, os destinos ligados e o que identifica o navegador; o valor e
-- os itens saem do banco: a visita, do produto do site (o menor preço com estoque, ou o menor); o carrinho, da oferta da
-- variação na loja; o início da compra, do pedido feito na última hora (pela chave do pedido; um por pedido). O mesmo
-- identificador não entra de novo. Limites: 60 por visitante por hora e 20.000 por empresa por hora. Os eventos com mais
-- de 8 dias saem (até 200 por vez).
create or replace function public.loja_medicao_registrar(p_organizacao uuid, p_visitante uuid, p_evento jsonb)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_id uuid;
  v_tipo text := p_evento->>'tipo';
  v_url text := p_evento->>'url';
  v_destinos text[];
  v_produto public.produtos;
  v_marca text;
  v_categoria text;
  v_variante uuid;
  v_pedido public.loja_pedidos;
  v_valor bigint;
  v_itens jsonb;
  v_ip text := nullif(btrim(coalesce(p_evento->>'ip', '')), '');
  v_navegador text := left(nullif(btrim(regexp_replace(coalesce(p_evento->>'navegador', ''), '[[:cntrl:]]+', ' ', 'g')), ''), 400);
  v_gravados int;
begin
  if p_organizacao is null or p_visitante is null or p_evento is null or jsonb_typeof(p_evento) <> 'object'
     or coalesce(p_evento->>'id', '') !~ v_uuid or v_tipo is null or v_tipo not in ('visita_produto', 'carrinho', 'inicio_compra')
     or v_url is null or v_url !~ '^https://[^[:space:]]+$' or length(v_url) > 500
     or jsonb_typeof(p_evento->'destinos') is distinct from 'array' then
    raise exception 'Evento da medição fora do formato' using errcode = '22023';
  end if;
  v_id := (p_evento->>'id')::uuid;
  select coalesce(array_agg(distinct d.valor order by d.valor), '{}') into v_destinos
  from jsonb_array_elements_text(p_evento->'destinos') as d(valor) where d.valor in ('meta', 'google');
  if cardinality(v_destinos) = 0 then
    raise exception 'Evento da medição sem destino' using errcode = '22023';
  end if;
  if not privado.loja_online_no_ar(p_organizacao) then
    raise exception 'A loja online desta empresa não está no ar' using errcode = 'OR036';
  end if;
  if not privado.medicao_consentida(p_organizacao, p_visitante) or exists (select 1 from privado.loja_medicao_eventos e where e.id = v_id) then
    return false;
  end if;
  if (select count(*) from privado.loja_medicao_eventos e where e.visitante = p_visitante and e.criado_em > now() - interval '1 hour') >= 60
     or (select count(*) from privado.loja_medicao_eventos e where e.organizacao_id = p_organizacao and e.criado_em > now() - interval '1 hour') >= 20000 then
    return false;
  end if;

  if v_tipo in ('visita_produto', 'carrinho') then
    if coalesce(p_evento->>'produto', '') !~ v_uuid then
      raise exception 'Evento da medição fora do formato' using errcode = '22023';
    end if;
    select * into v_produto from public.produtos p
    where p.id = (p_evento->>'produto')::uuid and p.organizacao_id = p_organizacao and p.publicar_online and p.ativo and p.tipo in ('aparelho', 'acessorio');
    if not found then
      raise exception 'Este produto não está à venda na loja online' using errcode = 'OR036';
    end if;
    v_marca := (select m.nome from public.marcas m where m.id = v_produto.marca_id);
    v_categoria := (select c.nome from public.categorias c where c.id = v_produto.categoria_id);
    if v_tipo = 'visita_produto' then
      select coalesce(min(o.preco_centavos) filter (where o.disponivel > 0), min(o.preco_centavos)) into v_valor
      from privado.ofertas_da_vitrine(p_organizacao, v_produto.id) o;
      v_itens := jsonb_build_array(jsonb_build_object('id', v_produto.id, 'nome', v_produto.nome, 'marca', v_marca, 'categoria', v_categoria,
                   'preco_centavos', v_valor, 'quantidade', 1));
    else
      if coalesce(p_evento->>'variante', '') !~ v_uuid or coalesce(p_evento->>'loja', '') !~ v_uuid then
        raise exception 'Evento da medição fora do formato' using errcode = '22023';
      end if;
      v_variante := (p_evento->>'variante')::uuid;
      select o.preco_centavos into v_valor from privado.ofertas_da_vitrine(p_organizacao, v_produto.id) o
      where o.variante_id = v_variante and o.unidade_id = (p_evento->>'loja')::uuid;
      v_itens := jsonb_build_array(jsonb_build_object('id', v_variante, 'grupo', v_produto.id, 'nome', v_produto.nome,
                   'variacao', (select v.nome from public.variantes v where v.id = v_variante), 'marca', v_marca, 'categoria', v_categoria,
                   'preco_centavos', v_valor, 'quantidade', 1));
    end if;
    if v_valor is null then
      raise exception 'Este produto não está à venda na loja online' using errcode = 'OR036';
    end if;
  else
    select * into v_pedido from public.loja_pedidos p
    where p.organizacao_id = p_organizacao and p.chave = coalesce(p_evento->>'pedido_chave', '') and p.criado_em > now() - interval '1 hour';
    if not found or exists (select 1 from privado.loja_medicao_eventos e where e.pedido_id = v_pedido.id and e.tipo = 'inicio_compra') then
      return false;
    end if;
    v_valor := v_pedido.total_centavos;
    select jsonb_agg(jsonb_build_object('id', r.variante_id, 'grupo', p.id, 'nome', p.nome, 'variacao', v.nome,
             'marca', (select m.nome from public.marcas m where m.id = p.marca_id),
             'categoria', (select c.nome from public.categorias c where c.id = p.categoria_id),
             'preco_centavos', r.preco_centavos, 'quantidade', 1) order by r.numero)
    into v_itens
    from public.loja_reservas r join public.variantes v on v.id = r.variante_id join public.produtos p on p.id = v.produto_id
    where r.pedido_id = v_pedido.id;
    if v_itens is null then
      return false;
    end if;
  end if;

  if v_ip is not null then
    begin
      v_ip := host(v_ip::inet);
    exception when others then
      v_ip := null;
    end;
  end if;
  insert into privado.loja_medicao_eventos (id, organizacao_id, visitante, tipo, url, pedido_id, valor_centavos, itens, ip, navegador, fbp, fbc, sessao)
  values (v_id, p_organizacao, p_visitante, v_tipo, v_url, v_pedido.id, v_valor, v_itens, v_ip, v_navegador,
          case when p_evento->>'fbp' ~ '^fb\.1\.[0-9]{13}\.[0-9]{1,20}$' then p_evento->>'fbp' end,
          case when p_evento->>'fbc' ~ '^fb\.1\.[0-9]{13}\.[A-Za-z0-9_-]+$' and length(p_evento->>'fbc') <= 400 then p_evento->>'fbc' end,
          case when p_evento->>'sessao' ~ '^[1-9][0-9]{0,11}$' then (p_evento->>'sessao')::bigint end)
  on conflict do nothing;
  get diagnostics v_gravados = row_count;
  if v_gravados = 0 then
    return false;
  end if;
  insert into privado.loja_medicao_envios (evento_id, destino) select v_id, d from unnest(v_destinos) d;
  delete from privado.loja_medicao_eventos e
  where e.id in (select x.id from privado.loja_medicao_eventos x
                 where x.organizacao_id = p_organizacao and x.criado_em < now() - interval '8 days' order by x.criado_em limit 200);
  return true;
end;
$$;

-- O catálogo do site com estoque, para os feeds (o Merchant Center e o catálogo da Meta): uma linha por variação com
-- estoque elegível (a mesma regra da vitrine, privado.ofertas_dos_produtos: as lojas físicas ativas liberadas para vender,
-- a variação ativa com preço do balcão e o disponível com as reservas vencidas de volta), com o menor preço entre as lojas
-- que têm a unidade, as fotos vigentes (a da variação primeiro) e o código de barras só quando é um GTIN que confere. O
-- feed diz "novo": a loja com uma unidade seminova ou avariada disponível da variação não conta (a unidade que sai no
-- balcão pode não ser nova). Nada de custo, SKU, quantidade ou IMEI.
create or replace function public.loja_feed_produtos(p_organizacao uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with do_site as (
    select p.id, p.nome, p.modelo, p.descricao, p.tipo, m.nome as marca, c.nome as categoria
    from public.produtos p
    join public.categorias c on c.id = p.categoria_id
    left join public.marcas m on m.id = p.marca_id
    where p.organizacao_id = p_organizacao and p.publicar_online and p.ativo and p.tipo in ('aparelho', 'acessorio')
  ),
  com_estoque as (
    select o.produto_id, o.variante_id, min(o.preco_centavos) as preco_centavos
    from privado.ofertas_dos_produtos(p_organizacao, array(select s.id from do_site s)) o
    where o.disponivel > 0
      and not exists (select 1 from public.itens_serializados i
                      where i.unidade_id = o.unidade_id and i.variante_id = o.variante_id and i.situacao = 'disponivel' and i.condicao <> 'novo')
    group by o.produto_id, o.variante_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', v.id, 'produto', d.id, 'nome', d.nome, 'variacao', v.nome, 'cor', v.cor, 'capacidade', v.capacidade,
           'modelo', d.modelo, 'descricao', d.descricao, 'tipo', d.tipo, 'marca', d.marca, 'categoria', d.categoria,
           'gtin', case when privado.gtin_valido(v.codigo_barras) then v.codigo_barras end,
           'preco_centavos', e.preco_centavos,
           'fotos', (select coalesce(jsonb_agg(jsonb_build_object('caminho', f.caminho, 'tipo', f.tipo, 'largura', f.largura, 'altura', f.altura)
                              order by (f.variante_id is null), f.criado_em, f.id), '[]'::jsonb)
                     from public.fotos_produto f
                     where f.produto_id = d.id and f.substituida_em is null and (f.variante_id is null or f.variante_id = v.id)))
         order by d.nome, v.nome, v.id), '[]'::jsonb)
  from com_estoque e
  join do_site d on d.id = e.produto_id
  join public.variantes v on v.id = e.variante_id;
$$;

-- -----------------------------------------------------------------------------
-- O worker (só a chave secreta do servidor)
-- -----------------------------------------------------------------------------
-- Os eventos a mandar a um destino ('meta' ou 'google'), os mais antigos primeiro (até 500):
--   1) a compra: o pedido do site atendido na loja ou pago pelo site, com o início da compra registrado de quem ainda
--      consente, vira uma compra, uma vez (o identificador é o do pedido), com os destinos e os dados do início;
--   2) o que passou do prazo do destino vence (a Meta recusa o lote inteiro com evento de mais de 7 dias; o GA4 aceita até
--      72 horas para trás; uma hora de folga), e o de quem retirou o consentimento fica de fora (nunca sai), nos dois
--      destinos (o worker de um destino também limpa o outro, que pode estar sem a chave);
--   3) o que foi tentado há menos de 10 minutos espera; os devolvidos ficam marcados como tentados. O pedido vai pelo
--      identificador do evento da compra (o do pedido), nunca pelo código que a pessoa usa para consultá-lo.
create or replace function public.medicao_a_enviar(p_destino text, p_limite int default 100)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_lote jsonb;
begin
  if p_destino is null or p_destino not in ('meta', 'google') then
    raise exception 'Destino da medição desconhecido' using errcode = '22023';
  end if;

  insert into privado.loja_medicao_eventos (id, organizacao_id, visitante, tipo, quando, url, pedido_id, valor_centavos, itens, ip, navegador, fbp, fbc, sessao)
  select p.id, i.organizacao_id, i.visitante, 'compra', x.quando, regexp_replace(i.url, '^(https://[^/]+).*$', '\1') || '/loja/pedido',
         p.id, p.total_centavos, i.itens, i.ip, i.navegador, i.fbp, i.fbc, i.sessao
  from privado.loja_medicao_eventos i
  join public.loja_pedidos p on p.id = i.pedido_id
  cross join lateral (select least(p.atendido_em, (select pg.pago_em from public.loja_pagamentos pg where pg.pedido_id = p.id)) as quando) x
  where i.tipo = 'inicio_compra' and x.quando is not null and x.quando > now() - interval '167 hours'
    and privado.medicao_consentida(i.organizacao_id, i.visitante)
    and not exists (select 1 from privado.loja_medicao_eventos c where c.pedido_id = p.id and c.tipo = 'compra')
  on conflict do nothing;
  insert into privado.loja_medicao_envios (evento_id, destino)
  select c.id, s.destino
  from privado.loja_medicao_eventos c
  join privado.loja_medicao_eventos i on i.pedido_id = c.pedido_id and i.tipo = 'inicio_compra'
  join privado.loja_medicao_envios s on s.evento_id = i.id
  where c.tipo = 'compra' and not exists (select 1 from privado.loja_medicao_envios x where x.evento_id = c.id)
  on conflict do nothing;

  update privado.loja_medicao_envios s set situacao = 'vencido', atualizado_em = now()
  from privado.loja_medicao_eventos e
  where e.id = s.evento_id and s.situacao = 'pendente'
    and e.quando <= now() - case s.destino when 'meta' then interval '167 hours' else interval '71 hours' end;
  update privado.loja_medicao_envios s set situacao = 'sem_consentimento', atualizado_em = now()
  from privado.loja_medicao_eventos e
  where e.id = s.evento_id and s.situacao = 'pendente' and not privado.medicao_consentida(e.organizacao_id, e.visitante);
  perform privado.medicao_apagar_identificadores();

  with escolhidos as (
    select s.evento_id from privado.loja_medicao_envios s
    join privado.loja_medicao_eventos e on e.id = s.evento_id
    where s.destino = p_destino and s.situacao = 'pendente' and (s.tentado_em is null or s.tentado_em < now() - interval '10 minutes')
    order by e.quando, e.id
    limit greatest(1, least(coalesce(p_limite, 100), 500))
    for update of s skip locked
  ), marcados as (
    update privado.loja_medicao_envios s set tentado_em = now(), atualizado_em = now()
    from escolhidos x where s.evento_id = x.evento_id and s.destino = p_destino
    returning s.evento_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.id, 'tipo', e.tipo, 'quando', e.quando, 'url', e.url, 'visitante', e.visitante, 'pedido', e.pedido_id,
           'valor_centavos', e.valor_centavos, 'itens', e.itens, 'ip', e.ip, 'navegador', e.navegador, 'fbp', e.fbp, 'fbc', e.fbc,
           'sessao', e.sessao, 'consentiu', privado.medicao_consentida(e.organizacao_id, e.visitante)) order by e.quando, e.id), '[]'::jsonb)
  into v_lote
  from marcados m join privado.loja_medicao_eventos e on e.id = m.evento_id;
  return v_lote;
end;
$$;

-- O que o destino respondeu, evento a evento: enviado; recusado (não adianta repetir igual); falha (volta a pendente,
-- até 5 tentativas; depois, falhou). Só muda o envio pendente deste destino. Devolve quantos mudaram.
create or replace function public.medicao_resultado(p_destino text, p_resultados jsonb)
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r jsonb;
  v_situacao text;
  v_motivo text;
  v_mudados int := 0;
begin
  if p_destino is null or p_destino not in ('meta', 'google') or p_resultados is null or jsonb_typeof(p_resultados) <> 'array'
     or jsonb_array_length(p_resultados) > 1000 then
    raise exception 'Resultado da medição fora do formato' using errcode = '22023';
  end if;
  for r in select x from jsonb_array_elements(p_resultados) as t(x) loop
    v_situacao := r->>'situacao';
    if coalesce(r->>'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or v_situacao is null or v_situacao not in ('enviado', 'recusado', 'falha') then
      raise exception 'Resultado da medição fora do formato' using errcode = '22023';
    end if;
    v_motivo := nullif(btrim(left(regexp_replace(coalesce(r->>'motivo', ''), '[[:cntrl:]]+', ' ', 'g'), 300)), '');
    update privado.loja_medicao_envios s
    set situacao = case when v_situacao <> 'falha' then v_situacao when s.tentativas + 1 >= 5 then 'falhou' else 'pendente' end,
        tentativas = least(s.tentativas + 1, 5), motivo = v_motivo, atualizado_em = now()
    where s.evento_id = (r->>'id')::uuid and s.destino = p_destino and s.situacao = 'pendente';
    if found then
      v_mudados := v_mudados + 1;
    end if;
  end loop;
  perform privado.medicao_apagar_identificadores();
  return v_mudados;
end;
$$;

revoke all on function public.loja_medicao_consentir(uuid, uuid, boolean, text), public.loja_medicao_registrar(uuid, uuid, jsonb),
  public.loja_feed_produtos(uuid), public.medicao_a_enviar(text, int), public.medicao_resultado(text, jsonb) from public, anon, authenticated;
-- O visitante (sem login): a decisão, o evento e o catálogo do site com estoque.
grant execute on function public.loja_medicao_consentir(uuid, uuid, boolean, text), public.loja_medicao_registrar(uuid, uuid, jsonb),
  public.loja_feed_produtos(uuid) to anon, authenticated;
-- O worker da medição (a chave secreta do servidor): o resto.
grant execute on function public.medicao_a_enviar(text, int), public.medicao_resultado(text, jsonb) to service_role;
