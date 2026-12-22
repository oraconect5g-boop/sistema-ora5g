# Funções usadas pela cópia de fotos e pelo ensaio de restauração.
ultimo_dump() {
  local pasta="$1" d ultimo=""
  for d in "$pasta"/banco-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]-[0-9][0-9][0-9][0-9]*.dump; do
    if [ -f "$d" ]; then ultimo="$d"; fi
  done
  printf '%s' "$ultimo"
}

# O primeiro digest identifica o manifesto do dump (que já contém o seu SHA-256).
# O segundo identifica o manifesto exato das fotos terminadas nessa geração.
assinatura_conjunto() {
  sha256sum < "$1.sha256" || return 1
  sha256sum < "$2/manifesto.tsv"
}
