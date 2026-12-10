-- Ajustes dos tipos de documento das categorias conforme SUP.PRO-1 rev.02 (6.3.3).
UPDATE "document_types" SET "name" = 'Licença municipal do veículo (SPRegula / AMLURB)', "description" = 'Licença de operação municipal do caminhão (Carteirinha SPRegula / AMLURB ou equivalente municipal).'
WHERE "module" = 'pj' AND "name" = 'Carteirinha SPRegula / Licença municipal';--> statement-breakpoint
UPDATE "document_types" SET "description" = 'Certificados de calibração vigentes, rastreados à RBC/Inmetro; informe a validade do que vence primeiro.'
WHERE "module" = 'pj' AND "name" = 'Certificados de calibração dos equipamentos';--> statement-breakpoint
UPDATE "document_types" SET "description" = 'Licença de Operação válida do destino final, compatível com a classe do resíduo enviado (inclusive Classe D).'
WHERE "module" = 'pj' AND "name" = 'LO do destino final';--> statement-breakpoint
UPDATE "document_types" SET "description" = 'Relatório de ensaio técnico recente, emitido por laboratório acreditado, atestando conformidade e desempenho conforme as normas ABNT, para quem não participa do PSQ.'
WHERE "module" = 'pj' AND "name" = 'Relatório de ensaio do produto';
--> statement-breakpoint
INSERT INTO "document_types" ("name", "description", "has_expiry", "default_validity_days", "active", "sort", "module", "category")
SELECT 'Alvará de funcionamento', 'Alvará de funcionamento da empresa (prefeitura), vigente.', true, 365, true, 223, 'pj', 'cadastro'
WHERE NOT EXISTS (SELECT 1 FROM "document_types" WHERE "module" = 'pj' AND "name" = 'Alvará de funcionamento');
