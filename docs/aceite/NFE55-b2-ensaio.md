# NF-e 55 B2 · Evidência de integração

Base Operacional Ora 5G v1.1. Base Git `7cb734379be0ee4f6a9a5e7f4d022149eb7c5ce1`, até a migração `20261126224500`. Prova em PGlite em memória, com o esquema sintético de Supabase do repositório, sem app, worker ou integração de parceiro. A prova foi repetida somente para o SQL do #116 alterado neste adendo e sua composição.

| Ordem | Candidato | Migrações aplicadas | Funções públicas SECURITY DEFINER executáveis por authenticated |
| --- | --- | --- | ---: |
| Base | main `7cb7343` | até `20261126224500` | 240 |
| 1 | #113 `8b0957fd5b57863e57e3ba6455ac86e42c02c416` | `20261126230100`, `20261126230200`, `20261126230300`, `20261126230400` | 242 |
| 2 | #129 `bc93140f7e51b8aae99d419a99a28bc2e8bff466` | `20261128203000` | 242 |
| 3 | #133 `4027b0f3e673a907fc06b5dc9a81868c063ca866` | `20261202103000` | 242 |
| 4 | #116, SQL deste adendo | `20261202190500`, `20261202221500` | 244 |

Os oito SQLs de aplicação e os oito de reversão executaram. As duas reversões do #116 reproduziram exatamente o catálogo anterior medido, de 244 a 243 e depois 242. O comparador textual encontrou nove funções recriadas pelas outras reversões. A comparação com os SQLs originais do baseline confirmou diferenças de formatação com as mesmas permissões. O PostgreSQL descartável com dados para medir reversão após uso ainda é uma etapa própria.

O índice da FK do #133 estava presente. `authenticated` seguiu sem leitura direta de `privado.referencias_comerciais` ou escrita na marcação B2. `anon` seguiu sem execução das duas RPCs fiscais do B2. Na árvore combinada, preservar os casos de #113 e #116 no inventário e ajustar a asserção para **244**, pois o merge textual mantém 242. Para conferir a contagem no banco descartável:

```sql
select count(*)
from pg_proc p
where p.pronamespace = 'public'::regnamespace
  and p.prosecdef
  and has_function_privilege('authenticated', p.oid, 'EXECUTE');
```

## Roteiro para o Claude

1. Conferir os SHAs e o histórico no ambiente descartável. Aplicar os arquivos da tabela em ordem crescente antes de carregar a interface, que lê a marcação no pedido. Manter as flags desligadas.
2. No Linux e com as dependências do repositório, rodar a fixture de concorrência com `npm -w @ora5g/banco test -- src/nfe-cadastro-concorrencia.test.ts`. O harness sobe PostgreSQL 17 descartável em loopback e cria duas sessões fictícias. A segunda deve esperar a trava da primeira, receber `22023` após o commit e deixar exatamente um cliente vinculado. No notebook Windows, a inicialização do servidor foi bloqueada pelo executor antes desse cenário.
3. Para reverter, retirar primeiro o web que chama as novas RPCs ou lê a marcação. Reconciliar e encerrar os pedidos B2 pendentes mantendo a alçada do Dono. Só depois executar os SQLs de reversão em ordem inversa. O SQL de complemento recusa a reversão com pedidos abertos. Cadastros e vínculos confirmados são preservados.
4. Em #113 e #133, testar com linhas fictícias as perdas de registros ou vínculos previstas pelos SQLs de volta antes de aprovar uma reversão depois de uso.
