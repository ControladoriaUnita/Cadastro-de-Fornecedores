ALTER TABLE "supplier_models" ADD COLUMN "commercial_references" boolean DEFAULT false NOT NULL;--> statement-breakpoint
INSERT INTO "supplier_models" ("name", "description", "person_kind", "commercial_references")
SELECT 'Contratação primária', 'Primeira contratação: o fornecedor informa as referências comerciais.', 'PJ', true
WHERE NOT EXISTS (SELECT 1 FROM "supplier_models" WHERE "name" = 'Contratação primária');
