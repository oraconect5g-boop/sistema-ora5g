-- PAY-015a: o QR pode ter imagem OU payload; identificador e expiração continuam obrigatórios.
-- Nenhuma representação comprova pagamento. A mesma RPC restrita ao worker valida o conteúdo.
alter table public.caixa_pix drop constraint caixa_pix_qr_coerente;
alter table public.caixa_pix add constraint caixa_pix_qr_coerente check (
  (qr_id is null) = (expira_em is null) and (qr_id is not null or copia_e_cola is null));
create or replace function public.caixa_pix_qr_registrar(p_pix uuid, p_qr_id text, p_copia_e_cola text, p_imagem text, p_expira_em timestamptz)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_pix public.caixa_pix;
begin
  if coalesce(p_qr_id, '') !~ '^[A-Za-z0-9_-]{1,80}$'
     or (p_copia_e_cola is null and p_imagem is null)
     or (p_copia_e_cola is not null and (length(p_copia_e_cola) not between 20 and 600 or p_copia_e_cola !~ '^[ -~]+$'))
     or (p_imagem is not null and (length(p_imagem) not between 100 and 60000 or p_imagem !~ '^[A-Za-z0-9+/=]+$'))
     or p_expira_em is null or p_expira_em <= now() - interval '1 minute' then
    raise exception 'QR inválido' using errcode = '22023';
  end if;
  select x.* into v_pix from public.caixa_pix x where x.id = p_pix for update;
  if not found then
    raise exception 'Pix não encontrado' using errcode = 'P0002';
  end if;
  if v_pix.qr_id = p_qr_id then
    return 'repetido';
  end if;
  if v_pix.qr_id is not null or v_pix.situacao not in ('criando', 'cancelando') then
    raise exception 'Este Pix não espera um QR' using errcode = 'P0002';
  end if;
  perform set_config('ora.motivo', 'QR do Pix pela Asaas criado (PAY-015a)', true);
  update public.caixa_pix x
  set qr_id = p_qr_id, copia_e_cola = p_copia_e_cola, expira_em = p_expira_em, reservado_ate = null, ultima_falha = null,
      situacao = case when x.situacao = 'criando' then 'aguardando' else x.situacao end, atualizado_em = now()
  where x.id = v_pix.id
  returning x.* into v_pix;
  if v_pix.situacao = 'aguardando' then
    if p_imagem is not null then
      insert into privado.caixa_pix_imagens (pix_id, imagem) values (v_pix.id, p_imagem)
      on conflict (pix_id) do update set imagem = excluded.imagem;
    end if;
    return 'registrado';
  end if;
  return 'cancelar';
end;
$$;
