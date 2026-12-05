import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Landmark, FlaskConical, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePlan } from "@/components/plan/provider";
import { PageHeading, SectionHeading, Empty, CloudNotice } from "@/components/plan/shared";
import { categories, isoDate, money } from "@/lib/finance";
import { pageHead } from "@/lib/metadata";
import {
  confirmImported,
  loadImportedTransactions,
  rejectImported,
  saveImportedTransactions,
  type ImportedTransaction,
} from "@/lib/bank-ingestion";
import {
  learnFromCorrection,
  loadCategorizationRules,
  saveCategorizationRules,
} from "@/lib/categorization";
import { toast } from "sonner";

export const Route = createFileRoute("/banco")({
  head: () =>
    pageHead(
      "Banco",
      "Piloto de integração bancária: conecte seu banco por um agregador e revise as transações importadas antes de entrarem no plano.",
    ),
  component: BankPage,
});

const SIMULATED_EXAMPLE: Omit<ImportedTransaction, "external_id"> = {
  provider: "pluggy",
  account_label: "Conta •••• 1234",
  date: isoDate(),
  amount: -89.9,
  description: "SIMULAÇÃO — Compra no mercado (exemplo)",
  suggested_category: "Alimentação",
  status: "pending",
  simulated: true,
};

function BankPage() {
  const p = usePlan();
  const storageUserId = p.user?.id ?? "guest";
  const [rows, setRows] = useState<ImportedTransaction[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    setRows(loadImportedTransactions(storageUserId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.user?.id]);

  const persist = (next: ImportedTransaction[]) => {
    setRows(next);
    saveImportedTransactions(storageUserId, next);
  };

  const pending = rows.filter((row) => row.status === "pending");
  const reviewed = rows.filter((row) => row.status !== "pending");

  function simulateEvent() {
    const example: ImportedTransaction = {
      ...SIMULATED_EXAMPLE,
      date: isoDate(),
      external_id: `simulacao-${Date.now()}`,
    };
    persist([example, ...rows]);
    toast.success("Transação de demonstração criada. Ela está marcada como SIMULAÇÃO.");
  }

  async function confirm(row: ImportedTransaction) {
    if (busyId) return;
    setBusyId(row.external_id);
    try {
      const { imported, transaction } = confirmImported(row);
      const saved = await p.add(transaction, false);
      if (!saved) return; // Sem conta, o provider abre o login; nada é confirmado.
      persist(rows.map((r) => (r.external_id === row.external_id ? imported : r)));
      if (p.user && transaction.category && row.suggested_category !== transaction.category) {
        const rules = loadCategorizationRules(p.user.id);
        saveCategorizationRules(
          p.user.id,
          learnFromCorrection(row.description, row.suggested_category, transaction.category, rules),
        );
      }
      toast.success("Transação confirmada e lançada no plano");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível confirmar.");
    } finally {
      setBusyId(null);
    }
  }

  function reject(row: ImportedTransaction) {
    try {
      const rejected = rejectImported(row);
      persist(rows.map((r) => (r.external_id === row.external_id ? rejected : r)));
      toast.success("Transação rejeitada");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível rejeitar.");
    }
  }

  function changeCategory(row: ImportedTransaction, category: string) {
    const next = rows.map((r) =>
      r.external_id === row.external_id
        ? {
            ...r,
            suggested_category: (category || null) as ImportedTransaction["suggested_category"],
          }
        : r,
    );
    persist(next);
  }

  return (
    <>
      <PageHeading
        eyebrow="PILOTO"
        title="Banco conectado"
        description="A integração bancária ainda é um piloto: nada aqui fala com banco nenhum de verdade."
      />

      <section className="panel settings-panel" aria-label="Status da conexão">
        <h2>
          <Landmark size={17} />
          Banco não conectado
        </h2>
        <p className="subtle-note">
          Nenhum banco está ligado ao seu plano. Quando ligar, as compras aparecem aqui como{" "}
          <strong>pendentes de revisão</strong> — nada entra no plano sem você confirmar.
        </p>
        <p className="subtle-note">
          Seja honesto com você: a sincronização é feita por polling do agregador (ele consulta o
          banco de tempos em tempos), não em tempo real garantido. Uma compra pode demorar minutos
          ou horas para aparecer, e isso varia por banco e por agregador.
        </p>
        <h3 className="font-semibold">Para ligar o piloto</h3>
        <ol className="list-decimal pl-5 text-sm">
          <li>Escolha um agregador (Pluggy ou Belvo — ver docs/bank-pilot.md).</li>
          <li>Autorize o acesso no ambiente do seu banco (consentimento Open Finance).</li>
          <li>Informe as credenciais do agregador pelo fluxo seguro — nunca em chat.</li>
          <li>Ative o recebimento de eventos e revise as primeiras importações aqui.</li>
        </ol>
        <p className="subtle-note">
          Nunca informe senha do banco, número completo do cartão, CVV ou token de acesso. O fluxo
          correto é o consentimento no banco/agregador; o app guarda só um token revogável, no
          servidor.
        </p>
      </section>

      <section>
        <SectionHeading title="Transações importadas" aside={<span>PENDENTES DE REVISÃO</span>} />
        <div className="panel settings-panel">
          <div className="settings-action">
            <FlaskConical size={19} />
            <div>
              <strong>Simular um evento (demonstração)</strong>
              <p>Cria uma transação pendente de exemplo, sem nenhuma chamada de rede.</p>
            </div>
            <Button variant="outline" size="sm" onClick={simulateEvent}>
              Simular evento
            </Button>
          </div>
          {pending.length ? (
            <div className="statement-list">
              {pending.map((row) => (
                <div className="statement-row" key={row.external_id}>
                  <div className="statement-main">
                    <strong>{row.description}</strong>
                    <span>
                      {new Date(`${row.date}T12:00:00`).toLocaleDateString("pt-BR")} ·{" "}
                      {row.account_label} · {row.provider}
                      {row.simulated ? " · SIMULAÇÃO" : ""}
                    </span>
                  </div>
                  <select
                    value={row.suggested_category ?? ""}
                    onChange={(e) => changeCategory(row, e.target.value)}
                    aria-label={`Categoria de ${row.description}`}
                  >
                    <option value="">Sem categoria</option>
                    {categories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <strong
                    className={
                      row.amount < 0 ? "statement-amount negative" : "statement-amount positive"
                    }
                  >
                    {row.amount < 0 ? "− " : "+ "}
                    {money(Math.abs(row.amount))}
                  </strong>
                  <div className="income-entry-actions">
                    <Button
                      size="sm"
                      disabled={
                        busyId === row.external_id || (row.amount < 0 && !row.suggested_category)
                      }
                      onClick={() => void confirm(row)}
                      title={
                        row.amount < 0 && !row.suggested_category
                          ? "Escolha uma categoria antes de confirmar"
                          : "Confirmar e lançar no plano"
                      }
                    >
                      <Check size={15} /> Confirmar
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === row.external_id}
                      onClick={() => reject(row)}
                    >
                      <X size={15} /> Rejeitar
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <Empty
              title="Nenhuma transação pendente"
              description="Quando o banco estiver conectado, as compras novas aparecem aqui para você confirmar, corrigir a categoria ou rejeitar."
            />
          )}
          {reviewed.length > 0 && (
            <p className="subtle-note" role="status">
              {reviewed.filter((r) => r.status === "confirmed").length} confirmada(s) ·{" "}
              {reviewed.filter((r) => r.status === "rejected").length} rejeitada(s) nesta
              demonstração.
            </p>
          )}
          <p className="subtle-note">
            Precisa revisar o extrato manualmente enquanto o piloto não liga?{" "}
            <Link to="/ajustes">Importar extrato (CSV/OFX) em Ajustes</Link>.
          </p>
        </div>
      </section>
      <CloudNotice />
    </>
  );
}
