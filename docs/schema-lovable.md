# Sincronizar o esquema com o banco ao vivo (via Lovable)

> **Como aplicar:** colar os blocos SQL abaixo no **Supabase SQL Editor**
> (ou pedir ao Lovable para aplicá-los). **Não** aplicar via migration local:
> a regra do `AGENTS.md` é que o esquema muda pelo Lovable, não à mão em
> `supabase/migrations/` nem em `drizzle/`.
>
> **Status: NÃO APLICADO — nada aqui foi executado no banco ao vivo.**
> Este documento reconstrói o esquema a partir do uso no código. Nada foi
> verificado no banco ao vivo.
>
> Depois de aplicar, regenere os tipos com `supabase gen types` (ou peça ao
> Lovable), confira se `src/integrations/supabase/types.ts` passa a conter as
> três tabelas e a RPC, e **apague
> `src/integrations/supabase/live-tables.ts`**, que existe só como ponte
> enquanto os tipos gerados não conhecem essas tabelas.

## O que é inferido do código e o que precisa ser conferido

| Item                                                                                                    | Origem                                                                                     |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Colunas lidas/escritas por `provider.tsx`, `faturas.tsx`, `index.tsx`, `lancar.tsx`                     | **Verificado no código**                                                                   |
| `created_at` / `updated_at`, tipos exatos (`date` vs `text`), `UNIQUE`, FKs e comportamento `ON DELETE` | **Inferido — conferir no banco ao vivo** com as queries de verificação no final            |
| Implementação de `generate_credit_card_installments`                                                    | **Desconhecida — NÃO inventada aqui** (ver §4)                                             |
| Colunas de pagamento em `transactions` (`payment_method`, `credit_card_id`, `installments_total`)       | **Verificado no código** (o `provider.add()` as escreve); os `CHECK`s abaixo são inferidos |

## 1. `monthly_budgets`

O código usa: `select` de `month, planned_income, planned_expenses,
planned_income_sources`; `upsert(..., { onConflict: "user_id,month" })`;
e grava `updated_at` em todo upsert. `planned_income_sources` já existe no
banco ao vivo (ver `docs/sql/add-planned-income-sources.sql`).

```sql
create table if not exists public.monthly_budgets (
  user_id uuid not null,
  month text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  planned_income numeric not null default 0 check (planned_income >= 0),
  planned_expenses jsonb not null default '{}'::jsonb check (jsonb_typeof(planned_expenses) = 'object'),
  planned_income_sources jsonb not null default '{}'::jsonb check (jsonb_typeof(planned_income_sources) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, month)
);

grant select, insert, update, delete on public.monthly_budgets to authenticated;
grant all on public.monthly_budgets to service_role;
alter table public.monthly_budgets enable row level security;
-- `drop ... if exists` para o script ser idempotente: se a política já
-- existir no banco ao vivo, ela é recriada igual; se não existir, é criada.
drop policy if exists own_monthly_budgets on public.monthly_budgets;
create policy own_monthly_budgets on public.monthly_budgets
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
```

## 2. `credit_cards`

O código usa: `select` de `id, name, institution, last_four_digits,
credit_limit, closing_day, due_day`; filtro `is_active = true`; desativação
com `update({ is_active: false })`; ordenação por `created_at`; validação no
formulário: nome/instituição até 80 caracteres, últimos 4 dígitos (ou nulo),
limite > 0, dias de fechamento/vencimento entre 1 e 31.

```sql
create table if not exists public.credit_cards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  name text not null check (char_length(name) <= 80),
  institution text not null check (char_length(institution) <= 80),
  last_four_digits text check (last_four_digits is null or last_four_digits ~ '^\d{4}$'),
  credit_limit numeric not null check (credit_limit > 0),
  closing_day integer not null check (closing_day between 1 and 31),
  due_day integer not null check (due_day between 1 and 31),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists credit_cards_owner on public.credit_cards (user_id);

grant select, insert, update, delete on public.credit_cards to authenticated;
grant all on public.credit_cards to service_role;
alter table public.credit_cards enable row level security;
drop policy if exists own_credit_cards on public.credit_cards;
create policy own_credit_cards on public.credit_cards
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
```

## 3. `credit_card_invoices`

O código usa: `select` de `id, card_id, reference_month, closing_date,
due_date, total_amount, paid_amount, status`; `update` de `reference_month`
(gravado como `${mês}-01`), `closing_date`, `due_date`, `total_amount`,
`paid_amount` e `status`; `status` com os valores `open` / `closed` / `paid`;
ordenação por `due_date`; filtro por `reference_month` começando com o mês
(`YYYY-MM`). A tela de faturas avisa que a exclusão "poderá ser impedida"
quando há compras vinculadas — ou seja, **alguma FK/restrição existe**,
mas o código não diz qual: **conferir no banco ao vivo** antes de decidir
o `ON DELETE` (o SQL abaixo usa o padrão `NO ACTION`, sem apagar em cascata).

```sql
create table if not exists public.credit_card_invoices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  card_id uuid not null references public.credit_cards (id),
  reference_month date not null,
  closing_date date not null,
  due_date date not null,
  total_amount numeric not null check (total_amount >= 0),
  paid_amount numeric not null default 0 check (paid_amount >= 0),
  status text not null default 'open' check (status in ('open', 'closed', 'paid')),
  created_at timestamptz not null default now()
);
create index if not exists credit_card_invoices_owner_due on public.credit_card_invoices (user_id, due_date);

grant select, insert, update, delete on public.credit_card_invoices to authenticated;
grant all on public.credit_card_invoices to service_role;
alter table public.credit_card_invoices enable row level security;
drop policy if exists own_credit_card_invoices on public.credit_card_invoices;
create policy own_credit_card_invoices on public.credit_card_invoices
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
```

> **A conferir no banco ao vivo:** existe `UNIQUE (card_id, reference_month)`
> (ou similar)? A RPC de parcelas provavelmente faz upsert por cartão+mês,
> e isso exigiria a constraint. Rode a query de verificação do §5 antes de
> decidir — se a constraint existir no banco e faltar aqui, recriá-la depois
> pode falhar por duplicatas.

## 4. Colunas de pagamento em `transactions` (já existem no banco ao vivo)

O `provider.add()` insere `payment_method: "credit_card"`,
`credit_card_id` e `installments_total` (1–48) quando a compra é no cartão.
O SQL abaixo é só para **reconstrução** (é inofensivo rodar no banco atual
por causa do `if not exists`); os `CHECK`s são inferidos do código.

```sql
alter table public.transactions
  add column if not exists payment_method text check (payment_method is null or payment_method = 'credit_card'),
  add column if not exists credit_card_id uuid,
  add column if not exists installments_total integer check (installments_total is null or installments_total between 1 and 48);
```

> **A conferir:** `credit_card_id` tem FK para `credit_cards(id)`? O código
> não diz. Não adicione a FK sem conferir — se houver compras órfãs no banco
> atual, a criação da FK falha.

## 5. RPC `generate_credit_card_installments` — NÃO inventar a implementação

A implementação atual dessa função **não está no repositório** e não pode ser
recriada a partir do código: o app só a chama (`provider.add()`, com
`{ p_transaction_id }`) e apaga a transação se ela falhar. **Não escreva a
migration dela antes de extrair a definição real do banco ao vivo.**

Extrair a definição atual (rodar no Supabase SQL Editor):

```sql
select pg_get_functiondef(oid)
from pg_proc
where proname = 'generate_credit_card_installments';
```

E conferir assinatura, dono e segurança:

```sql
select
  p.proname as funcao,
  pg_get_function_identity_arguments(p.oid) as argumentos,
  p.prosecdef as security_definer,
  pg_get_userbyid(p.proowner) as dono
from pg_proc p
where p.proname = 'generate_credit_card_installments';
```

Só depois dessa extração dá para escrever a migration correspondente — e ela
precisa reproduzir exatamente o comportamento atual (em quais meses caem as
parcelas, o que acontece ao excluir a compra, como o `status` da fatura muda),
porque a tela de faturas depende disso sem que o código mostre como.

## 6. Queries de verificação (rodar no banco ao vivo e comparar com este documento)

```sql
-- Colunas reais das três tabelas (+ colunas de pagamento em transactions)
select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name in ('monthly_budgets', 'credit_cards', 'credit_card_invoices', 'transactions')
order by table_name, ordinal_position;

-- Constraints (PK, UNIQUE, CHECK, FK) — comparar com os CHECKs deste documento
select conrelid::regclass as tabela, conname as constraint, pg_get_constraintdef(oid) as definicao
from pg_constraint
where connamespace = 'public'::regnamespace
  and conrelid::regclass::text in ('monthly_budgets', 'credit_cards', 'credit_card_invoices', 'transactions');

-- Políticas RLS — têm que existir owner-only nas três tabelas
select schemaname, tablename, policyname, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('monthly_budgets', 'credit_cards', 'credit_card_invoices', 'transactions');
```

Se alguma divergência aparecer (coluna com outro tipo, constraint a mais ou a
menos, RLS ausente), **corrija este documento primeiro** e só depois regenere
os tipos — o documento é a fonte da verdade até a sincronização.
