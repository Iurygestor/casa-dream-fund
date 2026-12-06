import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Sparkles, Check, X, ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePlan } from "@/components/plan/provider";
import { TextExpenseChat } from "@/components/plan/text-expense-chat";
import { loadAgentFabState, showAgentFab } from "@/components/plan/agent-fab";
import { PageHeading, SectionHeading, Empty, CloudNotice, Confirm } from "@/components/plan/shared";
import { money, monthName } from "@/lib/finance";
import { pageHead } from "@/lib/metadata";
import { computeReminders } from "@/lib/reminders";
import {
  buildRecommendations,
  dailySummary,
  dismissRecommendation,
  filterDismissed,
  loadDismissedRecommendationIds,
  type Recommendation,
} from "@/lib/agent";
import { loadImportedTransactions } from "@/lib/bank-ingestion";
import {
  learnFromCorrection,
  loadCategorizationRules,
  saveCategorizationRules,
} from "@/lib/categorization";
import { toast } from "sonner";

export const Route = createFileRoute("/agente")({
  head: () =>
    pageHead(
      "Agente",
      "Resumo do dia, recomendações e registro de despesas por texto — sempre com explicação, nunca com ação silenciosa em dinheiro.",
    ),
  component: AgentPage,
});

function AgentPage() {
  const p = usePlan();
  const storageUserId = p.user?.id ?? "guest";
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [fabHidden, setFabHidden] = useState(false);
  const [depositConfirm, setDepositConfirm] = useState<Recommendation | null>(null);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    const refresh = () => setFabHidden(loadAgentFabState(storageUserId).hidden);
    refresh();
    window.addEventListener("grana:agent-fab-changed", refresh);
    return () => window.removeEventListener("grana:agent-fab-changed", refresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.user?.id]);

  useEffect(() => {
    setDismissed(loadDismissedRecommendationIds(storageUserId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.user?.id]);

  const reminders = useMemo(
    () =>
      computeReminders({
        settings: p.settings,
        budgets: p.budgets,
        transactions: p.transactions,
        creditCardInvoices: p.creditCardInvoices,
      }),
    [p.settings, p.budgets, p.transactions, p.creditCardInvoices],
  );

  const summary = useMemo(
    () =>
      dailySummary({
        settings: p.settings,
        transactions: p.transactions,
        budgets: p.budgets,
        invoices: p.creditCardInvoices,
        reminders,
      }),
    [p.settings, p.transactions, p.budgets, p.creditCardInvoices, reminders],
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

  return (
    <>
      <PageHeading
        eyebrow="AGENTE FINANCEIRO"
        title="Resumo do dia"
        description="O agente percebe, explica e sugere. Ele nunca move dinheiro, paga conta ou altera limite — toda ação precisa da sua aprovação."
      />

      <TextExpenseChat />
      {fabHidden && (
        <p className="subtle-note">
          A bolinha do agente está escondida.{" "}
          <Button variant="link" onClick={() => showAgentFab(storageUserId)}>
            Mostrar a bolinha do agente em todas as telas
          </Button>
        </p>
      )}

      <section className="panel settings-panel" aria-label="Resumo do dia">
        <h2>
          <Sparkles size={17} />
          {summary.headline}
        </h2>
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
      </section>

      <section>
        <SectionHeading title="Recomendações" aside={<span>COM EXPLICAÇÃO</span>} />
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
      </section>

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
