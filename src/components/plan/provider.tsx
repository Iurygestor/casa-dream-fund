import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { liveClient } from "@/integrations/supabase/live-tables";
import {
  defaults,
  settingsSchema,
  transactionSchema,
  bonusEntries,
  backupSchema,
  paymentInsertFields,
  splitExpenseAmong,
  sharedReceivableDate,
  sharedReceivableDescription,
  buildSharedReceivableInstallments,
  findLinkedReceivables,
  buildReceivableInstallments,
  findFutureReceivableInstallments,
  normalizeTransaction,
  receivableInstallmentDescription,
  addMonthsClamped,
  money,
  type Settings,
  type Transaction,
  type TransactionPayment,
} from "@/lib/finance";
import { toast } from "sonner";
import type { CsvImportData } from "@/lib/csv";
import { statementDedupeKey } from "@/lib/statement";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { LockKeyhole, Mail, ArrowRight } from "lucide-react";
import { validateTransactionUpdate } from "@/lib/budget";
import { logAnalyticsEvent } from "@/lib/analytics";
import { describeError } from "@/lib/errors";

export type MonthlyBudget = {
  month: string;
  planned_income: number;
  planned_expenses: Record<string, number>;
  planned_income_sources: Record<string, number>;
};
export type CreditCard = {
  id: string;
  name: string;
  institution: string;
  last_four_digits: string | null;
  credit_limit: number;
  closing_day: number;
  due_day: number;
};
export type CreditCardInvoice = {
  id: string;
  card_id: string;
  reference_month: string;
  closing_date: string;
  due_date: string;
  total_amount: number;
  paid_amount: number;
  status: "open" | "closed" | "paid";
};
type PlanContext = {
  user: User | null;
  budgets: MonthlyBudget[];
  creditCards: CreditCard[];
  creditCardInvoices: CreditCardInvoice[];
  authLoading: boolean;
  settings: Settings;
  transactions: Transaction[];
  displayName: string;
  loading: boolean;
  error: boolean;
  authOpen: boolean;
  setAuthOpen: (open: boolean) => void;
  refetch: () => void;
  add: (
    t: Omit<Transaction, "id">,
    bonus: boolean,
    payment?: TransactionPayment,
  ) => Promise<boolean>;
  /** Divide igualmente entre o usuário e todas as pessoas informadas. */
  addSharedExpense: (
    expense: Omit<Transaction, "id">,
    payment: TransactionPayment | undefined,
    shareWith: string[],
  ) => Promise<boolean>;
  /** A receber parcelado: uma parcela pendente por mês (1 = comum). */
  addReceivableInstallments: (
    entry: { date: string; amount: number; source: string; description: string },
    count: number,
    amountMode?: "total" | "installment",
  ) => Promise<boolean>;
  /** Exclui só esta parcela ou ela e as futuras pendentes do mesmo a receber. */
  removeReceivableInstallments: (id: string, scope: "one" | "future") => Promise<void>;
  /** Edita uma parcela; com applyFuture, valor/fonte/descrição valem também para as futuras pendentes. */
  updateReceivable: (
    id: string,
    values: { date: string; amount: number; source: string; description: string },
    applyFuture: boolean,
  ) => Promise<void>;
  remove: (id: string, options?: { silent?: boolean }) => Promise<void>;
  removeInvoice: (id: string, options?: { silent?: boolean }) => Promise<void>;
  updateTransaction: (id: string, values: Pick<Transaction, "date" | "amount" | "description" | "type" | "category">) => Promise<void>;
  removeBudgetCategory: (month: string, category: string) => Promise<void>;
  saveBudget: (
    month: string,
    values: {
      planned_income: number;
      planned_expenses: Record<string, number>;
      planned_income_sources: Record<string, number>;
    },
  ) => Promise<void>;
  clear: () => Promise<void>;
  saveSettings: (s: Settings, name: string) => Promise<boolean>;
  restore: (value: unknown) => Promise<void>;
  importCsv: (data: CsvImportData) => Promise<{ inserted: number; duplicates: number }>;
  importStatement: (rows: Omit<Transaction, "id">[]) => Promise<{ inserted: number; duplicates: number }>;
  signOut: () => Promise<void>;
};
const Context = createContext<PlanContext | null>(null);
function creditCardIsValid(
  payment: { method: "credit_card"; cardId: string; installments: number },
  cards: CreditCard[],
) {
  return (
    cards.some((card) => card.id === payment.cardId) &&
    Number.isInteger(payment.installments) &&
    payment.installments >= 1 &&
    payment.installments <= 48
  );
}
export function usePlan() {
  const context = useContext(Context);
  if (!context) throw new Error("Plano indisponível");
  return context;
}
export function PlanProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null),
    [authLoading, setAuthLoading] = useState(true),
    [authOpen, setAuthOpen] = useState(false);
  const client = useQueryClient(),
    router = useRouter(),
    navigate = useNavigate();
  useEffect(() => {
    let active = true;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!["SIGNED_IN", "SIGNED_OUT", "USER_UPDATED"].includes(event)) return;
      setUser(session?.user ?? null);
      if (event === "SIGNED_IN") setAuthOpen(false);
      if (event === "SIGNED_OUT") client.clear();
      else void client.invalidateQueries();
      void router.invalidate();
    });
    void supabase.auth
      .getUser()
      .then(({ data }) => {
        if (active) {
          setUser(data.user);
          setAuthLoading(false);
        }
      })
      .catch(() => {
        if (active) setAuthLoading(false);
      });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [client, router]);
  const query = useQuery({
    queryKey: ["house-plan", user?.id],
    enabled: !!user,
    queryFn: async () => {
      if (!user)
        return { settings: defaults(), transactions: [] as Transaction[], budgets: [] as MonthlyBudget[], creditCards: [] as CreditCard[], creditCardInvoices: [] as CreditCardInvoice[], displayName: "" };
      const [settingsResult, profileResult, budgetsResult, cardsResult, invoicesResult] = await Promise.all([
        supabase.from("plan_settings").select("*").eq("user_id", user.id).maybeSingle(),
        supabase.from("profiles").select("display_name").eq("id", user.id).single(),
        liveClient(supabase)
          .from("monthly_budgets")
          .select("month,planned_income,planned_expenses,planned_income_sources")
          .eq("user_id", user.id)
          .order("month"),
        liveClient(supabase)
          .from("credit_cards")
          .select("id,name,institution,last_four_digits,credit_limit,closing_day,due_day")
          .eq("user_id", user.id)
          .eq("is_active", true)
          .order("created_at"),
        liveClient(supabase)
          .from("credit_card_invoices")
          .select("id,card_id,reference_month,closing_date,due_date,total_amount,paid_amount,status")
          .eq("user_id", user.id)
          .order("due_date", { ascending: true }),
      ]);
      if (settingsResult.error) throw settingsResult.error;
      if (profileResult.error) throw profileResult.error;
      if (budgetsResult.error) throw budgetsResult.error;
      if (cardsResult.error) throw cardsResult.error;
      if (invoicesResult.error) throw invoicesResult.error;
      const creditCardInvoices: CreditCardInvoice[] = (invoicesResult.data ?? []).map((invoice) => ({
        ...invoice,
        total_amount: Number(invoice.total_amount),
        paid_amount: Number(invoice.paid_amount),
      }));
      const creditCards: CreditCard[] = (cardsResult.data ?? []).map((card) => ({
        ...card,
        credit_limit: Number(card.credit_limit),
      }));
      const budgets: MonthlyBudget[] = (budgetsResult.data ?? []).map((row) => ({
        month: row.month,
        planned_income: Number(row.planned_income),
        planned_expenses: Object.fromEntries(
          Object.entries(row.planned_expenses ?? {}).map(([key, value]) => [key, Number(value)]),
        ),
        planned_income_sources: Object.fromEntries(
          Object.entries(row.planned_income_sources ?? {}).map(([key, value]) => [key, Number(value)]),
        ),
      }));
      const transactions: Transaction[] = [];
      for (let offset = 0; ; offset += 1000) {
        const result = await liveClient(supabase)
          .from("transactions")
          .select(
            "id,date,type,amount,category,description,payment_method,credit_card_id,installments_total",
          )
          .eq("user_id", user.id)
          .order("date", { ascending: false })
          .order("created_at", { ascending: false })
          .order("id")
          .range(offset, offset + 999);
        if (result.error) throw result.error;
        for (const row of result.data) {
          const parsed = transactionSchema.parse(row);
          transactions.push({ ...parsed, id: row.id });
        }
        if (result.data.length < 1000) break;
      }
      return {
        settings: settingsResult.data ? settingsSchema.parse(settingsResult.data) : defaults(),
        transactions,
        budgets,
        creditCards,
        creditCardInvoices,
        displayName: profileResult.data.display_name,
      };
    },
    staleTime: 15000,
    refetchOnWindowFocus: true,
  });
  const requireUser = () => {
    if (user) return user;
    setAuthOpen(true);
    toast.info("Entre na sua conta para salvar seu plano.");
    return null;
  };
  const invalidate = async () => {
    await client.invalidateQueries({ queryKey: ["house-plan"] });
  };
  /**
   * Insere um lançamento e, se for compra no cartão, gera as parcelas via
   * RPC — com rollback próprio (apaga o que inseriu) se a RPC falhar.
   * Devolve o id inserido (ou `null` quando o banco não o devolveu).
   */
  const insertTransactionRow = async (
    account: { id: string },
    entry: Omit<Transaction, "id">,
    payment: TransactionPayment | undefined,
  ): Promise<string | null> => {
    const parsed = transactionSchema.parse(entry);
    if (
      payment?.method === "credit_card" &&
      !creditCardIsValid(payment, query.data?.creditCards ?? [])
    ) {
      throw new Error("Cartão ou forma de pagamento inválida.");
    }
    const { id: _id, ...row } = parsed;
    const { data, error } = await liveClient(supabase)
      .from("transactions")
      .insert({ ...row, user_id: account.id, ...(payment ? paymentInsertFields(payment) : {}) })
      .select("id");
    if (error) throw error;
    const insertedId = data?.[0]?.id ?? null;
    if (payment?.method === "credit_card") {
      if (!insertedId) throw new Error("Não foi possível identificar o lançamento salvo.");
      const { error: installmentError } = await liveClient(supabase).rpc(
        "generate_credit_card_installments",
        { p_transaction_id: insertedId },
      );
      if (installmentError) throw installmentError;
    }
    return insertedId;
  };

  const rollbackTransactionRow = async (account: { id: string }, insertedId: string) => {
    await supabase.from("transactions").delete().eq("user_id", account.id).eq("id", insertedId);
  };

  const add = async (
    t: Omit<Transaction, "id">,
    bonus: boolean,
    payment?: TransactionPayment,
  ) => {
    const account = requireUser();
    if (!account) return false;
    let insertedId: string | null = null;
    try {
      const parsed = transactionSchema.parse(t);
      if (payment && parsed.type !== "despesa") {
        throw new Error("Forma de pagamento só vale para despesa.");
      }
      if (payment) {
        insertedId = await insertTransactionRow(account, parsed, payment);
      } else {
        const entries = bonusEntries(parsed, bonus).map(
          ({ id: _id, ...entry }) => ({ ...entry, user_id: account.id }),
        );
        const { error } = await liveClient(supabase).from("transactions").insert(entries);
        if (error) throw error;
      }
      await invalidate();
      toast.success(
        payment?.method === "credit_card"
          ? "Compra no cartão salva e parcelada na fatura"
          : "Lançamento salvo na nuvem",
      );
      logAnalyticsEvent(account.id, "first_transaction");
      return true;
    } catch (error) {
      if (insertedId) {
        await rollbackTransactionRow(account, insertedId);
      }
      console.error("Erro ao salvar lançamento:", error);
      toast.error(error instanceof Error ? error.message : "Não foi possível salvar. Tente novamente.");
      return false;
    }
  };

  /**
   * Divide igualmente entre o usuário e todas as pessoas informadas.
   * Cada parte de terceiros vira um a receber vinculado à despesa original.
   * Se qualquer inserção falhar, desfaz todos os registros já criados.
   */
  const addSharedExpense = async (
    expense: Omit<Transaction, "id">,
    payment: TransactionPayment | undefined,
    shareWith: string[],
  ) => {
    const account = requireUser();
    if (!account) return false;
    const people = [...new Set(shareWith.map((name) => name.trim()).filter(Boolean))];
    if (!people.length) {
      toast.error("Informe pelo menos uma pessoa para dividir a despesa.");
      return false;
    }
    if (expense.type !== "despesa") {
      toast.error("Só dá para dividir uma despesa.");
      return false;
    }
    let expenseId: string | null = null;
    const receivableIds: string[] = [];
    try {
      const shares = splitExpenseAmong(expense.amount, people.length + 1);
      const mine = shares[0] ?? 0;
      if (shares.some((share) => share <= 0)) throw new Error("Valor muito pequeno para dividir entre essa quantidade de pessoas.");
      expenseId = await insertTransactionRow(account, { ...expense, amount: mine }, payment);
      if (!expenseId) throw new Error("Não foi possível identificar o lançamento salvo.");
      const card = payment?.method === "credit_card" ? query.data?.creditCards.find((c) => c.id === payment.cardId) : undefined;
      const receivableCount = payment?.method === "credit_card" ? payment.installments : 1;
      const receivableDate = sharedReceivableDate(expense.date, payment, card);
      for (const [index, person] of people.entries()) {
        const entries = buildSharedReceivableInstallments({
          date: receivableDate, amount: shares[index + 1] ?? 0, source: person,
          description: expense.description, count: receivableCount,
          groupId: crypto.randomUUID(), expenseId,
        });
        for (const entry of entries) {
          const receivableId = await insertTransactionRow(account, entry, undefined);
          if (!receivableId) throw new Error("Não foi possível identificar um dos valores a receber.");
          receivableIds.push(receivableId);
        }
      }
      await invalidate();
      toast.success(`Despesa dividida entre ${people.length + 1} pessoas. Sua parte: ${money(mine)}.`);
      logAnalyticsEvent(account.id, "first_transaction");
      return true;
    } catch (error) {
      for (const receivableId of receivableIds) await rollbackTransactionRow(account, receivableId);
      if (expenseId) await rollbackTransactionRow(account, expenseId);
      console.error("Erro ao salvar despesa dividida:", error);
      toast.error(error instanceof Error ? error.message : "Não foi possível salvar. Tente novamente.");
      return false;
    }
  };
  /**
   * A receber parcelado (ex.: Mariane deve 3 × R$ 59,00): grava uma
   * parcela pendente por mês a partir da data escolhida, cada uma
   * marcável como recebida separadamente. Se uma falhar, desfaz as já
   * gravadas para não deixar o parcelamento pela metade.
   */
  const addReceivableInstallments = async (
    entry: { date: string; amount: number; source: string; description: string },
    count: number,
    amountMode: "total" | "installment" = "total",
  ) => {
    const account = requireUser();
    if (!account) return false;
    const insertedIds: string[] = [];
    try {
      const entries = buildReceivableInstallments({ ...entry, count, groupId: crypto.randomUUID(), amountMode });
      for (const installment of entries) {
        const id = await insertTransactionRow(account, installment, undefined);
        if (!id) throw new Error("Não foi possível identificar uma das parcelas.");
        insertedIds.push(id);
      }
      await invalidate();
      toast.success(
        count > 1
          ? `A receber lançado em ${count} parcelas de ${money(entry.amount)}`
          : "Conta a receber salva",
      );
      logAnalyticsEvent(account.id, "first_transaction");
      return true;
    } catch (error) {
      for (const id of insertedIds) await rollbackTransactionRow(account, id);
      console.error("Erro ao salvar a receber parcelado:", error);
      toast.error(error instanceof Error ? error.message : "Não foi possível salvar. Tente novamente.");
      return false;
    }
  };

  const removeReceivableInstallments = async (id: string, scope: "one" | "future") => {
    const account = requireUser();
    if (!account) return;
    try {
      const targets =
        scope === "future"
          ? findFutureReceivableInstallments(query.data?.transactions ?? [], id)
          : (query.data?.transactions ?? []).filter((t) => t.id === id);
      for (const target of targets) {
        const { error } = await supabase
          .from("transactions")
          .delete()
          .eq("user_id", account.id)
          .eq("id", target.id);
        if (error) throw error;
      }
      await invalidate();
      toast.success(
        targets.length > 1 ? `${targets.length} parcelas excluídas` : "Conta a receber excluída",
      );
    } catch (error) {
      toast.error(`Não foi possível excluir. ${describeError(error)}`);
      throw error;
    }
  };

  const updateReceivable = async (
    id: string,
    values: { date: string; amount: number; source: string; description: string },
    applyFuture: boolean,
  ) => {
    const account = requireUser();
    if (!account) return;
    try {
      const transactions = query.data?.transactions ?? [];
      const current = transactions.find((t) => t.id === id);
      if (!current) throw new Error("Conta a receber não encontrada.");
      const currentInstallment = normalizeTransaction(current).installment;
      const targets = applyFuture
        ? findFutureReceivableInstallments(transactions, id)
        : [current];
      for (const target of targets) {
        const installment = normalizeTransaction(target).installment;
        const monthOffset =
          installment && currentInstallment ? installment.index - currentInstallment.index : 0;
        const description = receivableInstallmentDescription({
          source: values.source,
          description: values.description,
          groupId: installment?.groupId ?? crypto.randomUUID(),
          index: installment?.index ?? 1,
          total: installment?.total ?? 1,
        });
        const parsed = transactionSchema.parse({
          date: addMonthsClamped(values.date, monthOffset),
          type: "recebimento",
          amount: values.amount,
          category: null,
          description,
        });
        const { error } = await supabase
          .from("transactions")
          .update({ date: parsed.date, amount: parsed.amount, description: parsed.description })
          .eq("user_id", account.id)
          .eq("id", target.id);
        if (error) throw error;
      }
      await invalidate();
      toast.success(
        targets.length > 1 ? `${targets.length} parcelas atualizadas` : "Conta a receber atualizada",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível atualizar a conta a receber.");
      throw error;
    }
  };

  const remove = async (id: string, options?: { silent?: boolean }) => {
    const account = requireUser();
    if (!account) return;
    try {
      const { error } = await supabase
        .from("transactions")
        .delete()
        .eq("user_id", account.id)
        .eq("id", id);
      if (error) throw error;
      // Despesa compartilhada: apaga também os a receber vinculados a ela.
      // Best-effort: se um a receber não apagar, a despesa já foi excluída
      // e o usuário pode remover o a receber manualmente.
      const linked = findLinkedReceivables(query.data?.transactions ?? [], id);
      for (const receivable of linked) {
        const { error: linkedError } = await supabase
          .from("transactions")
          .delete()
          .eq("user_id", account.id)
          .eq("id", receivable.id);
        if (linkedError) console.error("Não foi possível excluir o a receber vinculado:", linkedError);
      }
      await invalidate();
      // silent: usado pela exclusão da fatura em "Contas do mês", que apaga
      // várias compras de uma vez e mostra um único toast no final.
      if (!options?.silent) toast.success("Lançamento excluído");
    } catch (error) {
      // Antes, uma falha aqui não mostrava nada: o botão só ficava em
      // "Aguarde…" e parecia que excluir não funcionava.
      toast.error(`Não foi possível excluir. ${describeError(error)}`);
      throw error;
    }
  };
  const removeInvoice = async (id: string, options?: { silent?: boolean }) => {
    const account = requireUser();
    if (!account) return;
    try {
      // A fatura pode ter parcelas vinculadas (credit_card_installments):
      // o banco impede excluir a fatura enquanto elas existirem
      // (foreign key installment_invoice_fk, código 23503). Apaga as
      // parcelas da fatura primeiro e só depois a fatura.
      const { error: installmentsError } = await liveClient(supabase)
        .from("credit_card_installments")
        .delete()
        .eq("invoice_id", id);
      if (installmentsError) throw installmentsError;
      const { error } = await liveClient(supabase)
        .from("credit_card_invoices")
        .delete()
        .eq("user_id", account.id)
        .eq("id", id);
      if (error) throw error;
      await invalidate();
      // silent: mesmo motivo do `remove` — a exclusão da fatura em
      // "Contas do mês" mostra um único toast no final.
      if (!options?.silent) toast.success("Fatura excluída.");
    } catch (error) {
      toast.error(`Não foi possível excluir a fatura. ${describeError(error)}`);
      throw error;
    }
  };
  const updateTransaction = async (id: string, values: Pick<Transaction, "date" | "amount" | "description" | "type" | "category">) => {
    const account = requireUser();
    if (!account) return;
    try {
      const current = query.data?.transactions.find((transaction) => transaction.id === id);
      if (!current) throw new Error("Lançamento não encontrado.");
      const result = validateTransactionUpdate(current, values);
      if (!result.success) throw new Error(result.error.issues[0]?.message ?? "Lançamento inválido.");
      const parsed = result.data;
      const { error } = await supabase
        .from("transactions")
        .update({ date: parsed.date, amount: parsed.amount, description: parsed.description, type: parsed.type, category: parsed.category })
        .eq("user_id", account.id)
        .eq("id", id);
      if (error) throw error;
      await invalidate();
      toast.success("Lançamento atualizado");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível atualizar o lançamento.");
      throw error;
    }
  };
  const removeBudgetCategory = async (month: string, category: string) => {
    const account = requireUser();
    if (!account) return;
    try {
      const current = query.data?.budgets.find((item) => item.month === month);
      if (!current || !(category in current.planned_expenses)) {
        throw new Error("Despesa não encontrada neste orçamento.");
      }
      const plannedExpenses = { ...current.planned_expenses };
      delete plannedExpenses[category];
      const { error } = await liveClient(supabase).from("monthly_budgets").upsert(
        {
          user_id: account.id,
          month,
          planned_income: current.planned_income,
          planned_expenses: plannedExpenses,
          planned_income_sources: current.planned_income_sources,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,month" },
      );
      if (error) throw error;
      await invalidate();
      toast.success("Despesa removida do orçamento");
    } catch (error) {
      toast.error(`Não foi possível excluir a despesa. ${describeError(error)}`);
      throw error;
    }
  };
  const saveBudget = async (
    month: string,
    values: {
      planned_income: number;
      planned_expenses: Record<string, number>;
      planned_income_sources: Record<string, number>;
    },
  ) => {
    const account = requireUser();
    if (!account) return;
    try {
      if (!Number.isFinite(values.planned_income) || values.planned_income < 0)
        throw new Error("Receita prevista inválida.");
      for (const amount of [
        ...Object.values(values.planned_expenses),
        ...Object.values(values.planned_income_sources),
      ]) {
        if (!Number.isFinite(amount) || amount < 0) throw new Error("Valor do orçamento inválido.");
      }
      const { error } = await liveClient(supabase).from("monthly_budgets").upsert(
        {
          user_id: account.id,
          month,
          planned_income: values.planned_income,
          planned_expenses: values.planned_expenses,
          planned_income_sources: values.planned_income_sources,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,month" },
      );
      if (error) throw error;
      await invalidate();
      toast.success("Orçamento salvo");
      logAnalyticsEvent(account.id, "first_budget");
    } catch (error) {
      toast.error(`Não foi possível salvar o orçamento. ${describeError(error)}`);
      throw error;
    }
  };
  const clear = async () => {
    const account = requireUser();
    if (!account) return;
    const { error } = await supabase.from("transactions").delete().eq("user_id", account.id);
    if (error) throw error;
    await invalidate();
    toast.success("Lançamentos apagados");
  };
  const saveSettings = async (s: Settings, name: string) => {
    const account = requireUser();
    if (!account) return false;
    try {
      const config = settingsSchema.parse(s);
      const { error } = await supabase
        .from("plan_settings")
        .upsert({ ...config, user_id: account.id });
      if (error) throw error;
      const profile = await supabase
        .from("profiles")
        .update({ display_name: name.trim().slice(0, 100) })
        .eq("id", account.id);
      if (profile.error) throw profile.error;
      await invalidate();
      toast.success("Ajustes salvos");
      return true;
    } catch {
      toast.error("Não foi possível salvar os ajustes.");
      return false;
    }
  };
  const importCsv = async (data: CsvImportData) => {
    const account = requireUser();
    if (!account) throw new Error("Entre na sua conta para importar.");
    if (data.errors.length) throw new Error("Corrija os erros do CSV antes de importar.");
    const existing = query.data?.transactions ?? [];
    const seen = new Set(existing.map((t) => [t.date, t.type, t.amount, t.category ?? "", t.description].join("|")));
    const unique = data.transactions.filter((t) => {
      const key = [t.date, t.type, t.amount, t.category ?? "", t.description].join("|");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (data.settings) {
      const { error } = await supabase.from("plan_settings").upsert({ ...settingsSchema.parse(data.settings), user_id: account.id });
      if (error) throw error;
    }
    if (data.displayName !== undefined) {
      const { error } = await supabase.from("profiles").update({ display_name: data.displayName.slice(0, 100) }).eq("id", account.id);
      if (error) throw error;
    }
    if (data.budgets.length) {
      const rows = data.budgets.map((b) => ({
        user_id: account.id, month: b.month, planned_income: b.planned_income,
        planned_expenses: b.planned_expenses, planned_income_sources: b.planned_income_sources,
        updated_at: new Date().toISOString(),
      }));
      const { error } = await liveClient(supabase)
        .from("monthly_budgets")
        .upsert(rows, { onConflict: "user_id,month" });
      if (error) throw error;
    }
    if (unique.length) {
      // Sem o `id`: o banco gera um novo e o tipo de insert (com
      // `exactOptionalPropertyTypes`) rejeita `id: undefined`.
      const rows = unique.map((t) => {
        const { id: _id, ...parsed } = transactionSchema.parse(t);
        return { ...parsed, user_id: account.id };
      });
      const { error } = await liveClient(supabase).from("transactions").insert(rows);
      if (error) throw error;
    }
    await invalidate();
    toast.success("Planilha importada com sucesso");
    return { inserted: unique.length, duplicates: data.transactions.length - unique.length };
  };
  const importStatement = async (rows: Omit<Transaction, "id">[]) => {
    const account = requireUser();
    if (!account) throw new Error("Entre na sua conta para importar.");
    const existing = query.data?.transactions ?? [];
    // Mesma chave de deduplicação do importCsv (ver src/lib/statement.ts).
    const seen = new Set(existing.map((t) => statementDedupeKey(t)));
    const unique = rows.filter((t) => {
      const parsed = transactionSchema.parse(t);
      const key = statementDedupeKey(parsed);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (unique.length) {
      const dbRows = unique.map((t) => {
        const { id: _id, ...parsed } = transactionSchema.parse(t);
        return { ...parsed, user_id: account.id };
      });
      const { error } = await liveClient(supabase).from("transactions").insert(dbRows);
      if (error) throw error;
    }
    await invalidate();
    toast.success("Extrato importado com sucesso");
    return { inserted: unique.length, duplicates: rows.length - unique.length };
  };
  const restore = async (value: unknown) => {
    const account = requireUser();
    if (!account) return;
    const backup = backupSchema.parse(value);
    const { error } = await supabase.rpc("restore_house_plan", {
      backup: JSON.parse(JSON.stringify(backup)),
    });
    if (error) throw error;
    if (backup.profile) {
      const profile = await supabase.from("profiles").update(backup.profile).eq("id", account.id);
      if (profile.error) throw profile.error;
    }
    await invalidate();
    toast.success("Backup restaurado");
  };
  const signOut = async () => {
    await client.cancelQueries();
    client.clear();
    const { error } = await supabase.auth.signOut();
    if (error) {
      toast.error("Não foi possível sair.");
      return;
    }
    setUser(null);
    await navigate({ to: "/auth", replace: true });
  };
  return (
    <Context.Provider
      value={{
        user,
        authLoading,
        settings: query.data?.settings ?? defaults(),
        transactions: query.data?.transactions ?? [],
        budgets: query.data?.budgets ?? [],
        creditCards: query.data?.creditCards ?? [],
        creditCardInvoices: query.data?.creditCardInvoices ?? [],
        displayName: query.data?.displayName ?? "",
        loading: !!user && query.isPending,
        error: !!user && query.isError,
        authOpen,
        setAuthOpen,
        refetch: () => {
          void query.refetch();
        },
        add,
        addSharedExpense,
        addReceivableInstallments,
        removeReceivableInstallments,
        updateReceivable,
        remove,
        removeInvoice,
        updateTransaction,
        removeBudgetCategory,
        saveBudget,
        clear,
        saveSettings,
        restore,
        importCsv,
        importStatement,
        signOut,
      }}
    >
      {children}
      <Dialog open={authOpen} onOpenChange={setAuthOpen}>
        <DialogContent className="auth-dialog">
          <DialogTitle>Seu plano, em qualquer lugar</DialogTitle>
          <DialogDescription>Entre para guardar seus dados com segurança.</DialogDescription>
          <AuthForm />
        </DialogContent>
      </Dialog>
    </Context.Provider>
  );
}
export function AuthForm() {
  const [mode, setMode] = useState<"login" | "signup" | "forgot">("login"),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [name, setName] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const navigate = useNavigate();
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      if (mode === "forgot") {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/reset-password`,
        });
        if (error) throw error;
        setMessage("Confira seu e-mail para redefinir a senha.");
      } else if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: window.location.origin, data: { display_name: name } },
        });
        if (error) throw error;
        if (data.user) logAnalyticsEvent(data.user.id, "account_created");
        if (!data.session)
          setMessage("Conta criada! Confirme seu e-mail pelo link que enviamos antes de entrar.");
        else await navigate({ to: "/" });
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        toast.success("Bem-vindo ao seu plano");
        await navigate({ to: "/" });
      }
    } catch {
      setMessage(
        mode === "login"
          ? "Não foi possível entrar. Confira e-mail, senha e a confirmação da conta."
          : "Não foi possível enviar. Confira os dados e tente novamente.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="form-stack">
      {mode === "signup" && (
        <label>
          Seu nome
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={100}
            autoComplete="name"
            required
            placeholder="Como podemos chamar você?"
          />
        </label>
      )}
      <label>
        E-mail
        <div className="field-icon">
          <Mail size={18} />
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
            placeholder="voce@email.com"
          />
        </div>
      </label>
      {mode !== "forgot" && (
        <label>
          Senha
          <div className="field-icon">
            <LockKeyhole size={18} />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={6}
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              placeholder="Pelo menos 6 caracteres"
            />
          </div>
        </label>
      )}
      {message && (
        <p role="status" className="form-message">
          {message}
        </p>
      )}
      <Button size="lg" disabled={busy} type="submit">
        {busy
          ? "Aguarde…"
          : mode === "login"
            ? "Entrar"
            : mode === "signup"
              ? "Criar conta"
              : "Enviar link"}
        <ArrowRight />
      </Button>
      <div className="auth-options">
        <Button
          type="button"
          variant="link"
          onClick={() => {
            setMode(mode === "signup" ? "login" : "signup");
            setMessage("");
          }}
        >
          {mode === "signup" ? "Já tenho uma conta" : "Criar uma conta"}
        </Button>
        <Button
          type="button"
          variant="link"
          onClick={() => {
            setMode(mode === "forgot" ? "login" : "forgot");
            setMessage("");
          }}
        >
          {mode === "forgot" ? "Voltar para entrar" : "Esqueci minha senha"}
        </Button>
      </div>
    </form>
  );
}
