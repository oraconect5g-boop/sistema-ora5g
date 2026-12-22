"""Confere o inventário de uma cópia local sem seguir links simbólicos."""
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import sys


def ler_manifesto(pasta):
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
        esperados[caminho] = (int(tamanho), digest, data)
    if len(esperados) != int(resumo[1]):
        raise ValueError("contagem do manifesto incompleta")

    return esperados


def conferir(pasta):
    esperados = ler_manifesto(pasta)
    manifesto = pasta / "manifesto.tsv"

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
            if esperados[caminho][:2] == (arquivo.stat().st_size, sha.hexdigest()):
                conferem += 1
    total = len(esperados)
    extras = len(vistos.difference(esperados))
    print(f"fotos: {total} arquivos no manifesto; sha256: {conferem} conferem, {total - conferem} diferentes ou faltando; {extras} arquivos fora do manifesto")
    return conferem == total and extras == 0


def instante_em_ms(texto):
    # O SDK do Storage entrega datas com precisão de milissegundos.
    # O PostgreSQL omite zeros finais. O Python 3.9 espera três ou seis dígitos.
    texto = re.sub(r"\.([0-9]+)", lambda m: "." + m[1][:6].ljust(6, "0"), texto, count=1)
    data = datetime.fromisoformat(texto.replace("Z", "+00:00"))
    if data.utcoffset() is None:
        raise ValueError("data do objeto sem fuso")
    return data.replace(microsecond=(data.microsecond // 1000) * 1000)


def conferir_objetos(pasta, linhas):
    inventario = ler_manifesto(pasta)
    esperados = set(inventario)
    alterados = 0
    vistos = set()
    for linha in linhas:
        objeto = json.loads(linha)
        if not isinstance(objeto, list) or len(objeto) != 4:
            raise ValueError("objeto restaurado inválido")
        bucket, nome, tamanho, data = objeto
        if (not isinstance(bucket, str) or "/" in bucket or not bucket
                or not isinstance(nome, str) or not nome):
            raise ValueError("bucket ou nome inválido")
        caminho = f"{bucket}/{nome}"
        if caminho in vistos:
            raise ValueError("objeto duplicado")
        vistos.add(caminho)
        if caminho in inventario:
            bytes_foto, _, data_foto = inventario[caminho]
            if ((tamanho is not None and str(tamanho) != str(bytes_foto))
                    or (data is not None and data_foto != "-" and instante_em_ms(data) != instante_em_ms(data_foto))):
                alterados += 1
    print(f"conjunto: {len(vistos)} objetos no banco, {len(esperados)} arquivos no manifesto; "
          f"{len(vistos - esperados)} sem arquivo e {len(esperados - vistos)} sem objeto no banco.")
    print(f"conjunto: {alterados} objetos com tamanho ou data diferentes.")
    return vistos == esperados and not alterados


if __name__ == "__main__":
    try:
        pasta = Path(sys.argv[1])
        correto = conferir_objetos(pasta, sys.stdin) if sys.argv[2:] == ["--objetos"] else conferir(pasta)
    except (OSError, ValueError):
        correto = False
    sys.exit(0 if correto else 1)
