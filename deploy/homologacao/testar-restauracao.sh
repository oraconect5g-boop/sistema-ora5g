#!/usr/bin/env bash
# Ensaio de restauração das cópias LOCAIS (ORA-QUAL-005). Nunca grava nada no Supabase nem no Storage.
#   bash deploy/homologacao/testar-restauracao.sh [fotos|banco|tudo|conferir-ultimo-par]  (padrão: geração conjunta com inventário conciliado)
# Fotos: confere a cópia mais recente de ~/backups/fotos contra o manifesto (o sha256 de cada arquivo), restaura numa
# pasta temporária e compara byte a byte; a pasta temporária é apagada no fim.
# Banco: restaura a cópia mais recente de ~/backups/banco num Postgres de TESTE, dado por ORA_RESTAURO_DB_URL (no ambiente
# ou em ~/homologacao/backup.env), e confere a contagem das tabelas principais. O banco de teste tem de estar vazio: o
# script nunca apaga nada lá. RECUSA o endereço igual ao ORA_BACKUP_DB_URL (o banco de onde a cópia saiu) e o que aponta
# para o projeto do Supabase do site. Sem o Postgres de teste ou sem o pg_restore e o psql 17: diz o que falta e para.
# ORA_BACKUP_DIR muda a raiz das cópias; ORA_BACKUP_ENV, o arquivo; ORA_PG_DUMP, onde está o cliente do PostgreSQL.
# Saída: 0 confere; 1 não confere; 2 falta algo ou foi recusado.
set -euo pipefail
umask 077
export LC_ALL=C
export PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
unset PGHOST PGHOSTADDR PGPORT PGUSER PGPASSWORD PGPASSFILE PGDATABASE PGSERVICE PGSSLMODE PGOPTIONS

BACKUP="${ORA_BACKUP_DIR:-$HOME/backups}"
ARQUIVO_ENV="${ORA_BACKUP_ENV:-$HOME/homologacao/backup.env}"
# O projeto do Supabase que o site usa (ora5g-dev; docs/ESTADO_ATUAL_E_PASSAGEM.md): nunca é alvo de restauração.
PROJETO_DO_SITE=qgnbeuugklzzcevdzrvg
source "$(dirname -- "$0")/backup-tabelas.sh"
source "$(dirname -- "$0")/backup-conjunto.sh"
PARTE="${1:-tudo}"
LIMPAR=()
trap 'rm -rf -- "${LIMPAR[@]}"' EXIT

# Os mesmos leitores do backup-banco.sh: o arquivo de ambiente sem executá-lo e o endereço sem mostrá-lo.
ler_do_arquivo() {
  local linha valor
  linha="$(grep -E "^$1=" "$ARQUIVO_ENV" 2>/dev/null | tail -n 1 || true)"
  valor="${linha#*=}"
  valor="${valor%$'\r'}"
  case "$valor" in \'*\' | \"*\") valor="${valor:1:${#valor}-2}" ;; esac
  printf '%s' "$valor"
}
LER_ENDERECO='
let u;
try { u = new URL(process.env.ORA_ENDERECO ?? ""); } catch { process.exit(3); }
if (!/^postgres(ql)?:$/.test(u.protocol) || !u.hostname) process.exit(3);
const d = (s) => { try { return decodeURIComponent(s); } catch { process.exit(3); } };
const host = u.hostname.replace(/^\[(.*)\]$/, "$1").toLowerCase();
const usuario = d(u.username), banco = d(u.pathname.replace(/^\//, "")) || "postgres", porta = u.port || "5432";
const local = host === "localhost" || host === "::1" || /^127(?:\.[0-9]+){3}$/.test(host);
const projeto = (/^(?:db\.)?([a-z]{20})\.supabase\.co$/.exec(host) ?? /^postgres\.([a-z]{20})$/.exec(usuario) ?? [])[1] ?? "";
const saida = { PGHOST: host, PGPORT: porta, PGUSER: usuario, PGPASSWORD: d(u.password), PGDATABASE: banco,
  PGSSLMODE: u.searchParams.get("sslmode") ?? (local ? "prefer" : "require"), IDENTIDADE: `${local ? "loopback" : host}:${porta}/${banco}`, PROJETO: projeto };
process.stdout.write(Object.entries(saida).map(([k, v]) => `${k}=${v}\0`).join(""));'
ler_endereco() {  # ler_endereco NOME_DO_VETOR ENDEREÇO
  local -n destino="$1"
  local kv
  destino=()
  while IFS= read -r -d '' kv; do destino["${kv%%=*}"]="${kv#*=}"; done < <(ORA_ENDERECO="$2" node -e "$LER_ENDERECO" 2>/dev/null || true)
  [ -n "${destino[PGHOST]:-}" ]
}
achar() {
  if [ -n "${ORA_PG_DUMP:-}" ]; then
    local p
    p="$(dirname "$ORA_PG_DUMP")/$1"
    if [ -f "$p" ] && [ -x "$p" ]; then printf '%s' "$p"; fi
  else
    command -v "$1" || true
  fi
}
versao_de() { "$1" --version 2>/dev/null | grep -oE '[0-9]+' | head -n 1 || true; }

testar_fotos() {
  local raiz="$BACKUP/fotos" copia="${1:-}" c restauro inicio=$SECONDS
  if [ -z "$copia" ]; then
    for c in "$raiz"/[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]; do
      if [ -f "$c/manifesto.tsv" ]; then copia="$c"; fi
    done
  fi
  if [ -z "$copia" ]; then
    echo "fotos: falta uma cópia em $raiz (o backup-fotos.sh grava a primeira)."
    return 2
  fi
  echo "fotos: a cópia de ${copia##*/}"
  restauro="$(mktemp -d "$raiz/.restauro.XXXXXX")" || return 1
  LIMPAR+=("$restauro")
  if [ -L "$copia" ] || ! cp -R -- "$copia/." "$restauro/" || ! diff -rq -- "$copia" "$restauro" >/dev/null; then
    echo "fotos: NÃO CONFERE: falha na restauração ou diferença de conteúdo."
    return 1
  fi
  if ! python3 "$(dirname -- "$0")/conferir-manifesto-fotos.py" "$restauro"; then
    echo "fotos: NÃO CONFERE."
    return 1
  fi
  FOTOS_RESTAURADAS="$restauro"
  echo "fotos: restaurados numa pasta temporária e comparados byte a byte: 0 diferenças ($((SECONDS - inicio)) s)"
  echo "fotos: CONFERE."
}

conferir_arquivos_do_banco() {
  local dump="$1" pasta
  pasta="$(dirname -- "$dump")"
  local base_contagem
  base_contagem="$(basename -- "${dump%.dump}.contagens.tsv")"
  # O primeiro registro deve autenticar o dump escolhido. Cópias antigas têm apenas essa linha.
  if ! awk -v dump="${dump##*/}" -v contagens="$base_contagem" '
    $1 !~ /^[0-9a-f]{64}$/ { invalido=1; next }
    NR == 1 && NF == 2 && $2 == dump { primeiro=1; next }
    NR == 2 && NF == 2 && $2 == contagens { next }
    { invalido=1 } END { exit (!primeiro || invalido) }
  ' "$dump.sha256" || ! awk -F '\t' -v nomes="${PRINCIPAIS[*]}" '
    BEGIN { total=split(nomes, lista, " "); for(i=1;i<=total;i++) falta[lista[i]]=1 }
    NF!=2 || !($1 in falta) || $2 !~ /^[0-9]+$/ { invalido=1 }
    { delete falta[$1] } END { exit (invalido || NR != total) }
  ' "${dump%.dump}.contagens.tsv"; then
    echo "banco: NÃO CONFERE: manifesto ou contagens incompletas."
    return 1
  fi
  if ! (cd "$pasta" && sha256sum --check --quiet -- "${dump##*/}.sha256" > /dev/null 2>&1); then
    echo "banco: NÃO CONFERE: o sha256 da cópia não bate com o gravado no backup (cópia corrompida)."
    return 1
  fi
  echo "banco: sha256 da cópia confere."
}

# Exceção para bootstrap isolado. O operador registra, pelo provisionamento do
# laboratório, o system_identifier do cluster e o OID do banco (separados por
# dois-pontos), e indica o diretório do socket Unix local. A URL continua sendo
# conferida contra a origem. O banco e a porta identificam o socket e a base.
# Todos os dados de auth/storage devem estar no arquivo; DDL conflitante aborta
# a transação. Não há --clean, supressão de owners/ACL ou de erros do PostgreSQL.
restaurar_em_bootstrap() {
  local dump="$1" log="$2" identidade="$ORA_RESTAURO_BOOTSTRAP_ID" tabelas rc=0
  tabelas="$("$PG_RESTORE" --list -- "$dump" 2>>"$log" | awk '
    $1 !~ /^;/ && ($4 ~ /^BLOB/ || $4=="LARGE") { objetos_grandes=1 }
    $4=="TABLE" && $5=="DATA" && ($6=="auth" || $6=="storage") && $7~/^[a-zA-Z_][a-zA-Z_0-9]*$/ {
      nomes[$6 "." $7]=1
    }
    END {
      if (objetos_grandes) exit 3
      if (!nomes["auth.users"] || !nomes["auth.identities"] || !nomes["storage.buckets"] || !nomes["storage.objects"]) exit 1
      for (nome in nomes) { printf "%s%s", separador, nome; separador="," }
    }
  ')" || rc=$?
  if (( rc == 3 )); then echo "banco: RECUSADO: o arquivo traz objetos grandes (BEGIN/COMMIT próprios); o bootstrap não seria atômico."; return 2; fi
  if (( rc )); then echo "banco: RECUSADO: faltam dados de Auth/Storage no índice do arquivo, ou o índice não pôde ser lido."; return 2; fi
  # Em falha do produtor, o EOF fecha a sessão sem COMMIT. A guarda e todos os
  # comandos de escrita usam a mesma conexão. O SQL do arquivo não vai para disco.
  if ! { "$PG_RESTORE" --exit-on-error --file=- -- "$dump" && printf '\nCOMMIT;\n'; } 2>>"$log" |
    "$PSQL" -XAtq --no-password -v ON_ERROR_STOP=1 -v "identidade=$identidade" -v "tabelas=$tabelas" \
      -f "$(dirname -- "$0")/restauro-bootstrap.sql" -f - >/dev/null 2>>"$log"; then
    echo "banco: NÃO CONFERE: identidade, bootstrap ou restauração reprovados; consulte o registro privado."
    return 1
  fi
}

testar_banco() {
  local pasta="$BACKUP/banco" dump="${1:-}" d url_restauro url_origem baixo p faltando=() vazio log tabela linhas restaurado diferentes=0 inicio
  local -A ALVO=() ORIGEM=()
  if [ -e "$ARQUIVO_ENV" ] && { [ ! -f "$ARQUIVO_ENV" ] || [ ! -O "$ARQUIVO_ENV" ] || [ "$(stat -c '%a' "$ARQUIVO_ENV")" != 600 ]; }; then
    echo "banco: nada foi feito. O $ARQUIVO_ENV guarda a senha do banco e tem de ser um arquivo só seu, com permissão 600 (chmod 600 $ARQUIVO_ENV)."
    return 2
  fi
  url_restauro="${ORA_RESTAURO_DB_URL:-$(ler_do_arquivo ORA_RESTAURO_DB_URL)}"
  [ -n "${ORA_PG_DUMP:-}" ] || ORA_PG_DUMP="$(ler_do_arquivo ORA_PG_DUMP)"
  # As recusas vêm antes de tudo: nada se conecta a um banco recusado.
  if [ -n "$url_restauro" ]; then
    if ! ler_endereco ALVO "$url_restauro"; then
      echo "banco: RECUSADO: o ORA_RESTAURO_DB_URL não é um endereço postgresql:// válido (o valor não é mostrado)."
      return 2
    fi
    if [[ "${ALVO[PGDATABASE]}" == *"="* || "${ALVO[PGDATABASE]}" == *"://"* ]]; then
      echo "banco: RECUSADO: nome de banco de teste inválido."
      return 2
    fi
    baixo="${url_restauro,,}"
    if [[ "$baixo" == *"$PROJETO_DO_SITE"* ]] || [ "${ALVO[PROJETO]}" = "$PROJETO_DO_SITE" ]; then
      echo "banco: RECUSADO: o ORA_RESTAURO_DB_URL aponta para o projeto do Supabase do site ($PROJETO_DO_SITE). A restauração vai num Postgres de teste."
      return 2
    fi
    for url_origem in "$(ler_do_arquivo ORA_BACKUP_DB_URL)" "${ORA_BACKUP_DB_URL:-}"; do
      [ -n "$url_origem" ] || continue
      if [ "$url_restauro" = "$url_origem" ] || { ler_endereco ORIGEM "$url_origem" && [ "${ALVO[IDENTIDADE]}" = "${ORIGEM[IDENTIDADE]}" ]; }; then
        echo "banco: RECUSADO: o ORA_RESTAURO_DB_URL aponta para o banco do ORA_BACKUP_DB_URL, de onde a cópia saiu. A restauração vai num Postgres de teste."
        return 2
      fi
      p="${ORIGEM[PROJETO]:-}"
      if [ -n "$p" ] && { [[ "$baixo" == *"$p"* ]] || [ "${ALVO[PROJETO]}" = "$p" ]; }; then
        echo "banco: RECUSADO: o ORA_RESTAURO_DB_URL aponta para o projeto do Supabase de onde a cópia saiu ($p). A restauração vai num Postgres de teste."
        return 2
      fi
    done
  fi

  [ -n "$dump" ] || dump="$(ultimo_dump "$pasta")"
  [ -n "$dump" ] || faltando+=("uma cópia do banco em $pasta (o backup-banco.sh grava a primeira)")
  if [ -n "$dump" ] && { [ ! -f "$dump.sha256" ] || [ ! -f "${dump%.dump}.contagens.tsv" ]; }; then
    faltando+=("o sha256 e a contagem da cópia ${dump##*/} (o backup-banco.sh grava os dois juntos)")
  fi
  [ -n "$url_restauro" ] || faltando+=("um Postgres de teste, vazio, em ORA_RESTAURO_DB_URL (no ambiente ou no $ARQUIVO_ENV); nunca o banco do site")
  PG_RESTORE="$(achar pg_restore)"
  PSQL="$(achar psql)"
  if [ -z "$PG_RESTORE" ] || [ -z "$PSQL" ]; then
    faltando+=("o pg_restore e o psql 17 (cliente do PostgreSQL 17; neste servidor não há, e instalar pede sudo; fora do PATH, diga onde em ORA_PG_DUMP)")
  else
    for p in "$PG_RESTORE" "$PSQL"; do
      d="$(versao_de "$p")"
      if [[ ! "$d" =~ ^[0-9]+$ ]] || (( d < 17 )); then faltando+=("o ${p##*/} 17 ou mais novo (o que achei é da versão ${d:-desconhecida})"); fi
    done
  fi
  command -v node >/dev/null 2>&1 || faltando+=("o node (lê o endereço do banco sem mostrá-lo)")
  if [ "${#faltando[@]}" -gt 0 ]; then
    echo "banco: nada foi feito. Falta:"
    printf '  - %s\n' "${faltando[@]}"
    return 2
  fi

  echo "banco: a cópia ${dump##*/}"
  conferir_arquivos_do_banco "$dump" || return 1
  export PGHOST="${ALVO[PGHOST]}" PGPORT="${ALVO[PGPORT]}" PGUSER="${ALVO[PGUSER]}" PGDATABASE="${ALVO[PGDATABASE]}" PGSSLMODE="${ALVO[PGSSLMODE]}"
  if [ -n "${ALVO[PGPASSWORD]}" ]; then export PGPASSWORD="${ALVO[PGPASSWORD]}"; fi
  local bootstrap=0
  if [[ -n "${ORA_RESTAURO_BOOTSTRAP_ID:-}" || -n "${ORA_RESTAURO_SOCKET:-}" ]]; then
    if [[ ! "${ORA_RESTAURO_BOOTSTRAP_ID:-}" =~ ^[1-9][0-9]{0,19}:[1-9][0-9]{0,9}$ ||
          ! "${ORA_RESTAURO_SOCKET:-}" =~ ^/[A-Za-z0-9._/-]+$ || ! -d "${ORA_RESTAURO_SOCKET:-}" ||
          ! "${ALVO[PGHOST]}" =~ ^(127\.0\.0\.1|::1|localhost)$ ]]; then
      echo "banco: RECUSADO: bootstrap exige a identidade pré-registrada do cluster e do banco e seu socket Unix local."
      return 2
    fi
    export PGHOST="$ORA_RESTAURO_SOCKET"
    bootstrap=1
  else
    vazio="$("$PSQL" -XAtq --no-password -v ON_ERROR_STOP=1 -c "select (select count(*) from pg_namespace where nspname !~ '^pg_' and nspname not in ('information_schema', 'public')) + (select count(*) from pg_class where relnamespace = to_regnamespace('public')) + (select count(*) from pg_proc where pronamespace = to_regnamespace('public')) + (select count(*) from pg_type where typnamespace = to_regnamespace('public'))" 2>/dev/null < /dev/null)" || vazio=""
    if [[ ! "$vazio" =~ ^[0-9]+$ ]]; then
      echo "banco: nada foi feito: não consegui entrar no Postgres de teste do ORA_RESTAURO_DB_URL."
      return 2
    fi
    if [ "$vazio" -gt 0 ]; then
      echo "banco: nada foi feito: o banco de teste já tem $vazio objetos ou esquemas de usuário. O script nunca apaga nada nele: use um banco novo e vazio (create database ...)."
      return 2
    fi
  fi
  log="$(mktemp "$pasta/.restauro-XXXXXXXX.log")" || return 1
  inicio=$SECONDS
  if (( bootstrap )); then
    restaurar_em_bootstrap "$dump" "$log" || return $?
  else
    # Mantém os proprietários e as ACLs e exige todos os papéis do ensaio. A transação reverte por inteiro se houver erro.
    if ! "$PG_RESTORE" --single-transaction --exit-on-error --no-password --dbname="$PGDATABASE" -- "$dump" 2> "$log"; then
      echo "banco: NÃO CONFERE: o pg_restore falhou; consulte o registro privado em $log."
      return 1
    fi
  fi
  while IFS=$'\t' read -r tabela linhas; do
    if [[ ! "$tabela" =~ ^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$ ]]; then continue; fi
    restaurado="$("$PSQL" -XAtq --no-password -v ON_ERROR_STOP=1 -c "select count(*) from $tabela" 2>/dev/null < /dev/null || true)"
    if [ "$restaurado" = "$linhas" ]; then
      echo "banco:   $tabela: $linhas na cópia, $restaurado restauradas: confere"
    else
      echo "banco:   $tabela: $linhas na cópia, ${restaurado:-nenhuma (a tabela não voltou)} restauradas: NÃO CONFERE"
      diferentes=$((diferentes + 1))
    fi
  done < "${dump%.dump}.contagens.tsv"
  [ -s "$log" ] || rm -f -- "$log"
  if [ "$diferentes" -gt 0 ]; then
    echo "banco: NÃO CONFERE: $diferentes tabelas principais com a contagem diferente da cópia."
    return 1
  fi
  if [ "$PARTE" = tudo ]; then
    # Uma linha JSON por objeto. Caracteres especiais não podem confundir a comparação dos caminhos.
    if ! "$PSQL" -XAtq --no-password -v ON_ERROR_STOP=1 -c "select json_build_array(bucket_id, name, metadata->>'size', to_jsonb(o)->>'updated_at') from storage.objects o" < /dev/null |
        python3 "$(dirname -- "$0")/conferir-manifesto-fotos.py" "$FOTOS_RESTAURADAS" --objetos; then
      echo "conjunto: NÃO CONFERE: inventário do banco e das fotos divergente ou indisponível."
      return 1
    fi
  fi
  unset PGPASSWORD
  echo "banco: CONFERE (tempo da restauração: $((SECONDS - inicio)) s)."
}

# Esta leitura pode ser feita sem credenciais nem destino de restauro. O operador vê se
# a geração escolhida é anterior à mais recente; o ensaio padrão continua exigindo a última.
conferir_ultimo_par() {
  local arquivos=("$BACKUP"/banco/banco-*.dump) i dump nome dia pasta par anterior=0
  local encontrou=0
  for ((i=${#arquivos[@]}-1; i>=0; i--)); do
    dump="${arquivos[i]}"
    nome="${dump##*/}"
    [[ "$nome" =~ ^banco-([0-9]{4}-[0-9]{2}-[0-9]{2})-[0-9]{4,15}\.dump$ ]] || continue
    dia="${BASH_REMATCH[1]}"
    encontrou=1
    pasta="$BACKUP/fotos/$dia"
    par="${dump%.dump}.conjunto.sha256"
    if [[ -f "$dump" && ! -L "$dump" && -f "$dump.sha256" && ! -L "$dump.sha256" &&
          -f "${dump%.dump}.contagens.tsv" && ! -L "${dump%.dump}.contagens.tsv" && -f "$par" && ! -L "$par" &&
          -d "$pasta" && ! -L "$pasta" && -f "$pasta/manifesto.tsv" && ! -L "$pasta/manifesto.tsv" &&
          ! -e "$pasta.parcial" ]] &&
       assinatura_conjunto "$dump" "$pasta" | cmp -s -- "$par" - &&
       awk 'END { exit (NR != 2) }' "$dump.sha256" &&
       conferir_arquivos_do_banco "$dump" &&
       python3 "$(dirname -- "$0")/conferir-manifesto-fotos.py" "$pasta" &&
       [[ ! -e "$pasta.parcial" ]] &&
       assinatura_conjunto "$dump" "$pasta" | cmp -s -- "$par" -; then
      echo "Par local íntegro: $nome. Gerações mais recentes descartadas: $anterior."
      echo "Restauração do banco e conciliação com storage.objects requerem o ensaio separado."
      return 0
    fi
    echo "Geração não selecionada: $nome (incompleta ou divergente)." >&2
    anterior=$((anterior+1))
  done
  if [ "$encontrou" = 0 ]; then echo "Nenhuma geração encontrada na pasta de backup."; return 2; fi
  echo "Nenhum par local íntegro encontrado."
  return 1
}

case "$PARTE" in
  conferir-ultimo-par) conferir_ultimo_par ;;
  fotos) testar_fotos ;;
  banco) testar_banco ;;
  tudo)
    dump="$(ultimo_dump "$BACKUP/banco")"
    if [ -z "$dump" ]; then echo "conjunto: falta uma cópia do banco."; exit 2; fi
    nome="${dump##*/banco-}"
    dia="${nome:0:10}"
    copia="$BACKUP/fotos/$dia"
    par="${dump%.dump}.conjunto.sha256"
    if [ ! -f "$par" ] || [ ! -f "$copia/manifesto.tsv" ] || [ -e "$copia.parcial" ]; then
      echo "conjunto: NÃO CONFERE: falta o par completo da geração ${dump##*/}."
      exit 1
    fi
    testar_fotos "$copia"
    if ! assinatura_conjunto "$dump" "$FOTOS_RESTAURADAS" | cmp -s -- "$par" -; then
      echo "conjunto: NÃO CONFERE: o dump e o manifesto das fotos não pertencem ao par registrado."
      exit 1
    fi
    testar_banco "$dump"
    echo "conjunto: CONFERE (${dump##*/})."
    ;;
  *) echo "Uso: bash $0 [fotos|banco|tudo|conferir-ultimo-par]" >&2; exit 2 ;;
esac
