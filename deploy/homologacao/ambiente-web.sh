#!/usr/bin/env bash
# Contrato de configuração do aplicativo WEB (REV-052, #55). O web recebe SÓ o que ele lê: as
# variáveis da aplicação e as públicas do Next (NEXT_PUBLIC_*, que vão ao navegador por definição).
# Todo o resto fica só com o worker: chave secreta e banco do Supabase, credenciais da Nogle e
# qualquer chave futura (fiscal, WhatsApp, pagamentos). Lista de PERMISSÃO, não de bloqueio:
# variável nova nunca chega ao web por esquecimento. Valores nunca são exibidos.
# Uso: ambiente-web.sh <arquivo completo> <arquivo do web>
set -euo pipefail
[ "$#" -eq 2 ] || { echo "uso: ambiente-web.sh <arquivo completo> <arquivo do web>" >&2; exit 2; }
# LOJA_ONLINE_ORGANIZACAO (ONLINE-a): o id da organização que a vitrine pública mostra; não é segredo.
# ORA_MEDIR_TEMPOS (VEL-a, ADR-010): "1" liga o log de tempos das idas ao banco; não é segredo.
# ORA_DEMO_DESLIGADA (DEMO-a, ADR-022): "1" tira a demonstração (/demo) do ar; não é segredo.
PERMITIDAS='APP_ENV|APP_TIMEZONE|APP_DEFAULT_CURRENCY|LOJA_ONLINE_ORGANIZACAO|ORA_MEDIR_TEMPOS|ORA_DEMO_DESLIGADA|NEXT_PUBLIC_[A-Z0-9_]+'
# ORA_DEMO_USUARIO_ID (27/12): o UUID da conta que pode abrir a demonstração em homologação; não é segredo, mas não é
# exibido; sem NEXT_PUBLIC_, não vai ao navegador.
PERMITIDAS="${PERMITIDAS}|ORA_DEMO_USUARIO_ID"
# WHATSAPP_APP_SECRET e WHATSAPP_WEBHOOK_VERIFY_TOKEN (WHATS-b, ADR-029): a rota pública dos avisos da Meta
# (/api/whatsapp/aviso) confere a assinatura X-Hub-Signature-256 com o segredo do app e responde ao desafio da
# verificação; só enfileira, sem a chave secreta do Supabase. O token de acesso da Meta (WHATSAPP_ACCESS_TOKEN)
# continua só no worker.
PERMITIDAS="${PERMITIDAS}|WHATSAPP_APP_SECRET|WHATSAPP_WEBHOOK_VERIFY_TOKEN"
install -m 600 /dev/null "$2"
grep -E "^[[:space:]]*(export[[:space:]]+)?(${PERMITIDAS})[[:space:]]*=" "$1" >"$2" || true
