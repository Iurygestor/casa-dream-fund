import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { ChevronLeft, ChevronRight, Copy, Plus, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePlan, type MonthlyBudget } from "@/components/plan/provider";
import { PageHeading, CloudNotice } from "@/components/plan/shared";
import { budgetSummary, incomeSourcesMatchIncome, sumRecordValues } from "@/lib/budget";
import {
  categories,
  isoDate,
  money,
  monthName,
  monthSchema,
  parseDecimal,
  shiftMonth,
} from "@/lib/finance";
import { pageHead } from "@/lib/metadata";
import { toast } from "sonner";

export const Route = createFileRoute("/orcamento")({
  validateSearch: (search: Record<string, unknown>): { month?: string } => {
    const p = monthSchema.safeParse(search["month"]);
    return p.success ? { month: p.data } : {};
  },
  head: () =>
    pageHead(
      "Orçamento mensal",
      "Cadastre a receita prevista, as origens de receita e as despesas previstas do mês.",
    ),
  component: BudgetPage,
});

const fmt = (value: number) => String(value).replace(".", ",");
const num = (raw: string) => {
  const parsed = parseDecimal(raw);
  return Number.isFinite(parsed) ? parsed : 0;
};

type SourceRow = { key: string; name: string; amount: string };
const newSource = (): SourceRow => ({
  key: Math.random().toString(36).slice(2),
  name: "",
  amount: "",
});

function BudgetPage() {
  const search = Route.useSearch(),
    navigate = Route.useNavigate(),
    month = search.month ?? isoDate().slice(0, 7);
  return (
    <BudgetForm
      key={month}
      month={month}
      onMonthChange={(next) => navigate({ to: "/orcamento", search: { month: next } })}
    />
  );
}

function BudgetForm({
  month,
  onMonthChange,
}: {
  month: string;
  onMonthChange: (month: string) => void;
}) {
  const p = usePlan();
  const existing = p.budgets.find((item) => item.month === month);
  const previous = p.budgets.find((item) => item.month === shiftMonth(month, -1));
  const [income, setIncome] = useState(existing ? fmt(existing.planned_income) : "");
  const [sources, setSources] = useState<SourceRow[]>(() =>
    Object.entries(existing?.planned_income_sources ?? {}).map(([name, amount]) => ({
      key: Math.random().toString(36).slice(2),
      name,
      amount: fmt(amount),
    })),
  );
  const [expenses, setExpenses] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      categories.map((category) => [
        category,
        existing?.planned_expenses[category] ? fmt(existing.planned_expenses[category]!) : "",
      ]),
    ),
  );
  const [saving, setSaving] = useState(false);

  const plannedIncome = num(income);
  const expenseValues = Object.fromEntries(
    categories
      .map((category) => [category, num(expenses[category] ?? "")] as const)
      .filter(([, value]) => value > 0),
  );
  const totalExpenses = sumRecordValues(expenseValues);
  const sourceValues = Object.fromEntries(
    sources
      .filter((row) => row.name.trim() && num(row.amount) > 0)
      .map((row) => [row.name.trim(), num(row.amount)] as const),
  );
  const sourcesTotal = sumRecordValues(sourceValues);
  const hasSources = sources.some((row) => row.name.trim() || row.amount.trim());
  const sourcesMatch = !hasSources || incomeSourcesMatchIncome(plannedIncome, sourceValues);
  const summary = budgetSummary(month, p.settings, plannedIncome, expenseValues);

  const loadBudget = (budget: MonthlyBudget) => {
    setIncome(fmt(budget.planned_income));
    setSources(
      Object.entries(budget.planned_income_sources ?? {}).map(([name, amount]) => ({
        key: Math.random().toString(36).slice(2),
        name,
        amount: fmt(amount),
      })),
    );
    setExpenses(
      Object.fromEntries(
        categories.map((category) => [
          category,
          budget.planned_expenses[category] ? fmt(budget.planned_expenses[category]!) : "",
        ]),
      ),
    );
  };

  const copyPrevious = () => {
    if (!previous) {
      toast.error(`Não há orçamento cadastrado para ${monthName(shiftMonth(month, -1))}.`);
      return;
    }
    loadBudget(previous);
    toast.success(`Orçamento de ${monthName(shiftMonth(month, -1))} copiado.`);
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const parsedIncome = parseDecimal(income);
    if (!income.trim() || !Number.isFinite(parsedIncome) || parsedIncome < 0) {
      toast.error("Informe uma receita prevista válida (zero ou maior).");
      return;
    }
    for (const category of categories) {
      const raw = (expenses[category] ?? "").trim();
      if (raw && (!Number.isFinite(parseDecimal(raw)) || parseDecimal(raw) < 0)) {
        toast.error(`Valor inválido em ${category}.`);
        return;
      }
    }
    const names = new Set<string>();
    for (const row of sources) {
      if (!row.name.trim() && !row.amount.trim()) continue;
      if (!row.name.trim() || row.name.trim().length > 100) {
        toast.error("Informe o nome de cada origem de receita (até 100 caracteres).");
        return;
      }
      if (names.has(row.name.trim())) {
        toast.error(`Origem de receita repetida: ${row.name.trim()}.`);
        return;
      }
      names.add(row.name.trim());
      const amount = parseDecimal(row.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        toast.error(`Informe um valor maior que zero para a origem “${row.name.trim()}”.`);
        return;
      }
    }
    if (hasSources && !incomeSourcesMatchIncome(parsedIncome, sourceValues)) {
      toast.error(
        `A soma das origens de receita (${money(sourcesTotal)}) deve ser igual à receita prevista (${money(parsedIncome)}).`,
      );
      return;
    }
    setSaving(true);
    try {
      await p.saveBudget(month, {
        planned_income: parsedIncome,
        planned_expenses: expenseValues,
        planned_income_sources: sourceValues,
      });
    } catch {
      // O provider já informa o erro; mantém o formulário aberto.
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeading
        eyebrow="PLANEJE O MÊS"
        title="Orçamento mensal"
        description="Defina quanto deve entrar, de onde vem e quanto vai para cada despesa. A sobra considera o depósito planejado na reserva."
        action={
          <div className="month-selector">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Mês anterior"
              onClick={() => onMonthChange(shiftMonth(month, -1))}
            >
              <ChevronLeft size={17} />
            </Button>
            <span>{monthName(month)}</span>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Próximo mês"
              onClick={() => onMonthChange(shiftMonth(month, 1))}
            >
              <ChevronRight size={17} />
            </Button>
          </div>
        }
      />
      <div className="form-layout">
        <section className="panel form-panel">
          <form className="form-stack" onSubmit={save}>
            <div className="budget-form-actions">
              <Button
                type="button"
                variant="outline"
                onClick={copyPrevious}
                disabled={!previous || saving}
              >
                <Copy size={15} />
                Copiar mês anterior
              </Button>
              {!previous && (
                <span className="subtle-note">Sem orçamento no mês anterior para copiar.</span>
              )}
            </div>
            <label>
              Receita prevista (R$)
              <input
                inputMode="decimal"
                value={income}
                onChange={(event) => setIncome(event.target.value)}
                placeholder="0,00"
                required
              />
            </label>
            <div>
              <div className="field-label">
                Origens de receita
                <p className="subtle-note">
                  De onde vem a receita prevista. Quando há origens, a soma delas precisa bater com
                  a receita prevista — soma atual: {money(sourcesTotal)}.
                </p>
              </div>
              <div className="form-stack">
                {sources.map((row) => (
                  <div className="budget-source-row" key={row.key}>
                    <label>
                      Origem
                      <input
                        value={row.name}
                        onChange={(event) =>
                          setSources((rows) =>
                            rows.map((item) =>
                              item.key === row.key ? { ...item, name: event.target.value } : item,
                            ),
                          )
                        }
                        maxLength={100}
                        placeholder="Ex.: Salário"
                      />
                    </label>
                    <label>
                      Valor (R$)
                      <input
                        inputMode="decimal"
                        value={row.amount}
                        onChange={(event) =>
                          setSources((rows) =>
                            rows.map((item) =>
                              item.key === row.key ? { ...item, amount: event.target.value } : item,
                            ),
                          )
                        }
                        placeholder="0,00"
                      />
                    </label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      title="Remover origem"
                      aria-label={`Remover origem ${row.name || "de receita"}`}
                      onClick={() =>
                        setSources((rows) => rows.filter((item) => item.key !== row.key))
                      }
                    >
                      <Trash2 size={16} />
                    </Button>
                  </div>
                ))}
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setSources((rows) => [...rows, newSource()])}
                  >
                    <Plus size={15} />
                    Adicionar origem
                  </Button>
                </div>
                {hasSources && !sourcesMatch && (
                  <p className="form-message" role="alert">
                    A soma das origens ({money(sourcesTotal)}) precisa ser igual à receita prevista
                    ({money(plannedIncome)}).
                  </p>
                )}
              </div>
            </div>
            <div>
              <div className="field-label">
                Despesas previstas por categoria
                <p className="subtle-note">Deixe em branco as categorias sem despesa neste mês.</p>
              </div>
              <div className="settings-fields">
                {categories.map((category) => (
                  <div className="budget-expense-row" key={category}>
                    <label>
                      {category} (R$)
                      <input
                        inputMode="decimal"
                        value={expenses[category] ?? ""}
                        onChange={(event) =>
                          setExpenses((current) => ({ ...current, [category]: event.target.value }))
                        }
                        placeholder="0,00"
                      />
                    </label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      title={`Remover ${category} do orçamento`}
                      aria-label={`Remover ${category} do orçamento`}
                      disabled={!(expenses[category] ?? "").trim()}
                      onClick={() => setExpenses((current) => ({ ...current, [category]: "" }))}
                    >
                      <Trash2 size={16} />
                    </Button>
                  </div>
                ))}
              </div>
            </div>
            <Button size="lg" type="submit" disabled={saving || p.loading}>
              <Save size={17} />
              {saving ? "Salvando…" : existing ? "Salvar alterações" : "Salvar orçamento"}
            </Button>
          </form>
        </section>
        {/* No celular o resumo sobe para antes do formulário: a sobra é o
            número que orienta o preenchimento (só `order` no CSS). */}
        <section className="budget-summary">
          <div className="panel budget-panel">
            <p className="budget-eyebrow">
              <span className="capitalize">{monthName(month)}</span>
            </p>
            <div className="budget-line">
              <span>Receita prevista</span>
              <strong>{money(summary.income)}</strong>
            </div>
            <div className="budget-line">
              <span>Despesas previstas</span>
              <strong>− {money(summary.expenses)}</strong>
            </div>
            <div className="budget-line">
              <span>Depósito planejado</span>
              <strong>− {money(summary.deposit)}</strong>
            </div>
            <div className={`budget-line total ${summary.remaining < 0 ? "is-negative" : ""}`}>
              <span>Sobra após depósito</span>
              <strong>{money(summary.remaining)}</strong>
            </div>
            <p className="budget-note">
              {existing
                ? "Orçamento cadastrado para este mês — edite e salve para atualizar."
                : "Nenhum orçamento cadastrado para este mês ainda."}
            </p>
            <p className="budget-note">
              Total previsto em despesas: {money(totalExpenses)} ·{" "}
              <Link to="/" search={{ month }}>
                Ver o mês no início
              </Link>
            </p>
          </div>
        </section>
      </div>
      <CloudNotice />
    </>
  );
}
