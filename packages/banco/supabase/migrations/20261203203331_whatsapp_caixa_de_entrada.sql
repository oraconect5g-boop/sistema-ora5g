-- =============================================================================
-- WHATS-b (03/12/2026): o WhatsApp oficial (WhatsApp Cloud API, da Meta) ligado ao CRM e a caixa de entrada
-- multiatendente. O proprietário aprovou em 03/12 que a integração seja escrita inteira e DESLIGADA: nada sai nem entra
-- enquanto as chaves da Meta não estiverem no servidor e o Dono não ligar o número à rede.
-- Requisitos: ORA-WHATS-001 a ORA-WHATS-006. ORA-WHATS-007 (IA que sugere respostas) e ORA-WHATS-008 (pós-venda
-- automático e recuperação do carrinho) ficam como ganchos desligados: o modo "automatico" da conversa existe, mas
-- nenhuma função liga a automação; o gancho do worker não faz nada.
--
-- Documentação oficial lida em 03/12/2026 (as URLs completas estão no cabeçalho de apps/worker/src/whatsapp/meta.ts):
-- a verificação do aviso (hub.mode, hub.verify_token, hub.challenge) e a assinatura X-Hub-Signature-256 (HMAC-SHA256
-- do corpo com o segredo do app); os campos do aviso de mensagem (contacts[].user_id, wa_id, profile.name;
-- messages[].id, from, from_user_id, timestamp, type, text.body, referral) e do aviso de situação (statuses[].id,
-- status sent/delivered/read/failed/played, errors[]); a janela de 24 horas desde a última mensagem do cliente (dentro
-- dela, qualquer mensagem; fora, só modelo aprovado); as categorias dos modelos (utilidade, marketing, autenticação) e
-- o consentimento antes de mandar (getting opt-in).
--
--  1) Consentimento: a finalidade "servico" (os avisos do pedido e da nota pelo WhatsApp). A nota passa a ir pelo
--     WhatsApp só com ela registrada: public.nota_enviar_whatsapp recusa (OR072) e a fila do worker confere de novo
--     antes de expedir (public.whatsapp_worker_reivindicar). As duas são as do INTEG-c (20261117135133), com o
--     consentimento a mais; public.cliente_consentir é a do L5a (20261111191909), com a finalidade nova.
--  2) As tabelas, todas no esquema privado (acesso só pelas funções): o número da Meta e a rede a que o Dono o ligou,
--     os ajustes da rede, os contatos do WhatsApp, as conversas, as mensagens, a história da conversa (só inserção, e
--     cada linha também na auditoria), as etiquetas, as respostas rápidas, os modelos aprovados na Meta e a fila dos
--     avisos recebidos.
--  3) O aviso da Meta (webhook): a rota pública do site confere a assinatura e repassa o corpo com o segredo do aviso,
--     que é derivado do segredo do app (o worker grava só a impressão digital). public.whatsapp_aviso_receber (anon)
--     confere o segredo e guarda o corpo uma vez só, sem ler nada; a fila tem teto. O worker confere a assinatura de
--     novo, lê o aviso e aplica (public.whatsapp_worker_aviso_aplicar); o corpo é apagado depois.
--  4) A caixa de entrada (crm.atender: dono, gerente e vendedor; crm.gerir: dono e gerente), na loja do turno: quem
--     atende vê as conversas sem dono e as suas; a gerência, todas as da loja; a gerência da rede (crm.gerir da
--     organização, o Dono), também as que chegaram sem loja. A atribuição, a transferência de loja, as etiquetas, a
--     ligação com o cliente e o encerramento vão para a história da conversa. Resposta livre só com a janela de 24
--     horas aberta, na conversa que o cliente começou; modelo só de utilidade, aprovado na Meta, com a finalidade
--     escolhida pelo Dono (pedido, nota ou pós-venda) e o consentimento registrado da finalidade; no máximo 2 modelos
--     por cliente em 24 horas e 30 por pessoa por hora (o Dono ajusta até 5 e 60): um cliente de cada vez, nunca em
--     massa. O SLA conta da primeira mensagem do cliente sem resposta. O repasse para humano vem das palavras do
--     cliente (atendente, humano, pessoa): a conversa sobe na fila e sai do modo automático.
--  5) O worker (service_role): registra o número e a impressão do segredo do aviso, sincroniza os modelos, lê os
--     avisos, expede as mensagens da fila (a que não terminou vira "desconhecida", nunca reenvio às cegas) e apaga o
--     que passou do prazo (os corpos dos avisos em 30 dias; as mensagens das conversas encerradas, só se o Dono
--     escolher a retenção; sem escolha, nada é apagado: decisão D-048).
-- Erros novos: OR070 (a fila dos avisos está cheia), OR071 (a janela de 24 horas está fechada), OR072 (sem o
-- consentimento), OR073 (passou do limite de modelos), OR074 (o WhatsApp não está ligado ou o modelo não serve).
-- Reversão: supabase/reversao/<mesmo nome>.sql.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Consentimento: a finalidade "servico" (avisos do pedido e da nota)
-- -----------------------------------------------------------------------------
alter table public.cliente_consentimentos drop constraint cliente_consentimentos_finalidade_check;
alter table public.cliente_consentimentos add constraint cliente_consentimentos_finalidade_check
  check (finalidade in ('ofertas', 'pos_venda', 'servico'));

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
     or p_finalidade is null or p_finalidade not in ('ofertas', 'pos_venda', 'servico') or p_fonte is null or p_fonte not in ('loja', 'whatsapp', 'online', 'telefone') then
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

-- -----------------------------------------------------------------------------
-- 2. As tabelas (esquema privado; acesso só pelas funções)
-- -----------------------------------------------------------------------------
-- O número da Meta (Phone Number ID): o worker registra o da chave; o Dono liga à rede dele (ou desliga).
create table privado.whatsapp_numeros (
  phone_number_id text primary key check (phone_number_id ~ '^[0-9]{5,30}$'),
  numero_exibicao text check (numero_exibicao is null or numero_exibicao ~ '^[0-9+() -]{6,30}$'),
  organizacao_id uuid references public.organizacoes (id),
  ligado_por uuid references public.perfis_usuario (id),
  ligado_em timestamptz,
  registrado_em timestamptz not null default now(),
  modelos_sincronizados_em timestamptz,
  check ((organizacao_id is null) = (ligado_em is null) and (organizacao_id is null) = (ligado_por is null))
);
create unique index whatsapp_numeros_organizacao on privado.whatsapp_numeros (organizacao_id) where organizacao_id is not null;
create index whatsapp_numeros_ligado_por on privado.whatsapp_numeros (ligado_por);

-- Os ajustes da rede (sem linha, valem os padrões de privado.whatsapp_ajustes_da_rede).
create table privado.whatsapp_configuracoes (
  organizacao_id uuid primary key references public.organizacoes (id),
  unidade_padrao_id uuid,
  sla_minutos int not null default 15 check (sla_minutos between 1 and 1440),
  modelos_por_cliente_dia int not null default 2 check (modelos_por_cliente_dia between 1 and 5),
  modelos_por_atendente_hora int not null default 30 check (modelos_por_atendente_hora between 1 and 60),
  palavras_humano text[] not null default array['atendente', 'humano', 'pessoa']
    check (cardinality(palavras_humano) between 1 and 10),
  retencao_dias int check (retencao_dias is null or retencao_dias between 90 and 3650),
  atualizado_por uuid not null references public.perfis_usuario (id),
  atualizado_em timestamptz not null default now(),
  foreign key (unidade_padrao_id, organizacao_id) references public.unidades (id, organizacao_id)
);
create index whatsapp_configuracoes_unidade_padrao on privado.whatsapp_configuracoes (unidade_padrao_id, organizacao_id);
create index whatsapp_configuracoes_atualizado_por on privado.whatsapp_configuracoes (atualizado_por);

-- Quem escreve pelo WhatsApp: o identificador da Meta (user_id, o BSUID), o wa_id (o número, que pode faltar), o
-- telefone do Brasil tirado dele e o cliente da rede (ligado sozinho só quando um único cliente ativo tem o número).
create table privado.whatsapp_contatos (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references public.organizacoes (id),
  usuario_whatsapp text check (usuario_whatsapp is null or (length(usuario_whatsapp) between 3 and 100 and usuario_whatsapp ~ '^[!-~]+$')),
  wa_id text check (wa_id is null or wa_id ~ '^[0-9]{8,15}$'),
  telefone text check (telefone is null or telefone ~ '^[1-9]{2}9?[0-9]{8}$'),
  nome_perfil text check (nome_perfil is null or length(nome_perfil) between 1 and 120),
  cliente_id uuid,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  check (usuario_whatsapp is not null or wa_id is not null),
  foreign key (cliente_id, organizacao_id) references public.clientes (id, organizacao_id)
);
create unique index whatsapp_contatos_usuario on privado.whatsapp_contatos (organizacao_id, usuario_whatsapp) where usuario_whatsapp is not null;
create unique index whatsapp_contatos_wa_id on privado.whatsapp_contatos (organizacao_id, wa_id) where wa_id is not null;
create index whatsapp_contatos_telefone on privado.whatsapp_contatos (organizacao_id, telefone) where telefone is not null;
create index whatsapp_contatos_cliente on privado.whatsapp_contatos (cliente_id, organizacao_id);

-- A conversa: uma aberta por contato. Loja nula = chegou sem loja (a gerência da rede escolhe). O modo "automatico"
-- é o gancho do ORA-WHATS-007 (nenhuma função o liga hoje); o repasse para humano sempre volta ao "humano".
create table privado.whatsapp_conversas (
  id uuid primary key default gen_random_uuid(),
  numero bigint generated always as identity unique,
  organizacao_id uuid not null references public.organizacoes (id),
  unidade_id uuid,
  contato_id uuid not null references privado.whatsapp_contatos (id),
  atendente_id uuid references public.perfis_usuario (id),
  situacao text not null default 'aberta' check (situacao in ('aberta', 'encerrada')),
  modo text not null default 'humano' check (modo in ('humano', 'automatico')),
  pede_humano boolean not null default false,
  aguardando_desde timestamptz,
  ultima_entrada_em timestamptz,
  ultima_mensagem_em timestamptz not null default now(),
  origem text not null default 'organico' check (origem in ('organico', 'anuncio', 'loja')),
  campanha jsonb check (campanha is null or jsonb_typeof(campanha) = 'object'),
  aberta_em timestamptz not null default now(),
  encerrada_em timestamptz,
  encerrada_por uuid references public.perfis_usuario (id),
  check ((situacao = 'encerrada') = (encerrada_em is not null)),
  foreign key (unidade_id, organizacao_id) references public.unidades (id, organizacao_id)
);
create unique index whatsapp_conversas_uma_aberta on privado.whatsapp_conversas (contato_id) where situacao = 'aberta';
create index whatsapp_conversas_contato on privado.whatsapp_conversas (contato_id, aberta_em desc);
create index whatsapp_conversas_caixa on privado.whatsapp_conversas (unidade_id, organizacao_id, situacao, ultima_mensagem_em desc);
create index whatsapp_conversas_sem_loja on privado.whatsapp_conversas (organizacao_id, ultima_mensagem_em desc) where unidade_id is null;
create index whatsapp_conversas_atendente on privado.whatsapp_conversas (atendente_id);
create index whatsapp_conversas_encerrada_por on privado.whatsapp_conversas (encerrada_por);

-- Os modelos de mensagem da conta na Meta (sincronizados pelo worker). Só os de utilidade aprovados, com a finalidade
-- escolhida pelo Dono, podem ser usados. parametros: os nomes das variáveis do corpo, na ordem ("1", "2" ou nomes).
create table privado.whatsapp_modelos (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references public.organizacoes (id),
  nome text not null check (length(nome) <= 512 and nome ~ '^[a-z0-9_]+$'),
  idioma text not null check (idioma ~ '^[a-z]{2,3}(_[A-Za-z]{2,4})?$'),
  id_na_meta text check (id_na_meta is null or id_na_meta ~ '^[0-9]{1,30}$'),
  categoria text not null check (categoria ~ '^[A-Z_]{3,30}$'),
  situacao_na_meta text not null check (situacao_na_meta ~ '^[A-Z_]{3,30}$'),
  formato text not null default 'POSITIONAL' check (formato in ('POSITIONAL', 'NAMED')),
  corpo text check (corpo is null or length(corpo) <= 1024),
  parametros text[] not null default '{}' check (cardinality(parametros) <= 20),
  cabecalho text not null default 'nenhum' check (cabecalho in ('nenhum', 'texto', 'documento', 'imagem', 'video', 'outro')),
  extras_com_variavel boolean not null default false,
  finalidade text check (finalidade in ('pedido', 'nota', 'pos_venda')),
  finalidade_por uuid references public.perfis_usuario (id),
  sincronizado_em timestamptz not null default now(),
  unique (organizacao_id, nome, idioma),
  check (finalidade is null or (categoria = 'UTILITY' and finalidade_por is not null))
);
create unique index whatsapp_modelos_finalidade on privado.whatsapp_modelos (organizacao_id, finalidade) where finalidade is not null;
create index whatsapp_modelos_finalidade_por on privado.whatsapp_modelos (finalidade_por);

-- As mensagens. Entrada: o que o cliente mandou (o texto ou a legenda; mídia não é baixada). Saída: a fila do worker
-- (texto dentro da janela ou modelo), com a chave contra o envio duplo e o id da Meta depois de aceita.
create table privado.whatsapp_mensagens (
  id bigint generated always as identity primary key,
  organizacao_id uuid not null references public.organizacoes (id),
  conversa_id uuid not null references privado.whatsapp_conversas (id),
  direcao text not null check (direcao in ('entrada', 'saida')),
  tipo text not null check (tipo in ('texto', 'modelo', 'imagem', 'audio', 'video', 'documento', 'figurinha', 'localizacao',
    'contato', 'reacao', 'botao', 'interativo', 'pedido', 'outro')),
  texto text check (texto is null or length(texto) <= 4096),
  modelo_id uuid references privado.whatsapp_modelos (id),
  parametros jsonb check (parametros is null or jsonb_typeof(parametros) = 'array'),
  provedor_id text unique check (provedor_id is null or provedor_id ~ '^[!-~]{1,200}$'),
  situacao text not null check (situacao in ('recebida', 'na_fila', 'enviando', 'aceita', 'entregue', 'lida', 'falhou', 'desconhecida')),
  erro text check (erro is null or length(erro) <= 300),
  autor_id uuid references public.perfis_usuario (id),
  chave text check (chave is null or length(chave) between 8 and 80),
  tentativas int not null default 0,
  enviando_desde timestamptz,
  ocorrido_em timestamptz not null default now(),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (organizacao_id, chave),
  check ((direcao = 'entrada') = (situacao = 'recebida')),
  check (tipo <> 'modelo' or modelo_id is not null)
);
create index whatsapp_mensagens_conversa on privado.whatsapp_mensagens (conversa_id, id desc);
create index whatsapp_mensagens_fila on privado.whatsapp_mensagens (situacao, id) where situacao in ('na_fila', 'enviando');
create index whatsapp_mensagens_modelo on privado.whatsapp_mensagens (modelo_id);
create index whatsapp_mensagens_autor on privado.whatsapp_mensagens (autor_id, criado_em);

-- A história da conversa: quem fez o quê e quando (só inserção; cada linha vai também para a auditoria).
create table privado.whatsapp_conversa_eventos (
  id bigint generated always as identity primary key,
  organizacao_id uuid not null references public.organizacoes (id),
  conversa_id uuid not null references privado.whatsapp_conversas (id),
  tipo text not null check (tipo in ('aberta', 'assumida', 'atribuida', 'devolvida', 'transferida', 'encerrada',
    'etiqueta_posta', 'etiqueta_tirada', 'repasse_humano', 'cliente_ligado')),
  detalhe text check (detalhe is null or length(detalhe) <= 300),
  de text check (de is null or length(de) <= 200),
  para text check (para is null or length(para) <= 200),
  usuario_id uuid references public.perfis_usuario (id),
  ocorrido_em timestamptz not null default clock_timestamp()
);
create index whatsapp_conversa_eventos_conversa on privado.whatsapp_conversa_eventos (conversa_id, id desc);
create index whatsapp_conversa_eventos_organizacao on privado.whatsapp_conversa_eventos (organizacao_id);
create index whatsapp_conversa_eventos_usuario on privado.whatsapp_conversa_eventos (usuario_id);
create trigger whatsapp_conversa_eventos_so_insercao before update or delete on privado.whatsapp_conversa_eventos
  for each row execute function privado.so_insercao();
create trigger whatsapp_conversa_eventos_sem_truncate before truncate on privado.whatsapp_conversa_eventos
  for each statement execute function privado.so_insercao();
create trigger whatsapp_conversa_eventos_auditar after insert on privado.whatsapp_conversa_eventos
  for each row execute function privado.auditar_mudanca();

-- As etiquetas da rede e as de cada conversa.
create table privado.whatsapp_etiquetas (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references public.organizacoes (id),
  nome text not null check (length(nome) between 2 and 30),
  cor text not null default 'cinza' check (cor in ('cinza', 'azul', 'verde', 'amarelo', 'vermelho', 'roxo')),
  ativa boolean not null default true,
  criada_por uuid not null references public.perfis_usuario (id),
  criada_em timestamptz not null default now()
);
create unique index whatsapp_etiquetas_nome on privado.whatsapp_etiquetas (organizacao_id, lower(nome));
create index whatsapp_etiquetas_criada_por on privado.whatsapp_etiquetas (criada_por);

create table privado.whatsapp_conversa_etiquetas (
  conversa_id uuid not null references privado.whatsapp_conversas (id),
  etiqueta_id uuid not null references privado.whatsapp_etiquetas (id),
  posta_por uuid not null references public.perfis_usuario (id),
  posta_em timestamptz not null default now(),
  primary key (conversa_id, etiqueta_id)
);
create index whatsapp_conversa_etiquetas_etiqueta on privado.whatsapp_conversa_etiquetas (etiqueta_id);
create index whatsapp_conversa_etiquetas_posta_por on privado.whatsapp_conversa_etiquetas (posta_por);

-- As respostas rápidas: da loja (unidade) ou da rede inteira (unidade nula, só o Dono).
create table privado.whatsapp_respostas_rapidas (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references public.organizacoes (id),
  unidade_id uuid,
  atalho text not null check (atalho ~ '^[a-z0-9_-]{2,20}$'),
  texto text not null check (length(texto) between 2 and 1000),
  ativa boolean not null default true,
  atualizada_por uuid not null references public.perfis_usuario (id),
  atualizada_em timestamptz not null default now(),
  foreign key (unidade_id, organizacao_id) references public.unidades (id, organizacao_id)
);
create unique index whatsapp_respostas_rapidas_atalho on privado.whatsapp_respostas_rapidas
  (organizacao_id, coalesce(unidade_id, '00000000-0000-0000-0000-000000000000'::uuid), atalho);
create index whatsapp_respostas_rapidas_unidade on privado.whatsapp_respostas_rapidas (unidade_id, organizacao_id);
create index whatsapp_respostas_rapidas_atualizada_por on privado.whatsapp_respostas_rapidas (atualizada_por);

-- A fila dos avisos da Meta: o corpo como chegou (até 3 MB, o máximo da Meta) e a assinatura, uma vez só (pela impressão
-- digital do corpo). Depois de aplicado, o corpo é apagado e fica o resumo (só contagens).
create table privado.whatsapp_avisos (
  id bigint generated always as identity primary key,
  impressao bytea not null unique check (length(impressao) = 32),
  corpo text check (corpo is null or octet_length(corpo) <= 3145728),
  assinatura text check (assinatura is null or assinatura ~ '^sha256=[0-9a-f]{64}$'),
  situacao text not null default 'na_fila' check (situacao in ('na_fila', 'processando', 'processado', 'recusado')),
  recebido_em timestamptz not null default now(),
  reservado_ate timestamptz,
  tentativas int not null default 0,
  processado_em timestamptz,
  resumo jsonb check (resumo is null or jsonb_typeof(resumo) = 'object'),
  erro text check (erro is null or length(erro) <= 200),
  check (situacao in ('na_fila', 'processando') or corpo is null)
);
create index whatsapp_avisos_fila on privado.whatsapp_avisos (situacao, id) where situacao in ('na_fila', 'processando');
create index whatsapp_avisos_recebido on privado.whatsapp_avisos (recebido_em) where situacao in ('processado', 'recusado');

alter table privado.whatsapp_numeros enable row level security;
alter table privado.whatsapp_configuracoes enable row level security;
alter table privado.whatsapp_contatos enable row level security;
alter table privado.whatsapp_conversas enable row level security;
alter table privado.whatsapp_modelos enable row level security;
alter table privado.whatsapp_mensagens enable row level security;
alter table privado.whatsapp_conversa_eventos enable row level security;
alter table privado.whatsapp_etiquetas enable row level security;
alter table privado.whatsapp_conversa_etiquetas enable row level security;
alter table privado.whatsapp_respostas_rapidas enable row level security;
alter table privado.whatsapp_avisos enable row level security;
revoke all on privado.whatsapp_numeros, privado.whatsapp_configuracoes, privado.whatsapp_contatos, privado.whatsapp_conversas,
  privado.whatsapp_modelos, privado.whatsapp_mensagens, privado.whatsapp_conversa_eventos, privado.whatsapp_etiquetas,
  privado.whatsapp_conversa_etiquetas, privado.whatsapp_respostas_rapidas, privado.whatsapp_avisos from public, anon, authenticated;
comment on table privado.whatsapp_numeros is 'WHATS-b: o número da Meta e a rede a que o Dono o ligou. Acesso só pelas funções atendimento_* e whatsapp_worker_* (RLS ligado, sem política).';
comment on table privado.whatsapp_configuracoes is 'WHATS-b: os ajustes do WhatsApp de cada rede. Acesso só pelas funções atendimento_* e whatsapp_worker_* (RLS ligado, sem política).';
comment on table privado.whatsapp_contatos is 'WHATS-b: os contatos do WhatsApp. Acesso só pelas funções atendimento_* e whatsapp_worker_* (RLS ligado, sem política).';
comment on table privado.whatsapp_conversas is 'WHATS-b: as conversas da caixa de entrada. Acesso só pelas funções atendimento_* e whatsapp_worker_* (RLS ligado, sem política).';
comment on table privado.whatsapp_modelos is 'WHATS-b: os modelos de mensagem da conta na Meta. Acesso só pelas funções atendimento_* e whatsapp_worker_* (RLS ligado, sem política).';
comment on table privado.whatsapp_mensagens is 'WHATS-b: as mensagens e a fila de saída. Acesso só pelas funções atendimento_* e whatsapp_worker_* (RLS ligado, sem política).';
comment on table privado.whatsapp_conversa_eventos is 'WHATS-b: a história de cada conversa, só inserção. Acesso só pelas funções atendimento_* e whatsapp_worker_* (RLS ligado, sem política).';
comment on table privado.whatsapp_etiquetas is 'WHATS-b: as etiquetas da rede. Acesso só pelas funções atendimento_* (RLS ligado, sem política).';
comment on table privado.whatsapp_conversa_etiquetas is 'WHATS-b: as etiquetas de cada conversa. Acesso só pelas funções atendimento_* (RLS ligado, sem política).';
comment on table privado.whatsapp_respostas_rapidas is 'WHATS-b: as respostas rápidas da loja e da rede. Acesso só pelas funções atendimento_* (RLS ligado, sem política).';
comment on table privado.whatsapp_avisos is 'WHATS-b: a fila dos avisos da Meta. Acesso só por whatsapp_aviso_receber e pelas funções whatsapp_worker_* (RLS ligado, sem política).';

-- -----------------------------------------------------------------------------
-- 3. Auxiliares (sem acesso pela API)
-- -----------------------------------------------------------------------------
-- Telefone do Brasil (DDD e número, sem o 55) a partir do wa_id. O wa_id de celular antigo pode vir sem o nono dígito
-- (55, DDD e 8 dígitos começando por 6 a 9): o 9 volta. Fixo (2 a 5) fica com 10 dígitos. Fora do Brasil, nada.
create or replace function privado.whatsapp_telefone_do_wa_id(p_wa_id text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_wa_id ~ '^55[1-9]{2}9[0-9]{8}$' then substr(p_wa_id, 3)
    when p_wa_id ~ '^55[1-9]{2}[6-9][0-9]{7}$' then substr(p_wa_id, 3, 2) || '9' || substr(p_wa_id, 5)
    when p_wa_id ~ '^55[1-9]{2}[2-5][0-9]{7}$' then substr(p_wa_id, 3)
  end;
$$;

-- Os ajustes da rede, com os padrões quando o Dono ainda não gravou nada.
create or replace function privado.whatsapp_ajustes_da_rede(p_organizacao uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'sla_minutos', coalesce(c.sla_minutos, 15),
    'modelos_por_cliente_dia', coalesce(c.modelos_por_cliente_dia, 2),
    'modelos_por_atendente_hora', coalesce(c.modelos_por_atendente_hora, 30),
    'palavras_humano', to_jsonb(coalesce(c.palavras_humano, array['atendente', 'humano', 'pessoa'])),
    'retencao_dias', c.retencao_dias,
    'unidade_padrao_id', c.unidade_padrao_id)
  from (select p_organizacao as id) o
  left join privado.whatsapp_configuracoes c on c.organizacao_id = o.id;
$$;

create or replace function privado.whatsapp_nome(p_usuario uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select left(p.nome, 200) from public.perfis_usuario p where p.id = p_usuario;
$$;

-- O cliente pediu uma pessoa? Palavra inteira, sem acento e sem diferença de maiúsculas.
create or replace function privado.whatsapp_pede_humano(p_texto text, p_palavras text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_texto, '') <> '' and exists (
    select 1 from unnest(p_palavras) w
    where w ~ '^[a-z]{3,20}$'
      and translate(lower(p_texto), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc') ~ ('(^|[^a-z0-9])' || w || '([^a-z0-9]|$)'));
$$;

-- A loja que recebe a conversa nova: a da última conversa do contato; senão, a da última compra do cliente; senão, a
-- loja padrão da rede; senão, nenhuma (a gerência da rede escolhe).
create or replace function privado.whatsapp_rotear(p_organizacao uuid, p_contato uuid, p_cliente uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select c.unidade_id from privado.whatsapp_conversas c join public.unidades u on u.id = c.unidade_id and u.status = 'ativa'
     where c.contato_id = p_contato and c.unidade_id is not null order by c.aberta_em desc limit 1),
    (select v.unidade_id from public.vendas v join public.unidades u on u.id = v.unidade_id and u.status = 'ativa'
     where p_cliente is not null and v.cliente_id = p_cliente and v.organizacao_id = p_organizacao and v.situacao = 'concluida'
     order by v.concluida_em desc nulls last limit 1),
    (select c.unidade_padrao_id from privado.whatsapp_configuracoes c join public.unidades u on u.id = c.unidade_padrao_id and u.status = 'ativa'
     where c.organizacao_id = p_organizacao));
$$;

-- O contato de quem escreveu (pelo user_id, pelo wa_id ou pelo telefone), criado na primeira vez. O cliente da rede é
-- ligado sozinho só quando um único cliente ativo tem este telefone.
create or replace function privado.whatsapp_contato(p_organizacao uuid, p_usuario text, p_wa_id text, p_nome text)
returns privado.whatsapp_contatos
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_usuario text := case when length(p_usuario) between 3 and 100 and p_usuario ~ '^[!-~]+$' then p_usuario end;
  v_wa_id text := case when p_wa_id ~ '^[0-9]{8,15}$' then p_wa_id end;
  v_telefone text := privado.whatsapp_telefone_do_wa_id(case when p_wa_id ~ '^[0-9]{8,15}$' then p_wa_id end);
  v_nome text := nullif(left(regexp_replace(trim(coalesce(p_nome, '')), '\s+', ' ', 'g'), 120), '');
  v_contato privado.whatsapp_contatos;
  v_cliente uuid;
begin
  if v_usuario is null and v_wa_id is null then
    raise exception 'Contato sem identificação' using errcode = '22023';
  end if;
  select * into v_contato from privado.whatsapp_contatos c
  where c.organizacao_id = p_organizacao
    and ((v_usuario is not null and c.usuario_whatsapp = v_usuario) or (v_wa_id is not null and c.wa_id = v_wa_id)
         or (v_telefone is not null and c.telefone = v_telefone))
  order by (c.usuario_whatsapp is not distinct from v_usuario) desc, (c.wa_id is not distinct from v_wa_id) desc, c.criado_em
  limit 1
  for update;
  if v_contato.id is null then
    select (array_agg(c.id))[1] into v_cliente
    from public.clientes c join privado.cliente_dados d on d.cliente_id = c.id
    where v_telefone is not null and c.organizacao_id = p_organizacao and c.situacao = 'ativo' and d.telefone = v_telefone
    having count(*) = 1;
    insert into privado.whatsapp_contatos (organizacao_id, usuario_whatsapp, wa_id, telefone, nome_perfil, cliente_id)
    values (p_organizacao, v_usuario, v_wa_id, v_telefone, v_nome, v_cliente)
    returning * into v_contato;
  else
    update privado.whatsapp_contatos c set
      usuario_whatsapp = coalesce(c.usuario_whatsapp, case when not exists (
        select 1 from privado.whatsapp_contatos o where o.organizacao_id = c.organizacao_id and o.usuario_whatsapp = v_usuario) then v_usuario end),
      wa_id = coalesce(c.wa_id, case when not exists (
        select 1 from privado.whatsapp_contatos o where o.organizacao_id = c.organizacao_id and o.wa_id = v_wa_id) then v_wa_id end),
      telefone = coalesce(c.telefone, v_telefone),
      nome_perfil = coalesce(v_nome, c.nome_perfil),
      atualizado_em = now()
    where c.id = v_contato.id
    returning * into v_contato;
  end if;
  return v_contato;
end;
$$;

create or replace function privado.whatsapp_conversa_evento(p_conversa privado.whatsapp_conversas, p_tipo text, p_detalhe text, p_de text, p_para text)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  insert into privado.whatsapp_conversa_eventos (organizacao_id, conversa_id, tipo, detalhe, de, para, usuario_id)
  values (p_conversa.organizacao_id, p_conversa.id, p_tipo, left(p_detalhe, 300), left(p_de, 200), left(p_para, 200), (select auth.uid()));
$$;

-- A conversa que quem chama pode ver, na loja do turno: a gerência da loja vê todas as da loja; quem atende, as sem
-- dono e as suas; a gerência da rede (crm.gerir da organização), também as sem loja. Senão, "não encontrada".
create or replace function privado.whatsapp_conversa_de_quem_chama(p_conversa uuid)
returns privado.whatsapp_conversas
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  v_conversa privado.whatsapp_conversas;
begin
  if v_unidade is null or not public.tem_permissao('crm.atender', v_unidade) then
    raise exception 'Seu papel não atende clientes nesta loja' using errcode = '42501';
  end if;
  select * into v_conversa from privado.whatsapp_conversas c where c.id = p_conversa;
  if v_conversa.id is null
     or v_conversa.organizacao_id is distinct from (select u.organizacao_id from public.unidades u where u.id = v_unidade)
     or not coalesce((v_conversa.unidade_id = v_unidade
                       and (public.tem_permissao('crm.gerir', v_unidade) or v_conversa.atendente_id is null or v_conversa.atendente_id = (select auth.uid())))
                      or (v_conversa.unidade_id is null and v_conversa.organizacao_id in (select privado.organizacoes_com_permissao('crm.gerir'))), false) then
    raise exception 'Conversa não encontrada' using errcode = 'P0002';
  end if;
  return v_conversa;
end;
$$;

-- Para responder ou mandar modelo: a conversa aberta e com loja; sem dono, passa a ser de quem age (assumida).
create or replace function privado.whatsapp_conversa_para_agir(p_conversa privado.whatsapp_conversas)
returns privado.whatsapp_conversas
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_eu uuid := (select auth.uid());
  v_conversa privado.whatsapp_conversas := p_conversa;
begin
  if v_conversa.situacao <> 'aberta' then
    raise exception 'A conversa está encerrada' using errcode = '22023';
  end if;
  if v_conversa.unidade_id is null then
    raise exception 'Escolha a loja da conversa antes de responder' using errcode = '22023';
  end if;
  if v_conversa.atendente_id is null then
    update privado.whatsapp_conversas c set atendente_id = v_eu, modo = 'humano', pede_humano = false
    where c.id = v_conversa.id returning * into v_conversa;
    perform privado.whatsapp_conversa_evento(v_conversa, 'assumida', null, null, privado.whatsapp_nome(v_eu));
  end if;
  return v_conversa;
end;
$$;

-- Põe um modelo na fila: só de utilidade, aprovado na Meta, com a finalidade escolhida pelo Dono (a nota vai pela tela
-- da venda), para o cliente ligado à conversa, com o consentimento da finalidade e no número do cadastro, dentro dos
-- limites (por cliente em 24 horas e por pessoa por hora). O texto guardado é o corpo com os campos preenchidos.
create or replace function privado.whatsapp_modelo_na_fila(p_conversa privado.whatsapp_conversas, p_modelo uuid, p_parametros jsonb, p_chave text)
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_eu uuid := (select auth.uid());
  v_modelo privado.whatsapp_modelos;
  v_contato privado.whatsapp_contatos;
  v_telefone_cliente text;
  v_ajustes jsonb := privado.whatsapp_ajustes_da_rede(p_conversa.organizacao_id);
  v_valores text[];
  v_texto text;
  v_id bigint;
  v_i int;
begin
  select * into v_modelo from privado.whatsapp_modelos m where m.id = p_modelo and m.organizacao_id = p_conversa.organizacao_id;
  if v_modelo.id is null or v_modelo.finalidade is null or v_modelo.finalidade = 'nota'
     or v_modelo.categoria <> 'UTILITY' or v_modelo.situacao_na_meta <> 'APPROVED' then
    raise exception 'Modelo indisponível: só os de utilidade aprovados na Meta, com a finalidade escolhida pelo Dono (a nota vai pela tela da venda)' using errcode = 'OR074';
  end if;
  select * into v_contato from privado.whatsapp_contatos c where c.id = p_conversa.contato_id;
  if v_contato.cliente_id is null then
    raise exception 'Ligue a conversa ao cadastro do cliente: o modelo só vai com o consentimento registrado' using errcode = 'OR072';
  end if;
  perform pg_advisory_xact_lock(privado.trava_da_chave('whatsapp_modelos', p_conversa.organizacao_id, v_contato.cliente_id::text));
  if not privado.cliente_pode_contatar(v_contato.cliente_id, 'whatsapp', case v_modelo.finalidade when 'pos_venda' then 'pos_venda' else 'servico' end) then
    raise exception 'O cliente não autorizou receber esta mensagem pelo WhatsApp: registre o consentimento na ficha do cliente' using errcode = 'OR072';
  end if;
  select d.telefone into v_telefone_cliente from privado.cliente_dados d where d.cliente_id = v_contato.cliente_id;
  if v_contato.telefone is null or v_contato.telefone is distinct from v_telefone_cliente then
    raise exception 'O WhatsApp desta conversa não é o do cadastro do cliente: o consentimento vale para o número do cadastro' using errcode = 'OR072';
  end if;
  if p_parametros is null or jsonb_typeof(p_parametros) <> 'array' or jsonb_array_length(p_parametros) <> cardinality(v_modelo.parametros)
     or exists (select 1 from jsonb_array_elements(p_parametros) x where jsonb_typeof(x) <> 'string') then
    raise exception 'Preencha todos os campos do modelo' using errcode = '22023';
  end if;
  select coalesce(array_agg(nullif(regexp_replace(trim(x.v), '\s+', ' ', 'g'), '') order by x.n), '{}') into v_valores
  from jsonb_array_elements_text(p_parametros) with ordinality as x(v, n);
  if exists (select 1 from unnest(v_valores) v where v is null or length(v) > 200) then
    raise exception 'Cada campo do modelo leva de 1 a 200 letras' using errcode = '22023';
  end if;
  if (select count(*) from privado.whatsapp_mensagens m
      join privado.whatsapp_conversas c on c.id = m.conversa_id
      join privado.whatsapp_contatos k on k.id = c.contato_id
      where k.cliente_id = v_contato.cliente_id and m.direcao = 'saida' and m.tipo = 'modelo' and m.situacao <> 'falhou'
        and m.criado_em > now() - interval '24 hours') >= (v_ajustes ->> 'modelos_por_cliente_dia')::int then
    raise exception 'Este cliente já recebeu o máximo de modelos em 24 horas' using errcode = 'OR073';
  end if;
  if (select count(*) from privado.whatsapp_mensagens m
      where m.autor_id = v_eu and m.tipo = 'modelo' and m.criado_em > now() - interval '1 hour') >= (v_ajustes ->> 'modelos_por_atendente_hora')::int then
    raise exception 'Você chegou ao limite de modelos por hora: um cliente de cada vez, nunca em massa' using errcode = 'OR073';
  end if;
  v_texto := coalesce(v_modelo.corpo, v_modelo.nome);
  for v_i in 1 .. cardinality(v_modelo.parametros) loop
    v_texto := replace(v_texto, '{{' || v_modelo.parametros[v_i] || '}}', v_valores[v_i]);
  end loop;
  insert into privado.whatsapp_mensagens (organizacao_id, conversa_id, direcao, tipo, texto, modelo_id, parametros, situacao, autor_id, chave)
  values (p_conversa.organizacao_id, p_conversa.id, 'saida', 'modelo', left(v_texto, 4096), v_modelo.id, to_jsonb(v_valores), 'na_fila', v_eu, p_chave)
  returning id into v_id;
  update privado.whatsapp_conversas c set ultima_mensagem_em = now(), aguardando_desde = null where c.id = p_conversa.id;
  return v_id;
end;
$$;

-- A mensagem já pedida com esta chave (o clique repetido devolve a mesma); a chave de outra conversa é recusada.
create or replace function privado.whatsapp_mensagem_da_chave(p_organizacao uuid, p_chave text, p_conversa uuid)
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_existente privado.whatsapp_mensagens;
begin
  if p_chave is null or length(trim(p_chave)) not between 8 and 80 then
    raise exception 'Chave do formulário obrigatória' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(privado.trava_da_chave('whatsapp_mensagens', p_organizacao, trim(p_chave)));
  select * into v_existente from privado.whatsapp_mensagens m where m.organizacao_id = p_organizacao and m.chave = trim(p_chave);
  if v_existente.id is not null and v_existente.conversa_id is distinct from p_conversa then
    raise exception 'Chave de idempotência já usada em outra mensagem' using errcode = 'OR004';
  end if;
  return v_existente.id;
end;
$$;

revoke all on function privado.whatsapp_telefone_do_wa_id(text), privado.whatsapp_ajustes_da_rede(uuid), privado.whatsapp_nome(uuid),
  privado.whatsapp_pede_humano(text, text[]), privado.whatsapp_rotear(uuid, uuid, uuid), privado.whatsapp_contato(uuid, text, text, text),
  privado.whatsapp_conversa_evento(privado.whatsapp_conversas, text, text, text, text), privado.whatsapp_conversa_de_quem_chama(uuid),
  privado.whatsapp_conversa_para_agir(privado.whatsapp_conversas), privado.whatsapp_modelo_na_fila(privado.whatsapp_conversas, uuid, jsonb, text),
  privado.whatsapp_mensagem_da_chave(uuid, text, uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. O aviso da Meta (anon: a rota pública do site repassa com o segredo do aviso)
-- -----------------------------------------------------------------------------
-- Guarda o corpo como chegou, uma vez só. Não lê nada: quem lê é o worker, depois de conferir a assinatura de novo.
-- Devolve "guardado" ou "repetido". Com a fila cheia (5.000 à espera), recusa (OR070): a Meta tenta de novo depois.
create or replace function public.whatsapp_aviso_receber(p_token text, p_corpo text, p_assinatura text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not privado.segredo_confere('whatsapp_aviso', p_token) then
    raise exception 'Segredo do aviso não confere' using errcode = '42501';
  end if;
  if p_corpo is null or octet_length(p_corpo) not between 2 and 3145728 or coalesce(p_assinatura, '') !~ '^sha256=[0-9a-f]{64}$' then
    raise exception 'Aviso inválido' using errcode = '22023';
  end if;
  if (select count(*) from (select 1 from privado.whatsapp_avisos a where a.situacao in ('na_fila', 'processando') limit 5000) x) >= 5000 then
    raise exception 'A fila dos avisos do WhatsApp está cheia' using errcode = 'OR070';
  end if;
  insert into privado.whatsapp_avisos (impressao, corpo, assinatura)
  values (sha256(convert_to(p_corpo, 'UTF8')), p_corpo, p_assinatura)
  on conflict (impressao) do nothing;
  return case when found then 'guardado' else 'repetido' end;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. A caixa de entrada (crm.atender e crm.gerir, na loja do turno)
-- -----------------------------------------------------------------------------
-- A lista. p_filtro: "minhas", "sem_dono", "loja" (gerência), "sem_loja" (gerência da rede), "encerradas" (dos
-- últimos 30 dias) ou "cliente" (p_cliente: as conversas do cliente que quem chama pode ver, com os modelos que servem
-- para começar uma). Sem filtro: a gerência vê a loja; quem atende, as suas e as sem dono.
create or replace function public.atendimento_caixa(p_filtro text, p_cliente uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_eu uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_gerencia boolean;
  v_rede boolean;
  v_ajustes jsonb;
  v_sla interval;
  v_filtro text := coalesce(nullif(p_filtro, ''), 'padrao');
  v_cliente jsonb;
begin
  if v_unidade is null or not public.tem_permissao('crm.atender', v_unidade) then
    raise exception 'Seu papel não atende clientes nesta loja' using errcode = '42501';
  end if;
  if v_filtro not in ('padrao', 'minhas', 'sem_dono', 'loja', 'sem_loja', 'encerradas', 'cliente') or (v_filtro = 'cliente') <> (p_cliente is not null) then
    raise exception 'Filtro inválido' using errcode = '22023';
  end if;
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  v_gerencia := public.tem_permissao('crm.gerir', v_unidade);
  v_rede := v_organizacao in (select privado.organizacoes_com_permissao('crm.gerir'));
  v_ajustes := privado.whatsapp_ajustes_da_rede(v_organizacao);
  v_sla := make_interval(mins => (v_ajustes ->> 'sla_minutos')::int);
  if p_cliente is not null then
    select jsonb_build_object('id', c.id, 'numero', c.numero, 'nome', c.nome, 'telefone', c.telefone_mascara, 'ativo', c.situacao = 'ativo',
             'servico', privado.cliente_pode_contatar(c.id, 'whatsapp', 'servico'), 'pos_venda', privado.cliente_pode_contatar(c.id, 'whatsapp', 'pos_venda'))
    into v_cliente
    from public.clientes c where c.id = p_cliente and c.organizacao_id = v_organizacao;
  end if;
  return jsonb_build_object(
    'gerencia', v_gerencia,
    'rede', v_rede,
    'ligado', exists (select 1 from privado.whatsapp_numeros n where n.organizacao_id = v_organizacao),
    'sla_minutos', (v_ajustes ->> 'sla_minutos')::int,
    'cliente', v_cliente,
    'modelos', case when v_cliente is null then '[]'::jsonb else (
      select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'nome', m.nome, 'finalidade', m.finalidade, 'corpo', m.corpo,
               'parametros', to_jsonb(m.parametros)) order by m.finalidade), '[]'::jsonb)
      from privado.whatsapp_modelos m
      where m.organizacao_id = v_organizacao and m.finalidade in ('pedido', 'pos_venda') and m.categoria = 'UTILITY' and m.situacao_na_meta = 'APPROVED') end,
    'contagens', (
      select jsonb_build_object(
        'minhas', count(*) filter (where c.situacao = 'aberta' and c.unidade_id = v_unidade and c.atendente_id = v_eu),
        'sem_dono', count(*) filter (where c.situacao = 'aberta' and c.unidade_id = v_unidade and c.atendente_id is null),
        'loja', count(*) filter (where v_gerencia and c.situacao = 'aberta' and c.unidade_id = v_unidade),
        'sem_loja', count(*) filter (where v_rede and c.situacao = 'aberta' and c.unidade_id is null),
        'atrasadas', count(*) filter (where c.situacao = 'aberta' and c.aguardando_desde < now() - v_sla
                                        and (c.unidade_id = v_unidade and (v_gerencia or c.atendente_id is null or c.atendente_id = v_eu)
                                             or (v_rede and c.unidade_id is null))),
        'pedem_humano', count(*) filter (where c.situacao = 'aberta' and c.pede_humano
                                           and (c.unidade_id = v_unidade and (v_gerencia or c.atendente_id is null or c.atendente_id = v_eu)
                                                or (v_rede and c.unidade_id is null))))
      from privado.whatsapp_conversas c
      where c.organizacao_id = v_organizacao and (c.unidade_id = v_unidade or c.unidade_id is null)),
    'conversas', (
      select coalesce(jsonb_agg(x.linha order by x.ordem1 desc, x.ordem2 desc, x.ordem3 nulls last, x.ordem4 desc), '[]'::jsonb)
      from (
        select jsonb_build_object(
                 'id', c.id, 'numero', c.numero,
                 'nome', coalesce(cl.nome, k.nome_perfil, 'Contato sem nome'),
                 'telefone', privado.mascara_telefone(k.telefone), 'cliente_id', k.cliente_id,
                 'atendente', privado.whatsapp_nome(c.atendente_id), 'atendente_id', c.atendente_id, 'minha', c.atendente_id = v_eu,
                 'loja', (select u.nome from public.unidades u where u.id = c.unidade_id),
                 'situacao', c.situacao, 'modo', c.modo, 'pede_humano', c.pede_humano,
                 'aguardando_desde', c.aguardando_desde, 'atrasada', c.situacao = 'aberta' and c.aguardando_desde < now() - v_sla,
                 'janela_aberta', c.ultima_entrada_em > now() - interval '24 hours',
                 'origem', c.origem, 'ultima_mensagem_em', c.ultima_mensagem_em, 'encerrada_em', c.encerrada_em,
                 'ultima', (select jsonb_build_object('direcao', m.direcao, 'tipo', m.tipo, 'texto', left(m.texto, 90), 'situacao', m.situacao)
                            from privado.whatsapp_mensagens m where m.conversa_id = c.id order by m.id desc limit 1),
                 'etiquetas', (select coalesce(jsonb_agg(jsonb_build_object('nome', e.nome, 'cor', e.cor) order by e.nome), '[]'::jsonb)
                               from privado.whatsapp_conversa_etiquetas ce join privado.whatsapp_etiquetas e on e.id = ce.etiqueta_id
                               where ce.conversa_id = c.id)) as linha,
               c.pede_humano as ordem1,
               (c.situacao = 'aberta' and c.aguardando_desde < now() - v_sla) as ordem2,
               c.aguardando_desde as ordem3,
               c.ultima_mensagem_em as ordem4
        from privado.whatsapp_conversas c
        join privado.whatsapp_contatos k on k.id = c.contato_id
        left join public.clientes cl on cl.id = k.cliente_id
        where c.organizacao_id = v_organizacao
          and ((c.unidade_id = v_unidade and (v_gerencia or c.atendente_id is null or c.atendente_id = v_eu))
               or (c.unidade_id is null and v_rede))
          and case v_filtro
                when 'minhas' then c.situacao = 'aberta' and c.unidade_id = v_unidade and c.atendente_id = v_eu
                when 'sem_dono' then c.situacao = 'aberta' and c.unidade_id = v_unidade and c.atendente_id is null
                when 'loja' then c.situacao = 'aberta' and c.unidade_id = v_unidade
                when 'sem_loja' then c.situacao = 'aberta' and c.unidade_id is null
                when 'encerradas' then c.situacao = 'encerrada' and c.encerrada_em > now() - interval '30 days'
                when 'cliente' then k.cliente_id = p_cliente
                else c.situacao = 'aberta' and (v_gerencia or c.atendente_id is null or c.atendente_id = v_eu) and c.unidade_id = v_unidade
              end
        order by c.pede_humano desc, c.ultima_mensagem_em desc
        limit 100) x));
end;
$$;

-- A conversa inteira: as mensagens (as últimas 200), a história, as etiquetas, o cliente e os negócios dele no CRM, as
-- conversas anteriores do contato (só data, loja e quantas mensagens; o conteúdo, só das que quem chama pode ver), e o
-- que quem chama pode fazer (respostas rápidas, modelos, pessoas e lojas para a gerência).
create or replace function public.atendimento_conversa(p_conversa uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_eu uuid := (select auth.uid());
  v_conversa privado.whatsapp_conversas := privado.whatsapp_conversa_de_quem_chama(p_conversa);
  v_contato privado.whatsapp_contatos;
  v_gerencia boolean;
  v_rede boolean;
  v_ajustes jsonb := privado.whatsapp_ajustes_da_rede(v_conversa.organizacao_id);
begin
  select * into v_contato from privado.whatsapp_contatos k where k.id = v_conversa.contato_id;
  v_rede := v_conversa.organizacao_id in (select privado.organizacoes_com_permissao('crm.gerir'));
  v_gerencia := case when v_conversa.unidade_id is null then v_rede else public.tem_permissao('crm.gerir', v_conversa.unidade_id) end;
  return jsonb_build_object(
    'id', v_conversa.id, 'numero', v_conversa.numero, 'situacao', v_conversa.situacao, 'modo', v_conversa.modo,
    'pede_humano', v_conversa.pede_humano, 'aguardando_desde', v_conversa.aguardando_desde,
    'sla_minutos', (v_ajustes ->> 'sla_minutos')::int,
    'atrasada', v_conversa.situacao = 'aberta' and v_conversa.aguardando_desde < now() - make_interval(mins => (v_ajustes ->> 'sla_minutos')::int),
    'janela_aberta_ate', case when v_conversa.ultima_entrada_em > now() - interval '24 hours' then v_conversa.ultima_entrada_em + interval '24 hours' end,
    'aberta_em', v_conversa.aberta_em, 'encerrada_em', v_conversa.encerrada_em,
    'origem', v_conversa.origem, 'campanha', v_conversa.campanha,
    'loja', (select jsonb_build_object('id', u.id, 'nome', u.nome) from public.unidades u where u.id = v_conversa.unidade_id),
    'atendente', case when v_conversa.atendente_id is not null then jsonb_build_object('id', v_conversa.atendente_id, 'nome', privado.whatsapp_nome(v_conversa.atendente_id)) end,
    'eu', v_eu, 'gerencia', v_gerencia, 'rede', v_rede,
    'contato', jsonb_build_object('nome', v_contato.nome_perfil, 'telefone', privado.mascara_telefone(v_contato.telefone),
                                  'so_identificador', v_contato.wa_id is null),
    'cliente', (select jsonb_build_object('id', c.id, 'numero', c.numero, 'nome', c.nome, 'telefone', c.telefone_mascara, 'ativo', c.situacao = 'ativo',
                  'servico', privado.cliente_pode_contatar(c.id, 'whatsapp', 'servico'),
                  'pos_venda', privado.cliente_pode_contatar(c.id, 'whatsapp', 'pos_venda'),
                  'numero_confere', v_contato.telefone is not null and v_contato.telefone = (select d.telefone from privado.cliente_dados d where d.cliente_id = c.id))
                from public.clientes c where c.id = v_contato.cliente_id),
    'oportunidades', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'numero', o.numero, 'etapa', o.etapa, 'interesse', o.interesse,
                        'loja', (select u.nome from public.unidades u where u.id = o.unidade_id), 'criado_em', o.criado_em) order by o.criado_em desc), '[]'::jsonb)
                      from (select * from public.oportunidades o where v_contato.cliente_id is not null and o.cliente_id = v_contato.cliente_id
                              and o.organizacao_id = v_conversa.organizacao_id order by o.criado_em desc limit 10) o),
    'mensagens', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'direcao', m.direcao, 'tipo', m.tipo, 'texto', m.texto,
                    'situacao', m.situacao, 'erro', m.erro, 'autor', privado.whatsapp_nome(m.autor_id), 'ocorrido_em', m.ocorrido_em,
                    'modelo', (select mo.nome from privado.whatsapp_modelos mo where mo.id = m.modelo_id)) order by m.id), '[]'::jsonb)
                  from (select * from privado.whatsapp_mensagens m where m.conversa_id = v_conversa.id order by m.id desc limit 200) m),
    'eventos', (select coalesce(jsonb_agg(jsonb_build_object('tipo', e.tipo, 'detalhe', e.detalhe, 'de', e.de, 'para', e.para,
                  'quem', privado.whatsapp_nome(e.usuario_id), 'quando', e.ocorrido_em) order by e.id), '[]'::jsonb)
                from (select * from privado.whatsapp_conversa_eventos e where e.conversa_id = v_conversa.id order by e.id desc limit 50) e),
    'anteriores', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'numero', a.numero, 'aberta_em', a.aberta_em, 'encerrada_em', a.encerrada_em,
                     'loja', (select u.nome from public.unidades u where u.id = a.unidade_id),
                     'mensagens', (select count(*) from privado.whatsapp_mensagens m where m.conversa_id = a.id),
                     'pode_abrir', (a.unidade_id = (select public.unidade_atual())
                                    and (public.tem_permissao('crm.gerir', a.unidade_id) or a.atendente_id is null or a.atendente_id = v_eu))
                                   or (a.unidade_id is null and v_rede)) order by a.aberta_em desc), '[]'::jsonb)
                   from (select * from privado.whatsapp_conversas a
                         where a.id <> v_conversa.id and (a.contato_id = v_contato.id
                           or (v_contato.cliente_id is not null and a.contato_id in (select k.id from privado.whatsapp_contatos k where k.cliente_id = v_contato.cliente_id)))
                         order by a.aberta_em desc limit 20) a),
    'etiquetas', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'nome', e.nome, 'cor', e.cor, 'posta', ce.conversa_id is not null) order by e.nome), '[]'::jsonb)
                  from privado.whatsapp_etiquetas e
                  left join privado.whatsapp_conversa_etiquetas ce on ce.etiqueta_id = e.id and ce.conversa_id = v_conversa.id
                  where e.organizacao_id = v_conversa.organizacao_id and (e.ativa or ce.conversa_id is not null)),
    'respostas', (select coalesce(jsonb_agg(jsonb_build_object('atalho', r.atalho, 'texto', r.texto) order by r.atalho), '[]'::jsonb)
                  from privado.whatsapp_respostas_rapidas r
                  where r.organizacao_id = v_conversa.organizacao_id and r.ativa and (r.unidade_id is null or r.unidade_id = v_conversa.unidade_id)),
    'modelos', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'nome', m.nome, 'finalidade', m.finalidade, 'corpo', m.corpo,
                  'parametros', to_jsonb(m.parametros)) order by m.finalidade), '[]'::jsonb)
                from privado.whatsapp_modelos m
                where m.organizacao_id = v_conversa.organizacao_id and m.finalidade in ('pedido', 'pos_venda')
                  and m.categoria = 'UTILITY' and m.situacao_na_meta = 'APPROVED'),
    'atendentes', case when v_gerencia and v_conversa.unidade_id is not null then (
      select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'nome', p.nome) order by p.nome), '[]'::jsonb)
      from public.perfis_usuario p
      where p.status = 'ativo' and privado.crm_atende_na_loja(p.id, v_conversa.unidade_id)
        and exists (select 1 from public.vinculos v where v.usuario_id = p.id and v.organizacao_id = v_conversa.organizacao_id)) else '[]'::jsonb end,
    'lojas', case when v_gerencia then (
      select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'nome', u.nome) order by u.nome), '[]'::jsonb)
      from public.unidades u where u.organizacao_id = v_conversa.organizacao_id and u.status = 'ativa' and u.tipo in ('loja_fisica', 'online')) else '[]'::jsonb end);
end;
$$;

-- Assumir (p_atendente = quem chama), devolver à fila (nulo: quem está com ela ou a gerência) ou passar para outra
-- pessoa que atende na loja da conversa (só a gerência, com motivo). Tomar de outra pessoa pede motivo.
create or replace function public.atendimento_atribuir(p_conversa uuid, p_atendente uuid, p_motivo text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_eu uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_conversa privado.whatsapp_conversas;
  v_antes uuid;
  v_gerencia boolean;
  v_motivo text := nullif(regexp_replace(trim(coalesce(p_motivo, '')), '\s+', ' ', 'g'), '');
begin
  perform 1 from privado.whatsapp_conversas c where c.id = p_conversa for update;
  v_conversa := privado.whatsapp_conversa_de_quem_chama(p_conversa);
  v_antes := v_conversa.atendente_id;
  v_gerencia := case when v_conversa.unidade_id is null then true else public.tem_permissao('crm.gerir', v_conversa.unidade_id) end;
  if v_conversa.situacao <> 'aberta' then
    raise exception 'A conversa está encerrada' using errcode = '22023';
  end if;
  if p_atendente is not distinct from v_antes then
    return false;
  end if;
  if v_motivo is not null and length(v_motivo) not between 3 and 200 then
    raise exception 'O motivo leva de 3 a 200 letras' using errcode = '22023';
  end if;
  if p_atendente = v_eu then
    if v_antes is not null and v_motivo is null then
      raise exception 'Para tomar a conversa de outra pessoa, informe o motivo' using errcode = '22023';
    end if;
  elsif p_atendente is null then
    if v_antes <> v_eu and not v_gerencia then
      raise exception 'Só quem está com a conversa ou a gerência devolve à fila' using errcode = '42501';
    end if;
  else
    if not v_gerencia then
      raise exception 'Só a gerência passa a conversa para outra pessoa' using errcode = '42501';
    end if;
    if v_conversa.unidade_id is null then
      raise exception 'Escolha a loja da conversa antes de passar para alguém' using errcode = '22023';
    end if;
    if not privado.crm_atende_na_loja(p_atendente, v_conversa.unidade_id) then
      raise exception 'A pessoa escolhida não atende nesta loja' using errcode = '22023';
    end if;
    if v_motivo is null then
      raise exception 'Informe o motivo (de 3 a 200 letras)' using errcode = '22023';
    end if;
  end if;
  update privado.whatsapp_conversas c
  set atendente_id = p_atendente,
      unidade_id = case when p_atendente = v_eu then coalesce(c.unidade_id, v_unidade) else c.unidade_id end,
      modo = case when p_atendente is not null then 'humano' else c.modo end,
      pede_humano = case when p_atendente is not null then false else c.pede_humano end
  where c.id = v_conversa.id
  returning * into v_conversa;
  perform privado.whatsapp_conversa_evento(v_conversa,
    case when p_atendente = v_eu then 'assumida' when p_atendente is null then 'devolvida' else 'atribuida' end,
    v_motivo, privado.whatsapp_nome(v_antes), privado.whatsapp_nome(p_atendente));
  return true;
end;
$$;

-- Passa a conversa para outra loja da rede (a gerência da loja da conversa, ou a da rede para a sem loja), com motivo;
-- a conversa volta para a fila da loja nova, sem dono.
create or replace function public.atendimento_transferir(p_conversa uuid, p_unidade uuid, p_motivo text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_conversa privado.whatsapp_conversas;
  v_destino public.unidades;
  v_de text;
  v_motivo text := nullif(regexp_replace(trim(coalesce(p_motivo, '')), '\s+', ' ', 'g'), '');
begin
  perform 1 from privado.whatsapp_conversas c where c.id = p_conversa for update;
  v_conversa := privado.whatsapp_conversa_de_quem_chama(p_conversa);
  if v_conversa.unidade_id is not null and not public.tem_permissao('crm.gerir', v_conversa.unidade_id) then
    raise exception 'Só a gerência transfere a conversa para outra loja' using errcode = '42501';
  end if;
  if v_conversa.situacao <> 'aberta' then
    raise exception 'A conversa está encerrada' using errcode = '22023';
  end if;
  select * into v_destino from public.unidades u
  where u.id = p_unidade and u.organizacao_id = v_conversa.organizacao_id and u.status = 'ativa' and u.tipo in ('loja_fisica', 'online');
  if v_destino.id is null then
    raise exception 'Escolha uma loja ativa da rede' using errcode = '22023';
  end if;
  if v_destino.id = v_conversa.unidade_id then
    return false;
  end if;
  if v_motivo is null or length(v_motivo) not between 3 and 200 then
    raise exception 'Informe o motivo (de 3 a 200 letras)' using errcode = '22023';
  end if;
  v_de := (select u.nome from public.unidades u where u.id = v_conversa.unidade_id);
  update privado.whatsapp_conversas c set unidade_id = v_destino.id, atendente_id = null where c.id = v_conversa.id
  returning * into v_conversa;
  perform privado.whatsapp_conversa_evento(v_conversa, 'transferida', v_motivo, coalesce(v_de, 'Sem loja'), v_destino.nome);
  return true;
end;
$$;

-- Resposta livre: só na conversa aberta, com a janela de 24 horas aberta (o cliente escreveu nas últimas 24 horas).
-- Quem responde a conversa sem dono fica com ela. A mesma chave devolve a mesma mensagem.
create or replace function public.atendimento_responder(p_conversa uuid, p_texto text, p_chave text)
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_eu uuid := (select auth.uid());
  v_conversa privado.whatsapp_conversas;
  v_texto text := btrim(coalesce(p_texto, ''), E' \t\r\n');
  v_id bigint;
begin
  perform 1 from privado.whatsapp_conversas c where c.id = p_conversa for update;
  v_conversa := privado.whatsapp_conversa_de_quem_chama(p_conversa);
  v_id := privado.whatsapp_mensagem_da_chave(v_conversa.organizacao_id, p_chave, v_conversa.id);
  if v_id is not null then
    return v_id;
  end if;
  if length(v_texto) not between 1 and 4096 then
    raise exception 'Escreva a resposta (até 4.096 letras)' using errcode = '22023';
  end if;
  if v_conversa.ultima_entrada_em is null or v_conversa.ultima_entrada_em <= now() - interval '24 hours' then
    raise exception 'A janela de 24 horas está fechada: o cliente não escreveu nas últimas 24 horas; use um modelo aprovado' using errcode = 'OR071';
  end if;
  v_conversa := privado.whatsapp_conversa_para_agir(v_conversa);
  insert into privado.whatsapp_mensagens (organizacao_id, conversa_id, direcao, tipo, texto, situacao, autor_id, chave)
  values (v_conversa.organizacao_id, v_conversa.id, 'saida', 'texto', v_texto, 'na_fila', v_eu, trim(p_chave))
  returning id into v_id;
  update privado.whatsapp_conversas c set ultima_mensagem_em = now(), aguardando_desde = null, pede_humano = false, modo = 'humano'
  where c.id = v_conversa.id;
  return v_id;
end;
$$;

-- Modelo na conversa (fora da janela, ou quando a loja quer o aviso formal). Ver privado.whatsapp_modelo_na_fila.
create or replace function public.atendimento_enviar_modelo(p_conversa uuid, p_modelo uuid, p_parametros jsonb, p_chave text)
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_conversa privado.whatsapp_conversas;
  v_id bigint;
begin
  perform 1 from privado.whatsapp_conversas c where c.id = p_conversa for update;
  v_conversa := privado.whatsapp_conversa_de_quem_chama(p_conversa);
  v_id := privado.whatsapp_mensagem_da_chave(v_conversa.organizacao_id, p_chave, v_conversa.id);
  if v_id is not null then
    return v_id;
  end if;
  v_conversa := privado.whatsapp_conversa_para_agir(v_conversa);
  return privado.whatsapp_modelo_na_fila(v_conversa, p_modelo, p_parametros, trim(p_chave));
end;
$$;

-- Começa a conversa com um cliente da rede, por um modelo (a loja escreve primeiro): no celular do cadastro, com o
-- consentimento da finalidade. Se o cliente já está numa conversa aberta que quem chama pode ver, o modelo vai nela.
-- Devolve a conversa.
create or replace function public.atendimento_iniciar(p_cliente uuid, p_modelo uuid, p_parametros jsonb, p_chave text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_eu uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_cliente public.clientes;
  v_telefone text;
  v_contato privado.whatsapp_contatos;
  v_conversa privado.whatsapp_conversas;
  v_existente privado.whatsapp_mensagens;
begin
  if v_unidade is null or not public.tem_permissao('crm.atender', v_unidade) then
    raise exception 'Seu papel não atende clientes nesta loja' using errcode = '42501';
  end if;
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  select * into v_cliente from public.clientes c where c.id = p_cliente and c.organizacao_id = v_organizacao;
  if v_cliente.id is null then
    raise exception 'Cliente não encontrado' using errcode = 'P0002';
  end if;
  if p_chave is null or length(trim(p_chave)) not between 8 and 80 then
    raise exception 'Chave do formulário obrigatória' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(privado.trava_da_chave('whatsapp_mensagens', v_organizacao, trim(p_chave)));
  select * into v_existente from privado.whatsapp_mensagens m where m.organizacao_id = v_organizacao and m.chave = trim(p_chave);
  if v_existente.id is not null then
    if not exists (select 1 from privado.whatsapp_conversas c join privado.whatsapp_contatos k on k.id = c.contato_id
                   where c.id = v_existente.conversa_id and k.cliente_id = v_cliente.id) then
      raise exception 'Chave de idempotência já usada em outra mensagem' using errcode = 'OR004';
    end if;
    return v_existente.conversa_id;
  end if;
  if not exists (select 1 from privado.whatsapp_numeros n where n.organizacao_id = v_organizacao) then
    raise exception 'O WhatsApp oficial ainda não está ligado nesta rede' using errcode = 'OR074';
  end if;
  if v_cliente.situacao <> 'ativo' then
    raise exception 'Cliente inativo não recebe mensagens' using errcode = '22023';
  end if;
  select d.telefone into v_telefone from privado.cliente_dados d where d.cliente_id = v_cliente.id;
  if v_telefone is null then
    raise exception 'O cliente não tem WhatsApp no cadastro: complete o cadastro' using errcode = '22023';
  end if;
  select * into v_contato from privado.whatsapp_contatos k
  where k.organizacao_id = v_organizacao and k.telefone = v_telefone
  order by (k.cliente_id is not distinct from v_cliente.id) desc, k.criado_em
  limit 1
  for update;
  if v_contato.id is null then
    insert into privado.whatsapp_contatos (organizacao_id, wa_id, telefone, cliente_id)
    values (v_organizacao, '55' || v_telefone, v_telefone, v_cliente.id)
    returning * into v_contato;
  elsif v_contato.cliente_id is distinct from v_cliente.id then
    if v_contato.cliente_id is not null then
      raise exception 'Este WhatsApp está ligado a outro cliente: confira os cadastros' using errcode = '22023';
    end if;
    update privado.whatsapp_contatos k set cliente_id = v_cliente.id, atualizado_em = now() where k.id = v_contato.id
    returning * into v_contato;
  end if;
  select * into v_conversa from privado.whatsapp_conversas c where c.contato_id = v_contato.id and c.situacao = 'aberta' for update;
  if v_conversa.id is not null then
    begin
      v_conversa := privado.whatsapp_conversa_de_quem_chama(v_conversa.id);
    exception when sqlstate 'P0002' then
      raise exception 'O cliente já está numa conversa aberta com outra pessoa ou outra loja' using errcode = '22023';
    end;
    v_conversa := privado.whatsapp_conversa_para_agir(v_conversa);
  else
    insert into privado.whatsapp_conversas (organizacao_id, unidade_id, contato_id, atendente_id, origem)
    values (v_organizacao, v_unidade, v_contato.id, v_eu, 'loja')
    returning * into v_conversa;
    perform privado.whatsapp_conversa_evento(v_conversa, 'aberta', 'Começada pela loja com um modelo', null, privado.whatsapp_nome(v_eu));
  end if;
  perform privado.whatsapp_modelo_na_fila(v_conversa, p_modelo, p_parametros, trim(p_chave));
  return v_conversa.id;
end;
$$;

-- Põe ou tira uma etiqueta da rede na conversa (quem pode ver a conversa).
create or replace function public.atendimento_etiquetar(p_conversa uuid, p_etiqueta uuid, p_ligar boolean)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_conversa privado.whatsapp_conversas;
  v_etiqueta privado.whatsapp_etiquetas;
begin
  perform 1 from privado.whatsapp_conversas c where c.id = p_conversa for update;
  v_conversa := privado.whatsapp_conversa_de_quem_chama(p_conversa);
  select * into v_etiqueta from privado.whatsapp_etiquetas e where e.id = p_etiqueta and e.organizacao_id = v_conversa.organizacao_id;
  if v_etiqueta.id is null then
    raise exception 'Etiqueta não encontrada' using errcode = 'P0002';
  end if;
  if p_ligar is null then
    raise exception 'Diga se a etiqueta entra ou sai' using errcode = '22023';
  end if;
  if p_ligar then
    if not v_etiqueta.ativa then
      raise exception 'Esta etiqueta está desativada' using errcode = '22023';
    end if;
    insert into privado.whatsapp_conversa_etiquetas (conversa_id, etiqueta_id, posta_por)
    values (v_conversa.id, v_etiqueta.id, (select auth.uid())) on conflict do nothing;
  else
    delete from privado.whatsapp_conversa_etiquetas ce where ce.conversa_id = v_conversa.id and ce.etiqueta_id = v_etiqueta.id;
  end if;
  if not found then
    return false;
  end if;
  perform privado.whatsapp_conversa_evento(v_conversa, case when p_ligar then 'etiqueta_posta' else 'etiqueta_tirada' end, v_etiqueta.nome, null, null);
  return true;
end;
$$;

-- Encerra a conversa (quem está com ela ou a gerência). Se o cliente escrever de novo, abre outra.
create or replace function public.atendimento_encerrar(p_conversa uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_eu uuid := (select auth.uid());
  v_conversa privado.whatsapp_conversas;
begin
  perform 1 from privado.whatsapp_conversas c where c.id = p_conversa for update;
  v_conversa := privado.whatsapp_conversa_de_quem_chama(p_conversa);
  if v_conversa.situacao = 'encerrada' then
    return false;
  end if;
  if v_conversa.atendente_id is distinct from v_eu
     and not (case when v_conversa.unidade_id is null then true else public.tem_permissao('crm.gerir', v_conversa.unidade_id) end) then
    raise exception 'Só quem está com a conversa ou a gerência encerra' using errcode = '42501';
  end if;
  update privado.whatsapp_conversas c
  set situacao = 'encerrada', encerrada_em = now(), encerrada_por = v_eu, aguardando_desde = null, pede_humano = false
  where c.id = v_conversa.id returning * into v_conversa;
  perform privado.whatsapp_conversa_evento(v_conversa, 'encerrada', null, null, null);
  return true;
end;
$$;

-- Liga o contato da conversa ao cadastro de um cliente ativo da rede (escolhido pela busca de clientes).
create or replace function public.atendimento_vincular_cliente(p_conversa uuid, p_cliente uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_conversa privado.whatsapp_conversas;
  v_cliente public.clientes;
  v_antes uuid;
begin
  perform 1 from privado.whatsapp_conversas c where c.id = p_conversa for update;
  v_conversa := privado.whatsapp_conversa_de_quem_chama(p_conversa);
  select * into v_cliente from public.clientes c where c.id = p_cliente and c.organizacao_id = v_conversa.organizacao_id and c.situacao = 'ativo';
  if v_cliente.id is null then
    raise exception 'Cliente não encontrado' using errcode = 'P0002';
  end if;
  select k.cliente_id into v_antes from privado.whatsapp_contatos k where k.id = v_conversa.contato_id for update;
  if v_antes is not distinct from v_cliente.id then
    return false;
  end if;
  update privado.whatsapp_contatos k set cliente_id = v_cliente.id, atualizado_em = now() where k.id = v_conversa.contato_id;
  perform privado.whatsapp_conversa_evento(v_conversa, 'cliente_ligado', null,
    (select c.nome from public.clientes c where c.id = v_antes), v_cliente.nome);
  return true;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Os ajustes (a gerência lê; o Dono muda os da rede)
-- -----------------------------------------------------------------------------
create or replace function public.atendimento_ajustes()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_rede boolean;
begin
  if v_unidade is null or not public.tem_permissao('crm.gerir', v_unidade) then
    raise exception 'Os ajustes do WhatsApp são da gerência' using errcode = '42501';
  end if;
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  v_rede := v_organizacao in (select privado.organizacoes_com_permissao('crm.gerir'));
  return jsonb_build_object(
    'rede', v_rede,
    'loja', (select jsonb_build_object('id', u.id, 'nome', u.nome) from public.unidades u where u.id = v_unidade),
    'ajustes', privado.whatsapp_ajustes_da_rede(v_organizacao),
    'numero', (select jsonb_build_object('phone_number_id', n.phone_number_id, 'numero_exibicao', n.numero_exibicao, 'ligado_em', n.ligado_em,
                 'modelos_sincronizados_em', n.modelos_sincronizados_em)
               from privado.whatsapp_numeros n where n.organizacao_id = v_organizacao),
    'numeros_livres', case when v_rede then (
      select coalesce(jsonb_agg(jsonb_build_object('phone_number_id', n.phone_number_id, 'numero_exibicao', n.numero_exibicao,
               'registrado_em', n.registrado_em) order by n.registrado_em), '[]'::jsonb)
      from privado.whatsapp_numeros n where n.organizacao_id is null) else '[]'::jsonb end,
    'modelos', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'nome', m.nome, 'idioma', m.idioma, 'categoria', m.categoria,
                  'situacao', m.situacao_na_meta, 'finalidade', m.finalidade, 'parametros', cardinality(m.parametros), 'cabecalho', m.cabecalho,
                  'extras_com_variavel', m.extras_com_variavel, 'corpo', m.corpo, 'sincronizado_em', m.sincronizado_em) order by m.nome, m.idioma), '[]'::jsonb)
                from privado.whatsapp_modelos m where m.organizacao_id = v_organizacao),
    'etiquetas', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'nome', e.nome, 'cor', e.cor, 'ativa', e.ativa,
                    'em_uso', (select count(*) from privado.whatsapp_conversa_etiquetas ce where ce.etiqueta_id = e.id)) order by e.nome), '[]'::jsonb)
                  from privado.whatsapp_etiquetas e where e.organizacao_id = v_organizacao),
    'respostas', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'atalho', r.atalho, 'texto', r.texto, 'ativa', r.ativa,
                    'rede', r.unidade_id is null) order by r.unidade_id is null, r.atalho), '[]'::jsonb)
                  from privado.whatsapp_respostas_rapidas r
                  where r.organizacao_id = v_organizacao and (r.unidade_id = v_unidade or r.unidade_id is null)),
    'lojas', case when v_rede then (
      select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'nome', u.nome) order by u.nome), '[]'::jsonb)
      from public.unidades u where u.organizacao_id = v_organizacao and u.status = 'ativa' and u.tipo in ('loja_fisica', 'online')) else '[]'::jsonb end,
    -- ORA-WHATS-008 (medido, sem o automático): os modelos de pós-venda dos últimos 30 dias e quantos tiveram resposta do
    -- cliente em até 3 dias.
    'pos_venda', (
      select jsonb_build_object('enviados', count(*), 'responderam', count(*) filter (where exists (
               select 1 from privado.whatsapp_mensagens r where r.conversa_id = m.conversa_id and r.direcao = 'entrada'
                 and r.ocorrido_em > m.criado_em and r.ocorrido_em <= m.criado_em + interval '3 days')))
      from privado.whatsapp_mensagens m join privado.whatsapp_modelos mo on mo.id = m.modelo_id
      where m.organizacao_id = v_organizacao and mo.finalidade = 'pos_venda' and m.situacao in ('aceita', 'entregue', 'lida')
        and m.criado_em > now() - interval '30 days'),
    'avisos', (select jsonb_build_object('na_fila', count(*) filter (where a.situacao in ('na_fila', 'processando')),
                 'recusados_7_dias', count(*) filter (where a.situacao = 'recusado' and a.recebido_em > now() - interval '7 days'))
               from privado.whatsapp_avisos a where v_rede));
end;
$$;

-- Os ajustes da rede (só o Dono): {"numero": phone_number_id ou null (liga ou desliga o número), "sla_minutos",
-- "modelos_por_cliente_dia", "modelos_por_atendente_hora", "palavras_humano" (lista), "unidade_padrao" (loja ou null),
-- "retencao_dias" (90 a 3650, ou null: nada é apagado)}. Só as chaves enviadas mudam.
create or replace function public.atendimento_ajustar(p_dados jsonb)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_eu uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_ajustes jsonb;
  v_sla int;
  v_cliente_dia int;
  v_hora int;
  v_palavras text[];
  v_padrao uuid;
  v_retencao int;
begin
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  if v_organizacao is null or v_organizacao not in (select privado.organizacoes_com_permissao('crm.gerir')) then
    raise exception 'Os ajustes do WhatsApp da rede são do Dono' using errcode = '42501';
  end if;
  if p_dados is null or jsonb_typeof(p_dados) <> 'object' then
    raise exception 'Ajustes inválidos' using errcode = '22023';
  end if;
  if p_dados ? 'numero' then
    if jsonb_typeof(p_dados -> 'numero') = 'null' then
      update privado.whatsapp_numeros n set organizacao_id = null, ligado_por = null, ligado_em = null where n.organizacao_id = v_organizacao;
    else
      update privado.whatsapp_numeros n set organizacao_id = v_organizacao, ligado_por = v_eu, ligado_em = now()
      where n.phone_number_id = p_dados ->> 'numero' and n.organizacao_id is null
        and not exists (select 1 from privado.whatsapp_numeros o where o.organizacao_id = v_organizacao);
      if not found then
        raise exception 'Este número não está disponível (já ligado, ou ainda não registrado pelo worker)' using errcode = '22023';
      end if;
    end if;
  end if;
  if p_dados ?| array['sla_minutos', 'modelos_por_cliente_dia', 'modelos_por_atendente_hora', 'palavras_humano', 'unidade_padrao', 'retencao_dias'] then
    v_ajustes := privado.whatsapp_ajustes_da_rede(v_organizacao);
    begin
      v_sla := coalesce((p_dados ->> 'sla_minutos')::int, (v_ajustes ->> 'sla_minutos')::int);
      v_cliente_dia := coalesce((p_dados ->> 'modelos_por_cliente_dia')::int, (v_ajustes ->> 'modelos_por_cliente_dia')::int);
      v_hora := coalesce((p_dados ->> 'modelos_por_atendente_hora')::int, (v_ajustes ->> 'modelos_por_atendente_hora')::int);
      v_retencao := case when p_dados ? 'retencao_dias' then (p_dados ->> 'retencao_dias')::int else (v_ajustes ->> 'retencao_dias')::int end;
      v_padrao := case when p_dados ? 'unidade_padrao' then (p_dados ->> 'unidade_padrao')::uuid else (v_ajustes ->> 'unidade_padrao_id')::uuid end;
    exception when invalid_text_representation or numeric_value_out_of_range then
      raise exception 'Ajustes inválidos' using errcode = '22023';
    end;
    if p_dados ? 'palavras_humano' then
      if jsonb_typeof(p_dados -> 'palavras_humano') <> 'array' then
        raise exception 'As palavras do repasse vão numa lista' using errcode = '22023';
      end if;
      select coalesce(array_agg(distinct translate(lower(trim(w)), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')), '{}') into v_palavras
      from jsonb_array_elements_text(p_dados -> 'palavras_humano') w where trim(w) <> '';
    else
      select coalesce(array_agg(w), '{}') into v_palavras from jsonb_array_elements_text(v_ajustes -> 'palavras_humano') w;
    end if;
    if v_sla not between 1 and 1440 or v_cliente_dia not between 1 and 5 or v_hora not between 1 and 60
       or (v_retencao is not null and v_retencao not between 90 and 3650)
       or cardinality(v_palavras) not between 1 and 10 or exists (select 1 from unnest(v_palavras) w where w !~ '^[a-z]{3,20}$') then
      raise exception 'Ajustes fora dos limites: SLA de 1 a 1.440 minutos, 1 a 5 modelos por cliente em 24 horas, 1 a 60 por pessoa por hora, retenção de 90 a 3.650 dias, de 1 a 10 palavras de 3 a 20 letras' using errcode = '22023';
    end if;
    if v_padrao is not null and not exists (select 1 from public.unidades u where u.id = v_padrao and u.organizacao_id = v_organizacao and u.status = 'ativa') then
      raise exception 'Escolha uma loja ativa da rede' using errcode = '22023';
    end if;
    insert into privado.whatsapp_configuracoes (organizacao_id, unidade_padrao_id, sla_minutos, modelos_por_cliente_dia, modelos_por_atendente_hora,
      palavras_humano, retencao_dias, atualizado_por)
    values (v_organizacao, v_padrao, v_sla, v_cliente_dia, v_hora, v_palavras, v_retencao, v_eu)
    on conflict (organizacao_id) do update set unidade_padrao_id = excluded.unidade_padrao_id, sla_minutos = excluded.sla_minutos,
      modelos_por_cliente_dia = excluded.modelos_por_cliente_dia, modelos_por_atendente_hora = excluded.modelos_por_atendente_hora,
      palavras_humano = excluded.palavras_humano, retencao_dias = excluded.retencao_dias, atualizado_por = excluded.atualizado_por, atualizado_em = now();
  end if;
  return true;
end;
$$;

-- A finalidade de um modelo da Meta (só o Dono): pedido e pós-venda, sem mídia no cabeçalho e com até 5 campos; a nota,
-- com o documento no cabeçalho e até 2 campos (o primeiro nome e o número da nota). Nulo tira a finalidade. Uma
-- finalidade tem um modelo só: o anterior perde a dele.
create or replace function public.atendimento_modelo_finalidade(p_modelo uuid, p_finalidade text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_modelo privado.whatsapp_modelos;
begin
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  if v_organizacao is null or v_organizacao not in (select privado.organizacoes_com_permissao('crm.gerir')) then
    raise exception 'A finalidade dos modelos é do Dono' using errcode = '42501';
  end if;
  select * into v_modelo from privado.whatsapp_modelos m where m.id = p_modelo and m.organizacao_id = v_organizacao for update;
  if v_modelo.id is null then
    raise exception 'Modelo não encontrado' using errcode = 'P0002';
  end if;
  if p_finalidade is not null then
    if p_finalidade not in ('pedido', 'nota', 'pos_venda') then
      raise exception 'Finalidade inválida' using errcode = '22023';
    end if;
    if v_modelo.categoria <> 'UTILITY' then
      raise exception 'Só modelo de utilidade (a categoria é da Meta; marketing e autenticação não entram)' using errcode = '22023';
    end if;
    if v_modelo.extras_com_variavel then
      raise exception 'Este modelo tem campo no cabeçalho ou nos botões, que o sistema não preenche' using errcode = '22023';
    end if;
    if p_finalidade = 'nota' and (v_modelo.cabecalho <> 'documento' or cardinality(v_modelo.parametros) > 2) then
      raise exception 'O modelo da nota leva o documento no cabeçalho e até 2 campos no corpo (o primeiro nome e o número da nota)' using errcode = '22023';
    end if;
    if p_finalidade <> 'nota' and (v_modelo.cabecalho not in ('nenhum', 'texto') or cardinality(v_modelo.parametros) > 5) then
      raise exception 'O modelo do pedido e do pós-venda não leva mídia no cabeçalho e tem até 5 campos' using errcode = '22023';
    end if;
  end if;
  if v_modelo.finalidade is not distinct from p_finalidade then
    return false;
  end if;
  if p_finalidade is not null then
    update privado.whatsapp_modelos m set finalidade = null, finalidade_por = null
    where m.organizacao_id = v_organizacao and m.finalidade = p_finalidade and m.id <> v_modelo.id;
  end if;
  update privado.whatsapp_modelos m set finalidade = p_finalidade, finalidade_por = case when p_finalidade is null then null else (select auth.uid()) end
  where m.id = v_modelo.id;
  return true;
end;
$$;

-- Cria ou muda uma etiqueta da rede (a gerência de qualquer loja da rede).
create or replace function public.atendimento_etiqueta_salvar(p_etiqueta uuid, p_nome text, p_cor text, p_ativa boolean)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_nome text := nullif(regexp_replace(trim(coalesce(p_nome, '')), '\s+', ' ', 'g'), '');
  v_id uuid;
begin
  if v_unidade is null or not public.tem_permissao('crm.gerir', v_unidade) then
    raise exception 'As etiquetas são da gerência' using errcode = '42501';
  end if;
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  if p_etiqueta is not null and not exists (select 1 from privado.whatsapp_etiquetas e where e.id = p_etiqueta and e.organizacao_id = v_organizacao) then
    raise exception 'Etiqueta não encontrada' using errcode = 'P0002';
  end if;
  if v_nome is null or length(v_nome) not between 2 and 30 or coalesce(p_cor, '') not in ('cinza', 'azul', 'verde', 'amarelo', 'vermelho', 'roxo') then
    raise exception 'Dê um nome de 2 a 30 letras e escolha a cor' using errcode = '22023';
  end if;
  if exists (select 1 from privado.whatsapp_etiquetas e where e.organizacao_id = v_organizacao and lower(e.nome) = lower(v_nome)
             and e.id is distinct from p_etiqueta) then
    raise exception 'Já existe uma etiqueta com este nome' using errcode = '22023';
  end if;
  if p_etiqueta is null then
    insert into privado.whatsapp_etiquetas (organizacao_id, nome, cor, ativa, criada_por)
    values (v_organizacao, v_nome, p_cor, coalesce(p_ativa, true), (select auth.uid())) returning id into v_id;
  else
    update privado.whatsapp_etiquetas e set nome = v_nome, cor = p_cor, ativa = coalesce(p_ativa, e.ativa) where e.id = p_etiqueta returning id into v_id;
  end if;
  return v_id;
end;
$$;

-- Cria ou muda uma resposta rápida: da loja do turno (a gerência da loja) ou da rede inteira (p_rede: só o Dono).
create or replace function public.atendimento_resposta_salvar(p_resposta uuid, p_atalho text, p_texto text, p_rede boolean, p_ativa boolean)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_eu uuid := (select auth.uid());
  v_unidade uuid := (select public.unidade_atual());
  v_organizacao uuid;
  v_resposta privado.whatsapp_respostas_rapidas;
  v_atalho text := lower(trim(coalesce(p_atalho, '')));
  v_texto text := btrim(coalesce(p_texto, ''), E' \t\r\n');
  v_alvo uuid;
  v_id uuid;
begin
  if v_unidade is null or not public.tem_permissao('crm.gerir', v_unidade) then
    raise exception 'As respostas rápidas são da gerência' using errcode = '42501';
  end if;
  select u.organizacao_id into v_organizacao from public.unidades u where u.id = v_unidade;
  if p_resposta is not null then
    select * into v_resposta from privado.whatsapp_respostas_rapidas r
    where r.id = p_resposta and r.organizacao_id = v_organizacao and (r.unidade_id = v_unidade or r.unidade_id is null) for update;
    if v_resposta.id is null then
      raise exception 'Resposta rápida não encontrada' using errcode = 'P0002';
    end if;
  end if;
  v_alvo := case when coalesce(p_rede, v_resposta.id is not null and v_resposta.unidade_id is null) then null else v_unidade end;
  if (v_alvo is null or (v_resposta.id is not null and v_resposta.unidade_id is null))
     and v_organizacao not in (select privado.organizacoes_com_permissao('crm.gerir')) then
    raise exception 'As respostas rápidas da rede inteira são do Dono' using errcode = '42501';
  end if;
  if v_atalho !~ '^[a-z0-9_-]{2,20}$' or length(v_texto) not between 2 and 1000 then
    raise exception 'O atalho leva de 2 a 20 letras ou números (sem espaço) e o texto, de 2 a 1.000 letras' using errcode = '22023';
  end if;
  if exists (select 1 from privado.whatsapp_respostas_rapidas r where r.organizacao_id = v_organizacao
             and r.unidade_id is not distinct from v_alvo and r.atalho = v_atalho and r.id is distinct from p_resposta) then
    raise exception 'Já existe uma resposta rápida com este atalho' using errcode = '22023';
  end if;
  if v_resposta.id is null then
    insert into privado.whatsapp_respostas_rapidas (organizacao_id, unidade_id, atalho, texto, ativa, atualizada_por)
    values (v_organizacao, v_alvo, v_atalho, v_texto, coalesce(p_ativa, true), v_eu) returning id into v_id;
  else
    update privado.whatsapp_respostas_rapidas r set unidade_id = v_alvo, atalho = v_atalho, texto = v_texto, ativa = coalesce(p_ativa, r.ativa),
      atualizada_por = v_eu, atualizada_em = now()
    where r.id = v_resposta.id returning id into v_id;
  end if;
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. O worker (service_role)
-- -----------------------------------------------------------------------------
-- Registra o número da chave e a impressão digital (SHA-256, em hexadecimal) do segredo do aviso, derivado pelo worker
-- do segredo do app. Devolve a rede ligada (ou nula), quando os modelos foram sincronizados e o modelo da nota.
create or replace function public.whatsapp_worker_ligar(p_phone_number_id text, p_impressao text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_numero privado.whatsapp_numeros;
begin
  if coalesce(p_phone_number_id, '') !~ '^[0-9]{5,30}$' or coalesce(p_impressao, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Dados para ligar o WhatsApp inválidos' using errcode = '22023';
  end if;
  insert into privado.segredos_de_rotina (nome, impressao) values ('whatsapp_aviso', decode(p_impressao, 'hex'))
  on conflict (nome) do update set impressao = excluded.impressao, definido_em = now()
  where privado.segredos_de_rotina.impressao <> excluded.impressao;
  insert into privado.whatsapp_numeros (phone_number_id) values (p_phone_number_id) on conflict (phone_number_id) do nothing;
  select * into v_numero from privado.whatsapp_numeros n where n.phone_number_id = p_phone_number_id;
  return jsonb_build_object(
    'organizacao_id', v_numero.organizacao_id,
    'modelos_sincronizados_em', v_numero.modelos_sincronizados_em,
    'nota', (select jsonb_build_object('nome', m.nome, 'idioma', m.idioma, 'formato', m.formato, 'parametros', to_jsonb(m.parametros))
             from privado.whatsapp_modelos m
             where m.organizacao_id = v_numero.organizacao_id and m.finalidade = 'nota' and m.categoria = 'UTILITY' and m.situacao_na_meta = 'APPROVED'));
end;
$$;

-- Os modelos lidos da Meta para a rede do número: cria ou atualiza; o que sumiu da lista fica "NAO_LISTADO" (e deixa
-- de servir). p_modelos: [{"nome", "idioma", "id", "categoria", "situacao", "formato", "corpo", "parametros": [...],
-- "cabecalho", "extras_com_variavel"}]. Devolve quantos vieram.
create or replace function public.whatsapp_worker_modelos(p_phone_number_id text, p_modelos jsonb)
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_organizacao uuid := (select n.organizacao_id from privado.whatsapp_numeros n where n.phone_number_id = p_phone_number_id);
  v_modelo jsonb;
  v_vistos uuid[] := '{}';
  v_id uuid;
begin
  if v_organizacao is null then
    raise exception 'O número não está ligado a uma rede' using errcode = 'OR074';
  end if;
  if p_modelos is null or jsonb_typeof(p_modelos) <> 'array' or jsonb_array_length(p_modelos) > 500 then
    raise exception 'Lista de modelos inválida' using errcode = '22023';
  end if;
  for v_modelo in select * from jsonb_array_elements(p_modelos) loop
    begin
      insert into privado.whatsapp_modelos as m (organizacao_id, nome, idioma, id_na_meta, categoria, situacao_na_meta, formato, corpo, parametros,
        cabecalho, extras_com_variavel, sincronizado_em)
      values (v_organizacao, v_modelo ->> 'nome', v_modelo ->> 'idioma', v_modelo ->> 'id', v_modelo ->> 'categoria', v_modelo ->> 'situacao',
        coalesce(v_modelo ->> 'formato', 'POSITIONAL'), left(v_modelo ->> 'corpo', 1024),
        coalesce((select array_agg(x) from jsonb_array_elements_text(v_modelo -> 'parametros') x), '{}'),
        coalesce(v_modelo ->> 'cabecalho', 'nenhum'), coalesce((v_modelo ->> 'extras_com_variavel')::boolean, false), now())
      on conflict (organizacao_id, nome, idioma) do update set id_na_meta = excluded.id_na_meta, categoria = excluded.categoria,
        situacao_na_meta = excluded.situacao_na_meta, formato = excluded.formato, corpo = excluded.corpo, parametros = excluded.parametros,
        cabecalho = excluded.cabecalho, extras_com_variavel = excluded.extras_com_variavel, sincronizado_em = now(),
        -- A finalidade cai se a Meta mudar a categoria do modelo.
        finalidade = case when excluded.categoria = 'UTILITY' then m.finalidade end,
        finalidade_por = case when excluded.categoria = 'UTILITY' then m.finalidade_por end
      returning m.id into v_id;
    exception when check_violation or not_null_violation or invalid_text_representation then
      raise exception 'Modelo inválido na lista' using errcode = '22023';
    end;
    v_vistos := v_vistos || v_id;
  end loop;
  update privado.whatsapp_modelos m set situacao_na_meta = 'NAO_LISTADO', sincronizado_em = now()
  where m.organizacao_id = v_organizacao and m.id <> all (v_vistos) and m.situacao_na_meta <> 'NAO_LISTADO';
  update privado.whatsapp_numeros n set modelos_sincronizados_em = now() where n.phone_number_id = p_phone_number_id;
  return jsonb_array_length(p_modelos);
end;
$$;

-- Os avisos a ler (reservados por 2 minutos; depois de 5 tentativas, recusados).
create or replace function public.whatsapp_worker_avisos(p_limite int)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_lote jsonb;
begin
  update privado.whatsapp_avisos a set situacao = 'recusado', corpo = null, assinatura = null, processado_em = now(),
    erro = 'Não foi lido depois de 5 tentativas'
  where a.situacao in ('na_fila', 'processando') and a.tentativas >= 5 and (a.reservado_ate is null or a.reservado_ate < now());
  with escolhidos as (
    select a.id from privado.whatsapp_avisos a
    where a.situacao in ('na_fila', 'processando') and (a.reservado_ate is null or a.reservado_ate < now())
    order by a.id
    limit least(greatest(coalesce(p_limite, 20), 1), 50)
    for update skip locked
  ), reservados as (
    update privado.whatsapp_avisos a set situacao = 'processando', reservado_ate = now() + interval '2 minutes', tentativas = a.tentativas + 1
    from escolhidos e where a.id = e.id
    returning a.id, a.corpo, a.assinatura
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'corpo', r.corpo, 'assinatura', r.assinatura) order by r.id), '[]'::jsonb)
  into v_lote from reservados r;
  return v_lote;
end;
$$;

-- Aplica o aviso lido pelo worker. p_resultado: {"assinatura_valida": bool, "eventos": [...]}, os eventos já lidos do
-- corpo da Meta: {"tipo": "mensagem", "numero" (phone_number_id), "numero_exibicao", "id" (wamid), "usuario" (user_id),
-- "wa_id", "nome", "ocorrido_em" (segundos), "tipo_mensagem", "texto", "anuncio": {...}} e {"tipo": "situacao",
-- "numero", "id", "situacao" (sent, delivered, read, failed, played), "erro"}. A mensagem repetida (o mesmo id) não
-- entra duas vezes; o aviso de número sem rede é contado e não vira conversa. O corpo é apagado. Devolve o resumo.
create or replace function public.whatsapp_worker_aviso_aplicar(p_aviso bigint, p_resultado jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_aviso privado.whatsapp_avisos;
  v_evento jsonb;
  v_numero privado.whatsapp_numeros;
  v_contato privado.whatsapp_contatos;
  v_conversa privado.whatsapp_conversas;
  v_quando timestamptz;
  v_anuncio jsonb;
  v_texto text;
  v_nova text;
  v_ajustes jsonb;
  v_palavras text[];
  v_mensagens int := 0;
  v_situacoes int := 0;
  v_repetidas int := 0;
  v_sem_rede int := 0;
  v_ignorados int := 0;
  v_resumo jsonb;
begin
  select * into v_aviso from privado.whatsapp_avisos a where a.id = p_aviso and a.situacao = 'processando' for update;
  if v_aviso.id is null then
    raise exception 'Aviso não encontrado ou não reservado' using errcode = 'P0002';
  end if;
  if p_resultado is null or jsonb_typeof(p_resultado) <> 'object' or jsonb_typeof(p_resultado -> 'assinatura_valida') <> 'boolean' then
    raise exception 'Resultado inválido' using errcode = '22023';
  end if;
  if not (p_resultado ->> 'assinatura_valida')::boolean then
    update privado.whatsapp_avisos a set situacao = 'recusado', corpo = null, assinatura = null, processado_em = now(), reservado_ate = null,
      erro = 'A assinatura não confere com o segredo do app'
    where a.id = v_aviso.id;
    return jsonb_build_object('recusado', true);
  end if;
  if jsonb_typeof(p_resultado -> 'eventos') <> 'array' then
    raise exception 'Resultado inválido' using errcode = '22023';
  end if;
  for v_evento in select * from jsonb_array_elements(p_resultado -> 'eventos') loop
    select * into v_numero from privado.whatsapp_numeros n where n.phone_number_id = v_evento ->> 'numero';
    if v_numero.organizacao_id is null then
      v_sem_rede := v_sem_rede + 1;
      continue;
    end if;
    if v_evento ->> 'numero_exibicao' ~ '^[0-9+() -]{6,30}$' and v_numero.numero_exibicao is distinct from v_evento ->> 'numero_exibicao' then
      update privado.whatsapp_numeros n set numero_exibicao = v_evento ->> 'numero_exibicao' where n.phone_number_id = v_numero.phone_number_id;
    end if;
    v_quando := case when coalesce(v_evento ->> 'ocorrido_em', '') ~ '^[0-9]{9,11}$'
                       and to_timestamp((v_evento ->> 'ocorrido_em')::bigint) between now() - interval '30 days' and now() + interval '1 hour'
                     then to_timestamp((v_evento ->> 'ocorrido_em')::bigint) else now() end;
    if v_evento ->> 'tipo' = 'mensagem' then
      if coalesce(v_evento ->> 'id', '') !~ '^[!-~]{1,200}$' then
        v_ignorados := v_ignorados + 1;
        continue;
      end if;
      if exists (select 1 from privado.whatsapp_mensagens m where m.provedor_id = v_evento ->> 'id') then
        v_repetidas := v_repetidas + 1;
        continue;
      end if;
      begin
        v_contato := privado.whatsapp_contato(v_numero.organizacao_id, v_evento ->> 'usuario', v_evento ->> 'wa_id', v_evento ->> 'nome');
      exception when sqlstate '22023' then
        v_ignorados := v_ignorados + 1;
        continue;
      end;
      v_anuncio := case when jsonb_typeof(v_evento -> 'anuncio') = 'object' then (
        select jsonb_object_agg(k, left(v, 300)) from jsonb_each_text(v_evento -> 'anuncio') e(k, v)
        where k in ('source_id', 'source_type', 'source_url', 'headline', 'body', 'ctwa_clid', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term')
          and v is not null and v <> '') end;
      select * into v_conversa from privado.whatsapp_conversas c where c.contato_id = v_contato.id and c.situacao = 'aberta' for update;
      if v_conversa.id is null then
        insert into privado.whatsapp_conversas (organizacao_id, unidade_id, contato_id, origem, campanha, aberta_em, ultima_mensagem_em)
        values (v_numero.organizacao_id, privado.whatsapp_rotear(v_numero.organizacao_id, v_contato.id, v_contato.cliente_id), v_contato.id,
                case when v_anuncio is not null then 'anuncio' else 'organico' end, v_anuncio, v_quando, v_quando)
        returning * into v_conversa;
        perform privado.whatsapp_conversa_evento(v_conversa, 'aberta',
          case when v_anuncio is not null then 'O cliente escreveu por um anúncio' else 'O cliente escreveu' end,
          null, (select u.nome from public.unidades u where u.id = v_conversa.unidade_id));
      elsif v_anuncio is not null and v_conversa.campanha is null then
        update privado.whatsapp_conversas c set campanha = v_anuncio, origem = case when c.origem = 'organico' then 'anuncio' else c.origem end
        where c.id = v_conversa.id returning * into v_conversa;
      end if;
      v_texto := left(nullif(v_evento ->> 'texto', ''), 4096);
      insert into privado.whatsapp_mensagens (organizacao_id, conversa_id, direcao, tipo, texto, provedor_id, situacao, ocorrido_em)
      values (v_numero.organizacao_id, v_conversa.id, 'entrada',
              case when v_evento ->> 'tipo_mensagem' in ('texto', 'imagem', 'audio', 'video', 'documento', 'figurinha', 'localizacao',
                     'contato', 'reacao', 'botao', 'interativo', 'pedido') then v_evento ->> 'tipo_mensagem' else 'outro' end,
              v_texto, v_evento ->> 'id', 'recebida', v_quando);
      update privado.whatsapp_conversas c
      set ultima_entrada_em = greatest(coalesce(c.ultima_entrada_em, v_quando), v_quando),
          ultima_mensagem_em = greatest(c.ultima_mensagem_em, v_quando),
          aguardando_desde = coalesce(c.aguardando_desde, v_quando)
      where c.id = v_conversa.id returning * into v_conversa;
      v_ajustes := privado.whatsapp_ajustes_da_rede(v_numero.organizacao_id);
      select coalesce(array_agg(w), '{}') into v_palavras from jsonb_array_elements_text(v_ajustes -> 'palavras_humano') w;
      if not v_conversa.pede_humano and privado.whatsapp_pede_humano(v_texto, v_palavras) then
        update privado.whatsapp_conversas c set pede_humano = true, modo = 'humano' where c.id = v_conversa.id returning * into v_conversa;
        perform privado.whatsapp_conversa_evento(v_conversa, 'repasse_humano', 'O cliente pediu para falar com uma pessoa', null, null);
      end if;
      v_mensagens := v_mensagens + 1;
    elsif v_evento ->> 'tipo' = 'situacao' then
      v_nova := case v_evento ->> 'situacao' when 'sent' then 'aceita' when 'delivered' then 'entregue' when 'read' then 'lida'
                  when 'played' then 'lida' when 'failed' then 'falhou' end;
      if v_nova is null or coalesce(v_evento ->> 'id', '') !~ '^[!-~]{1,200}$' then
        v_ignorados := v_ignorados + 1;
        continue;
      end if;
      update privado.whatsapp_mensagens m
      set situacao = v_nova, erro = case when v_nova = 'falhou' then left(nullif(v_evento ->> 'erro', ''), 300) else m.erro end, atualizado_em = now()
      where m.provedor_id = v_evento ->> 'id' and m.direcao = 'saida' and m.organizacao_id = v_numero.organizacao_id
        and case v_nova
              when 'aceita' then m.situacao in ('enviando', 'desconhecida')
              when 'entregue' then m.situacao in ('enviando', 'desconhecida', 'aceita')
              when 'lida' then m.situacao in ('enviando', 'desconhecida', 'aceita', 'entregue')
              else m.situacao in ('enviando', 'desconhecida', 'aceita')
            end;
      if v_evento ->> 'situacao' in ('sent', 'delivered', 'read', 'failed') then
        perform public.whatsapp_aviso_de_status(v_evento ->> 'id', v_evento ->> 'situacao', nullif(v_evento ->> 'erro', ''));
      end if;
      v_situacoes := v_situacoes + 1;
    else
      v_ignorados := v_ignorados + 1;
    end if;
  end loop;
  v_resumo := jsonb_build_object('mensagens', v_mensagens, 'situacoes', v_situacoes, 'repetidas', v_repetidas, 'sem_rede', v_sem_rede, 'ignorados', v_ignorados);
  update privado.whatsapp_avisos a set situacao = 'processado', corpo = null, assinatura = null, processado_em = now(), reservado_ate = null, resumo = v_resumo
  where a.id = v_aviso.id;
  return v_resumo;
end;
$$;

-- As mensagens da fila da rede ligada ao número: a que não terminou em 5 minutos vira "desconhecida" (a Meta pode ter
-- recebido: nunca reenviar às cegas); antes de expedir, confere de novo a janela (texto) ou o modelo e o consentimento
-- (modelo); o que não confere falha com o motivo e nada sai.
create or replace function public.whatsapp_worker_saidas(p_phone_number_id text, p_limite int)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_organizacao uuid := (select n.organizacao_id from privado.whatsapp_numeros n where n.phone_number_id = p_phone_number_id);
  v_mensagem privado.whatsapp_mensagens;
  v_conversa privado.whatsapp_conversas;
  v_contato privado.whatsapp_contatos;
  v_modelo privado.whatsapp_modelos;
  v_motivo text;
  v_lote jsonb := '[]'::jsonb;
begin
  if v_organizacao is null then
    return v_lote;
  end if;
  update privado.whatsapp_mensagens m set situacao = 'desconhecida', enviando_desde = null, atualizado_em = now(),
    erro = 'O envio não terminou: conferir com a Meta antes de mandar de novo'
  where m.organizacao_id = v_organizacao and m.situacao = 'enviando' and m.enviando_desde < now() - interval '5 minutes';
  for v_mensagem in
    select * from privado.whatsapp_mensagens m where m.organizacao_id = v_organizacao and m.situacao = 'na_fila'
    order by m.id limit least(greatest(coalesce(p_limite, 10), 1), 50)
    for update skip locked
  loop
    select * into v_conversa from privado.whatsapp_conversas c where c.id = v_mensagem.conversa_id;
    select * into v_contato from privado.whatsapp_contatos k where k.id = v_conversa.contato_id;
    v_motivo := null;
    if v_mensagem.tipo = 'texto' then
      if v_conversa.ultima_entrada_em is null or v_conversa.ultima_entrada_em <= now() - interval '24 hours' then
        v_motivo := 'A janela de 24 horas fechou antes do envio: nada foi enviado; use um modelo';
      end if;
    else
      select * into v_modelo from privado.whatsapp_modelos mo where mo.id = v_mensagem.modelo_id;
      if v_modelo.categoria is distinct from 'UTILITY' or v_modelo.situacao_na_meta is distinct from 'APPROVED' or v_modelo.finalidade is null then
        v_motivo := 'O modelo deixou de servir (aprovação ou finalidade): nada foi enviado';
      elsif v_contato.cliente_id is null or not privado.cliente_pode_contatar(v_contato.cliente_id, 'whatsapp',
              case v_modelo.finalidade when 'pos_venda' then 'pos_venda' else 'servico' end) then
        v_motivo := 'Sem o consentimento do cliente na hora do envio: nada foi enviado';
      end if;
    end if;
    if v_motivo is not null then
      update privado.whatsapp_mensagens m set situacao = 'falhou', erro = v_motivo, atualizado_em = now() where m.id = v_mensagem.id;
      continue;
    end if;
    update privado.whatsapp_mensagens m set situacao = 'enviando', enviando_desde = now(), tentativas = m.tentativas + 1, atualizado_em = now()
    where m.id = v_mensagem.id;
    v_lote := v_lote || jsonb_build_array(jsonb_build_object(
      'id', v_mensagem.id, 'wa_id', v_contato.wa_id, 'usuario', v_contato.usuario_whatsapp, 'tipo', v_mensagem.tipo,
      'texto', case when v_mensagem.tipo = 'texto' then v_mensagem.texto end,
      'modelo', case when v_mensagem.tipo = 'modelo' then jsonb_build_object('nome', v_modelo.nome, 'idioma', v_modelo.idioma,
                  'formato', v_modelo.formato, 'parametros', to_jsonb(v_modelo.parametros)) end,
      'valores', v_mensagem.parametros));
  end loop;
  return v_lote;
end;
$$;

-- O resultado de uma mensagem expedida: {"situacao": "aceita", "provedor_id", "wa_id"?, "usuario"?} | {"situacao":
-- "falhou" | "desconhecida" | "na_fila", "erro"}. Só para a mensagem "enviando"; de volta à fila só até 5 tentativas.
create or replace function public.whatsapp_worker_saida_resultado(p_mensagem bigint, p_resultado jsonb)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_mensagem privado.whatsapp_mensagens;
  v_situacao text := p_resultado ->> 'situacao';
  v_erro text := left(nullif(trim(coalesce(p_resultado ->> 'erro', '')), ''), 300);
begin
  select * into v_mensagem from privado.whatsapp_mensagens m where m.id = p_mensagem for update;
  if v_mensagem.id is null then
    raise exception 'Mensagem não encontrada' using errcode = 'P0002';
  end if;
  if coalesce(v_situacao, '') not in ('aceita', 'falhou', 'desconhecida', 'na_fila')
     or (v_situacao = 'aceita' and coalesce(p_resultado ->> 'provedor_id', '') !~ '^[!-~]{1,200}$')
     or (v_situacao <> 'aceita' and v_erro is null) then
    raise exception 'Resultado inválido' using errcode = '22023';
  end if;
  if v_mensagem.situacao <> 'enviando' then
    return 'ignorado';
  end if;
  if v_situacao = 'aceita' then
    update privado.whatsapp_mensagens m set situacao = 'aceita', provedor_id = p_resultado ->> 'provedor_id', enviando_desde = null, erro = null, atualizado_em = now()
    where m.id = v_mensagem.id;
    update privado.whatsapp_contatos k set
      wa_id = coalesce(k.wa_id, case when p_resultado ->> 'wa_id' ~ '^[0-9]{8,15}$' and not exists (
        select 1 from privado.whatsapp_contatos o where o.organizacao_id = k.organizacao_id and o.wa_id = p_resultado ->> 'wa_id') then p_resultado ->> 'wa_id' end),
      usuario_whatsapp = coalesce(k.usuario_whatsapp, case when length(p_resultado ->> 'usuario') between 3 and 100 and p_resultado ->> 'usuario' ~ '^[!-~]+$'
        and not exists (select 1 from privado.whatsapp_contatos o where o.organizacao_id = k.organizacao_id and o.usuario_whatsapp = p_resultado ->> 'usuario')
        then p_resultado ->> 'usuario' end)
    where k.id = (select c.contato_id from privado.whatsapp_conversas c where c.id = v_mensagem.conversa_id);
    return 'aceita';
  end if;
  if v_situacao = 'na_fila' and v_mensagem.tentativas >= 5 then
    v_situacao := 'falhou';
    v_erro := left('Sem sucesso depois de 5 tentativas: ' || v_erro, 300);
  end if;
  update privado.whatsapp_mensagens m set situacao = v_situacao, erro = v_erro, enviando_desde = null, atualizado_em = now() where m.id = v_mensagem.id;
  return v_situacao;
end;
$$;

-- A limpeza: os avisos já lidos com mais de 30 dias (o corpo já foi apagado na leitura) e, onde o Dono escolheu a
-- retenção, as mensagens das conversas encerradas há mais tempo do que ela (a conversa e a história ficam).
create or replace function public.whatsapp_worker_limpar()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_avisos int;
  v_mensagens int;
begin
  delete from privado.whatsapp_avisos a where a.situacao in ('processado', 'recusado') and a.recebido_em < now() - interval '30 days';
  get diagnostics v_avisos = row_count;
  delete from privado.whatsapp_mensagens m
  using privado.whatsapp_conversas c, privado.whatsapp_configuracoes cfg
  where m.conversa_id = c.id and cfg.organizacao_id = c.organizacao_id and cfg.retencao_dias is not null
    and c.situacao = 'encerrada' and c.encerrada_em < now() - make_interval(days => cfg.retencao_dias);
  get diagnostics v_mensagens = row_count;
  return jsonb_build_object('avisos', v_avisos, 'mensagens', v_mensagens);
end;
$$;

-- -----------------------------------------------------------------------------
-- 8. A nota pelo WhatsApp com o consentimento (as do INTEG-c, com a conferência a mais)
-- -----------------------------------------------------------------------------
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
  -- WHATS-b: só com o consentimento dos avisos do serviço pelo WhatsApp (a Meta pede o consentimento antes de mandar).
  if not privado.cliente_pode_contatar(pedido.cliente_id, 'whatsapp', 'servico') then
    raise exception 'O cliente não autorizou receber a nota e os avisos pelo WhatsApp: registre o consentimento na ficha do cliente' using errcode = 'OR072';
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
    -- WHATS-b: o consentimento dos avisos do serviço, conferido de novo antes de expedir (retirado depois do pedido: nada sai).
    if not privado.cliente_pode_contatar(envio.cliente_id, 'whatsapp', 'servico') then
      update public.whatsapp_envios e
      set situacao = 'falhou', erro = 'Sem o consentimento do cliente para receber a nota pelo WhatsApp: nada foi enviado', atualizado_em = now()
      where e.id = envio.id;
      perform privado.whatsapp_evento(envio, 'falhou', 'Conferido antes do envio: sem o consentimento dos avisos do serviço; nada foi enviado', 'worker');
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

-- -----------------------------------------------------------------------------
-- 9. Permissões
-- -----------------------------------------------------------------------------
revoke all on function public.whatsapp_aviso_receber(text, text, text),
  public.atendimento_caixa(text, uuid), public.atendimento_conversa(uuid), public.atendimento_atribuir(uuid, uuid, text),
  public.atendimento_transferir(uuid, uuid, text), public.atendimento_responder(uuid, text, text),
  public.atendimento_enviar_modelo(uuid, uuid, jsonb, text), public.atendimento_iniciar(uuid, uuid, jsonb, text),
  public.atendimento_etiquetar(uuid, uuid, boolean), public.atendimento_encerrar(uuid), public.atendimento_vincular_cliente(uuid, uuid),
  public.atendimento_ajustes(), public.atendimento_ajustar(jsonb), public.atendimento_modelo_finalidade(uuid, text),
  public.atendimento_etiqueta_salvar(uuid, text, text, boolean), public.atendimento_resposta_salvar(uuid, text, text, boolean, boolean),
  public.whatsapp_worker_ligar(text, text), public.whatsapp_worker_modelos(text, jsonb), public.whatsapp_worker_avisos(int),
  public.whatsapp_worker_aviso_aplicar(bigint, jsonb), public.whatsapp_worker_saidas(text, int),
  public.whatsapp_worker_saida_resultado(bigint, jsonb), public.whatsapp_worker_limpar() from public, anon, authenticated;
-- A rota pública do site repassa o aviso da Meta (com o segredo do aviso).
grant execute on function public.whatsapp_aviso_receber(text, text, text) to anon, authenticated;
-- A caixa de entrada: quem está logado (cada função confere a permissão e a loja do turno).
grant execute on function public.atendimento_caixa(text, uuid), public.atendimento_conversa(uuid), public.atendimento_atribuir(uuid, uuid, text),
  public.atendimento_transferir(uuid, uuid, text), public.atendimento_responder(uuid, text, text),
  public.atendimento_enviar_modelo(uuid, uuid, jsonb, text), public.atendimento_iniciar(uuid, uuid, jsonb, text),
  public.atendimento_etiquetar(uuid, uuid, boolean), public.atendimento_encerrar(uuid), public.atendimento_vincular_cliente(uuid, uuid),
  public.atendimento_ajustes(), public.atendimento_ajustar(jsonb), public.atendimento_modelo_finalidade(uuid, text),
  public.atendimento_etiqueta_salvar(uuid, text, text, boolean), public.atendimento_resposta_salvar(uuid, text, text, boolean, boolean) to authenticated;
-- O worker do WhatsApp (a chave secreta do servidor).
grant execute on function public.whatsapp_worker_ligar(text, text), public.whatsapp_worker_modelos(text, jsonb), public.whatsapp_worker_avisos(int),
  public.whatsapp_worker_aviso_aplicar(bigint, jsonb), public.whatsapp_worker_saidas(text, int),
  public.whatsapp_worker_saida_resultado(bigint, jsonb), public.whatsapp_worker_limpar() to service_role;
