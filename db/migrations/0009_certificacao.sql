ALTER TABLE "document_types" ADD COLUMN "category" text DEFAULT 'cadastro' NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "not_applicable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "na_justification" text;--> statement-breakpoint
ALTER TABLE "model_requirements" ADD COLUMN "allow_na" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "model_requirements" ADD COLUMN "alternative_of_type_id" uuid;--> statement-breakpoint
ALTER TABLE "model_requirements" ADD CONSTRAINT "model_requirements_alternative_of_type_id_document_types_id_fk" FOREIGN KEY ("alternative_of_type_id") REFERENCES "public"."document_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Tipos de documento de certificação (genéricos, módulo PJ). Os modelos definem quem precisa de qual
-- e as alternativas para quem não tem o certificado.
INSERT INTO "document_types" ("name", "description", "has_expiry", "default_validity_days", "active", "sort", "module", "category")
SELECT v.name, v.description, v.has_expiry, v.days, true, v.sort, 'pj', 'certificacao'
FROM (VALUES
  ('Certificação do fornecedor', 'Certificado do sistema de gestão ou do produto (ex.: ISO 9001, PBQP-H/SiAC, selo de conformidade), dentro da validade.', true, 365, 100),
  ('Relatório de auditoria', 'Relatório da auditoria de qualificação realizada no fornecedor, para quem não possui certificação.', false, NULL, 101),
  ('Evidência de auditoria', 'Registros que comprovam a auditoria: fotos, checklists, listas de presença ou planos de ação.', false, NULL, 102),
  ('Comprovação de experiência do colaborador', 'Currículo, atestados de capacidade técnica ou registros que comprovem a experiência da equipe que executará o serviço.', false, NULL, 103),
  ('Certificado PSQ', 'Certificado do Programa Setorial da Qualidade (PBQP-H) do produto, dentro da validade.', true, 365, 104),
  ('Relatório de ensaio do produto', 'Relatório de ensaio laboratorial do produto fornecido, para quem não possui o certificado PSQ.', false, NULL, 105)
) AS v(name, description, has_expiry, days, sort)
WHERE NOT EXISTS (SELECT 1 FROM "document_types" dt WHERE dt."module" = 'pj' AND dt."name" = v.name);
