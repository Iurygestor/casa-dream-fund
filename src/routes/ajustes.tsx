import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, useRef, useEffect } from "react";
import {
  UserRound,
  SlidersHorizontal,
  CalendarDays,
  Download,
  Upload,
  Trash2,
  Smartphone,
  Share,
  PlusSquare,
  Save,
  LogOut,
  ShieldCheck,
  FileText,
  Repeat,
  Plus,
  Pencil,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePlan } from "@/components/plan/provider";
import { PageHeading, Confirm, CloudNotice } from "@/components/plan/shared";
import {
  parseDecimal,
  settingsSchema,
  isoDate,
  categories,
  typeLabels,
  money,
  type Settings,
  type TransactionType,
} from "@/lib/finance";
import { pageHead } from "@/lib/metadata";
import { createCsv, csvHeaders, parseCsvImport, type CsvImportData } from "@/lib/csv";
import {
  parseStatementCsv,
  parseStatementOfx,
  statementRowToTransaction,
  type StatementParseResult,
  type StatementRow,
  type Category,
} from "@/lib/statement";
import {
  createRecurringRule,
  recurringDue,
  generateRecurringTransactions,
  loadRecurringRules,
  saveRecurringRules,
  type RecurringRule,
} from "@/lib/recurring";
import {
  suggestCategory,
  learnFromCorrection,
  loadCategorizationRules,
  saveCategorizationRules,
} from "@/lib/categorization";
import { getPlanForUser, PRO_TIER } from "@/lib/plans";
import {
  isAnalyticsEnabled,
  setAnalyticsEnabled,
  loadAnalyticsEvents,
} from "@/lib/analytics";
import { toast } from "sonner";
export const Route = createFileRoute("/ajustes")({
  head: () =>
    pageHead(
      "Ajustes",
      "Edite o perfil e os parâmetros do plano, importe e exporte seus dados em CSV e adicione o Plano Casa à tela inicial do iPhone.",
    ),
  component: SettingsPage,
});
function SettingsPage() {
  const p = usePlan();
  return (
    <SettingsForm key={`${p.user?.id ?? "guest"}-${JSON.stringify(p.settings)}-${p.displayName}`} />
  );
}

/** Importação manual de extrato/fatura (CSV/OFX) com prévia, categoria sugerida e deduplicação. */
function StatementImportSection() {
  const p = usePlan(),
    input = useRef<HTMLInputElement>(null),
    [fileName, setFileName] = useState(""),
    [parsed, setParsed] = useState<StatementParseResult | null>(null),
    [rows, setRows] = useState<StatementRow[]>([]),
    [suggested, setSuggested] = useState<(Category | null)[]>([]),
    [selected, setSelected] = useState<boolean[]>([]),
    [busy, setBusy] = useState(false),
    [lastResult, setLastResult] = useState<{ inserted: number; duplicates: number } | null>(null);
  async function readFile(file: File | undefined) {
    if (!file) return;
    setLastResult(null);
    try {
      const text = await file.text();
      const result = file.name.toLowerCase().endsWith(".ofx") || text.includes("<OFX")
        ? parseStatementOfx(text)
        : parseStatementCsv(text);
      const rules = p.user ? loadCategorizationRules(p.user.id) : [];
      setParsed(result);
      setFileName(file.name);
      setRows(
        result.rows.map((row) => ({
          ...row,
          category:
            row.amount < 0
              ? (suggestCategory(row.description, rules, p.transactions).category ?? row.category)
              : null,
        })),
      );
      setSuggested(
        result.rows.map((row) =>
          row.amount < 0
            ? (suggestCategory(row.description, rules, p.transactions).category ?? null)
            : null,
        ),
      );
      setSelected(result.rows.map(() => true));
      if (!result.rows.length && result.errors.length)
        toast.error("Nenhuma linha válida no arquivo. Confira os erros abaixo.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível ler o arquivo.");
    }
    if (input.current) input.current.value = "";
  }
  async function confirmImport() {
    if (!p.user) {
      p.setAuthOpen(true);
      return;
    }
    const chosen = rows.filter((_, i) => selected[i]);
    if (!chosen.length) {
      toast.error("Selecione ao menos uma linha para importar.");
      return;
    }
    setBusy(true);
    try {
      const transactions = chosen.map((row) => statementRowToTransaction(row));
      const result = await p.importStatement(transactions);
      // Aprende com as categorias corrigidas na prévia.
      const rules = loadCategorizationRules(p.user.id);
      let updated = rules;
      chosen.forEach((row) => {
        const originalIndex = rows.indexOf(row);
        if (row.amount < 0 && row.category && suggested[originalIndex] !== row.category)
          updated = learnFromCorrection(row.description, suggested[originalIndex] ?? null, row.category, updated);
      });
      if (updated !== rules) saveCategorizationRules(p.user.id, updated);
      setLastResult(result);
      toast.success(`Extrato importado: ${result.inserted} novos; ${result.duplicates} duplicados ignorados.`);
      setParsed(null);
      setRows([]);
      setSuggested([]);
      setSelected([]);
      setFileName("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Falha ao importar o extrato.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel settings-panel">
      <h2>
        <FileText size={17} />
        Importar extrato
      </h2>
      <p className="subtle-note">Envie o extrato da conta ou a fatura do cartão em CSV ou OFX. Linhas já lançadas são ignoradas automaticamente.</p>
      <p className="subtle-note">CSV: colunas data, descrição e valor (pt-BR, com sinal ou coluna débito/crédito). OFX: formato padrão dos bancos.</p>
      <div className="settings-action">
        <Upload size={19} />
        <div><strong>Enviar extrato ou fatura</strong><p>{fileName || "Arquivo .csv ou .ofx"}</p></div>
        <Button variant="outline" size="sm" onClick={() => { if (!p.user) { p.setAuthOpen(true); return; } input.current?.click(); }}>Escolher arquivo</Button>
        <input ref={input} type="file" accept=".csv,.ofx,text/csv,application/ofx" className="hidden" onChange={(e) => void readFile(e.target.files?.[0])} />
      </div>
      {parsed && parsed.errors.length > 0 && (
        <div className="mt-3 rounded-lg border border-destructive/40 p-3" role="alert">
          <strong className="text-sm">{parsed.errors.length} linha(s) ignorada(s) por erro.</strong>
          <ul className="mt-2 list-disc pl-5 text-sm">
            {parsed.errors.slice(0, 10).map((error, i) => <li key={i}>Linha {error.line}: {error.message}</li>)}
          </ul>
          {parsed.errors.length > 10 && <p className="subtle-note">Exibindo os primeiros 10 erros.</p>}
        </div>
      )}
      {rows.length > 0 && (
        <div className="statement-preview">
          <p className="subtle-note">Prévia: {rows.length} linha(s) · {selected.filter(Boolean).length} selecionada(s). Ajuste a categoria antes de importar.</p>
          <div className="statement-list">
            {rows.map((row, i) => (
              <div className="statement-row" key={i}>
                <input
                  type="checkbox"
                  checked={selected[i] ?? false}
                  onChange={(e) => setSelected((s) => s.map((value, j) => (j === i ? e.target.checked : value)))}
                  aria-label={`Importar ${row.description}`}
                />
                <div className="statement-main">
                  <strong>{row.description}</strong>
                  <span>{new Date(`${row.date}T12:00:00`).toLocaleDateString("pt-BR")}</span>
                </div>
                {row.amount < 0 ? (
                  <select
                    value={row.category ?? ""}
                    onChange={(e) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, category: (e.target.value || null) as Category | null } : r)))}
                    aria-label={`Categoria de ${row.description}`}
                  >
                    <option value="">Sem categoria</option>
                    {categories.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                ) : (
                  <span className="statement-type">Recebimento</span>
                )}
                <strong className={row.amount < 0 ? "statement-amount negative" : "statement-amount positive"}>
                  {row.amount < 0 ? "− " : "+ "}{money(Math.abs(row.amount))}
                </strong>
              </div>
            ))}
          </div>
          <div className="settings-save">
            <Button onClick={() => void confirmImport()} disabled={busy || !selected.some(Boolean)}>
              {busy ? "Importando…" : `Importar selecionadas (${selected.filter(Boolean).length})`}
            </Button>
          </div>
        </div>
      )}
      {lastResult && (
        <p className="subtle-note" role="status">Última importação: {lastResult.inserted} lançamento(s) novo(s); {lastResult.duplicates} duplicado(s) ignorado(s).</p>
      )}
    </section>
  );
}

/** Lançamentos recorrentes (aluguel, assinaturas etc.), salvos por usuário em localStorage. */
function RecurringSection() {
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
/** Seu plano (Free hoje) e os documentos do produto. */
function PlanSection() {
  const plan = getPlanForUser();
  return (
    <section className="panel settings-panel">
      <h2>
        <ShieldCheck size={17} />
        Seu plano
      </h2>
      <p className="subtle-note">
        Você está no plano <strong>{plan.name}</strong> ({plan.priceLabel}).
      </p>
      <ul className="list-disc pl-5 text-sm">
        {plan.features.map((feature) => (
          <li key={feature}>{feature}</li>
        ))}
      </ul>
      <p className="subtle-note">
        O plano <strong>{PRO_TIER.name}</strong> ({PRO_TIER.priceLabel}) inclui importação
        automática do banco, alertas avançados, agente financeiro e metas múltiplas. O preço
        ainda será definido.
      </p>
      <p className="subtle-note">
        <Link to="/termos">Termos de uso</Link> · <Link to="/privacidade">Política de privacidade</Link>
      </p>
    </section>
  );
}

/** Métricas de uso: opt-in, desligado por padrão, só log local, sem envio externo. */
function MetricsSection() {
  const p = usePlan(),
    [enabled, setEnabled] = useState(false),
    [eventCount, setEventCount] = useState(0);
  useEffect(() => {
    if (!p.user) {
      setEnabled(false);
      setEventCount(0);
      return;
    }
    setEnabled(isAnalyticsEnabled(p.user.id));
    setEventCount(loadAnalyticsEvents(p.user.id).length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.user?.id]);
  function toggle(checked: boolean) {
    if (!p.user) {
      p.setAuthOpen(true);
      return;
    }
    setAnalyticsEnabled(p.user.id, checked);
    setEnabled(checked);
    if (checked) {
      toast.success("Métricas ativadas. Os eventos ficam só neste navegador.");
    }
    setEventCount(loadAnalyticsEvents(p.user.id).length);
  }
  return (
    <section className="panel settings-panel">
      <h2>
        <ShieldCheck size={17} />
        Métricas de uso (opcional)
      </h2>
      <p className="subtle-note">
        Ajude a melhorar o Grana registrando eventos básicos (conta criada, primeiro
        lançamento, primeiro orçamento, retorno na segunda semana). Tudo fica só neste
        navegador — nenhum dado é enviado para fora. Desligado por padrão.
      </p>
      <div className="settings-action">
        <ShieldCheck size={19} />
        <div>
          <strong>Registrar métricas de uso</strong>
          <p>{eventCount === 0 ? "Nenhum evento registrado." : `${eventCount} evento(s) registrado(s) localmente.`}</p>
        </div>
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => toggle(e.target.checked)}
          aria-label="Registrar métricas de uso"
        />
      </div>
    </section>
  );
}

function SettingsForm() {
  const p = usePlan(),
    csvInput = useRef<HTMLInputElement>(null),
    [name, setName] = useState(p.displayName),
    [fields, setFields] = useState<Record<keyof Settings, string>>({
      initial_balance: String(p.settings.initial_balance).replace(".", ","),
      initial_date: p.settings.initial_date,
      daily_rate: String(p.settings.daily_rate).replace(".", ","),
      monthly_deposit: String(p.settings.monthly_deposit).replace(".", ","),
      deposit_start: p.settings.deposit_start,
      fgts: String(p.settings.fgts).replace(".", ","),
      goal: p.settings.goal === null ? "" : String(p.settings.goal).replace(".", ","),
    }),
    [busy, setBusy] = useState(false),
    [clearOpen, setClearOpen] = useState(false),
    [csvPreview, setCsvPreview] = useState<CsvImportData | null>(null),
    [csvBusy, setCsvBusy] = useState(false);
  const set = (key: keyof Settings, value: string) => setFields((f) => ({ ...f, [key]: value }));
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const result = settingsSchema.safeParse({
      initial_balance: parseDecimal(fields.initial_balance),
      initial_date: fields.initial_date,
      daily_rate: parseDecimal(fields.daily_rate),
      monthly_deposit: parseDecimal(fields.monthly_deposit),
      deposit_start: fields.deposit_start,
      fgts: parseDecimal(fields.fgts),
      goal: fields.goal.trim() ? parseDecimal(fields.goal) : null,
    });
    if (!result.success) {
      toast.error(
        "Confira os valores e as datas. A meta deve ser maior que zero; os demais valores não podem ser negativos.",
      );
      return;
    }
    setBusy(true);
    await p.saveSettings(result.data, name);
    setBusy(false);
  }
  function downloadCsv(content: string, filename: string) {
    const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }
  function downloadCsvTemplate() {
    downloadCsv("\uFEFF" + csvHeaders.join(";") + "\r\n", "modelo-plano-casa.csv");
  }
  function exportCsv() {
    if (!p.user) { p.setAuthOpen(true); return; }
    downloadCsv(createCsv(p.settings, p.transactions, p.budgets, p.displayName), `plano-casa-${isoDate()}.csv`);
    toast.success("Planilha CSV exportada");
  }
  async function readCsv(file: File | undefined) {
    if (!file) return;
    try {
      const parsed = parseCsvImport(await file.text());
      setCsvPreview(parsed);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível ler o CSV.");
    }
    if (csvInput.current) csvInput.current.value = "";
  }
  async function confirmCsvImport() {
    if (!csvPreview) return;
    setCsvBusy(true);
    try {
      const result = await p.importCsv(csvPreview);
      toast.success(`Importação concluída: ${result.inserted} lançamentos novos; ${result.duplicates} duplicados ignorados.`);
      setCsvPreview(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Falha ao importar a planilha.");
      throw error;
    } finally { setCsvBusy(false); }
  }
  return (
    <>
      <PageHeading eyebrow="DO SEU JEITO" title="Ajustes do plano" />
      <div className="settings-layout">
        <form onSubmit={save} className="panel settings-panel">
          <h2>
            <UserRound size={17} />
            Seu perfil
          </h2>
          <div className="settings-fields">
            <label className="full">
              Nome de exibição
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Seu nome"
                maxLength={100}
                autoComplete="name"
              />
            </label>
            {p.user && <p className="full subtle-note">{p.user.email}</p>}
          </div>
          <h2 className="mt-8">
            <SlidersHorizontal size={17} />
            Parâmetros financeiros
          </h2>
          <div className="settings-fields">
            <label>
              Saldo inicial da reserva (R$)
              <input
                inputMode="decimal"
                required
                value={fields.initial_balance}
                onChange={(e) => set("initial_balance", e.target.value)}
              />
            </label>
            <label>
              Data do saldo inicial
              <input
                type="date"
                required
                value={fields.initial_date}
                onChange={(e) => set("initial_date", e.target.value)}
              />
            </label>
            <label>
              Rendimento diário (%)
              <input
                inputMode="decimal"
                required
                value={fields.daily_rate}
                onChange={(e) => set("daily_rate", e.target.value)}
              />
              <small>Taxa diária, não mensal.</small>
            </label>
            <label>
              Depósito mensal (R$)
              <input
                inputMode="decimal"
                required
                value={fields.monthly_deposit}
                onChange={(e) => set("monthly_deposit", e.target.value)}
              />
            </label>
            <label>
              Início dos depósitos
              <input
                type="month"
                required
                value={fields.deposit_start}
                onChange={(e) => set("deposit_start", e.target.value)}
              />
            </label>
            <label>
              Saldo do FGTS (R$)
              <input
                inputMode="decimal"
                required
                value={fields.fgts}
                onChange={(e) => set("fgts", e.target.value)}
              />
            </label>
            <label className="full">
              Meta da casa (R$)
              <input
                inputMode="decimal"
                value={fields.goal}
                onChange={(e) => set("goal", e.target.value)}
                placeholder="Valor total da entrada"
              />
              <small>Opcional · reserva e FGTS serão considerados juntos na meta.</small>
            </label>
          </div>
          <div className="settings-save">
            <Button type="submit" disabled={busy || p.loading}>
              <Save />
              {busy ? "Salvando…" : "Salvar ajustes"}
            </Button>
          </div>
        </form>
        <div className="settings-side">
          <section className="panel settings-panel">
            <h2>
              <ShieldCheck size={17} />
              Seus dados
            </h2>
            <div className="mt-4 border-t pt-4">
              <h3 className="font-semibold">Planilha CSV — Plano Casa</h3>
              <p className="subtle-note">Preencha no Excel ou Google Planilhas. Adicione uma linha CONFIGURACAO, linhas LANCAMENTO, ORCAMENTO e RECEITA_PLANEJADA conforme necessário. Use datas AAAA-MM-DD, meses AAAA-MM, valores em reais, despesas no formato Categoria=Valor e origens de receita com nome e valor. A soma das origens deve bater com a receita planejada mensal. Receitas planejadas não viram lançamentos realizados.</p>
              <p className="subtle-note">Colunas: CONFIGURACAO preenche B–H e Q (nome); LANCAMENTO usa I=data, J=tipo, K=valor, L=categoria e M=descrição; ORCAMENTO usa N=mês, O=receita total e P=Categoria=Valor; RECEITA_PLANEJADA usa N=mês, R=origem e S=valor (uma linha por origem). Tipos de lançamento real: despesa, recebimento, bonus, aporte ou retirada. Reserva usa aporte/retirada.</p>
              {csvPreview && csvPreview.errors.length > 0 && (
                <div className="mt-3 rounded-lg border border-destructive/40 p-3" role="alert">
                  <strong className="text-sm">A planilha contém {csvPreview.errors.length} erro(s). Corrija e importe novamente.</strong>
                  <ul className="mt-2 list-disc pl-5 text-sm">
                    {csvPreview.errors.slice(0, 30).map((error) => <li key={error.line}>Linha {error.line}: {error.message}</li>)}
                  </ul>
                  {csvPreview.errors.length > 30 && <p className="subtle-note">Exibindo os primeiros 30 erros.</p>}
                  <Button className="mt-3" variant="outline" size="sm" onClick={() => setCsvPreview(null)}>Fechar</Button>
                </div>
              )}
              {csvPreview && csvPreview.errors.length === 0 && (
                <p className="subtle-note mt-2">Prévia: {csvPreview.settings ? "1 configuração; " : ""}{csvPreview.transactions.length} lançamento(s); {csvPreview.budgets.length} orçamento(s) mensal(is); {csvPreview.budgets.reduce((sum, budget) => sum + Object.keys(budget.planned_income_sources).length, 0)} origem(ns) de receita prevista.</p>
              )}
              <div className="settings-action">
                <Download size={19} />
                <div><strong>Baixar modelo CSV</strong><p>Modelo padrão para preencher.</p></div>
                <Button variant="outline" size="sm" onClick={downloadCsvTemplate}>Baixar modelo</Button>
              </div>
              <div className="settings-action">
                <Upload size={19} />
                <div><strong>Importar planilha preenchida</strong><p>Validar antes de gravar.</p></div>
                <Button variant="outline" size="sm" onClick={() => { if (!p.user) { p.setAuthOpen(true); return; } csvInput.current?.click(); }}>Importar CSV</Button>
                <input ref={csvInput} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void readCsv(e.target.files?.[0])} />
              </div>
              <div className="settings-action">
                <Download size={19} />
                <div><strong>Exportar todos os dados em CSV</strong><p>Configurações, lançamentos e orçamentos.</p></div>
                <Button variant="outline" size="sm" onClick={exportCsv} disabled={p.loading}>Exportar CSV</Button>
              </div>
              <div className="settings-action">
                <CalendarDays size={19} />
                <div><strong>Orçamento mensal</strong><p>Receita prevista, origens de receita e despesas por categoria.</p></div>
                <Button variant="outline" size="sm" asChild><Link to="/orcamento">Abrir orçamento</Link></Button>
              </div>
            </div>
            <div className="settings-action">
              <Trash2 size={19} className="danger-action" />
              <div>
                <strong>Apagar lançamentos</strong>
                <p>Mantém seu perfil e os ajustes.</p>
              </div>
              <Button
                variant="ghost"
                size="icon"
                title="Apagar todos os lançamentos"
                aria-label="Apagar todos os lançamentos"
                onClick={() => {
                  if (!p.user) {
                    p.setAuthOpen(true);
                    return;
                  }
                  setClearOpen(true);
                }}
              >
                <Trash2 size={18} className="danger-action" />
              </Button>
            </div>
          </section>
          <StatementImportSection />
          <RecurringSection />
          <PlanSection />
          <MetricsSection />
          <section className="panel settings-panel">
            <h2>
              <Smartphone size={17} />
              No seu iPhone
            </h2>
            <div className="install-step">
              <span>1</span>
              <p>Abra o Plano Casa no Safari.</p>
            </div>
            <div className="install-step">
              <span>2</span>
              <p>
                Toque em Compartilhar <Share size={15} />.
              </p>
            </div>
            <div className="install-step">
              <span>3</span>
              <p>
                Escolha “Adicionar à Tela de Início” <PlusSquare size={15} /> e confirme.
              </p>
            </div>
          </section>
          {p.user && (
            <Button variant="outline" size="lg" onClick={() => void p.signOut()}>
              <LogOut />
              Sair da conta
            </Button>
          )}
        </div>
      </div>
      <CloudNotice />
      <Confirm
        open={clearOpen}
        onOpenChange={setClearOpen}
        title="Apagar todos os lançamentos?"
        description="Seus lançamentos serão excluídos da nuvem em todos os aparelhos. Exporte seus dados em CSV antes de continuar. Os ajustes e o perfil serão mantidos."
        label="Apagar lançamentos"
        onConfirm={p.clear}
      />
      <Confirm
        open={csvPreview !== null && csvPreview.errors.length === 0}
        onOpenChange={(v) => { if (!v && !csvBusy) setCsvPreview(null); }}
        title="Confirmar importação da planilha?"
        description={csvPreview ? `Encontrados: ${csvPreview.settings ? "1 configuração, " : ""}${csvPreview.transactions.length} lançamentos, ${csvPreview.budgets.length} orçamentos mensais e ${csvPreview.budgets.reduce((sum, budget) => sum + Object.keys(budget.planned_income_sources).length, 0)} origens de receita. Os dados atuais serão mantidos; lançamentos idênticos serão ignorados e orçamentos do mesmo mês serão atualizados.` : ""}
        label={csvBusy ? "Importando…" : "Importar dados"}
        onConfirm={confirmCsvImport}
      />
    </>
  );
}
