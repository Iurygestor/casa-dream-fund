import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ArrowUpRight,
  House,
  CalendarDays,
  Check,
  Circle,
  Sparkles,
  X,
  Plus,
  TrendingUp,
  Wallet,
  Trash2,
  Pencil,
  Copy,
  BellRing,
  ReceiptText,
  Download,
  MessageCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { usePlan } from "@/components/plan/provider";
import {
  PageHeading,
  SectionHeading,
  Empty,
  CloudNotice,
  Confirm,
  Disclosure,
} from "@/components/plan/shared";
import { TransactionSearch } from "@/components/plan/transaction-search";
import {
  plannedDeposit,
  money,
  monthName,
  monthSchema,
  shiftMonth,
  reserveBalance,
  dateValue,
  isoDate,
  categories,
  typeLabels,
  BILL_SETTLEMENT_PREFIX,
  isBillSettlement,
  isReceivable,
  monthExpenses as monthExpensesFor,
  normalizeTransaction,
  parseDecimal,
  buildMonthBills,
  cardInvoiceTransactions,
  dueMonthInvoices,
  referenceMonthForDueMonth,
  invoiceDetailForBill,
  invoiceDetailCsv,
  invoiceDetailWhatsAppText,
  receivablesWhatsAppText,
  groupReceivablesBySource,
  receivablesBySourceWhatsAppText,
  normalizeInvoiceKey,
  type MonthBill,
  type InvoiceDetail,
} from "@/lib/finance";
import { pageHead } from "@/lib/metadata";
import { toast } from "sonner";
import {
  buildRecommendations,
  dailySummary,
  dismissRecommendation,
  filterDismissed,
  loadDismissedRecommendationIds,
  type Recommendation,
} from "@/lib/agent";
import { loadImportedTransactions } from "@/lib/bank-ingestion";
import { computeReminders } from "@/lib/reminders";
import {
  findGeneratedTransaction,
  generatedTransactionFor,
  loadRecurringRules,
  type RecurringRule,
} from "@/lib/recurring";
import {
  learnFromCorrection,
  loadCategorizationRules,
  saveCategorizationRules,
} from "@/lib/categorization";
import { maybeLogReturnedWeek2 } from "@/lib/analytics";
import {
  canDuplicateTransaction,
  duplicateDraft,
  duplicatePayment,
} from "@/lib/duplicate-transaction";
// Despesa compartilhada: import separado — a lista de "@/lib/finance" é do #31/#32.
import {
  findLinkedReceivables,
  findFutureReceivableInstallments,
  type Transaction,
} from "@/lib/finance";

export const Route = createFileRoute("/dashboard")({
  validateSearch: (search: Record<string, unknown>): { month?: string } => {
    const p = monthSchema.safeParse(search["month"]);
    return p.success ? { month: p.data } : {};
  },
  head: () =>
    pageHead(
      "Dashboard",
      "Contas, despesas, orçamento e reserva do mês — tudo do seu plano em um só lugar.",
    ),
  component: Dashboard,
});

type Bill = MonthBill;
type BillFilter = "all" | "pending" | "paid";
const paymentDescription = (category: string, month: string) => BILL_SETTLEMENT_PREFIX + category + " | " + month;

function Dashboard() {
  const p = usePlan(),
    search = Route.useSearch(),
    navigate = Route.useNavigate(),
    month = search.month ?? isoDate().slice(0, 7);
  const [billFilter, setBillFilter] = useState<BillFilter>("all");
  const [busyBill, setBusyBill] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [busyReceivable, setBusyReceivable] = useState<string | null>(null);
  // Pessoa selecionada em Contas a receber (null = todas, só o mês).
  const [receivableSource, setReceivableSource] = useState<string | null>(null);
  const [deletingPayment, setDeletingPayment] = useState<string | null>(null);
  const [deletingIncome, setDeletingIncome] = useState<string | null>(null);
  const [editingEntry, setEditingEntry] = useState<(typeof p.transactions)[number] | null>(null);
  const [editDescription, setEditDescription] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editDate, setEditDate] = useState(isoDate());
  const [editCategory, setEditCategory] = useState<(typeof categories)[number]>("Outros");
  const [editSource, setEditSource] = useState("");
  const [editApplyFuture, setEditApplyFuture] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  // true = o diálogo está duplicando (cópia nova com data de hoje);
  // false = editando o lançamento existente. Nada é gravado ao abrir.
  const [duplicatingEntry, setDuplicatingEntry] = useState(false);
  const openEdit = (transaction: (typeof p.transactions)[number]) => {
    const normalized = normalizeTransaction(transaction);
    setDuplicatingEntry(false);
    setEditingEntry(transaction);
    // A receber edita a descrição limpa e a fonte; o prefixo/marcador de
    // parcela são remontados ao salvar, sem quebrar o vínculo.
    setEditDescription(isReceivable(transaction) ? normalized.cleanDescription : transaction.description);
    setEditSource(normalized.source ?? "");
    setEditApplyFuture(false);
    setEditAmount(String(transaction.amount).replace(".", ","));
    setEditDate(transaction.date);
    setEditCategory(transaction.category ?? "Outros");
  };
  // Abre o mesmo diálogo preenchido com os dados do lançamento e a data
  // de hoje; a cópia só existe depois que ele confirma em "Salvar cópia".
  const openDuplicate = (transaction: (typeof p.transactions)[number]) => {
    const draft = duplicateDraft(transaction, isoDate());
    setDuplicatingEntry(true);
    setEditingEntry(transaction);
    setEditDescription(draft.description);
    setEditSource(draft.source);
    setEditApplyFuture(false);
    setEditAmount(String(draft.amount).replace(".", ","));
    setEditDate(draft.date);
    setEditCategory(draft.category ?? "Outros");
  };
  const [deletingBill, setDeletingBill] = useState<Bill | null>(null);
  const [detailBill, setDetailBill] = useState<Bill | null>(null);
  const [deletingReceivable, setDeletingReceivable] = useState<string | null>(null);
  const [recurringRules, setRecurringRules] = useState<RecurringRule[]>([]);
  useEffect(() => {
    setRecurringRules(p.user ? loadRecurringRules(p.user.id) : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.user?.id]);
  const monthlyPlan = p.budgets.find((item) => item.month === month);
  const plannedIncome = monthlyPlan?.planned_income ?? 0;
  const plannedCategories = Object.entries(monthlyPlan?.planned_expenses ?? {})
    .map(([category, amount]) => ({
      category: category as (typeof categories)[number],
      amount: Number(amount),
    }))
    .filter((item) => item.amount > 0)
    .sort((a, b) => b.amount - a.amount);
  const plannedExpenses = plannedCategories.reduce((sum, item) => sum + item.amount, 0);
  // Contas do mês (planejadas + cartões, já fundidas): a fatura do cartão
  // pertence ao mês do vencimento, e a prevista do orçamento com o mesmo
  // nome normalizado soma com ela numa linha só (ver `buildMonthBills`).
  const bills: Bill[] = buildMonthBills({
    month,
    planned: plannedCategories,
    cards: p.creditCards,
    invoices: p.creditCardInvoices,
    transactions: p.transactions,
  });
  // Despesas recorrentes geradas no mês também são contas a pagar: sem
  // isso elas apareciam em "Despesas do mês" mas não havia onde dar baixa.
  // Quando a categoria já está no orçamento, a conta do orçamento cobre —
  // uma segunda linha igual só confundiria a baixa (que é por categoria).
  const plannedCategorySet = new Set(plannedCategories.map((item) => item.category));
  for (const rule of recurringRules) {
    if (
      rule.type !== "despesa" ||
      !rule.category ||
      rule.lastGeneratedMonth !== month ||
      plannedCategorySet.has(rule.category)
    ) {
      continue;
    }
    bills.push({
      category: rule.category,
      amount: rule.amount,
      dueDate: generatedTransactionFor(rule, month).date,
      label: rule.description,
      ruleId: rule.id,
    });
  }
  bills.sort((a, b) => b.amount - a.amount);
  const receivables = p.transactions.filter(
    (transaction) =>
      transaction.type === "recebimento" &&
      isReceivable(transaction) &&
      transaction.date.startsWith(month),
  );
  const receivableTotal = receivables.reduce((sum, transaction) => sum + transaction.amount, 0);
  // Separar por pessoa: todos os pendentes (inclusive parcelas dos
  // próximos meses), agrupados por quem deve. Ao escolher uma pessoa, a
  // lista mostra só os valores dela e a cobrança vai só com os dela.
  const allReceivables = p.transactions.filter(
    (transaction) => transaction.type === "recebimento" && isReceivable(transaction),
  );
  const receivableGroups = groupReceivablesBySource(allReceivables);
  const selectedReceivableGroup =
    receivableGroups.find((group) => group.source === receivableSource) ?? null;
  const visibleReceivables = selectedReceivableGroup
    ? selectedReceivableGroup.items
    : receivables;
  const visibleReceivableTotal = selectedReceivableGroup
    ? selectedReceivableGroup.total
    : receivableTotal;
  const incomeTransactions = p.transactions
    .filter(
      (transaction) =>
        (transaction.type === "recebimento" || transaction.type === "bonus") &&
        !isReceivable(transaction) &&
        transaction.date.startsWith(month) &&
        !isBillSettlement(transaction),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
  const incomeTotal = incomeTransactions.reduce((sum, transaction) => sum + transaction.amount, 0);
  const paymentTransactions = p.transactions.filter(
    (transaction) =>
      transaction.type === "despesa" &&
      isBillSettlement(transaction) &&
      // O mês da baixa ainda vive só na descrição (não há coluna de mês);
      // por isso o sufixo continua sendo conferido aqui.
      transaction.description.endsWith(" | " + month),
  );
  // Toda despesa do mês aparece na home — não só a baixa de conta do
  // orçamento. Antes, uma despesa comum (ex.: gasolina lançada no /lancar
  // ou na compra rápida) sumia desta lista, e parecia não ter sido salva.
  // (Restaurado: o upload do PR #11 trouxe uma versão antiga deste arquivo
  // e desfez esta mudança; o helper monthExpenses já existe em finance.ts.)
  const monthExpenses = monthExpensesFor(p.transactions, month);
  const expenseTotal = monthExpenses.reduce((sum, transaction) => sum + transaction.amount, 0);
  // Chave da baixa de cada conta: a categoria, exceto na fatura do cartão,
  // que usa o nome exibido ("Fatura C6", "Fatura Nubank") — duas faturas de
  // cartões diferentes compartilham a categoria "Fatura C6" e a baixa de uma
  // não pode marcar a outra como paga. A baixa grava essa chave na descrição
  // ("Baixa de conta: <chave> | <mês>"), então a conferência é pela descrição.
  const billKey = (bill: Bill) => (bill.cardId ? (bill.label ?? bill.category) : bill.category);
  const settlementsFor = (bill: Bill) =>
    paymentTransactions.filter(
      (transaction) => transaction.description === paymentDescription(billKey(bill), month),
    );
  const paidSettlementFor = (bill: Bill) =>
    settlementsFor(bill).find((transaction) => transaction.amount === bill.amount);
  const paidBills = bills.filter((bill) => !!paidSettlementFor(bill));
  const pendingBills = bills.filter((bill) => !paidBills.some((paid) => paid.category === bill.category));
  const paidAmount = paidBills.reduce((sum, bill) => sum + bill.amount, 0);
  const totalBills = bills.reduce((sum, bill) => sum + bill.amount, 0);
  const remainingToPay = Math.max(0, totalBills - paidAmount);
  const progress = totalBills > 0 ? Math.min(100, (paidAmount / totalBills) * 100) : 0;
  const allPaid = bills.length > 0 && pendingBills.length === 0;
  const visibleBills = bills.filter((bill) => {
    const paid = paidBills.some((item) => item.category === bill.category);
    return billFilter === "all" || (billFilter === "paid" ? paid : !paid);
  });
  const planDeposit = plannedDeposit(month, p.settings);
  const planRemaining = plannedIncome - plannedExpenses - planDeposit;
  const balance = reserveBalance(p.settings, p.transactions) ?? p.settings.initial_balance;
  const reminders = useMemo(
    () =>
      computeReminders({
        settings: p.settings,
        budgets: p.budgets,
        transactions: p.transactions,
        creditCardInvoices: p.creditCardInvoices,
        creditCards: p.creditCards,
      }),
    [p.settings, p.budgets, p.transactions, p.creditCardInvoices, p.creditCards],
  );
  const storageUserId = p.user?.id ?? "guest";
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [depositConfirm, setDepositConfirm] = useState<Recommendation | null>(null);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    setDismissed(loadDismissedRecommendationIds(storageUserId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.user?.id]);

  const summary = useMemo(
    () =>
      dailySummary({
        settings: p.settings,
        transactions: p.transactions,
        budgets: p.budgets,
        invoices: p.creditCardInvoices,
        creditCards: p.creditCards,
        reminders,
      }),
    [p.settings, p.transactions, p.budgets, p.creditCardInvoices, p.creditCards, reminders],
  );

  const recommendations = useMemo(() => {
    const pendingImported = loadImportedTransactions(storageUserId);
    const rules = p.user ? loadCategorizationRules(p.user.id) : [];
    const all = buildRecommendations({
      settings: p.settings,
      transactions: p.transactions,
      budgets: p.budgets,
      invoices: p.creditCardInvoices,
      reminders,
      pendingImported,
      rules,
    });
    return filterDismissed(all, dismissed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    p.settings,
    p.transactions,
    p.budgets,
    p.creditCardInvoices,
    reminders,
    dismissed,
    p.user?.id,
  ]);

  function markDismissed(id: string) {
    if (!p.user) {
      setDismissed((d) => (d.includes(id) ? d : [...d, id]));
      return;
    }
    setDismissed(dismissRecommendation(p.user.id, id));
  }

  function dismiss(id: string) {
    markDismissed(id);
    toast.success("Recomendação descartada — ela não vai reaparecer.");
  }

  async function apply(rec: Recommendation) {
    const action = rec.action;
    if (action.kind === "set_deposit") {
      setDepositConfirm(rec);
      return;
    }
    if (action.kind === "apply_rule") {
      if (!p.user) {
        p.setAuthOpen(true);
        return;
      }
      const rules = loadCategorizationRules(p.user.id);
      saveCategorizationRules(
        p.user.id,
        learnFromCorrection(action.pattern, null, action.category, rules),
      );
      toast.success(`Regra criada: "${action.pattern}" → ${action.category}`);
      markDismissed(rec.id);
      return;
    }
    // open_route e categorize_pending: o botão é um Link — este caminho não
    // deveria ser alcançado; por segurança, só registra a aplicação.
    markDismissed(rec.id);
  }

  async function confirmDeposit() {
    if (!depositConfirm || depositConfirm.action.kind !== "set_deposit") return;
    setApplying(true);
    try {
      const ok = await p.saveSettings(
        { ...p.settings, monthly_deposit: depositConfirm.action.monthly_deposit },
        p.displayName,
      );
      if (ok) {
        toast.success(
          `Depósito planejado ajustado para ${money(depositConfirm.action.monthly_deposit)} por mês.`,
        );
        markDismissed(depositConfirm.id);
      }
    } finally {
      setApplying(false);
      setDepositConfirm(null);
    }
  }


  // Métrica local de retorno (só registra com o opt-in ligado em Ajustes).
  useEffect(() => {
    if (p.user) maybeLogReturnedWeek2(p.user.id, p.user.created_at);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.user?.id]);
  // Checklist de onboarding: só aparece enquanto o plano está vazio.
  const planEmpty = p.settings.goal === null && p.transactions.length === 0;
  const onboardingSteps = [
    { label: "Defina a meta da casa", to: "/ajustes", done: p.settings.goal !== null },
    {
      label: "Ajuste os parâmetros do plano",
      to: "/ajustes",
      done: p.settings.monthly_deposit > 0,
    },
    {
      label: "Crie o primeiro orçamento do mês",
      to: "/orcamento",
      done: p.budgets.length > 0,
    },
    { label: "Faça o primeiro lançamento", to: "/lancar", done: p.transactions.length > 0 },
  ] as const;
  const cats = plannedCategories;
  const catsTotal = cats.reduce((sum, item) => sum + item.amount, 0);

  const markReceivableReceived = async (transaction: (typeof receivables)[number]) => {
    if (busyReceivable) return;
    setBusyReceivable(transaction.id);
    try {
      const saved = await p.add(
        {
          date: isoDate(),
          type: "recebimento",
          amount: transaction.amount,
          category: null,
          description: (() => { const normalized = normalizeTransaction(transaction); const parcela = normalized.installment ? ` — parcela ${normalized.installment.index}/${normalized.installment.total}` : ""; return `${normalized.cleanDescription}${parcela} (Fonte: ${normalized.source ?? "Fonte não informada"})`; })(),
        },
        false,
      );
      if (saved) await p.remove(transaction.id);
    } finally {
      setBusyReceivable(null);
    }
  };

  // Regra recorrente que gerou a despesa desta conta no mês (se houver).
  // Vale para a conta recorrente e para a conta do orçamento cuja categoria
  // e valor batem com uma regra gerada — nos dois casos a baixa precisa
  // trocar o lançamento gerado pela baixa, senão o mês conta duas vezes.
  // Fatura de cartão nunca tem regra: a compra já é o lançamento.
  const matchingRule = (bill: Bill) =>
    bill.cardId
      ? undefined
      : recurringRules.find(
          (rule) =>
            rule.type === "despesa" &&
            rule.category === bill.category &&
            rule.amount === bill.amount &&
            rule.lastGeneratedMonth === month,
        );

  const payBill = async (bill: Bill) => {
    // Remove baixas antigas desta conta (mesmo com valor diferente — o
    // total da fatura muda quando entra compra nova), antes de criar a nova.
    for (const settlement of settlementsFor(bill)) await p.remove(settlement.id);
    const rule = matchingRule(bill);
    if (rule) {
      const generated = findGeneratedTransaction(rule, p.transactions, month);
      if (generated) await p.remove(generated.id);
    }
    await p.add(
      {
        date: isoDate(),
        type: "despesa",
        amount: bill.amount,
        category: bill.category,
        description: paymentDescription(billKey(bill), month),
      },
      false,
    );
  };

  const unpayBill = async (bill: Bill) => {
    const existing = paidSettlementFor(bill);
    if (!existing) return;
    await p.remove(existing.id);
    const rule = matchingRule(bill);
    if (rule) {
      // Recria o lançamento gerado, para a despesa voltar a aparecer em
      // "Despesas do mês" como pendente.
      await p.add(generatedTransactionFor(rule, month), false);
    }
  };

  const toggleBill = async (bill: Bill) => {
    if (busyBill || bulkBusy) return;
    setBusyBill(billKey(bill));
    const existing = paidSettlementFor(bill);
    const isSamePayment = !!existing;
    try {
      if (isSamePayment) await unpayBill(bill);
      else await payBill(bill);
    } finally {
      setBusyBill(null);
    }
  };

  const settleAll = async () => {
    if (bulkBusy || busyBill) return;
    setBulkBusy(true);
    try {
    if (allPaid) {
      for (const bill of bills) {
        await unpayBill(bill);
      }
    } else {
      for (const bill of pendingBills) {
        await payBill(bill);
      }
    }
    } finally {
      setBulkBusy(false);
    }
  };

  // Detalhe da fatura em Contas do mês: prevista + compras + registrada.
  const detail: InvoiceDetail | null = detailBill
    ? invoiceDetailForBill({
        bill: detailBill,
        month,
        cards: p.creditCards,
        invoices: p.creditCardInvoices,
        transactions: p.transactions,
      })
    : null;

  const downloadDetailCsv = (invoiceDetail: InvoiceDetail) => {
    const blob = new Blob([invoiceDetailCsv(invoiceDetail)], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `fatura-${normalizeInvoiceKey(invoiceDetail.label)}-${invoiceDetail.month}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  const shareDetailWhatsApp = (invoiceDetail: InvoiceDetail) => {
    window.open(
      `https://wa.me/?text=${encodeURIComponent(invoiceDetailWhatsAppText(invoiceDetail))}`,
      "_blank",
      "noopener,noreferrer",
    );
  };

  const receivablesChargeText = () =>
    selectedReceivableGroup
      ? receivablesBySourceWhatsAppText(selectedReceivableGroup)
      : receivablesWhatsAppText({ month, receivables });
  const shareReceivablesWhatsApp = () => {
    window.open(
      `https://wa.me/?text=${encodeURIComponent(receivablesChargeText())}`,
      "_blank",
      "noopener,noreferrer",
    );
  };
  const copyReceivablesCharge = async () => {
    try {
      await navigator.clipboard.writeText(receivablesChargeText());
      toast.success(
        selectedReceivableGroup
          ? `Cobrança de ${selectedReceivableGroup.source} copiada.`
          : "Cobrança copiada.",
      );
    } catch {
      toast.error("Não foi possível copiar. Use o botão do WhatsApp.");
    }
  };

  return (
    <>
      <PageHeading
        eyebrow={p.displayName ? `BEM-VINDO, ${(p.displayName.trim().split(" ")[0] ?? "").toUpperCase()}` : "BEM-VINDO AO GRANA"}
        title="Seu mês em perspectiva"
        description="Cada escolha de hoje aproxima você dos seus objetivos. Continue no seu ritmo!"
        action={
          <div className="month-selector">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Mês anterior"
              onClick={() => navigate({ to: "/dashboard", search: { month: shiftMonth(month, -1) } })}
            >
              <ChevronLeft size={17} />
            </Button>
            <span>{monthName(month)}</span>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Próximo mês"
              onClick={() => navigate({ to: "/dashboard", search: { month: shiftMonth(month, 1) } })}
            >
              <ChevronRight size={17} />
            </Button>
          </div>
        }
      />

      {planEmpty && (
        <section className="reminders-panel" aria-label="Comece seu plano">
          <div className="reminders-heading">
            <House size={16} />
            <h2>Comece seu plano</h2>
          </div>
          <ul>
            {onboardingSteps.map((step, index) => (
              <li key={step.label} className="reminder-row severity-info">
                <div className="reminder-main">
                  <strong>
                    {index + 1}. {step.label}
                  </strong>
                  <span>{step.done ? "Concluído" : "Falta este passo"}</span>
                </div>
                <Link to={step.to}>
                  {step.done ? "Revisar" : "Começar"} <ArrowUpRight size={14} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {reminders.length > 0 && (
        <section className="reminders-panel" aria-label="Lembretes">
          <div className="reminders-heading">
            <BellRing size={16} />
            <h2>Lembretes</h2>
            <Link to="/agente">
              Falar com o agente <ArrowUpRight size={14} />
            </Link>
          </div>
          <ul>
            {reminders.map((reminder, index) => (
              <li key={`${reminder.kind}-${index}`} className={`reminder-row severity-${reminder.severity}`}>
                <div className="reminder-main">
                  <strong>{reminder.title}</strong>
                  <span>{reminder.detail}</span>
                </div>
                <Link to={reminder.action.to}>{reminder.action.label} <ArrowUpRight size={14} /></Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="dashboard-grid dashboard-top month-highlight-grid">
        <section className="balance-card month-balance-card">
          <div className="balance-top">
            <span>Falta pagar neste mês</span>
            <span className="balance-symbol"><Wallet size={18} /></span>
          </div>
          <div className="balance-value">
            <small>R$</small>
            {remainingToPay.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="month-progress-track" aria-label={`${Math.round(progress)}% das contas pagas`}>
            <span style={{ width: `${progress}%` }} />
          </div>
          <div className="month-balance-stats">
            <div><strong>{money(paidAmount)}</strong><span>Valor pago</span></div>
            <div><strong>{paidBills.length} de {bills.length}</strong><span>Contas pagas</span></div>
            <div><strong>{money(totalBills)}</strong><span>Total do mês</span></div>
          </div>
        </section>

        <section className="reserve-summary month-reserve-card">
          <div className="reserve-summary-top">
            <div>
              <h2>A caminho da sua casa</h2>
              <p className="reserve-number">{money(balance)}</p>
              <p className="subtle-note">Reserva atual</p>
            </div>
            <span className="reserve-symbol"><House size={25} /></span>
          </div>
          <div className="reserve-details">
            <div><span>FGTS separado</span><strong>{money(p.settings.fgts)}</strong></div>
            <div><span>Depósito planejado</span><strong>{money(planDeposit)}</strong></div>
          </div>
          <div className="reserve-bottom">
            <span>Seu objetivo, passo a passo</span>
            <Link to="/reserva">Ver reserva <ArrowUpRight size={14} /></Link>
          </div>
        </section>
      </div>

      <section className="balance-card month-receivable-card" aria-label="Resumo de contas a receber">
        <div className="balance-top">
          <span>A receber neste mês</span>
          <span className="balance-symbol"><TrendingUp size={18} /></span>
        </div>
        <div className="balance-value">
          <small>R$</small>
          {receivableTotal.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </div>
        <div className="month-receivable-stats">
          <div><strong>{receivables.length}</strong><span>{receivables.length === 1 ? "Conta pendente" : "Contas pendentes"}</span></div>
          <div><strong>{money(incomeTotal)}</strong><span>Já recebido no mês</span></div>
          <Link to="/lancar" search={{ type: "recebimento", receivable: true }}>Adicionar a receber <ArrowUpRight size={14} /></Link>
        </div>
      </section>

      <section className="bills-section">
        <SectionHeading
          title="Contas do mês"
          aside={<span>{paidBills.length} de {bills.length} pagas</span>}
        />
        <div className="panel bills-panel">
          <div className="bill-toolbar">
            <div className="bill-filters" aria-label="Filtrar contas">
              <Button variant="ghost" className={billFilter === "all" ? "selected" : ""} onClick={() => setBillFilter("all")}>Todas</Button>
              <Button variant="ghost" className={billFilter === "pending" ? "selected" : ""} onClick={() => setBillFilter("pending")}>A pagar</Button>
              <Button variant="ghost" className={billFilter === "paid" ? "selected" : ""} onClick={() => setBillFilter("paid")}>Pagas</Button>
            </div>
            <span className="bill-total-label">{money(totalBills)} no mês</span>
          </div>
          {visibleBills.length ? (
            <div className="bill-list">
              {visibleBills.map((bill) => {
                const transaction = paidSettlementFor(bill);
                const paid = !!transaction;
                const isBusy = busyBill === billKey(bill) || bulkBusy;
                // Linha fundida: mostra o desdobramento (prevista + fatura).
                const breakdown =
                  bill.plannedAmount !== undefined && bill.cardAmount !== undefined
                    ? ` · prevista ${money(bill.plannedAmount)} + fatura ${money(bill.cardAmount)}`
                    : "";
                return (
                  <div
                    className={`bill-row-with-delete ${paid ? "has-delete" : ""}${bill.cardId ? " has-detail" : ""}`}
                    key={bill.cardId ?? bill.ruleId ?? bill.category}
                  >
                    <button
                      type="button"
                      className={`bill-row ${paid ? "is-paid" : ""}`}
                      onClick={() => void toggleBill(bill)}
                      disabled={isBusy}
                      aria-pressed={paid}
                      aria-label={`${paid ? "Desfazer baixa de" : "Dar baixa em"} ${bill.label ?? bill.category}`}
                    >
                      <span className="bill-check">{isBusy ? <span className="bill-spinner" /> : paid ? <Check size={17} /> : <Circle size={21} />}</span>
                      <span className="bill-main">
                        <strong>{bill.label ?? bill.category}</strong>
                        <span>{paid && transaction ? `Pago em ${dateValue(transaction.date).toLocaleDateString("pt-BR")}${breakdown}` : bill.dueDate ? `Vencimento ${dateValue(bill.dueDate).toLocaleDateString("pt-BR")}${breakdown}` : `Vencimento não informado${breakdown}`}</span>
                      </span>
                      <span className={`bill-status ${paid ? "paid" : "pending"}`}>{paid ? "Pago" : "A pagar"}</span>
                      <strong className="bill-amount">{money(bill.amount)}</strong>
                    </button>
                    {/* Conta recorrente não vive no orçamento: a regra é gerenciada
                        em Lançamentos e o lançamento, em "Despesas do mês". */}
                    {!bill.ruleId && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="bill-delete-button"
                        title={
                          bill.cardId ? "Excluir fatura do mês" : "Excluir despesa do orçamento"
                        }
                        aria-label={
                          bill.cardId
                            ? `Excluir ${bill.label ?? bill.category} do mês`
                            : `Excluir ${bill.category} do orçamento`
                        }
                        onClick={() => setDeletingBill(bill)}
                        disabled={isBusy}
                      >
                      <Trash2 size={16} />
                    </Button>
                    )}
                    {bill.cardId && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="bill-detail-button"
                        title="Ver detalhe da fatura"
                        aria-label={`Ver detalhe de ${bill.label ?? bill.category}`}
                        onClick={() => setDetailBill(bill)}
                        disabled={isBusy}
                      >
                        <ReceiptText size={16} />
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="bill-empty">
              {billFilter === "paid" ? "Nenhuma conta paga por enquanto." : billFilter === "pending" ? "Todas as contas estão pagas." : "Nenhuma despesa prevista cadastrada para este mês."}
            </div>
          )}
          <div className="receivables-block">
            <div className="receivables-heading">
              <div><strong>Contas a receber</strong><span>{visibleReceivables.length} pendente{visibleReceivables.length === 1 ? "" : "s"}{selectedReceivableGroup ? ` de ${selectedReceivableGroup.source} (todos os meses)` : ""}</span></div>
              <strong className="receivable-total">{money(visibleReceivableTotal)}</strong>
            </div>
            {receivableGroups.length > 0 && (
              <div className="receivable-source-picker">
                <div className="receivable-source-chips" aria-label="Separar por pessoa">
                  <Button type="button" size="sm" variant={selectedReceivableGroup ? "outline" : "default"} onClick={() => setReceivableSource(null)}>
                    Todas
                  </Button>
                  {receivableGroups.map((group) => (
                    <Button
                      key={group.source}
                      type="button"
                      size="sm"
                      variant={selectedReceivableGroup?.source === group.source ? "default" : "outline"}
                      onClick={() => setReceivableSource(group.source)}
                    >
                      {group.source} · {money(group.total)}
                    </Button>
                  ))}
                </div>
                {visibleReceivables.length > 0 && (
                  <div className="receivable-source-actions">
                    <Button type="button" size="sm" onClick={shareReceivablesWhatsApp}>
                      <MessageCircle size={15} /> {selectedReceivableGroup ? `Enviar só de ${selectedReceivableGroup.source} no WhatsApp` : "Enviar no WhatsApp"}
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => void copyReceivablesCharge()}>
                      {selectedReceivableGroup ? `Copiar cobrança de ${selectedReceivableGroup.source}` : "Copiar cobrança"}
                    </Button>
                  </div>
                )}
              </div>
            )}
            {visibleReceivables.length ? (
              <div className="bill-list receivable-list">
                {visibleReceivables.map((transaction) => {
                  const details = normalizeTransaction(transaction);
                  return (
                    <div className="receivable-row-wrap" key={transaction.id}>
                      <div className="bill-row receivable-row">
                        <span className="bill-check receivable-check"><ArrowUpRight size={17} /></span>
                        <span className="bill-main">
                          <strong>
                            {details.installment
                              ? `${details.source ?? "Fonte não informada"} — parcela ${details.installment.index}/${details.installment.total}`
                              : details.cleanDescription}
                          </strong>
                          <span>
                            {details.installment ? `${details.cleanDescription} · ` : `Fonte: ${details.source} · `}
                            Previsto para {dateValue(transaction.date).toLocaleDateString("pt-BR")}
                          </span>
                        </span>
                        <span className="bill-status receivable-status">A receber</span>
                        <strong className="bill-amount">{money(transaction.amount)}</strong>
                        <Button size="sm" variant="outline" disabled={busyReceivable === transaction.id} onClick={() => void markReceivableReceived(transaction)}>
                          {busyReceivable === transaction.id ? "Salvando…" : "Recebi"}
                        </Button>
                        <Button type="button" variant="ghost" size="icon" title="Editar conta a receber" aria-label="Editar conta a receber" onClick={() => openEdit(transaction)} disabled={busyReceivable === transaction.id}>
                          <Pencil size={16} />
                        </Button>
                      </div>
                      <Button type="button" variant="ghost" size="icon" className="bill-delete-button receivable-delete-button" title="Excluir conta a receber" aria-label="Excluir conta a receber" onClick={() => setDeletingReceivable(transaction.id)} disabled={busyReceivable === transaction.id}>
                        <Trash2 size={16} />
                      </Button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="receivable-empty">Nenhuma conta a receber cadastrada para este mês.</div>
            )}
            <div className="receivable-footer"><span>Entradas pendentes não entram no saldo até serem recebidas.</span><Link to="/lancar" search={{ type: "recebimento", receivable: true }}>Adicionar a receber <ArrowUpRight size={13} /></Link></div>
          </div>
          {bills.length > 0 && (
            <div className="bill-actions">
              <Button variant={allPaid ? "outline" : "default"} onClick={() => void settleAll()} disabled={bulkBusy || !!busyBill}>
                {bulkBusy ? "Atualizando contas…" : allPaid ? "Desfazer todas as baixas" : "Dar baixa em todas as pendentes"}
              </Button>
            </div>
          )}
        </div>
      </section>

      <div className="dashboard-grid month-detail-grid">
        <section>
          <SectionHeading title="Orçamento do plano" aside={<span>COMPARATIVO</span>} />
          <div className="panel budget-panel month-budget-panel">
            <p className="budget-eyebrow"><CalendarDays size={14} /><span className="capitalize">{monthName(month)}</span></p>
            <div className="budget-line"><span>Receita prevista</span><strong>{money(plannedIncome)}</strong></div>
            <div className="budget-line"><span>Despesas previstas</span><strong>− {money(plannedExpenses)}</strong></div>
            <div className="budget-line"><span>Depósito planejado</span><strong>− {money(planDeposit)}</strong></div>
            <div className={`budget-line total ${planRemaining < 0 ? "is-negative" : ""}`}>
              <span>Sobra após depósito</span><strong>{money(planRemaining)}</strong>
            </div>
            <p className="budget-note">{monthlyPlan ? "Valores planejados cadastrados para este mês." : <>Nenhum orçamento cadastrado para este mês. <Link to="/orcamento" search={{ month }}>Criar orçamento</Link></>}</p>
          </div>
        </section>

        <section>
          <SectionHeading title="Por categoria" aside={<span>DESPESAS PREVISTAS</span>} />
          <div className="panel categories-panel month-categories-panel">
            {cats.length ? (
              <>
                {cats.map((item) => (
                  <div className="category-row" key={item.category}>
                    <span className="category-name"><span className="category-dot" />{item.category}</span>
                    <div className="category-bar"><span style={{ width: `${(item.amount / Math.max(...cats.map((entry) => entry.amount))) * 100}%` }} /></div>
                    <strong>{money(item.amount)}</strong>
                  </div>
                ))}
                <div className="category-total"><span>Total previsto</span><strong>{money(catsTotal)}</strong></div>
              </>
            ) : (
              <Empty
                title="Sem categorias previstas"
                description="Cadastre as despesas do mês no seu orçamento para visualizar a distribuição."
                action={
                  <Button variant="outline" asChild>
                    <Link to="/orcamento" search={{ month }}>
                      <Plus size={16} /> Criar orçamento
                    </Link>
                  </Button>
                }
              />
            )}
          </div>
        </section>
      </div>

      <section className="transactions-section month-payments-section">
        <SectionHeading title="Receitas do mês" aside={<span>ENTRADAS CONFIRMADAS</span>} />
        <div className="panel income-panel">
          <div className="income-panel-total">
            <span>Total recebido</span>
            <strong>{money(incomeTotal)}</strong>
          </div>
          {incomeTransactions.length ? (
            <div className="transaction-list">
              {incomeTransactions.map((transaction) => (
                <div className="transaction-row month-payment-row income-entry-row" key={transaction.id}>
                  <span className="transaction-icon tone-recebimento"><TrendingUp size={17} /></span>
                  <div className="transaction-info">
                    <strong>{transaction.description || (transaction.type === "bonus" ? "Bônus" : "Recebimento")}</strong>
                    <span>{transaction.type === "bonus" ? "Bônus" : "Recebido"} em {dateValue(transaction.date).toLocaleDateString("pt-BR")}</span>
                  </div>
                  <strong className="transaction-value income-entry-value">+ {money(transaction.amount)}</strong>
                  <div className="income-entry-actions">
                    <Button variant="ghost" size="icon" title="Duplicar receita" aria-label="Duplicar receita" onClick={() => openDuplicate(transaction)}>
                      <Copy size={15} />
                    </Button>
                    <Button variant="ghost" size="icon" title="Editar receita" aria-label="Editar receita" onClick={() => openEdit(transaction)}>
                      <Pencil size={15} />
                    </Button>
                    <Button variant="ghost" size="icon" title="Excluir receita" aria-label="Excluir receita" onClick={() => setDeletingIncome(transaction.id)}>
                      <Trash2 size={15} />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="no-payments-empty">Ainda não há receitas registradas neste mês.</div>
          )}
        </div>
      </section>

      <Dialog open={!!editingEntry} onOpenChange={(open) => { if (!open && !savingEdit) setEditingEntry(null); }}>
        <DialogContent className="income-edit-dialog">
          <DialogTitle>{editingEntry ? `${duplicatingEntry ? "Duplicar" : "Editar"} ${typeLabels[editingEntry.type].toLowerCase()}` : "Editar lançamento"}</DialogTitle>
          <DialogDescription>{duplicatingEntry ? "Cópia com a data de hoje — confira descrição, valor e data. Nada é salvo até você confirmar; o lançamento original não muda." : <>Atualize a descrição, o valor, a data{editingEntry?.type === "despesa" ? " e a categoria" : ""} deste lançamento.</>}</DialogDescription>
          <form className="income-edit-form" onSubmit={async (event) => {
            event.preventDefault();
            if (!editingEntry) return;
            const amount = parseDecimal(editAmount);
            const isBillPayment = isBillSettlement(editingEntry);
            const editingReceivable = isReceivable(editingEntry);
            if ((!isBillPayment && !editDescription.trim()) || !Number.isFinite(amount) || amount <= 0 || !editDate) return;
            if (editingReceivable && !editSource.trim()) return;
            setSavingEdit(true);
            try {
              if (duplicatingEntry) {
                const saved = editingReceivable
                  ? await p.addReceivableInstallments(
                      {
                        date: editDate,
                        amount,
                        source: editSource.trim(),
                        description: editDescription.trim(),
                      },
                      1,
                    )
                  : await p.add(
                      {
                        description: editDescription.trim(),
                        amount,
                        date: editDate,
                        type: editingEntry.type,
                        category: editingEntry.type === "despesa" ? editCategory : null,
                      },
                      false,
                      duplicatePayment(editingEntry),
                    );
                if (saved) setEditingEntry(null);
                return;
              }
              if (editingReceivable) {
                await p.updateReceivable(
                  editingEntry.id,
                  {
                    date: editDate,
                    amount,
                    source: editSource.trim(),
                    description: editDescription.trim(),
                  },
                  editApplyFuture,
                );
                setEditingEntry(null);
                return;
              }
              await p.updateTransaction(editingEntry.id, {
                description: isBillPayment ? editingEntry.description : editDescription.trim(),
                amount,
                date: editDate,
                type: editingEntry.type,
                category: editingEntry.type === "despesa" ? editCategory : null,
              });
              // Aprende com a correção de categoria (regras por usuário).
              if (p.user && editingEntry.type === "despesa" && editCategory !== editingEntry.category) {
                const rules = loadCategorizationRules(p.user.id);
                saveCategorizationRules(
                  p.user.id,
                  learnFromCorrection(editDescription.trim(), editingEntry.category, editCategory, rules),
                );
              }
              setEditingEntry(null);
            } catch {
              // O provider já informa o erro; mantém a edição aberta para nova tentativa.
            } finally {
              setSavingEdit(false);
            }
          }}>
            {editingEntry?.type === "despesa" ? (
              <label>
                Categoria
                <select value={editCategory} onChange={(event) => setEditCategory(event.target.value as (typeof categories)[number])}>
                  {categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
            ) : null}
            {editingEntry && isReceivable(editingEntry) ? (
              <>
                <label>Fonte do recebimento<input value={editSource} onChange={(event) => setEditSource(event.target.value)} maxLength={120} required /></label>
                {!duplicatingEntry &&
                normalizeTransaction(editingEntry).installment &&
                findFutureReceivableInstallments(p.transactions, editingEntry.id).length > 1 ? (
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={editApplyFuture}
                      onChange={(event) => setEditApplyFuture(event.target.checked)}
                    />
                    Aplicar valor, fonte e descrição também às parcelas futuras pendentes
                  </label>
                ) : null}
              </>
            ) : null}
            {editingEntry && isBillSettlement(editingEntry) ? (
              <p className="subtle-note">A descrição desta baixa é gerada a partir da conta e não pode ser alterada — edite valor, data ou categoria.</p>
            ) : (
              <label>Descrição<input value={editDescription} onChange={(event) => setEditDescription(event.target.value)} maxLength={120} required /></label>
            )}
            <div className="income-edit-fields">
              <label>Valor (R$)<input inputMode="decimal" value={editAmount} onChange={(event) => setEditAmount(event.target.value)} required /></label>
              <label>Data<input type="date" value={editDate} onChange={(event) => setEditDate(event.target.value)} required /></label>
            </div>
            <div className="income-edit-actions">
              <Button type="button" variant="outline" onClick={() => setEditingEntry(null)} disabled={savingEdit}>Cancelar</Button>
              <Button type="submit" disabled={savingEdit}>{savingEdit ? "Salvando…" : duplicatingEntry ? "Salvar cópia" : "Salvar alterações"}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={detailBill !== null} onOpenChange={(open) => { if (!open) setDetailBill(null); }}>
        <DialogContent className="invoice-detail-dialog">
          <DialogTitle>{detailBill ? `Detalhe — ${detailBill.label ?? detailBill.category}` : "Detalhe da fatura"}</DialogTitle>
          <DialogDescription>
            {detail
              ? `Composição da fatura de ${monthName(month)} — o que é previsto e o que veio das compras.`
              : "Não foi possível montar o detalhe desta fatura."}
          </DialogDescription>
          {detail && (
            <div className="form-stack">
              <div className="budget-line total">
                <span>Total · {detail.dueDate ? `vencimento ${dateValue(detail.dueDate).toLocaleDateString("pt-BR")}` : "sem vencimento"}</span>
                <strong>{money(detail.total)}</strong>
              </div>
              {detail.planned && (
                <div className="budget-line">
                  <span>Prevista no orçamento ({detail.planned.category})</span>
                  <strong>{money(detail.planned.amount)}</strong>
                </div>
              )}
              {detail.purchases.length > 0 && (
                <>
                  <p className="subtle-note">Compras no cartão ({money(detail.purchasesTotal)})</p>
                  {detail.purchases.map((item) => (
                    <div className="budget-line" key={item.transaction.id}>
                      <span>
                        {item.transaction.description || item.transaction.category || "Compra"}
                        {item.installmentsTotal > 1 ? ` — parcela ${item.installmentNumber}/${item.installmentsTotal}` : ""}
                        {` · ${dateValue(item.transaction.date).toLocaleDateString("pt-BR")}`}
                      </span>
                      <strong>{money(item.installmentAmount)}</strong>
                    </div>
                  ))}
                </>
              )}
              {detail.registeredTotal > detail.purchasesTotal && (
                <div className="budget-line">
                  <span>Fatura registrada (difere das compras lançadas no app)</span>
                  <strong>{money(detail.registeredTotal)}</strong>
                </div>
              )}
              <div className="income-edit-actions">
                <Button type="button" variant="outline" onClick={() => downloadDetailCsv(detail)}>
                  <Download size={15} /> Exportar CSV
                </Button>
                <Button type="button" onClick={() => shareDetailWhatsApp(detail)}>
                  <MessageCircle size={15} /> Compartilhar no WhatsApp
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <TransactionSearch transactions={p.transactions} onEdit={openEdit} onDuplicate={openDuplicate} />

      <section className="transactions-section month-payments-section">
        <SectionHeading title="Despesas do mês" aside={<span>SAÍDAS CONFIRMADAS</span>} />
        <div className="panel income-panel">
          <div className="income-panel-total">
            <span>Total gasto no mês</span>
            <strong>{money(expenseTotal)}</strong>
          </div>
          {monthExpenses.length ? (
            <div className="transaction-list">
              {monthExpenses.map((transaction) => (
                <div className="transaction-row month-payment-row" key={transaction.id}>
                  <span className="transaction-icon tone-despesa"><ArrowUpRight size={17} /></span>
                  <div className="transaction-info">
                    <strong>{isBillSettlement(transaction) ? transaction.category : (transaction.description || transaction.category)}</strong>
                    <span>{isBillSettlement(transaction) ? "Pago em " : ""}{dateValue(transaction.date).toLocaleDateString("pt-BR")}</span>
                  </div>
                  <strong className="transaction-value month-payment-value">− {money(transaction.amount)}</strong>
                  <div className="income-entry-actions">
                    {canDuplicateTransaction(transaction) ? (
                      <Button variant="ghost" size="icon" title="Duplicar despesa" aria-label={`Duplicar despesa ${transaction.category ?? ""}`} onClick={() => openDuplicate(transaction)}>
                        <Copy size={15} />
                      </Button>
                    ) : null}
                    <Button variant="ghost" size="icon" title="Editar despesa" aria-label={`Editar despesa ${transaction.category ?? ""}`} onClick={() => openEdit(transaction)}>
                      <Pencil size={15} />
                    </Button>
                    <Button variant="ghost" size="icon" title="Excluir despesa" aria-label={`Excluir despesa ${transaction.category ?? ""}`} onClick={() => setDeletingPayment(transaction.id)}>
                      <Trash2 size={15} />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="no-payments-empty">Ainda sem saídas neste mês.</div>
          )}
        </div>
        <Confirm
          open={!!deletingBill}
          onOpenChange={(open) => { if (!open) setDeletingBill(null); }}
          title={(() => {
            // Despesa compartilhada: o aviso dos a receber vinculados fica
            // no título, não na descrição — as linhas da descrição são do
            // #31/#32 e tocá-las conflitaria o merge; mover para a descrição
            // num follow-up depois do merge (aí as linhas já são da main).
            const note = linkedReceivablesNote(p.transactions, p.creditCards, deletingBill, month);
            return note ? `Excluir despesa do mês?${note}` : "Excluir despesa do mês?";
          })()}
          description={(() => {
            if (!deletingBill) return "Esta ação não pode ser desfeita.";
            const budget = p.budgets.find((item) => item.month === month);
            const isPlanned =
              !deletingBill.cardId && !!budget && deletingBill.category in budget.planned_expenses;
            const paidNote = paidSettlementFor(deletingBill)
              ? " O lançamento que marcou esta conta como paga também será excluído."
              : "";
            const displayName = deletingBill.label ?? deletingBill.category;
            // A fatura É a soma das compras no cartão: avisa que as compras
            // que a compõem neste mês saem junto (parcelada sai por inteiro).
            const cardNote = deletingBill.cardId
              ? " As compras no cartão que compõem esta fatura neste mês serão excluídas junto — uma compra parcelada sai por inteiro, com todas as parcelas."
              : "";
            // Linha fundida: a prevista do orçamento sai junto, senão ela
            // reapareceria sozinha no mês.
            const plannedNote = deletingBill.plannedCategory
              ? ` A categoria “${deletingBill.plannedCategory}” também será removida do orçamento de ${monthName(month)}.`
              : "";
            return isPlanned
              ? `A categoria “${displayName}” será removida do orçamento de ${monthName(month)}.${paidNote} Esta ação não pode ser desfeita.`
              : `A fatura “${displayName}” de ${monthName(month)} será excluída.${cardNote}${plannedNote}${paidNote} Esta ação não pode ser desfeita.`;
          })()}
          label="Excluir despesa"
          onConfirm={async () => {
            if (!deletingBill) return;
            const payment = paidSettlementFor(deletingBill);
            const budget = p.budgets.find((item) => item.month === month);
            const isPlanned =
              !deletingBill.cardId && !!budget && deletingBill.category in budget.planned_expenses;
            if (deletingBill.cardId) {
              // Fatura de um cartão: exclui as faturas registradas desse
              // cartão no mês (e a baixa, se houver) — não as dos outros
              // cartões — E as compras no cartão que compõem o total
              // derivado. A linha é o maior entre a fatura registrada e o
              // derivado: sem apagar as compras, a linha voltava no
              // refetch; e quando não havia fatura registrada, a exclusão
              // não apagava nada e fechava em silêncio.
              const card = p.creditCards.find((item) => item.id === deletingBill.cardId);
              // Mesmo mês de referência e mesmo filtro por vencimento da
              // montagem das contas: sem isso a exclusão voltaria a não
              // achar nada (ou a apagar o mês errado) depois da mudança
              // para o mês do vencimento.
              const reference = card ? referenceMonthForDueMonth(month, card) : month;
              const cardInvoices = dueMonthInvoices(p.creditCardInvoices, month).filter(
                (item) => item.card_id === deletingBill.cardId,
              );
              const purchases = card ? cardInvoiceTransactions(p.transactions, card, reference) : [];
              const purchaseIds = purchases
                .map((item) => item.id)
                .filter((id) => id !== payment?.id);
              if (cardInvoices.length === 0 && purchaseIds.length === 0 && !payment && !deletingBill.plannedCategory) {
                toast.info("Não há fatura registrada nem compras neste mês para excluir.");
              } else {
                for (const invoice of cardInvoices)
                  await p.removeInvoice(invoice.id, { silent: true });
                for (const id of purchaseIds) await p.remove(id, { silent: true });
                if (payment) await p.remove(payment.id, { silent: true });
                // Linha fundida: a prevista some junto, senão ela
                // reapareceria sozinha no mês.
                if (deletingBill.plannedCategory) {
                  await p.removeBudgetCategory(month, deletingBill.plannedCategory);
                }
                toast.success("Fatura excluída.");
              }
            } else if (isPlanned) {
              // Confere antes de apagar qualquer coisa: antes, a baixa era
              // apagada e só depois vinha "despesa não encontrada neste
              // orçamento" — e a conta ficava sem a baixa.
              await p.removeBudgetCategory(month, deletingBill.category);
              if (payment) await p.remove(payment.id);
            } else {
              // Conta vinda da fatura do cartão (ex.: "Fatura C6"): não
              // existe no orçamento — exclui as faturas do mês (e a baixa,
              // se houver) em vez de procurar a categoria no orçamento.
              for (const invoice of dueMonthInvoices(p.creditCardInvoices, month)) await p.removeInvoice(invoice.id);
              if (payment) await p.remove(payment.id);
            }
            setDeletingBill(null);
          }}
        />
        <Dialog
          open={!!deletingReceivable}
          onOpenChange={(open) => { if (!open) setDeletingReceivable(null); }}
        >
          <DialogContent className="confirm-dialog">
            <DialogTitle>Excluir conta a receber?</DialogTitle>
            <DialogDescription>
              {(() => {
                const item = receivables.find((transaction) => transaction.id === deletingReceivable);
                if (!item) return "Esta ação não pode ser desfeita.";
                const details = normalizeTransaction(item);
                const future = findFutureReceivableInstallments(p.transactions, item.id);
                const label = details.installment
                  ? `${details.source ?? "Fonte não informada"} — parcela ${details.installment.index}/${details.installment.total}`
                  : details.cleanDescription;
                return future.length > 1
                  ? `${label} · ${money(item.amount)}. Você pode excluir só esta parcela ou esta e as ${future.length - 1} futuras pendentes. As já recebidas não são tocadas.`
                  : `${label} · Fonte: ${details.source ?? "Fonte não informada"} · ${money(item.amount)}. Esta conta será removida.`;
              })()}
            </DialogDescription>
            <div className="confirm-actions">
              <Button variant="outline" onClick={() => setDeletingReceivable(null)}>
                Cancelar
              </Button>
              {deletingReceivable &&
              findFutureReceivableInstallments(p.transactions, deletingReceivable).length > 1 ? (
                <>
                  <Button
                    variant="outline"
                    onClick={async () => {
                      await p.removeReceivableInstallments(deletingReceivable, "one");
                      setDeletingReceivable(null);
                    }}
                  >
                    Só esta parcela
                  </Button>
                  <Button
                    variant="destructive"
                    onClick={async () => {
                      await p.removeReceivableInstallments(deletingReceivable, "future");
                      setDeletingReceivable(null);
                    }}
                  >
                    Esta e as futuras
                  </Button>
                </>
              ) : (
                <Button
                  variant="destructive"
                  onClick={async () => {
                    if (deletingReceivable)
                      await p.removeReceivableInstallments(deletingReceivable, "one");
                    setDeletingReceivable(null);
                  }}
                >
                  Excluir conta
                </Button>
              )}
            </div>
          </DialogContent>
        </Dialog>
        <Confirm
          open={!!deletingIncome}
          onOpenChange={(open) => { if (!open) setDeletingIncome(null); }}
          title="Excluir receita?"
          description={(() => {
            const item = incomeTransactions.find((transaction) => transaction.id === deletingIncome);
            return item ? `${item.description || "Receita"} • ${money(item.amount)}. Esta entrada será removida do seu histórico.` : "Esta ação não pode ser desfeita.";
          })()}
          label="Excluir receita"
          onConfirm={async () => {
            if (deletingIncome) await p.remove(deletingIncome);
            setDeletingIncome(null);
          }}
        />
        <Confirm
          open={!!deletingPayment}
          onOpenChange={(open) => { if (!open) setDeletingPayment(null); }}
          title="Excluir despesa?"
          description={(() => {
            const item = monthExpenses.find((transaction) => transaction.id === deletingPayment);
            if (!item) return "Esta ação não pode ser desfeita.";
            const label = isBillSettlement(item) ? (item.category ?? "Despesa") : (item.description || item.category || "Despesa");
            return `${label} • ${money(item.amount)}.${isBillSettlement(item) ? " A baixa desta conta também será removida." : ""} Esta ação não pode ser desfeita.`;
          })()}
          onConfirm={async () => {
            if (deletingPayment) await p.remove(deletingPayment);
            setDeletingPayment(null);
          }}
        />
        <div className="month-new-entry">
          <Button variant="outline" asChild><Link to="/lancar"><Plus size={16} /> Novo lançamento</Link></Button>
        </div>
      </section>
      <Disclosure
        panel
        ariaLabel="Resumo do dia"
        title={
          <>
            <Sparkles size={17} />
            {summary.headline}
          </>
        }
        aside={<span>{money(summary.spentMonth)} gastos no mês</span>}
        defaultOpen
      >
        <div className="reserve-details">
          <div>
            <span>Gasto hoje</span>
            <strong>{money(summary.spentToday)}</strong>
          </div>
          <div>
            <span>Gasto no mês</span>
            <strong>{money(summary.spentMonth)}</strong>
          </div>
          <div>
            <span>Aporte faltante</span>
            <strong>{money(summary.depositMissing)}</strong>
          </div>
          <div>
            <span>Contas a vencer</span>
            <strong>{summary.billsDue}</strong>
          </div>
          <div>
            <span>Meta prevista</span>
            <strong>{summary.goalMonth ? monthName(summary.goalMonth) : "Sem previsão"}</strong>
          </div>
        </div>
        <ul className="list-disc pl-5 text-sm">
          {summary.highlights.map((highlight, i) => (
            <li key={i}>{highlight}</li>
          ))}
        </ul>
      </Disclosure>

      <Disclosure
        panel
        ariaLabel="Recomendações"
        title="Recomendações"
        aside={
          <span>
            {recommendations.length
              ? `${recommendations.length} ${recommendations.length === 1 ? "sugestão" : "sugestões"}`
              : "Tudo em dia"}
          </span>
        }
        defaultOpen={recommendations.length === 0}
      >
        {recommendations.length ? (
          <div className="statement-list">
            {recommendations.map((rec) => (
              <div className="panel settings-panel" key={rec.id}>
                <h3 className="font-semibold">{rec.title}</h3>
                <p className="subtle-note">{rec.reason}</p>
                <p className="subtle-note">
                  <strong>Impacto:</strong> {rec.impact}
                </p>
                <div className="settings-action">
                  {rec.action.kind === "open_route" ? (
                    <Button size="sm" asChild>
                      <Link to={rec.action.to}>
                        {rec.action.label} <ArrowUpRight size={14} />
                      </Link>
                    </Button>
                  ) : rec.action.kind === "categorize_pending" ? (
                    <Button size="sm" asChild>
                      <Link to="/banco">
                        Revisar importações <ArrowUpRight size={14} />
                      </Link>
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => void apply(rec)}>
                      <Check size={15} /> Aplicar
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => dismiss(rec.id)}>
                    <X size={15} /> Descartar
                  </Button>
                </div>
                <p className="subtle-note">Ação reversível — nada é feito sem a sua aprovação.</p>
              </div>
            ))}
          </div>
        ) : (
          <Empty
            title="Nenhuma recomendação agora"
            description="Tudo em dia por aqui. Quando houver algo a sugerir — aporte faltando, gasto acima da média ou importação pendente — aparece nesta tela."
            action={
              <Button variant="outline" asChild>
                <Link to="/projecao">
                  Ver projeção <ArrowUpRight size={14} />
                </Link>
              </Button>
            }
          />
        )}
      </Disclosure>

      <Confirm
        open={depositConfirm !== null}
        onOpenChange={(open) => {
          if (!open && !applying) setDepositConfirm(null);
        }}
        title="Ajustar o depósito planejado?"
        description={
          depositConfirm?.action.kind === "set_deposit"
            ? `O depósito mensal planejado passa a ser ${money(depositConfirm.action.monthly_deposit)}. Isso muda a projeção da meta — e você pode voltar atrás em Ajustes quando quiser.`
            : ""
        }
        label={applying ? "Salvando…" : "Ajustar depósito"}
        onConfirm={confirmDeposit}
      />
      <CloudNotice />
    </>
  );
}

/**
 * Aviso da exclusão em cascata de despesa compartilhada: os a receber
 * vinculados à despesa saem junto (a exclusão é no provider). Texto vazio
 * quando não há nenhum — o diálogo então fica igual ao do PR #32.
 * O mês exibido é o mês do vencimento da fatura (#31): as compras que a
 * compõem são as do mês de referência correspondente, pela mesma regra da
 * montagem das contas (`referenceMonthForDueMonth`).
 * Fica no fim do arquivo (e não junto ao diálogo) de propósito: as
 * linhas do diálogo são do #31/#32 e o aviso entra pelo título, não
 * pela descrição — ver o `title` do Confirm de exclusão.
 */
function linkedReceivablesNote(
  transactions: Transaction[],
  creditCards: { id: string; closing_day: number; due_day: number }[],
  bill: Bill | null,
  month: string,
): string {
  if (!bill) return "";
  const linked: Transaction[] = [];
  if (bill.cardId) {
    const card = creditCards.find((item) => item.id === bill.cardId);
    if (card) {
      const reference = referenceMonthForDueMonth(month, card);
      for (const purchase of cardInvoiceTransactions(transactions, card, reference)) {
        linked.push(...findLinkedReceivables(transactions, purchase.id));
      }
    }
  } else {
    for (const expense of transactions) {
      if (expense.type === "despesa" && expense.category === bill.category && expense.date.slice(0, 7) === month) {
        linked.push(...findLinkedReceivables(transactions, expense.id));
      }
    }
  }
  return linked.length > 0
    ? ` Também serão excluídos os a receber vinculados a esta despesa (${money(linked.reduce((sum, t) => sum + t.amount, 0))}).`
    : "";
}
