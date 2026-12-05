import { useEffect, useState } from "react";
import { Pencil, Plus, Repeat, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePlan } from "@/components/plan/provider";
import { Confirm } from "@/components/plan/shared";
import {
  categories,
  isoDate,
  money,
  parseDecimal,
  typeLabels,
  type TransactionType,
} from "@/lib/finance";
import type { Category } from "@/lib/statement";
import {
  createRecurringRule,
  recurringDue,
  generateRecurringTransactions,
  loadRecurringRules,
  saveRecurringRules,
  type RecurringRule,
} from "@/lib/recurring";
import { toast } from "sonner";

/** Lançamentos recorrentes (aluguel, assinaturas etc.), salvos por usuário em localStorage. */
export function RecurringSection() {
  const p = usePlan(),
    month = isoDate().slice(0, 7),
    [rules, setRules] = useState<RecurringRule[]>([]),
    [description, setDescription] = useState(""),
    [amount, setAmount] = useState(""),
    [type, setType] = useState<TransactionType>("despesa"),
    [category, setCategory] = useState<Category>("Aluguel"),
    [day, setDay] = useState("10"),
    [editingId, setEditingId] = useState<string | null>(null),
    [generateOpen, setGenerateOpen] = useState(false),
    [deletingId, setDeletingId] = useState<string | null>(null),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    setRules(p.user ? loadRecurringRules(p.user.id) : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.user?.id]);
  const persist = (next: RecurringRule[]) => {
    setRules(next);
    if (p.user) saveRecurringRules(p.user.id, next);
  };
  const due = recurringDue(rules, month);
  function resetForm() {
    setDescription("");
    setAmount("");
    setType("despesa");
    setCategory("Aluguel");
    setDay("10");
    setEditingId(null);
  }
  function saveRule(e: React.FormEvent) {
    e.preventDefault();
    if (!p.user) {
      p.setAuthOpen(true);
      return;
    }
    try {
      const created = createRecurringRule({
        description,
        amount: parseDecimal(amount),
        category: type === "despesa" ? category : null,
        type,
        dayOfMonth: Number(day),
      });
      if (editingId) {
        const current = rules.find((rule) => rule.id === editingId);
        if (!current) return;
        persist(rules.map((rule) => (rule.id === editingId ? { ...created, id: current.id, active: current.active, lastGeneratedMonth: current.lastGeneratedMonth } : rule)));
        toast.success("Regra atualizada");
      } else {
        persist([...rules, created]);
        toast.success("Regra criada");
      }
      resetForm();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Dados da regra inválidos.");
    }
  }
  function startEdit(rule: RecurringRule) {
    setEditingId(rule.id);
    setDescription(rule.description);
    setAmount(String(rule.amount).replace(".", ","));
    setType(rule.type);
    setCategory(rule.category ?? "Aluguel");
    setDay(String(rule.dayOfMonth));
  }
  async function confirmGenerate() {
    if (!p.user) return;
    setBusy(true);
    try {
      const generated = generateRecurringTransactions(rules, month);
      const result = await p.importStatement(generated.transactions);
      persist(generated.rules);
      toast.success(`Lançamentos gerados: ${result.inserted} novos; ${result.duplicates} já existiam.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Falha ao gerar os lançamentos.");
    } finally {
      setBusy(false);
      setGenerateOpen(false);
    }
  }
  return (
    <section className="panel settings-panel">
      <h2>
        <Repeat size={17} />
        Lançamentos recorrentes
      </h2>
      <p className="subtle-note">Aluguel, assinaturas e outros valores fixos do mês. Gere os lançamentos deste mês com um toque — regras já geradas não se repetem.</p>
      <form className="form-stack recurring-form" onSubmit={saveRule}>
        <label>
          Descrição
          <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={120} placeholder="Ex.: Aluguel" required />
        </label>
        <div className="field-grid">
          <label>
            Valor (R$)
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" required />
          </label>
          <label>
            Dia do mês
            <input inputMode="numeric" type="number" min={1} max={31} value={day} onChange={(e) => setDay(e.target.value)} required />
          </label>
        </div>
        <div className="field-grid">
          <label>
            Tipo
            <select value={type} onChange={(e) => setType(e.target.value as TransactionType)}>
              {(["despesa", "recebimento", "aporte"] as const).map((t) => (
                <option key={t} value={t}>{typeLabels[t]}</option>
              ))}
            </select>
          </label>
          {type === "despesa" && (
            <label>
              Categoria
              <select value={category} onChange={(e) => setCategory(e.target.value as Category)}>
                {categories.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="settings-save">
          {editingId && (
            <Button type="button" variant="outline" onClick={resetForm}>Cancelar edição</Button>
          )}
          <Button type="submit">
            <Plus size={16} />
            {editingId ? "Atualizar regra" : "Adicionar regra"}
          </Button>
        </div>
      </form>
      {rules.length > 0 && (
        <div className="recurring-list">
          {rules.map((rule) => (
            <div className="recurring-row" key={rule.id}>
              <input
                type="checkbox"
                checked={rule.active}
                onChange={(e) => persist(rules.map((r) => (r.id === rule.id ? { ...r, active: e.target.checked } : r)))}
                aria-label={`Ativar regra ${rule.description}`}
                title="Regra ativa"
              />
              <div className="recurring-main">
                <strong>{rule.description}</strong>
                <span>{typeLabels[rule.type]}{rule.category ? ` · ${rule.category}` : ""} · dia {rule.dayOfMonth}{rule.lastGeneratedMonth === month ? " · já gerado neste mês" : ""}</span>
              </div>
              <strong>{money(rule.amount)}</strong>
              <Button variant="ghost" size="icon" title="Editar regra" aria-label={`Editar regra ${rule.description}`} onClick={() => startEdit(rule)}>
                <Pencil size={15} />
              </Button>
              <Button variant="ghost" size="icon" title="Excluir regra" aria-label={`Excluir regra ${rule.description}`} onClick={() => setDeletingId(rule.id)}>
                <Trash2 size={15} className="danger-action" />
              </Button>
            </div>
          ))}
        </div>
      )}
      <div className="settings-action">
        <Repeat size={19} />
        <div><strong>Gerar lançamentos deste mês</strong><p>{due.length === 0 ? "Nenhuma regra devida neste mês." : `${due.length} regra(s) devida(s) em ${month}.`}</p></div>
        <Button variant="outline" size="sm" disabled={due.length === 0 || busy} onClick={() => setGenerateOpen(true)}>Gerar</Button>
      </div>
      <Confirm
        open={generateOpen}
        onOpenChange={setGenerateOpen}
        title="Gerar lançamentos deste mês?"
        description={due.length ? due.map((rule) => `${rule.description} — ${money(rule.amount)} (dia ${rule.dayOfMonth})`).join("\n") : ""}
        label={busy ? "Gerando…" : "Gerar lançamentos"}
        onConfirm={confirmGenerate}
      />
      <Confirm
        open={deletingId !== null}
        onOpenChange={(open) => { if (!open) setDeletingId(null); }}
        title="Excluir regra recorrente?"
        description="Os lançamentos já gerados por ela não serão apagados."
        label="Excluir regra"
        onConfirm={async () => {
          if (deletingId) persist(rules.filter((rule) => rule.id !== deletingId));
          setDeletingId(null);
        }}
      />
    </section>
  );
}
