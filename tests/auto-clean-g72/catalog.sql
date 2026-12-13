CREATE UNIQUE INDEX engine_ofertas_pkey ON public.engine_ofertas USING btree (id);
CREATE UNIQUE INDEX engine_ofertas_uuid_key ON public.engine_ofertas USING btree (uuid);
CREATE INDEX idx_engine_ofertas_capturada_em ON public.engine_ofertas USING btree (capturada_em);
CREATE INDEX idx_engine_ofertas_categoria ON public.engine_ofertas USING btree (categoria);
CREATE INDEX idx_engine_ofertas_evento_id ON public.engine_ofertas USING btree (evento_id);
CREATE INDEX idx_engine_ofertas_link_expandido ON public.engine_ofertas USING btree (link_expandido);
CREATE INDEX idx_engine_ofertas_link_id ON public.engine_ofertas USING btree (link_id);
CREATE INDEX idx_engine_ofertas_link_original ON public.engine_ofertas USING btree (link_original);
CREATE INDEX idx_engine_ofertas_marketplace ON public.engine_ofertas USING btree (marketplace);
CREATE INDEX idx_engine_ofertas_ml_historico_trgm ON public.engine_ofertas USING gin (upper((((
CASE
    WHEN (link_original IS NULL) THEN ''::text
    ELSE (link_original || ' '::text)
END ||
CASE
    WHEN (link_expandido IS NULL) THEN ''::text
    ELSE (link_expandido || ' '::text)
END) ||
CASE
    WHEN (link_afiliado IS NULL) THEN ''::text
    ELSE (link_afiliado || ' '::text)
END) || COALESCE((metadata)::text, ''::text))) gin_trgm_ops) WHERE ((NULLIF(TRIM(BOTH FROM COALESCE(imagem, ''::text)), ''::text) IS NOT NULL) AND (lower(regexp_replace(COALESCE(marketplace, ''::text), '[[:space:]_-]+'::text, ''::text, 'g'::text)) = ANY (ARRAY['ml'::text, 'mercadolivre'::text])));
CREATE INDEX idx_engine_ofertas_prioridade ON public.engine_ofertas USING btree (prioridade);
CREATE INDEX idx_engine_ofertas_score ON public.engine_ofertas USING btree (score);
CREATE INDEX idx_engine_ofertas_status ON public.engine_ofertas USING btree (status);
CREATE INDEX idx_engine_ofertas_titulo_normalizado ON public.engine_ofertas USING btree (titulo_normalizado);
CREATE UNIQUE INDEX idx_engine_ofertas_uuid ON public.engine_ofertas USING btree (uuid);
CREATE UNIQUE INDEX engine_universal_queue_items_id_operation_epoch_started_at__key ON public.engine_universal_queue_items USING btree (id, operation_epoch_started_at, workspace_id);
CREATE UNIQUE INDEX engine_universal_queue_items_operation_epoch_started_at_wor_key ON public.engine_universal_queue_items USING btree (operation_epoch_started_at, workspace_id, oferta_id);
CREATE UNIQUE INDEX engine_universal_queue_items_pkey ON public.engine_universal_queue_items USING btree (id);
CREATE INDEX engine_uq_items_open_workspace_idx ON public.engine_universal_queue_items USING btree (operation_epoch_started_at, workspace_id, id) WHERE (terminal_at IS NULL);
CREATE INDEX engine_uq_items_social_workspace_idx ON public.engine_universal_queue_items USING btree (operation_epoch_started_at, workspace_id, id DESC);
CREATE INDEX engine_uq_items_terminal_history_idx ON public.engine_universal_queue_items USING btree (operation_epoch_started_at, workspace_id, terminal_at DESC, id DESC) WHERE (terminal_at IS NOT NULL);
CREATE INDEX idx_auto_clean_uq_job_id_v1 ON public.engine_universal_queue_items USING btree (job_id);
CREATE INDEX idx_auto_clean_uq_oferta_id_v1 ON public.engine_universal_queue_items USING btree (oferta_id);
