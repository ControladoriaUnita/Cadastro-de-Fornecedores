-- Tipo de documento da imagem gerada com as referências comerciais (aproveita o tipo criado à mão no painel).
UPDATE "document_types" SET "name" = 'Referências comerciais', "description" = 'Imagem gerada pelo portal com as respostas do fornecedor.', "has_expiry" = false, "active" = true
WHERE "module" = 'pj' AND "name" = 'referencia comercial'
AND NOT EXISTS (SELECT 1 FROM "document_types" WHERE "module" = 'pj' AND "name" = 'Referências comerciais');--> statement-breakpoint
INSERT INTO "document_types" ("name", "description", "has_expiry", "active", "sort", "module", "category")
SELECT 'Referências comerciais', 'Imagem gerada pelo portal com as respostas do fornecedor.', false, true, 224, m, 'cadastro'
FROM unnest(ARRAY['pj', 'pf']) AS m
WHERE NOT EXISTS (SELECT 1 FROM "document_types" WHERE "module" = m AND "name" = 'Referências comerciais');
