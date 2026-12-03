ALTER TABLE "documents" ADD COLUMN "item_key" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "expiry_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "categories" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "category_data" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "performance_status" text DEFAULT 'normal' NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "low_score_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Tipos de documento das categorias de atuação (módulo PJ). Os que já existem são mantidos.
INSERT INTO "document_types" ("name", "description", "has_expiry", "default_validity_days", "active", "sort", "module", "category")
SELECT v.name, v.description, v.has_expiry, v.days, true, v.sort, 'pj', v.category
FROM (VALUES
  ('Atestado de Capacidade Técnica / Acervo', 'Atestados de capacidade técnica ou acervo técnico de obras/serviços semelhantes.', false, NULL::int, 200, 'cadastro'),
  ('Registro no CREA/CAU', 'Registro da empresa (e dos profissionais, quando pedido) no conselho de classe.', true, 365, 201, 'cadastro'),
  ('Acreditação Cgcre/Inmetro', 'Certificado de acreditação do laboratório pela Cgcre/Inmetro, com o escopo de ensaios.', true, 365, 202, 'certificacao'),
  ('Relatório de auditoria', 'Relatório da auditoria de qualificação realizada no fornecedor, para quem não possui certificação.', false, NULL, 203, 'certificacao'),
  ('Competência dos responsáveis técnicos', 'Currículos, certificados ou carteira de trabalho dos responsáveis técnicos.', false, NULL, 204, 'cadastro'),
  ('Relação dos equipamentos', 'Relação dos equipamentos utilizados (PDF).', false, NULL, 205, 'cadastro'),
  ('Certificados de calibração dos equipamentos', 'Certificados de calibração; informe a validade do que vence primeiro.', true, 365, 206, 'certificacao'),
  ('Capacidade técnica / Portfólio', 'Comprovação de capacidade técnica ou portfólio de projetos.', false, NULL, 207, 'cadastro'),
  ('ART ou RRT', 'Anotação/Registro de Responsabilidade Técnica, quando aplicável.', false, NULL, 208, 'cadastro'),
  ('Certificado PSQ', 'Certificado do Programa Setorial da Qualidade (PBQP-H) do produto, dentro da validade.', true, 365, 209, 'certificacao'),
  ('Relatório de ensaio do produto', 'Relatório de ensaio laboratorial do produto fornecido, para quem não possui o certificado PSQ.', false, NULL, 210, 'certificacao'),
  ('Certificações complementares', 'SiMaC, ABCP, CCB, ISO 9001, Inmetro.', true, 365, 211, 'certificacao'),
  ('Licença de Operação (LO)', 'Licença de Operação ambiental (jazida, usina ou indústria).', true, 365, 212, 'cadastro'),
  ('Certificado de Regularidade CTF/IBAMA', 'Certificado de Regularidade do Cadastro Técnico Federal (IBAMA), ativo.', true, 90, 213, 'cadastro'),
  ('Registro da empresa e RT no CREA', 'Registro da empresa e do responsável técnico no CREA.', true, 365, 214, 'cadastro'),
  ('Plano de manutenção e laudos técnicos (NR-18/NR-12)', 'Plano de manutenção (PMOC/preventiva) e laudos técnicos NR-18/NR-12.', true, 365, 215, 'cadastro'),
  ('ART de montagem/manutenção/operação', 'ART de montagem, manutenção ou operação dos equipamentos, conforme o escopo.', false, NULL, 216, 'cadastro'),
  ('Certificados de capacitação dos operadores', 'Certificados de capacitação dos operadores, se houver operador.', false, NULL, 217, 'cadastro'),
  ('Licença de Operação do transportador (CETESB)', 'Licença de Operação do transportador de resíduos (CETESB).', true, 365, 218, 'cadastro'),
  ('Declaração de atividade isenta/dispensada', 'Declaração de atividade isenta ou dispensada de licenciamento.', false, NULL, 219, 'cadastro'),
  ('Carteirinha SPRegula / Licença municipal', 'Carteirinha SPRegula ou licença municipal do veículo.', true, 365, 220, 'cadastro'),
  ('LO do destino final', 'Licença de Operação do destino final dos resíduos.', true, 365, 221, 'cadastro'),
  ('CTF/IBAMA do destino final', 'Certificado de Regularidade CTF/IBAMA do destino final.', true, 90, 222, 'cadastro')
) AS v(name, description, has_expiry, days, sort, category)
WHERE NOT EXISTS (SELECT 1 FROM "document_types" dt WHERE dt."module" = 'pj' AND dt."name" = v.name);
