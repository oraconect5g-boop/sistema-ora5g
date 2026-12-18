do $$
begin
 if exists(select 1 from privado.pix_adesoes_teste) then raise exception 'Preserve as adesões de teste antes da reversão'; end if;
end;
$$;
drop function public.pix_teste_resultado(uuid,text,text);
drop function public.pix_teste_proximo();
drop function public.pix_adesao_teste(text,uuid,uuid,text);
drop table privado.pix_adesoes_teste;
