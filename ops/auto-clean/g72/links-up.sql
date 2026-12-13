CREATE INDEX CONCURRENTLY idx_auto_clean_links_age_id_v1 ON public.engine_links (criado_em,id);
CREATE INDEX CONCURRENTLY idx_auto_clean_uq_evento_id_v1 ON public.engine_universal_queue_items (evento_id);
