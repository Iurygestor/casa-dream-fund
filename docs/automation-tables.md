# Tabelas de automação — SQL para criar via Lovable

> **Não execute este SQL à mão no repositório.** Pela regra do `AGENTS.md`,
> mudanças de banco são feitas pelo Lovable (não edite `supabase/migrations/`
> nem `drizzle/`). Este documento é a especificação exata do que pedir ao
> Lovable quando chegar a hora de tirar a automação do `localStorage`.

## Estado atual (Bloco D, dez/2026)

As tabelas abaixo **não existem** no banco ao vivo. O código, por enquanto,
persiste tudo no navegador, por usuário:

| Dado                    | Chave no `localStorage`          | Módulo                      |
| ----------------------- | -------------------------------- | --------------------------- |
| Regras de categorização | `grana:categorization:<user.id>` | `src/lib/categorization.ts` |
| Regras de recorrência   | `grana:recurring:<user.id>`      | `src/lib/recurring.ts`      |
| Transações importadas do banco (piloto) | `grana:bank-imported:<user.id>` | `src/lib/bank-ingestion.ts` |
| Recomendações descartadas do agente | `grana:agent-dismissed:<user.id>` | `src/lib/agent.ts` |
| Opt-in de métricas      | `grana:analytics-optin:<user.id>` | `src/lib/analytics.ts`     |
| Eventos de métricas (locais) | `grana:analytics:<user.id>` | `src/lib/analytics.ts`     |

> Estado atual (Bloco E, dez/2026): além das duas chaves do Bloco D, o
> piloto bancário persiste as importações pendentes/confirmadas/rejeitadas
> em `grana:bank-imported:<user.id>` até existir `imported_transactions` no
> banco; o agente guarda os descartes em `grana:agent-dismissed:<user.id>`.

As funções puras (`suggestCategory`, `learnFromCorrection`, `recurringDue`,
`generateRecurringTransactions`, `parseStatementCsv`, `parseStatementOfx`,
`dedupeStatementRows`, `statementRowToTransaction`, `computeReminders`) não
dependem do armazenamento e **não mudam** quando as tabelas existirem. Só as
funções `load*/save*` passam a ler/gravar no Supabase.

Limitações do `localStorage` que as tabelas resolvem: dados presos a um
navegador (não sincronizam entre aparelhos), sem backup junto com o resto do
plano e sem deduplicação no servidor.

## SQL

```sql
-- Regras de categorização por usuário (passo 11 do PLANO-INICIAL.md).
create table if not exists public.categorization_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  pattern text not null,
  category text not null check (category in (
    'Aluguel', 'Internet', 'Faculdade', 'Manutenção', 'Gasolina',
    'Fatura C6', 'Academia', 'Alimentação', 'DAS', 'Água/Luz',
    'Saúde', 'Lazer', 'Outros'
  )),
  hits integer not null default 0 check (hits >= 0),
  correct integer not null default 0 check (correct >= 0),
  wrong integer not null default 0 check (wrong >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, pattern)
);

-- Lançamentos recorrentes (passo 10 do PLANO-INICIAL.md).
create table if not exists public.recurring_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  description text not null check (char_length(description) between 1 and 120),
  amount numeric(12, 2) not null check (amount > 0),
  category text check (category is null or category in (
    'Aluguel', 'Internet', 'Faculdade', 'Manutenção', 'Gasolina',
    'Fatura C6', 'Academia', 'Alimentação', 'DAS', 'Água/Luz',
    'Saúde', 'Lazer', 'Outros'
  )),
  type text not null check (type in ('despesa', 'recebimento', 'bonus', 'aporte', 'retirada')),
  day_of_month integer not null check (day_of_month between 1 and 31),
  active boolean not null default true,
  last_generated_month text check (last_generated_month is null or last_generated_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (type = 'despesa' or category is null)
);

-- Transações importadas de extrato/fatura (passo 9 do PLANO-INICIAL.md).
-- `external_id` garante idempotência: o mesmo lançamento importado duas
-- vezes (reenvio do arquivo, webhook duplicado) vira uma só linha.
create table if not exists public.imported_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  external_id text not null,
  source text not null check (source in ('csv', 'ofx', 'bank')),
  statement_date date not null,
  description text not null,
  amount numeric(12, 2) not null check (amount <> 0),
  type text not null check (type in ('despesa', 'recebimento')),
  category text check (category is null or category in (
    'Aluguel', 'Internet', 'Faculdade', 'Manutenção', 'Gasolina',
    'Fatura C6', 'Academia', 'Alimentação', 'DAS', 'Água/Luz',
    'Saúde', 'Lazer', 'Outros'
  )),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'ignored')),
  transaction_id uuid references public.transactions (id) on delete set null,
  raw jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, external_id)
);

-- Lotes de importação (um registro por arquivo importado, para auditoria).
create table if not exists public.statement_imports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  filename text not null,
  source text not null check (source in ('csv', 'ofx', 'bank')),
  inserted integer not null default 0 check (inserted >= 0),
  duplicates integer not null default 0 check (duplicates >= 0),
  imported_at timestamptz not null default now()
);
```

## RLS (owner-only, igual às demais tabelas do plano)

```sql
alter table public.categorization_rules enable row level security;
alter table public.recurring_rules enable row level security;
alter table public.imported_transactions enable row level security;
alter table public.statement_imports enable row level security;

create policy "owner-only" on public.categorization_rules
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "owner-only" on public.recurring_rules
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "owner-only" on public.imported_transactions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "owner-only" on public.statement_imports
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
```

## O que muda no código quando as tabelas existirem

1. **`categorization.ts`**: `loadCategorizationRules`/`saveCategorizationRules`
   passam a fazer `select`/`upsert` em `categorization_rules` (com a mesma
   chave `user_id`). O campo `pattern` continua sendo substring minúscula.
2. **`recurring.ts`**: `loadRecurringRules`/`saveRecurringRules` passam a
   ler/gravar `recurring_rules`. `last_generated_month` continua sendo o
   controle anti-duplicação da geração mensal.
3. **`statement.ts` / provider `importStatement`**: a deduplicação por
   tupla (data+tipo+valor+categoria+descrição) continua valendo, mas cada
   linha importada também ganha um registro em `imported_transactions` com
   `external_id` (ex.: hash da tupla + origem) — o `unique (user_id,
external_id)` passa a ser a garantia no servidor, e o `status`
   `'pending'` permite o fluxo futuro de "pendente de revisão" antes de
   virar `transactions`.
4. **Migração dos dados locais**: antes de desligar o `localStorage`, ler as
   chaves `grana:categorization:<user.id>` e `grana:recurring:<user.id>` e
   fazer `upsert` nas tabelas novas (uma vez por usuário, no login).
5. **Tipos**: incluir as 4 tabelas em `src/integrations/supabase/types.ts`
   (hoje desatualizado) e remover os `as any` nesses pontos, como pede o
   passo 6 do plano.
