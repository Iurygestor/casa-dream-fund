-- Corrigir o cadastro de cartão do Grana que falha com
-- "Não foi possível salvar o cartão. Tente novamente."
--
-- Contexto (2026-12-05): depois do merge do PR #8 o app voltou a carregar e,
-- logado, a despesa de teste salvou (transactions tem INSERT funcionando),
-- mas o cadastro de cartão falha sempre. O app faz
--   insert into public.credit_cards
--     (name, institution, last_four_digits, credit_limit, closing_day,
--      due_day, user_id)
-- com user_id = id do usuário logado (src/routes/faturas.tsx, ~linha 110).
-- O SELECT em credit_cards funciona ("0 cadastrados"), então a tabela existe;
-- o sintoma aponta para falta de política RLS de INSERT owner-only — as
-- tabelas credit_cards / monthly_budgets / credit_card_invoices não estão
-- nas migrations do repo e o RLS delas nunca foi confirmado
-- (docs/rls-checklist.md).
--
-- COMO RODAR: colar no SQL Editor do Lovable/Supabase e executar.
-- Não usa crédito de IA do Lovable. Não edita migrations nem drizzle/
-- (regra do AGENTS.md: banco muda pelo Lovable).
--
-- PASSO 1 — diagnóstico (rode primeiro e leia o resultado).
-- Se credit_cards já tiver uma política INSERT (cmd = 'INSERT') com
-- with_check = (select auth.uid()) = user_id, o problema NÃO é RLS e o
-- passo 2 abaixo não vai resolver — nesse caso, veja o erro exato do
-- Supabase no console do navegador ao salvar o cartão.
-- Atualização (2026-12-05): excluir a fatura órfã de R$ 97,00 falhou com
-- foreign key 23503 — a fatura tem parcelas vinculadas em
-- credit_card_installments (constraint installment_invoice_fk). O app agora
-- apaga as parcelas antes da fatura (p.removeInvoice), mas se o DELETE nas
-- parcelas for barrado por RLS, a política abaixo cobre essa tabela também.
select schemaname, tablename, policyname, permissive, roles, cmd,
       qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('credit_cards', 'monthly_budgets',
                    'credit_card_invoices', 'credit_card_installments',
                    'transactions')
order by tablename, cmd;

select c.relname as tabela, c.relrowsecurity as rls_habilitado
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('credit_cards', 'monthly_budgets',
                    'credit_card_invoices', 'credit_card_installments');

-- PASSO 2 — conserto (só cria o que falta; rodar de novo não duplica nada).
-- Uma política FOR ALL owner-only por tabela, no mesmo padrão das que já
-- existem no repo (own_settings / own_transactions em drizzle/migrations).
-- Não cria política permissiva nem para anon/public.
alter table public.credit_cards enable row level security;
alter table public.monthly_budgets enable row level security;
alter table public.credit_card_invoices enable row level security;
alter table public.credit_card_installments enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'credit_cards'
      and policyname = 'own_credit_cards'
  ) then
    create policy own_credit_cards
      on public.credit_cards
      for all to authenticated
      using ((select auth.uid()) = user_id)
      with check ((select auth.uid()) = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'monthly_budgets'
      and policyname = 'own_monthly_budgets'
  ) then
    create policy own_monthly_budgets
      on public.monthly_budgets
      for all to authenticated
      using ((select auth.uid()) = user_id)
      with check ((select auth.uid()) = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'credit_card_invoices'
      and policyname = 'own_credit_card_invoices'
  ) then
    create policy own_credit_card_invoices
      on public.credit_card_invoices
      for all to authenticated
      using ((select auth.uid()) = user_id)
      with check ((select auth.uid()) = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'credit_card_installments'
      and policyname = 'own_credit_card_installments'
  ) then
    create policy own_credit_card_installments
      on public.credit_card_installments
      for all to authenticated
      using ((select auth.uid()) = user_id)
      with check ((select auth.uid()) = user_id);
  end if;
end $$;

-- PASSO 3 — confirmar: rode o SELECT do passo 1 de novo. Cada tabela deve
-- mostrar a política own_* com cmd = 'ALL' e rls_habilitado = true.
-- Depois teste no iPhone, logado: /faturas > Novo cartão > salvar.
-- Se ainda falhar, o erro exato do console do navegador (não o toast)
-- é o próximo dado que falta.
