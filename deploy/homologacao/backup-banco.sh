#!/usr/bin/env bash
# Cópia do banco (ORA-QUAL-005; D-044 e D-027 do proprietário, 14/12/2026: perder no máximo um dia; o servidor guarda toda
# noite uma cópia do banco e das fotos por 14 dias). AINDA NÃO AGENDADA: entra no crontab do usuário dev só com o sim do
# proprietário (docs/operacao/BACKUP_E_RESTAURACAO.md, seção 7):
#   30 3 * * * bash $HOME/homologacao/plataforma/deploy/homologacao/backup-banco.sh >>$HOME/homologacao/logs/backup-banco.log 2>&1
# Lê ORA_BACKUP_DB_URL (o endereço do Session pooler do Supabase, com a senha do banco) de ~/homologacao/backup.env, que
# tem de ser só do usuário, com permissão 600 (ORA_BACKUP_ENV muda o arquivo). O endereço nunca aparece na tela, no log
# nem na lista de processos: vai ao pg_dump pelas variáveis PG*, que só o próprio usuário lê. Usa o pg_dump de
# ORA_PG_DUMP (no ambiente ou no backup.env) ou o do PATH, versão 17 ou mais nova (o banco é PostgreSQL 17), e o pg_restore
# ao lado dele. Grava em ~/backups/banco/ (ORA_BACKUP_DIR muda a raiz): a cópia no formato custom do pg_dump, o sha256
# dela e a contagem das linhas das tabelas principais lida na própria cópia (o testar-restauracao.sh confere a restauração
# contra ela). Só depois de uma cópia completa apaga as cópias locais com mais de 14 dias. Sem o pg_dump, sem o pg_restore
# ou sem o endereço: diz o que falta e sai com 2, sem fazer nada. Falha no meio: sai com 1 e não deixa cópia pela metade.
set -euo pipefail
umask 077
export LC_ALL=C
export PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
unset PGHOST PGHOSTADDR PGPORT PGUSER PGPASSWORD PGPASSFILE PGDATABASE PGSERVICE PGSSLMODE PGOPTIONS

ARQUIVO_ENV="${ORA_BACKUP_ENV:-$HOME/homologacao/backup.env}"
PASTA="${ORA_BACKUP_DIR:-$HOME/backups}/banco"
DIAS=14
# As tabelas principais, contadas na cópia; o testar-restauracao.sh lê a lista do arquivo de contagens.
source "$(dirname -- "$0")/backup-tabelas.sh"

# Lê NOME do arquivo de ambiente sem executar o arquivo e sem mostrar o valor (aceita o valor entre aspas).
ler_do_arquivo() {
  local linha valor
  linha="$(grep -E "^$1=" "$ARQUIVO_ENV" 2>/dev/null | tail -n 1 || true)"
  valor="${linha#*=}"
  valor="${valor%$'\r'}"
  case "$valor" in \'*\' | \"*\") valor="${valor:1:${#valor}-2}" ;; esac
  printf '%s' "$valor"
}

# Lê o endereço postgresql:// (pela variável ORA_ENDERECO, nunca pela linha de comando) e devolve, separados por \0, as
# variáveis PG* da conexão, a IDENTIDADE do banco (sem a senha) e o PROJETO do Supabase, quando houver.
LER_ENDERECO='
let u;
try { u = new URL(process.env.ORA_ENDERECO ?? ""); } catch { process.exit(3); }
if (!/^postgres(ql)?:$/.test(u.protocol) || !u.hostname) process.exit(3);
const d = (s) => { try { return decodeURIComponent(s); } catch { process.exit(3); } };
const host = u.hostname.replace(/^\[(.*)\]$/, "$1").toLowerCase();
const usuario = d(u.username), banco = d(u.pathname.replace(/^\//, "")) || "postgres", porta = u.port || "5432";
const local = host === "localhost" || host === "::1" || host.startsWith("127.");
const projeto = (/^(?:db\.)?([a-z]{20})\.supabase\.co$/.exec(host) ?? /^postgres\.([a-z]{20})$/.exec(usuario) ?? [])[1] ?? "";
const saida = { PGHOST: host, PGPORT: porta, PGUSER: usuario, PGPASSWORD: d(u.password), PGDATABASE: banco,
  PGSSLMODE: u.searchParams.get("sslmode") ?? (local ? "prefer" : "require"), IDENTIDADE: `${usuario}@${host}:${porta}/${banco}`, PROJETO: projeto };
process.stdout.write(Object.entries(saida).map(([k, v]) => `${k}=${v}\0`).join(""));'
ler_endereco() {  # ler_endereco NOME_DO_VETOR ENDEREÇO
  local -n destino="$1"
  local kv
  destino=()
  while IFS= read -r -d '' kv; do destino["${kv%%=*}"]="${kv#*=}"; done < <(ORA_ENDERECO="$2" node -e "$LER_ENDERECO" 2>/dev/null || true)
  [ -n "${destino[PGHOST]:-}" ]
}

# Um programa do cliente do PostgreSQL: o do ORA_PG_DUMP (e os vizinhos dele), quando dado; senão, o do PATH.
achar() {
  if [ -n "${ORA_PG_DUMP:-}" ]; then
    local p="$ORA_PG_DUMP"
    [ "$1" = pg_dump ] || p="$(dirname "$ORA_PG_DUMP")/$1"
    if [ -f "$p" ] && [ -x "$p" ]; then printf '%s' "$p"; fi
  else
    command -v "$1" || true
  fi
}
versao_de() { "$1" --version 2>/dev/null | grep -oE '[0-9]+' | head -n 1 || true; }

faltando=()
URL=""
if [ ! -e "$ARQUIVO_ENV" ]; then
  faltando+=("o arquivo $ARQUIVO_ENV, só seu e com permissão 600, com a linha ORA_BACKUP_DB_URL=<endereço do Session pooler com a senha do banco> (painel do Supabase > Connect > Session pooler)")
elif [ ! -f "$ARQUIVO_ENV" ] || [ ! -O "$ARQUIVO_ENV" ] || [ "$(stat -c '%a' "$ARQUIVO_ENV")" != 600 ]; then
  echo "backup do banco: nada foi feito. O $ARQUIVO_ENV guarda a senha do banco e tem de ser um arquivo só seu, com permissão 600 (chmod 600 $ARQUIVO_ENV)." >&2
  exit 2
else
  URL="$(ler_do_arquivo ORA_BACKUP_DB_URL)"
  [ -n "$URL" ] || faltando+=("a linha ORA_BACKUP_DB_URL=<endereço do Session pooler com a senha do banco> em $ARQUIVO_ENV")
  [ -n "${ORA_PG_DUMP:-}" ] || ORA_PG_DUMP="$(ler_do_arquivo ORA_PG_DUMP)"
fi
PG_DUMP="$(achar pg_dump)"
PG_RESTORE="$(achar pg_restore)"
if [ -z "$PG_DUMP" ]; then
  faltando+=("o pg_dump 17 (cliente do PostgreSQL 17). Neste servidor (conferido em 15/12/2026) não há pg_dump nem psql, o Docker não está rodando e o usuário dev não tem sudo: quem administra o servidor instala o cliente (no AlmaLinux 9, o pacote postgresql17 do repositório oficial do PostgreSQL, em /usr/pgsql-17/bin) e o caminho vai em ORA_PG_DUMP no backup.env")
else
  versao="$(versao_de "$PG_DUMP")"
  if [[ ! "$versao" =~ ^[0-9]+$ ]] || (( versao < 17 )); then
    faltando+=("um pg_dump 17 ou mais novo: o que achei é da versão ${versao:-desconhecida}, e o banco é PostgreSQL 17")
  fi
fi
[ -n "$PG_RESTORE" ] || faltando+=("o pg_restore 17 (vem no mesmo pacote do pg_dump; conta as linhas da cópia)")
command -v node >/dev/null 2>&1 || faltando+=("o node (lê o endereço do banco sem mostrá-lo)")
if [ "${#faltando[@]}" -gt 0 ]; then
  {
    echo "backup do banco: nada foi feito. Falta:"
    printf '  - %s\n' "${faltando[@]}"
    echo "O passo a passo está em docs/operacao/BACKUP_E_RESTAURACAO.md, seção 7."
  } >&2
  exit 2
fi

declare -A FONTE=()
if ! ler_endereco FONTE "$URL"; then
  echo "backup do banco: nada foi feito. O ORA_BACKUP_DB_URL de $ARQUIVO_ENV não é um endereço postgresql:// válido (o valor não é mostrado)." >&2
  exit 2
fi

mkdir -p "$PASTA"
exec 9>"$PASTA/.trava"
if ! flock -n 9; then
  echo "backup do banco: outra cópia está em andamento; nada foi feito." >&2
  exit 1
fi
rm -f -- "$PASTA"/.banco-*.parcial
NOME="banco-$(date +%Y-%m-%d-%H%M%S%N)"
ETAPA="$(mktemp -d "$PASTA/.etapa.XXXXXXXX")"
PARCIAL="$ETAPA/$NOME.dump"
trap 'rm -rf -- "$ETAPA"' EXIT
inicio=$SECONDS
export PGHOST="${FONTE[PGHOST]}" PGPORT="${FONTE[PGPORT]}" PGUSER="${FONTE[PGUSER]}" PGDATABASE="${FONTE[PGDATABASE]}" PGSSLMODE="${FONTE[PGSSLMODE]}"
if [ -n "${FONTE[PGPASSWORD]}" ]; then export PGPASSWORD="${FONTE[PGPASSWORD]}"; fi
if ! "$PG_DUMP" --format=custom --no-password --file="$PARCIAL"; then
  echo "$(date -Is) backup do banco: o pg_dump falhou (a mensagem dele está acima); nada foi guardado e as cópias antigas ficaram como estavam." >&2
  exit 1
fi
unset PGPASSWORD
FONTE=()
# A contagem sai da própria cópia (o pg_restore escreve os dados em COPY: uma linha por registro, até a linha "\."), e não
# do banco, que pode ter mudado depois do pg_dump.
CONTAR='
BEGIN { n = split(lista, quer, " "); for (i = 1; i <= n; i++) pedida[quer[i]] = 1 }
dentro { if ($0 == "\\.") { if (tabela in pedida) linhas[tabela] = conta; dentro = 0 } else conta++; next }
/^COPY / { tabela = $2; gsub(/"/, "", tabela); conta = 0; dentro = 1 }
END { for (i = 1; i <= n; i++) print quer[i] "\t" ((quer[i] in linhas) ? linhas[quer[i]] : "ausente") }'
if ! "$PG_RESTORE" --data-only --file=- "$PARCIAL" | awk -v lista="${PRINCIPAIS[*]}" "$CONTAR" > "$ETAPA/$NOME.contagens.tsv"; then
  rm -f -- "$ETAPA/$NOME.contagens.tsv"
  echo "$(date -Is) backup do banco: o pg_restore não conseguiu ler as linhas dela para a contagem; as cópias antigas ficaram." >&2
  exit 1
fi
ausentes="$(awk -F'\t' '$2 == "ausente" { printf "%s ", $1 }' "$ETAPA/$NOME.contagens.tsv")"
if [ -n "$ausentes" ]; then
  echo "$(date -Is) backup do banco: a cópia não foi concluída: faltam as tabelas ${ausentes% }; as cópias antigas ficaram (confira a lista PRINCIPAIS deste script)." >&2
  exit 1
fi

# O dump aparece por último: o leitor só encontra um conjunto completo.
( cd "$ETAPA" && sha256sum -- "$NOME.dump" "$NOME.contagens.tsv" > "$NOME.dump.sha256" )
mv -- "$ETAPA/$NOME.contagens.tsv" "$ETAPA/$NOME.dump.sha256" "$PASTA/"
mv -- "$PARCIAL" "$PASTA/"

# Sob a trava e com uma nova cópia já publicada, recolhe apenas etapas do formato do mktemp.
# Uma etapa selada antes da interrupção ainda é um ponto de restauração: completa a sua publicação.
reconciliar_etapa() (
  local etapa="$1" item nome sufixo origem destino
  [[ "${etapa##*/}" =~ ^\.etapa\.[[:alnum:]]{8}$ && -d "$etapa" && ! -L "$etapa" ]] || return 0
  shopt -s nullglob dotglob
  local itens=("$etapa"/*)
  if (( ${#itens[@]} == 0 )); then rmdir -- "$etapa"; return; fi
  [[ "${itens[0]##*/}" =~ ^(banco-[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{15})\.(dump(\.sha256)?|contagens\.tsv)$ ]] || return 0
  nome="${BASH_REMATCH[1]}"
  for item in "${itens[@]}"; do
    [[ -f "$item" && ! -L "$item" ]] || return 0
    case "${item##*/}" in "$nome.dump"|"$nome.contagens.tsv"|"$nome.dump.sha256") ;; *) return 0 ;; esac
  done
  if [[ -e "$PASTA/$nome.dump" || -L "$PASTA/$nome.dump" ]]; then
    # Uma retomada anterior já publicou o dump e foi interrompida ao remover os links da etapa.
    for item in "${itens[@]}"; do
      destino="$PASTA/${item##*/}"
      [[ -f "$destino" && ! -L "$destino" && "$destino" -ef "$item" ]] || return 0
    done
    rm -- "${itens[@]}"
    rmdir -- "$etapa"
    return
  fi
  [[ -f "$etapa/$nome.dump" ]] || return 0

  # A interrupção pode ter ocorrido depois de mover uma das assinaturas para junto do destino.
  for sufixo in contagens.tsv dump.sha256; do
    origem="$etapa/$nome.$sufixo"
    destino="$PASTA/$nome.$sufixo"
    [[ ! -L "$destino" ]] || return 0
    if [[ -e "$destino" ]]; then
      [[ -f "$destino" ]] || return 0
      if [[ -e "$origem" ]]; then cmp -s -- "$origem" "$destino" || return 0
      else ln -- "$destino" "$origem"; fi
    fi
  done
  if [[ -f "$etapa/$nome.dump.sha256" ]]; then
    if [[ ! -f "$etapa/$nome.contagens.tsv" ]] ||
       ! (cd "$etapa" && sha256sum -- "$nome.dump" "$nome.contagens.tsv" | cmp -s - "$nome.dump.sha256"); then
      echo "backup do banco: etapa com assinatura divergente preservada: $nome." >&2
      return 0
    fi
    for sufixo in contagens.tsv dump.sha256; do
      [[ -f "$PASTA/$nome.$sufixo" ]] || ln -- "$etapa/$nome.$sufixo" "$PASTA/$nome.$sufixo"
    done
    ln -- "$etapa/$nome.dump" "$PASTA/$nome.dump"
  fi
  rm -f -- "$etapa/$nome.contagens.tsv" "$etapa/$nome.dump.sha256" "$etapa/$nome.dump"
  rmdir -- "$etapa"
)
for abandonada in "$PASTA"/.etapa.*; do
  if [[ "$abandonada" != "$ETAPA" ]]; then reconciliar_etapa "$abandonada"; fi
done

limite="$(date -d "-$DIAS days" +%F)"
apagados=0
for arquivo in "$PASTA"/banco-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]-*; do
  [ -f "$arquivo" ] || continue
  dia="${arquivo##*/banco-}"
  if [[ "$dia" =~ ^[0-9-]+\.(dump(\.sha256)?|contagens\.tsv|conjunto\.sha256)$ && "${dia:0:10}" < "$limite" ]]; then
    rm -f -- "$arquivo"
    apagados=$((apagados + 1))
  fi
done
tamanho="$(numfmt --to=iec --suffix=B "$(stat -c %s "$PASTA/$NOME.dump")")"
echo "$(date -Is) backup do banco: $PASTA/$NOME.dump ($tamanho) em $((SECONDS - inicio)) s, com o sha256 e a contagem de ${#PRINCIPAIS[@]} tabelas principais; $apagados arquivos com mais de $DIAS dias apagados."
