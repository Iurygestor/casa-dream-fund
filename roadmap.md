# Plano Casa

- [x] Design mobile-first, cinco abas e tema automático.
- [x] Cálculos, projeções e testes das regras financeiras.
- [x] Login por e-mail, perfil com nome e sincronização privada.
- [x] Lançamentos, bônus com aporte, confirmações e backup.
- [x] Instalação no iPhone, ícones e metadados.
- [x] Verificar fluxo completo e salvar alterações.

## Bloco E — piloto bancário, agente e preparação para SaaS (dez/2026)

Entregue neste projeto (working tree, sem commit/push):

- [x] Piloto de integração bancária (arquitetura, sem credenciais reais): `src/lib/bank-ingestion.ts` (tipos, `BankAggregator`, stubs Pluggy/Belvo que lançam `BankNotConfiguredError`, normalização com Zod, dedupe por `external_id`+usuário, confirmar/rejeitar), rota `/banco` com simulação sem rede, `docs/bank-pilot.md` com esqueleto de Edge Function (HMAC, evento bruto, idempotência).
- [x] Agente financeiro: `src/lib/agent.ts` (`dailySummary`, `buildRecommendations` com números e impacto em meses, só ações reversíveis — nunca mover dinheiro, pagar conta ou alterar limite), rota `/agente` com Aplicar/Descartar, link no Início.
- [x] Preparação para SaaS (só código + documentos, sem cobrança): `src/lib/plans.ts` (Free/Pro, preço do Pro "a definir", sem provedor de pagamento), opt-in de métricas locais em Ajustes (`src/lib/analytics.ts`), rotas `/termos` e `/privacidade` (rascunho, precisa de revisão jurídica), checklist de onboarding no Início, `docs/saas.md`.

Segue bloqueado (depende de Lovable/Supabase/agregador/pagamento/decisão do usuário):

- [ ] Ligar o piloto com o C6: escolher agregador (Pluggy × Belvo), conta no agregador, segredo de webhook via fluxo seguro, consentimento Open Finance, confirmar cobertura do C6 e se as parcelas vêm separadas.
- [ ] Tabelas de automação no banco via Lovable (`bank_connections`, `bank_events`, `imported_transactions` — ver `docs/automation-tables.md` e `docs/bank-pilot.md`) e a Edge Function de ingestão.
- [ ] RLS auditado de `monthly_budgets`, `credit_cards` e `credit_card_invoices` no painel do Supabase antes de qualquer revenda.
- [ ] Pagamento e preço do Pro, canal de suporte, termos finais e encarregado LGPD (ver `docs/saas.md`).
