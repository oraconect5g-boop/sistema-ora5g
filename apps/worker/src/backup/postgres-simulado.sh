# Simuladores do pg_dump, do pg_restore e do psql para o banco.test.ts: funções do bash exportadas (o /tmp do servidor
# não executa arquivos), que valem dentro do script chamado e passam na frente do PATH. Gravam o que receberam em
# $SIMULA_PASTA e nunca tocam rede nem banco. Rodam sob o set -euo pipefail do script chamado.
pg_dump() {
  if [ "$1" = --version ]; then echo "pg_dump (PostgreSQL) $SIMULA_VERSAO"; return 0; fi
  printf 'pg_dump %s\n' "$*" >> "$SIMULA_PASTA/comandos"
  printf 'PGPASSWORD=%s PGHOST=%s PGPORT=%s PGUSER=%s PGDATABASE=%s PGSSLMODE=%s\n' "$(printenv PGPASSWORD || true)" \
    "$PGHOST" "$PGPORT" "$PGUSER" "$PGDATABASE" "$PGSSLMODE" > "$SIMULA_PASTA/ambiente-do-pg_dump"
  if [ -n "$SIMULA_FALHA" ]; then echo "pg_dump: error: falha simulada" >&2; return 1; fi
  local a
  for a in "$@"; do
    case "$a" in --file=*) echo "PGDMP cópia de mentira $RANDOM" > "${a#--file=}" ;; esac
  done
}
pg_restore() {
  if [ "$1" = --version ]; then echo "pg_restore (PostgreSQL) $SIMULA_VERSAO"; return 0; fi
  printf 'pg_restore %s\n' "$*" >> "$SIMULA_PASTA/comandos"
  case " $* " in
    *" --data-only "*) cat "$SIMULA_PASTA/copia.sql" ;;
    *" --list "*) cat "$SIMULA_PASTA/indice" ;;
    *" --file=- "*) cat "$SIMULA_PASTA/copia.sql"; [ -z "${SIMULA_ERRO_RESTAURO:-}" ] ;;
    *) [ -z "${SIMULA_ERRO_RESTAURO:-}" ] ;;
  esac
}
psql() {
  if [ "$1" = --version ]; then echo "psql (PostgreSQL) $SIMULA_VERSAO"; return 0; fi
  # -f: o psql real sai 0 se a entrada acaba sem COMMIT (desfaz); só SIMULA_ERRO_GUARDA reprova.
  if [[ " $* " == *" -f "* ]]; then printf 'psql -f %s\n' "$*" >> "$SIMULA_PASTA/comandos"; cat > "$SIMULA_PASTA/entrada-do-psql"; [ -z "${SIMULA_ERRO_GUARDA:-}" ]; return; fi
  local a sql="" anterior=""
  for a in "$@"; do
    if [ "$anterior" = -c ]; then sql="$a"; fi
    anterior="$a"
  done
  printf 'psql %s\n' "$sql" >> "$SIMULA_PASTA/comandos"
  case "$sql" in
    *pg_class*) echo "$SIMULA_TABELAS_NO_ALVO" ;;
    "select json_build_array(bucket_id, name,"*" from storage.objects o")
      cat "$SIMULA_PASTA/objetos.jsonl" ;;
    "select count(*) from "*)
      awk -F'\t' -v t="${sql#select count(\*) from }" '$1 == t { print $2; achou = 1 } END { exit !achou }' "$SIMULA_PASTA/no-alvo.tsv" ;;
    *) return 1 ;;
  esac
}
export -f pg_dump pg_restore psql
