#!/usr/bin/env bash
# Worker da PicPay, cobrança online (03/12/2026). AINDA NÃO AGENDADO: entra no crontab do usuário dev só com o sim do
# proprietário, depois de as quatro variáveis da PicPay serem gravadas pelo comando da lista única (o ambiente, o client_id
# e o client_secret da credencial de e-commerce e o token da "URL de notificação"), da migration aplicada e do ensaio no
# sandbox:
#   * * * * * bash $HOME/homologacao/plataforma/deploy/homologacao/worker-picpay.sh
# Usa a versão no ar e a cópia COMPLETA do ambiente que só o worker recebe (apps/worker/.env.local): a chave secreta do
# Supabase e as credenciais da PicPay ficam só aqui (o site não recebe nenhuma). O banco guarda só a impressão digital do
# token do aviso. Sem alguma variável, diz "aguardando chave" com os nomes e termina sem erro; nada sai do banco nem vai à
# PicPay. Uma execução por vez; ambiente limpo; log só com contagens (nada de cobrança, valor, QR, token ou chave).
set -euo pipefail
BASE="${ORA_HML_BASE:-$HOME/homologacao}"
VERSAO="$BASE/plataforma"
LOGS="$BASE/logs"
mkdir -p "$LOGS"
exec 9>"$BASE/.trava-worker-picpay"
flock -n 9 || exit 0
[ -f "$VERSAO/apps/worker/src/executar-picpay.ts" ] || exit 0
cd "$VERSAO"
env -i HOME="$HOME" PATH="$HOME/.local/bin:$PATH" NODE_OPTIONS="--dns-result-order=ipv4first" \
  ORA_PASTA_AMBIENTE="$VERSAO/apps/worker" \
  node apps/worker/src/executar-picpay.ts "$@" >>"$LOGS/worker-picpay.log" 2>&1 8>&- 9>&- || true
