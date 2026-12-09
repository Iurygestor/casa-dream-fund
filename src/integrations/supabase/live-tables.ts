// Tabelas que existem no banco ao vivo (criadas via Lovable / painel do Supabase)
// mas que ainda NÃO estão em `src/integrations/supabase/types.ts` nem nas
// migrations versionadas em `drizzle/migrations/`.
//
// DECISÃO (registrada): `types.ts` NÃO foi editado à mão. Ele é o arquivo
// gerado pelo Supabase (`supabase gen types`); edições manuais seriam
// sobrescritas — e perdidas silenciosamente — na próxima regeneração.
// Quando o esquema for sincronizado via Lovable (ver `docs/schema-lovable.md`),
// regenere `types.ts` com as tabelas abaixo e APAGUE este arquivo.
//
// O que é VERIFICADO no código vs. INFERIDO:
// - Verificado: todo campo lido ou escrito por `provider.tsx`, `faturas.tsx`,
//   `index.tsx` ou `lancar.tsx` (selects, inserts, upserts e filtros).
// - Inferido (marcar com "inferido"): `created_at` / `updated_at` e as
//   constraints que o código pressupõe sem declarar (ex.: UNIQUE de
//   `monthly_budgets`, FK de `credit_card_invoices.card_id`). Esses pontos
//   precisam ser conferidos no banco ao vivo — ver `docs/schema-lovable.md`.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./types";

export type MonthlyBudgetRow = {
  user_id: string;
  month: string;
  planned_income: number;
  planned_expenses: Record<string, number>;
  planned_income_sources: Record<string, number>;
  /** Inferido: o código grava `updated_at` em todo upsert. */
  created_at: string | null;
  /** Inferido: o código grava `updated_at` em todo upsert. */
  updated_at: string | null;
};
export type MonthlyBudgetInsert = Omit<MonthlyBudgetRow, "created_at" | "updated_at"> & {
  created_at?: string | null;
  updated_at?: string | null;
};
export type MonthlyBudgetUpdate = Partial<MonthlyBudgetInsert>;

export type CreditCardRow = {
  id: string;
  user_id: string;
  name: string;
  institution: string;
  last_four_digits: string | null;
  credit_limit: number;
  closing_day: number;
  due_day: number;
  /** O código filtra `is_active = true` e desativa com `is_active = false`. */
  is_active: boolean;
  /** Inferido: o código ordena os cartões por `created_at`. */
  created_at: string | null;
};
export type CreditCardInsert = Omit<CreditCardRow, "id" | "is_active" | "created_at"> & {
  id?: string;
  /** Tem default `true` no banco; omitir equivale a cartão ativo. */
  is_active?: boolean;
  created_at?: string | null;
};
export type CreditCardUpdate = Partial<Omit<CreditCardInsert, "id" | "user_id">>;

export type CreditCardInvoiceStatus = "open" | "closed" | "paid";
export type CreditCardInvoiceRow = {
  id: string;
  user_id: string;
  card_id: string;
  /** Data (primeiro dia do mês de referência); o código grava `${mês}-01`. */
  reference_month: string;
  closing_date: string;
  due_date: string;
  total_amount: number;
  paid_amount: number;
  status: CreditCardInvoiceStatus;
  /** Inferido; não usado pelo código. Conferir no banco ao vivo. */
  created_at: string | null;
};
export type CreditCardInvoiceInsert = Omit<CreditCardInvoiceRow, "id" | "created_at"> & {
  id?: string;
  created_at?: string | null;
};
export type CreditCardInvoiceUpdate = Partial<Omit<CreditCardInvoiceInsert, "id" | "user_id">>;

/**
 * Parcelas de uma fatura (`credit_card_installments`, criada pela RPC
 * `generate_credit_card_installments`). Só as colunas que o código toca
 * estão tipadas aqui: `provider.tsx` apaga as parcelas de uma fatura
 * filtrando por `invoice_id`. Demais colunas não foram verificadas no
 * código — não inventar (ver o cabeçalho deste arquivo).
 */
export type CreditCardInstallmentRow = {
  id: string;
  invoice_id: string;
};
export type CreditCardInstallmentInsert = {
  id?: string;
  invoice_id: string;
};
export type CreditCardInstallmentUpdate = Partial<CreditCardInstallmentInsert>;

/**
 * Campos de pagamento que o código escreve em `transactions` (em
 * `provider.tsx`, função `add()`), mas que não existem no `types.ts` gerado.
 * São `null` quando a transação não foi paga com cartão.
 */
export type TransactionPaymentFields = {
  payment_method: string | null;
  credit_card_id: string | null;
  installments_total: number | null;
};

/**
 * Colunas próprias de `transactions` (migration em
 * `docs/migration-transaction-status.md`). Os `| undefined` explícitos são
 * intencionais: o projeto usa `exactOptionalPropertyTypes`, e os objetos
 * validados por `transactionSchema` trazem esses campos como
 * `... | null | undefined` — sem o `| undefined` no tipo de insert o
 * `tsc` rejeitaria a inserção.
 */
export type TransactionStatusFields = {
  status: "receivable" | "received" | null;
  kind: "bill_settlement" | null;
  source: string | null;
};

type TransactionExtraInsert = {
  payment_method?: string | null | undefined;
  credit_card_id?: string | null | undefined;
  installments_total?: number | null | undefined;
  status?: "receivable" | "received" | null | undefined;
  kind?: "bill_settlement" | null | undefined;
  source?: string | null | undefined;
};

type LiveTables = Database["public"]["Tables"] & {
  monthly_budgets: {
    Row: MonthlyBudgetRow;
    Insert: MonthlyBudgetInsert;
    Update: MonthlyBudgetUpdate;
    Relationships: [];
  };
  credit_cards: {
    Row: CreditCardRow;
    Insert: CreditCardInsert;
    Update: CreditCardUpdate;
    Relationships: [];
  };
  credit_card_invoices: {
    Row: CreditCardInvoiceRow;
    Insert: CreditCardInvoiceInsert;
    Update: CreditCardInvoiceUpdate;
    Relationships: [];
  };
  credit_card_installments: {
    Row: CreditCardInstallmentRow;
    Insert: CreditCardInstallmentInsert;
    Update: CreditCardInstallmentUpdate;
    Relationships: [];
  };
  transactions: {
    Row: Database["public"]["Tables"]["transactions"]["Row"] &
      TransactionPaymentFields &
      TransactionStatusFields;
    Insert: Database["public"]["Tables"]["transactions"]["Insert"] & TransactionExtraInsert;
    Update: Database["public"]["Tables"]["transactions"]["Update"] & TransactionExtraInsert;
    Relationships: [];
  };
};

/** `Database` + as tabelas que só existem no banco ao vivo. */
export type LiveDatabase = Omit<Database, "public"> & {
  public: Omit<Database["public"], "Tables" | "Functions"> & {
    Tables: LiveTables;
    Functions: Database["public"]["Functions"] & {
      generate_credit_card_installments: {
        Args: { p_transaction_id: string };
        Returns: undefined;
      };
    };
  };
};

/**
 * Único ponto de escape tipado para as tabelas que o cliente gerado ainda não
 * conhece. O cast `as unknown as` fica concentrado AQUI, em vez de `as any`
 * espalhado por `provider.tsx` e `faturas.tsx`. Não muda nada em runtime:
 * devolve o mesmo cliente Supabase, só com o tipo ampliado.
 */
export function liveClient(client: SupabaseClient<Database>): SupabaseClient<LiveDatabase> {
  return client as unknown as SupabaseClient<LiveDatabase>;
}
