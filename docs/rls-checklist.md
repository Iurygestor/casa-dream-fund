# Checklist de RLS — Casa Dream Fund

Data da verificação por código: 2026-12-05.
Este documento registra o que foi **verificado no código** e o que **só pode ser
confirmado no painel do Supabase / no Lovable**. Nada da seção "a confirmar"
foi verificado — não assuma que está certo até checar.

## O que o código confirma

Verificado por leitura estática do repositório (branch `main`):

- `drizzle/migrations/0000_create_house_plan.sql`:
  - `plan_settings`: `ENABLE ROW LEVEL SECURITY` + política `own_settings`
    (`FOR ALL TO authenticated USING ((select auth.uid()) = user_id)
WITH CHECK ((select auth.uid()) = user_id)`).
  - `transactions`: `ENABLE ROW LEVEL SECURITY` + política `own_transactions`
    (mesma regra owner-only).
  - Função `restore_house_plan(jsonb)`: `SECURITY INVOKER` (respeita RLS),
    `REVOKE EXECUTE ... FROM PUBLIC, anon`, `GRANT EXECUTE ... TO authenticated`.
- `drizzle/migrations/0001_create_user_profiles.sql`:
  - `profiles`: `ENABLE ROW LEVEL SECURITY` + `own_profile_read` (SELECT) e
    `own_profile_update` (UPDATE), ambas owner-only por `auth.uid() = id`.
  - Trigger `create_house_profile()` é `SECURITY DEFINER` (cria o perfil no
    signup; esperado — ele só insere o próprio `new.id`).
- `src/integrations/supabase/client.server.ts` existe e usa
  `SUPABASE_SERVICE_ROLE_KEY` (bypassa RLS), mas **nenhuma rota, função ou
  módulo o importa**: `grep -rln "client.server" src` só retorna o próprio
  arquivo, e `supabaseAdmin` não tem nenhum uso fora dele. Não há
  `*.server.ts` nem `*.functions.ts` além desse arquivo.
- `.env` não está mais rastreado pelo Git (`git ls-files | grep .env` vazio).

## O que o código NÃO consegue confirmar (bloqueado)

As tabelas abaixo são usadas pelo app (`src/components/plan/provider.tsx`,
`src/routes/faturas.tsx`, `src/routes/lancar.tsx`), mas **não existem nas
migrations do repo** nem em `src/integrations/supabase/types.ts` (que só tipa
`plan_settings`, `transactions` e `profiles`). O único vestígio em SQL no repo
é `docs/sql/add-planned-income-sources.sql`, que faz `ALTER TABLE
public.monthly_budgets` — ou seja, a tabela existe no banco ao vivo, mas foi
criada fora do versionamento (painel do Supabase / Lovable).

- `monthly_budgets`
- `credit_cards`
- `credit_card_invoices`
- Função `generate_credit_card_installments` (chamada em
  `src/components/plan/provider.tsx`, linha ~245)
- Colunas `payment_method`, `credit_card_id`, `installments_total` em
  `transactions` (também fora das migrations)

Consequência: **não dá para afirmar pelo código que essas 3 tabelas têm RLS
owner-only**. Se alguma estiver sem RLS (ou com política permissiva), qualquer
usuário autenticado poderia ler/editar dados financeiros de outro usuário.
Isso precisa ser confirmado no painel antes de qualquer revenda do app.

## Checklist — painel do Supabase

Projeto: ver `supabase/config.toml` (`project_id` registrado lá).
Caminho no painel: **Authentication > Policies** (e **Table Editor** para
confirmar a existência/colunas de cada tabela). Faça tabela por tabela:

### Para cada tabela: `monthly_budgets`, `credit_cards`, `credit_card_invoices`

- [ ] A tabela existe no banco ao vivo (Table Editor) e tem a coluna de dono
      (`user_id`, ou equivalente) — anote o nome exato da coluna.
- [ ] **RLS está habilitado** na tabela (coluna "RLS enabled" / cadeado).
- [ ] Existe política para **SELECT** restrita ao dono:
      `USING ((select auth.uid()) = user_id)` para o papel `authenticated`.
- [ ] Existe política para **INSERT** com
      `WITH CHECK ((select auth.uid()) = user_id)`.
- [ ] Existe política para **UPDATE** com `USING` + `WITH CHECK` de dono.
- [ ] Existe política para **DELETE** com `USING` de dono.
- [ ] **Não existe** política permissiva (`USING (true)`, `WITH CHECK (true)`)
      nem política para o papel `anon` ou `public` nessas tabelas.
- [ ] Não existe política `FOR ALL` sem filtro de dono.
- [ ] As operações do app continuam funcionando após a checagem (ler
      orçamentos, cartões e faturas com o usuário logado).

### Para as tabelas já versionadas (conferência de sanidade no banco ao vivo)

- [ ] `plan_settings`: RLS habilitado, política `own_settings` presente.
- [ ] `transactions`: RLS habilitado, política `own_transactions` presente.
- [ ] `profiles`: RLS habilitado, políticas `own_profile_read` e
      `own_profile_update` presentes.

### Funções

- [ ] `restore_house_plan`: é `SECURITY INVOKER` (não `SECURITY DEFINER`) e
      `EXECUTE` está revogado para `PUBLIC`/`anon`.
- [ ] `generate_credit_card_installments`: anote o `security_type`
      (`SECURITY INVOKER` ou `SECURITY DEFINER`), quem tem `EXECUTE`, e se a
      função filtra/valida `user_id` internamente (ela insere faturas —
      precisa garantir que só cria faturas do próprio usuário).

## Checklist — Lovable

- [ ] No editor do Lovable, confirmar se `monthly_budgets`, `credit_cards` e
      `credit_card_invoices` foram criadas por ele e se há registro das
      políticas aplicadas.
- [ ] Pedir ao Lovable para gerar as migrations dessas 3 tabelas + da função
      `generate_credit_card_installments` e sincronizar
      `src/integrations/supabase/types.ts` (hoje desatualizado — o código usa
      `as any` nesses pontos).
- [ ] Confirmar que `SUPABASE_SERVICE_ROLE_KEY` não está exposta em nenhum
      lugar acessível pelo navegador (ela só pode viver em Secrets/ambiente
      de servidor).

## Teste prático recomendado (depois da checagem no painel)

- [ ] Criar um segundo usuário de teste, logar com ele e tentar ler
      `monthly_budgets` / `credit_cards` / `credit_card_invoices` do primeiro
      usuário (via app ou SQL Editor com o JWT dele): o resultado deve ser
      vazio/negado.
- [ ] Repetir o teste para `plan_settings` e `transactions` como controle.
