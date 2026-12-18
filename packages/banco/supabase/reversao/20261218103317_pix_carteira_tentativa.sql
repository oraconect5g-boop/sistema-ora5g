do $$
begin
  if exists (select 1 from privado.pix_carteira_tentativas) then
    raise exception 'Preserve e concilie as tentativas Pix antes de reverter';
  end if;
end;
$$;
drop function public.pix_carteira_responder(uuid,text,text);
drop function public.pix_carteira_reservar(text,uuid,uuid,uuid,jsonb);
drop table privado.pix_carteira_tentativas;
