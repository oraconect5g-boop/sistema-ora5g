# 14 — Planejamento preliminar: Ora MDM Apple (gerenciamento corporativo)

- **SHA de partida:** `56a17da` · **Data:** 05/12/2026 · **Situação:** arquitetura e dependências, **sem código**, sem tabela nova.
- **Fontes:** o único planejamento existente é a linha **PLAN-07 · MDM Android/iOS · J11/J15** do kit de 02/12 (`~/entrada/kit-execucao-02dez/ora5g-kit-fechamento/docs/fechamento/10-FRENTES-PLANEJADAS-EXECUCAO.md`): "planejar gestão legítima de aparelhos autorizados, restrita a perfis e ambiente de testes; aparelhos fictícios/consentimento; sem ativar controle real; não é gate do piloto". A Base do Bob (01/12) cita "fiscal, crédito e MDM" só como frentes. **Não há documento técnico de MDM no repositório nem no servidor.** O que segue descreve os programas oficiais da Apple em termos gerais; os detalhes contratuais precisam ser confirmados com a Apple e com o fornecedor de MDM escolhido.

## 1. Escopo legítimo

| Dentro | Fora |
|---|---|
| Aparelhos **da Ora** (patrimônio da empresa): celulares e tablets das lojas, do PDV móvel, dos técnicos, aparelhos de demonstração em vitrine | Aparelhos **vendidos a consumidores** (são do cliente após a venda) |
| Aparelhos de **empresas clientes** que contratem a Ora para gerenciar a frota delas (B2B), com contrato e consentimento da empresa dona | Bloqueio do aparelho do consumidor por dívida |
| Configuração, inventário, apps, políticas de segurança, "Modo Perdido" do aparelho da empresa | Vigilância contínua de pessoas, instalação clandestina, contornar proteções do iOS, localização sem finalidade autorizada |

**Separação dura:** a jornada de venda ao consumidor (PDV, crédito, Connect) **não** cria vínculo de gerenciamento. Um aparelho só entra no MDM se (a) for do patrimônio da Ora ou (b) estiver em contrato B2B com a empresa dona.

## 2. Componentes da arquitetura oficial

```mermaid
flowchart LR
  ORA[Cadastro da organização na Ora<br/>empresas / unidades] --> ABM[Apple Business Manager<br/>conta da empresa verificada D-U-N-S]
  REV[Revenda/operadora autorizada<br/>ou Apple] -->|aparelhos comprados em nome da empresa<br/>Automated Device Enrollment| ABM
  ABM -->|token do servidor MDM| MDM[Servidor MDM<br/>fornecedor homologado ou próprio]
  APNS[Apple Push Notification service<br/>certificado push do MDM] --- MDM
  MDM -->|comandos e perfis| DEV[Aparelho supervisionado]
  DEV -->|check-in| MDM
  MDM -->|inventário, situação, auditoria| ORADB[(Ora: estoque, aparelhos,<br/>contratos, assistência)]
```

| Peça | O que é | Pendente de confirmar |
|---|---|---|
| Cadastro da organização | a `empresas` real (CNPJ, razão social) — hoje sem CNPJ real | CNPJ e dados oficiais (proprietário/contador) |
| Elegibilidade Apple | conta no Apple Business Manager (verificação da empresa, número D-U-N-S) | se a Ora já tem D-U-N-S e conta ABM |
| Identidade do dispositivo | número de série + IMEI; a Ora já guarda IMEI e série em `itens_serializados` | ligar o aparelho do patrimônio a um registro "aparelho gerenciado" separado do estoque de venda |
| Inventário | modelo, versão do iOS, armazenamento, situação de supervisão, apps gerenciados (dados do MDM) | quais campos a Ora precisa guardar (mínimo necessário, LGPD) |
| Certificados | certificado push (APNs) do MDM, token do servidor ABM, certificados de perfil | renovação anual; quem guarda (segredo em `privado.integracoes_chaves`) |
| Comunicação oficial | protocolo MDM da Apple via APNs; nenhum app oculto | escolher fornecedor (Jamf, Kandji, Mosyle, Intune…) ou servidor próprio — recomendação: fornecedor homologado, integrado por API |
| Registro automatizado | Automated Device Enrollment: o aparelho comprado no nome da empresa entra supervisionado na ativação | a revenda/operadora precisa estar no programa; aparelhos já comprados entram pelo Apple Configurator (com consentimento e apagamento) |
| Supervisão autorizada | só em aparelho da empresa; o usuário é informado (tela de ativação mostra a gestão) | política interna de uso dos aparelhos corporativos |
| Políticas | senha, criptografia, apps, restrições, Wi-Fi, VPN, atualização | catálogo de perfis por papel (vendedor, técnico, gerente) |
| Auditoria | cada comando (instalar, bloquear, apagar, Modo Perdido) registrado com quem pediu, motivo e aprovação | reaproveitar `auditoria` e o molde de alçada (`aprovacoes_desconto`) |
| Localização | só o **Modo Perdido** do próprio aparelho da empresa, acionado com motivo (perda/roubo), registrado; sem rastreio contínuo | política de privacidade do funcionário; LGPD (finalidade, necessidade) |
| Encerramento | retirar do MDM e liberar no ABM ao vender/doar/descartar o aparelho da empresa ou ao terminar o contrato B2B; apagamento com registro | procedimento e prova de liberação para o novo dono |

## 3. Integração com o que existe

| Módulo Ora | Ligação proposta |
|---|---|
| Estoque (`itens_serializados`) | um aparelho de **patrimônio** sai do estoque de venda por movimento próprio ("baixa para uso interno") e ganha registro de aparelho gerenciado; nunca o inverso sem trilha |
| Lojas (`unidades`) | o aparelho é atribuído a uma loja e a um responsável (vínculo) |
| Contratos (a projetar, ver 13 §4) | o contrato B2B com a empresa cliente; o termo de uso do aparelho corporativo pelo funcionário |
| Assistência (`ordens_servico`) | a OS de aparelho gerenciado mostra a situação de supervisão e exige liberação/backup antes do reparo quando aplicável |
| Equipe (`vinculos`) | o desligamento do funcionário dispara a devolução do aparelho corporativo |
| Integrações (`privado.integracoes_chaves`, worker) | o worker fala com a API do fornecedor de MDM, como hoje fala com a Nogle |

## 4. Fases sugeridas
1. **Decisão e contrato:** confirmar o objetivo (frota própria × serviço B2B), conta ABM, fornecedor de MDM.
2. **Piloto interno:** 2–3 aparelhos da Ora, sem dados de clientes, só inventário e políticas.
3. **Integração de leitura:** inventário do MDM no Ora (só leitura, worker).
4. **Ações com alçada:** Modo Perdido e apagamento com aprovação e trilha.
5. **B2B** (se aprovado): contrato, consentimento da empresa cliente, separação por organização.

## 5. Condições ainda não confirmadas
CNPJ e D-U-N-S; conta ABM; revenda participante do ADE; fornecedor de MDM e custo; política de uso dos aparelhos corporativos; parecer de privacidade (funcionários); modelo de contrato B2B; quem pode acionar Modo Perdido/apagamento.
