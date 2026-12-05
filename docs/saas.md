# Preparação para SaaS — o que está pronto e o que depende de decisão

> **Estado (Bloco E, dez/2026): só código + documentos, sem cobrança real.**
> Não há provedor de pagamento conectado, preço fixado, canal de suporte ou
> termos finais. Nada aqui cobra ninguém.

## O que já está pronto em código

- **Planos como dados** (`src/lib/plans.ts`): tiers Free e Pro (recursos e
  limites; Pro inclui importação, alertas, agente e metas múltiplas).
  `getPlanForUser()` retorna Free para todo mundo, porque não há provedor de
  pagamento conectado (`isPaymentProviderConnected()` = `false`). O preço do
  Pro é `null` / "a definir" — de propósito, não um valor inventado.
- **Métricas locais com opt-in** (`src/lib/analytics.ts`): eventos
  `account_created`, `first_transaction`, `first_budget`, `returned_week_2`
  registrados só em `localStorage`, só quando o usuário liga o opt-in em
  Ajustes (desligado por padrão). Não há envio externo, SDK ou endpoint.
- **Termos e privacidade** (`src/routes/termos.tsx`, `src/routes/privacidade.tsx`):
  conteúdo honesto em pt-BR — dados no Supabase, direitos LGPD, projeções
  são estimativas e não aconselhamento financeiro, exclusão de conta por
  solicitação. Rodapé em ambas: **"Rascunho — precisa de revisão jurídica
  antes de publicar."**
- **Onboarding guiado** (Início): quando o plano ainda está vazio (meta
  nula e sem transações), aparece um checklist — meta → parâmetros →
  primeiro orçamento → primeiro lançamento — com links para as telas certas.
- **Base multiusuário**: um plano por `user_id`, RLS owner-only nas tabelas
  versionadas, auth por e-mail pronta, exportação de dados em CSV.

## O que depende de decisão comercial/jurídica do usuário

| Item                  | Decisão pendente                                                                                                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provedor de pagamento | Stripe, Mercado Pago ou outro? Nenhum conectado. A cobrança, o trial e o cancelamento dependem dele.                                                                                                    |
| Preço do Pro          | "A definir" em `src/lib/plans.ts`. Ancorar no valor percebido e no custo do agregador por usuário conectado — validar com 5–10 usuários reais antes de fixar.                                           |
| Canal de suporte      | E-mail, chat ou outro? Hoje não existe. Os termos/privacidade citam "canal de suporte (a definir)".                                                                                                     |
| Termos finais         | Os textos em `/termos` e `/privacidade` são rascunhos honestos, mas precisam de revisão jurídica antes de publicar.                                                                                     |
| LGPD                  | Encarregado de dados (contato), processo de exclusão de conta e retenção de backups ainda sem responsável definido.                                                                                     |
| RLS não auditado      | `monthly_budgets`, `credit_cards` e `credit_card_invoices` não estão nas migrations do repo — confirmar o RLS owner-only no painel do Supabase antes de qualquer revenda (ver `docs/rls-checklist.md`). |
| Agregador bancário    | Pluggy × Belvo, cobertura do C6, latência e custo por usuário — ver `docs/bank-pilot.md`. O plano Pro com banco conectado precisa cobrir esse custo variável.                                           |

## O que NÃO fazer antes dessas decisões

- Não prometer preço, trial ou data de lançamento.
- Não vender o app com RLS não auditado em 3 tabelas.
- Não ligar cobrança ou importação automática sem os termos finais e o
  canal de suporte.
- Não prometer tempo real na sincronização bancária (ver `docs/bank-pilot.md`).
