#!/usr/bin/env bash
# Cópia das fotos e documentos do Storage (ORA-QUAL-005; D-044 e D-027 do proprietário, 14/12/2026). AINDA NÃO AGENDADA:
# entra no crontab do usuário dev só com o sim do proprietário (docs/operacao/BACKUP_E_RESTAURACAO.md, seção 7):
#   45 3 * * * bash $HOME/homologacao/plataforma/deploy/homologacao/backup-fotos.sh
# Usa a versão no ar e a cópia COMPLETA do ambiente que só o worker recebe (apps/worker/.env.local, com a chave secreta).
# Só LÊ o Storage (lista e baixa); grava em ~/backups/fotos/AAAA-MM-DD/ (ORA_BACKUP_DIR muda a raiz), com links físicos
# para o que não mudou desde a cópia anterior, e apaga só as cópias locais com mais de 14 dias. Uma execução por vez;
# ambiente limpo; o log (~/homologacao/logs/backup-fotos.log) tem só contagens e códigos de erro.
set -euo pipefail
umask 077
BASE="${ORA_HML_BASE:-$HOME/homologacao}"
VERSAO="$BASE/plataforma"
LOGS="$BASE/logs"
mkdir -p "$LOGS"
exec 9>"$BASE/.trava-backup-fotos"
flock -n 9 || { echo "backup das fotos já em andamento" >&2; exit 1; }
[ -f "$VERSAO/apps/worker/src/executar-backup-fotos.ts" ] || { echo "executor das fotos ausente" >&2; exit 2; }
source "$(dirname -- "$0")/backup-conjunto.sh"
RAIZ="$(realpath -m -- "${ORA_BACKUP_DIR:-$HOME/backups}")"
# Fixa a geração do banco ANTES de copiar as fotos. Um dump concorrente só participa do próximo ciclo.
dump="$(ultimo_dump "$RAIZ/banco")"
dia="$(date +%F)"
cd "$VERSAO"
ambiente_fuso=()
if [ -n "${TZ:-}" ]; then ambiente_fuso+=("TZ=$TZ"); fi
# O worker herda a trava 9 até terminar, inclusive se o shell for interrompido.
env -i "${ambiente_fuso[@]}" HOME="$HOME" PATH="$HOME/.local/bin:$PATH" NODE_OPTIONS="--dns-result-order=ipv4first" \
  NODE_EXTRA_CA_CERTS="${NODE_EXTRA_CA_CERTS:-}" ORA_PASTA_AMBIENTE="$VERSAO/apps/worker" ORA_BACKUP_DIR="$RAIZ" \
  node apps/worker/src/executar-backup-fotos.ts >>"$LOGS/backup-fotos.log" 2>&1 8>&-

# Sem dump do ciclo, a cópia avulsa continua disponível no modo fotos.
if [[ "${dump##*/}" == banco-"$dia"-* ]] && [ "$dia" = "$(date +%F)" ]; then
  par="${dump%.dump}.conjunto.sha256"
  temporario="$(mktemp "$RAIZ/banco/.conjunto.XXXXXXXX")"
  trap 'rm -f -- "$temporario"' EXIT
  assinatura_conjunto "$dump" "$RAIZ/fotos/$dia" > "$temporario"
  mv -- "$temporario" "$par"
fi
