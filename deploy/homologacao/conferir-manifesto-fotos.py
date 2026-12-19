"""Confere o inventário de uma cópia local sem seguir links simbólicos."""
import hashlib
import os
from pathlib import Path
import re
import sys


def conferir(pasta):
    manifesto = pasta / "manifesto.tsv"
    if pasta.is_symlink() or manifesto.is_symlink():
        raise ValueError("pasta ou manifesto inválido")
    linhas = manifesto.read_text(encoding="utf-8").splitlines()
    resumo = re.fullmatch(r"# Cópia das fotos e documentos do Storage \(ORA-QUAL-005\), feita em .+: (\d+) arquivos, 0 falhas\.", linhas[0] if linhas else "")
    if not resumo or linhas[1:2] != ["caminho\ttamanho\tsha256\tdata"]:
        raise ValueError("manifesto incompleto ou com falhas")
    esperados = {}
    for linha in linhas[2:]:
        caminho, tamanho, digest, data = linha.split("\t")
        partes = caminho.split("/")
        if (len(partes) < 2 or any(p in ("", ".", "..") for p in partes)
                or caminho in esperados or not re.fullmatch(r"[0-9]+", tamanho)
                or not re.fullmatch(r"[0-9a-f]{64}", digest) or not data):
            raise ValueError("entrada inválida no manifesto")
        esperados[caminho] = (int(tamanho), digest)
    if len(esperados) != int(resumo[1]):
        raise ValueError("contagem do manifesto incompleta")

    def falha(erro):
        raise erro

    vistos = set()
    conferem = 0
    for base, pastas, arquivos in os.walk(pasta, onerror=falha):
        if any((Path(base) / p).is_symlink() for p in pastas):
            raise ValueError("diretório com link simbólico")
        for nome in arquivos:
            arquivo = Path(base) / nome
            if arquivo == manifesto:
                continue
            if arquivo.is_symlink() or not arquivo.is_file():
                raise ValueError("arquivo irregular")
            caminho = arquivo.relative_to(pasta).as_posix()
            vistos.add(caminho)
            if caminho not in esperados:
                continue
            sha = hashlib.sha256()
            with arquivo.open("rb") as origem:
                for bloco in iter(lambda: origem.read(1024 * 1024), b""):
                    sha.update(bloco)
            if esperados[caminho] == (arquivo.stat().st_size, sha.hexdigest()):
                conferem += 1
    total = len(esperados)
    extras = len(vistos.difference(esperados))
    print(f"fotos: {total} arquivos no manifesto; sha256: {conferem} conferem, {total - conferem} diferentes ou faltando; {extras} arquivos fora do manifesto")
    return conferem == total and extras == 0


if __name__ == "__main__":
    try:
        correto = conferir(Path(sys.argv[1]))
    except (OSError, ValueError):
        correto = False
    sys.exit(0 if correto else 1)
