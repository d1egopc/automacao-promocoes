INSERT INTO engine_eventos_brutos(id) SELECT i FROM generate_series(1,166896) i;
INSERT INTO engine_ofertas(id,evento_id,status,metadata,motivo_status,criada_em,atualizada_em,
  marketplace,imagem,titulo,link_original)
SELECT i, CASE WHEN i%101<>0 THEN (i+1)/2 END,
  (ARRAY['erro','enviada','importada','retida','retido','capturada','fila',NULL])[1+i%8],
  CASE i%7 WHEN 0 THEN '{"retidaTerminal":true}'::jsonb
    WHEN 1 THEN '{"definitivoOperacional":true}'::jsonb
    WHEN 2 THEN '{"integridadeComercial":{"retidaTerminal":true}}'::jsonb
    WHEN 3 THEN '{"integridadeComercial":{"definitivoOperacional":true}}'::jsonb
    ELSE '{}'::jsonb END,
  CASE WHEN i%5=0 THEN 'ERRO_FINAL' END,
  CASE WHEN i%107<>0 THEN now() - (i%719)*interval '1 hour' END,
  CASE WHEN i%11<>0 THEN now() - (i%719)*interval '1 hour' END,
  CASE WHEN i%4=0 THEN 'ml' ELSE 'outro' END,'fixture',md5(i::text),'https://fixture.invalid/'||i
FROM generate_series(1,333792) i;
INSERT INTO engine_jobs_cliente(id,evento_id,oferta_id,cliente_id,status)
SELECT i,(i+1)/2, CASE WHEN i%13<>0 THEN i END, 'lab-'||i%8,
  CASE WHEN i%5=0 THEN 'retry' ELSE 'enviada' END
FROM generate_series(1,151664) i;
INSERT INTO engine_universal_queue_items(operation_epoch_started_at,workspace_id,evento_id,job_id,oferta_id,
 origem_fluxo,capturado_em,item_payload,status,terminal_at)
SELECT now()-interval '40 days','lab-'||i%8,i,2*i,2*i,'fixture',now(),'{}',
  CASE WHEN i%2=0 THEN 'pending' ELSE 'sent' END, CASE WHEN i%2=1 THEN now() END
FROM generate_series(1,75832) i;
ANALYZE engine_jobs_cliente;
ANALYZE engine_ofertas;
ANALYZE engine_universal_queue_items;
