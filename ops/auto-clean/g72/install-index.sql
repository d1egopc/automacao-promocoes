CREATE INDEX CONCURRENTLY idx_auto_clean_ofertas_terminal_age_id_v1
    ON public.engine_ofertas ((COALESCE(atualizada_em, criada_em)), id)
    WHERE (
         status IN ('flow_nao_aceita','retida_v2','erro','erro_final','erro_distribuicao','expirada','expirado','expirada_operacional','expirado_operacional','enviado','enviada','integracao_ausente','marketplace_bloqueado','marketplace_desabilitado','categoria_incompativel','sem_destino','sem_destino_compativel','automacao_desligada','definitivo_operacional')
         OR (
           status IN ('retida','retido')
           AND (
             COALESCE(metadata->>'retidaTerminal', 'false') = 'true'
             OR COALESCE(metadata->>'definitivoOperacional', 'false') = 'true'
             OR COALESCE(metadata->'integridadeComercial'->>'retidaTerminal', 'false') = 'true'
             OR COALESCE(metadata->'integridadeComercial'->>'definitivoOperacional', 'false') = 'true'
             OR LOWER(COALESCE(motivo_status, '')) IN ('retida_terminal','definitivo_operacional','marketplace_bloqueado','marketplace_desabilitado','categoria_incompativel','sem_destino','sem_destino_compativel','automacao_desligada','integracao_ausente','erro_final','expirada_operacional')
           )
         )
       );
