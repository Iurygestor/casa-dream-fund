import { useMemo, useState, type CSSProperties } from "react";
import { Copy, Pencil, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SectionHeading } from "@/components/plan/shared";
import {
  categories,
  dateValue,
  money,
  typeLabels,
  type Category,
  type Transaction,
} from "@/lib/finance";
import {
  filterTransactions,
  hasActiveSearch,
} from "@/lib/transaction-search";
import { canDuplicateTransaction } from "@/lib/duplicate-transaction";

const MAX_RESULTS = 50;

const controlStyle: CSSProperties = {
  flex: "1 1 160px",
  minWidth: 0,
  minHeight: 44,
  padding: "0 12px",
  border: "1px solid var(--border)",
  borderRadius: 10,
  background: "var(--card)",
  color: "var(--foreground)",
};

/**
 * Busca de lançamentos (texto, categoria e mês) sobre os dados já
 * carregados — sem nova consulta ao banco e sem tocar nos totais das
 * outras seções. Os controles quebram de linha no celular e ficam lado
 * a lado no computador.
 */
export function TransactionSearch({
  transactions,
  onEdit,
  onDuplicate,
}: {
  transactions: Transaction[];
  onEdit: (transaction: Transaction) => void;
  onDuplicate: (transaction: Transaction) => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category | null>(null);
  const [month, setMonth] = useState("");
  const filters = { query, category, month };
  const active = hasActiveSearch(filters);
  const results = useMemo(
    () => (active ? filterTransactions(transactions, filters) : []),
    // filters é recriado a cada render; as dependências reais são os campos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transactions, query, category, month, active],
  );
  const visible = results.slice(0, MAX_RESULTS);
  const clear = () => {
    setQuery("");
    setCategory(null);
    setMonth("");
  };

  return (
    <section className="transactions-section" aria-label="Buscar lançamentos">
      <SectionHeading title="Buscar lançamentos" aside={<span>TEXTO · CATEGORIA · MÊS</span>} />
      <div className="panel income-panel">
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 10,
            padding: "14px 16px",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <label style={{ ...controlStyle, display: "flex", alignItems: "center", gap: 8, flex: "2 1 220px" }}>
            <Search size={16} aria-hidden />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar por descrição ou categoria"
              aria-label="Buscar por descrição ou categoria"
              style={{
                flex: 1,
                minWidth: 0,
                border: 0,
                outline: "none",
                background: "transparent",
                color: "inherit",
              }}
            />
          </label>
          <select
            value={category ?? ""}
            onChange={(event) =>
              setCategory(event.target.value ? (event.target.value as Category) : null)
            }
            aria-label="Filtrar por categoria"
            style={controlStyle}
          >
            <option value="">Todas as categorias</option>
            {categories.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
          <input
            type="month"
            value={month}
            onChange={(event) => setMonth(event.target.value)}
            aria-label="Filtrar por mês"
            style={controlStyle}
          />
          {active ? (
            <Button type="button" variant="outline" onClick={clear} style={{ minHeight: 44 }}>
              <X size={15} /> Limpar
            </Button>
          ) : null}
        </div>

        {!active ? (
          <div className="no-payments-empty">
            Digite um texto, escolha uma categoria ou um mês para encontrar um lançamento
            já registrado.
          </div>
        ) : results.length === 0 ? (
          <div className="no-payments-empty">
            Nenhum lançamento encontrado com esses filtros.
          </div>
        ) : (
          <>
            <div className="income-panel-total">
              <span>
                {results.length} lançamento{results.length === 1 ? "" : "s"} encontrado
                {results.length === 1 ? "" : "s"}
                {results.length > MAX_RESULTS ? ` (mostrando os ${MAX_RESULTS} mais recentes)` : ""}
              </span>
            </div>
            <div className="transaction-list">
              {visible.map((transaction) => (
                <div className="transaction-row month-payment-row" key={transaction.id}>
                  <div className="transaction-info">
                    <strong>{transaction.description || transaction.category || typeLabels[transaction.type]}</strong>
                    <span>
                      {typeLabels[transaction.type]}
                      {transaction.category ? ` · ${transaction.category}` : ""} ·{" "}
                      {dateValue(transaction.date).toLocaleDateString("pt-BR")}
                    </span>
                  </div>
                  <strong className="transaction-value">
                    {transaction.type === "despesa" ? "− " : "+ "}
                    {money(transaction.amount)}
                  </strong>
                  <div className="income-entry-actions">
                    {canDuplicateTransaction(transaction) ? (
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Duplicar lançamento"
                        aria-label={`Duplicar lançamento ${transaction.description || transaction.category || ""}`}
                        onClick={() => onDuplicate(transaction)}
                      >
                        <Copy size={15} />
                      </Button>
                    ) : null}
                    <Button
                      variant="ghost"
                      size="icon"
                      title="Editar lançamento"
                      aria-label={`Editar lançamento ${transaction.description || transaction.category || ""}`}
                      onClick={() => onEdit(transaction)}
                    >
                      <Pencil size={15} />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
