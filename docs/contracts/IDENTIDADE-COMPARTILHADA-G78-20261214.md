# Recuperação focal da identidade compartilhada — candidata

Tarefa: preservar o vínculo da prova técnica entre captura, adapter e normalização.
Area: adapters Shopee/AliExpress e fronteira compartilhada de identidade.
Risco: 4, segurança comercial; iniciado somente leitura.
Reversibilidade: commits isolados sobre G78, sem mutação produtiva.
Contratos tocados: OFFER-LIFECYCLE, LINKS-MEDIA, MARKETPLACES, MULTITENANCY.
Persistencia/dados: nenhum schema, reprocessamento ou exclusão.
Performance: sem rede adicional; processamento limitado aos links já capturados.
Superficies: Engine compartilhada por Clonador, Radar e TeleRadar.
Capacidade minima segura: raciocínio alto para fronteira de identidade.
Justificativa: seis provas rejeitadas na amostra produtiva, com títulos técnicos disponíveis.
Condicao para escalar: divergência real de produto, preço, cupom ou afiliação.
Modo inicial: READ-ONLY concluído por Audit e evidências fornecidas pelo proprietário.
Rollback: delta de código reversível; produção G78 preservada.
Arquivos/modulos permitidos: adapters, transporte da ocorrência e testes focais.
Areas congeladas: Mensageiro, fila, créditos, Auto-Clean, Maintenance, contratos comerciais.
Decisao humana necessaria? não para reprodução/correção focal autorizada; publicação segue qualificação e gates.

Os indicadores auxiliares `produtoConfere` e `ocorrenciaConfere` da consulta usam comparação estrita simplificada. Também retornam falso para controles aceitos. Não são o validador oficial e não autorizam afrouxá-lo.

Não declarar a causa de cada registro histórico sem prova discriminante. Reproduzir pela entrada oficial do adapter e saída do normalizador, preservando negativos de workspace, produto, fonte, ocorrência e âncora.

## Defeitos reproduzidos e limites da evidência

- Shopee: fallback de produto criava ID/ordem derivados, diferentes da captura vinculada à prova API. `ordem_captura` também era ignorada em favor da posição da lista. A correção conserva os mesmos campos usados pelo construtor da prova, inclusive índice original quando não há ordem explícita.
- Shopee: URL original direta `https://shopee.com.br/product/...` era descartada pelo teste de hostname aplicado à URL completa. A exceção é somente para o hostname oficial exato na URL originalmente capturada. Mantém validação de protocolo, credenciais, domínio, papel e identidade; preserva a preferência homologada dos shortlinks.
- AliExpress: o resumo comercial preservava o ID, mas perdia a ordem de captura. Agora o adapter transporta a ordem original; não muda o validador nem os papéis PC/App/Moedas/Resgate.

Os testes usam os títulos sanitizados de Bits Phillips, Rexona, vestido e Akko, com links/IDs comerciais sintéticos. Demonstram o mecanismo e sua correção. A leitura histórica não expõe as ordens/IDs rejeitados; portanto não comprova que todos os seis registros tenham exatamente esses defeitos. Mercado Livre com contexto divergente, placeholder Amazon, preço/imagem ausentes, melhoria financeira e expiração continuam retidos conforme suas regras.

Nenhum título, preço, cupom, link afiliado ou categoria é promovido por simples coincidência. O validador compartilhado permanece byte a byte intacto. Não há replay de ofertas antigas, alteração de TTL ou nova permissão.
