-- Reversão de 20261208120000_nomes_da_equipe_para_o_gerente (achado 18 de 06/12): sai só a leitura dos nomes da equipe.
-- Nenhum dado muda; a tabela perfis_usuario, a perfis_ler, os papéis e as permissões ficam como estão. O app trata a
-- função ausente e volta a ler o nome pela perfis_ler (o gerente volta a ver "nome indisponível" no lugar do colega).
drop function public.nomes_da_equipe(uuid[]);
