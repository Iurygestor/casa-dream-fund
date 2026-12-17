import { useEffect, useMemo, useState } from "react";
import { Check, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePlan } from "@/components/plan/provider";
import {
  categories,
  isValidInstallments,
  isoDate,
  money,
  parseDecimal,
  splitExpenseAmong,
  type TransactionPayment,
} from "@/lib/finance";
import {
  loadQuickCategoryRules,
  loadQuickPurchasePrefs,
  saveQuickPurchasePrefs,
  suggestQuickCategory,
  type Category,
} from "@/lib/quick-purchase";

/**
 * Compra rápida, na home: valor + descrição e pronto.
 *
 * A data é sempre hoje, a categoria e o pagamento começam com o último uso
 * (Pix quando não há histórico) e a descrição sugere a categoria sozinha
 * (regras do usuário, histórico e palavras comuns de mercado). Também permite
 * dividir a compra com várias pessoas sem sair da tela inicial.
 */
export function QuickPurchase() {
  const p = usePlan();
  const userId = p.user?.id ?? "guest";
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<Category>(() => loadQuickPurchasePrefs(userId).category);
  const [payment, setPayment] = useState<string>(() => {
    const prefs = loadQuickPurchasePrefs(userId);
    return prefs.payment === "card" && prefs.cardId ? `card:${prefs.cardId}` : prefs.payment;
  });
  const [installments, setInstallments] = useState<number>(
    () => loadQuickPurchasePrefs(userId).installments,
  );
  const [categoryTouched, setCategoryTouched] = useState(false);
  const [shareWith, setShareWith] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  // Quando a conta termina de carregar, traz a última preferência do usuário.
  useEffect(() => {
    if (!p.user || amount || description) return;
    const prefs = loadQuickPurchasePrefs(p.user.id);
    setCategory(prefs.category);
    setPayment(prefs.payment === "card" && prefs.cardId ? `card:${prefs.cardId}` : prefs.payment);
    setInstallments(prefs.installments);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.user?.id]);

  const suggestion = useMemo(() => {
    if (categoryTouched || description.trim().length < 3) return null;
    const rules = p.user ? loadQuickCategoryRules(p.user.id) : [];
    return suggestQuickCategory(description, rules, p.transactions);
  }, [description, categoryTouched, p.user, p.transactions]);

  useEffect(() => {
    if (suggestion && suggestion !== category) setCategory(suggestion);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestion]);

  const selectedCardId = payment.startsWith("card:") ? payment.slice(5) : "";
  const paymentIsValidCard =
    selectedCardId !== "" && p.creditCards.some((card) => card.id === selectedCardId);
  // Um cartão salvo que não existe mais volta a exibir Pix no seletor.
  const paymentValue =
    payment === "pix" || payment === "debito" || payment === "dinheiro" || paymentIsValidCard
      ? payment
      : "pix";
  const installmentCount = isValidInstallments(installments) ? installments : 1;
  const quickPayment: TransactionPayment | undefined = paymentIsValidCard
    ? { method: "credit_card", cardId: selectedCardId, installments: installmentCount }
    : paymentValue === "pix" || paymentValue === "debito" || paymentValue === "dinheiro"
      ? { method: paymentValue }
      : undefined;

  const sharePreview = useMemo(() => {
    const people = [...new Set(shareWith.map((person) => person.trim()).filter(Boolean))];
    const total = parseDecimal(amount);
    if (!people.length || !Number.isFinite(total) || total <= 0) return null;
    try {
      const monthlyCount = paymentIsValidCard ? installmentCount : 1;
      const monthlyTotal = monthlyCount > 1 ? total / monthlyCount : total;
      return { people, shares: splitExpenseAmong(monthlyTotal, people.length + 1) };
    } catch {
      return null;
    }
  }, [amount, shareWith, installmentCount, paymentIsValidCard]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const value = parseDecimal(amount);
    if (!Number.isFinite(value) || value <= 0) return;
    const people = [...new Set(shareWith.map((person) => person.trim()).filter(Boolean))];
    setBusy(true);
    const expense = {
      date: isoDate(),
      type: "despesa" as const,
      amount: value,
      category,
      description: description.trim() || category,
    };
    const saved = people.length
      ? await p.addSharedExpense(expense, quickPayment, people)
      : await p.add(expense, false, quickPayment);
    setBusy(false);
    if (!saved) return;
    if (p.user) {
      saveQuickPurchasePrefs(p.user.id, {
        category,
        payment: paymentIsValidCard
          ? "card"
          : paymentValue === "debito" || paymentValue === "dinheiro"
            ? paymentValue
            : "pix",
        cardId: paymentIsValidCard ? selectedCardId : null,
        installments: installmentCount,
      });
    }
    setAmount("");
    setDescription("");
    setShareWith([]);
    setCategoryTouched(false);
  }

  return (
    <section className="panel settings-panel" aria-label="Compra rápida">
      <h2>
        <ShoppingCart size={17} />
        Compra rápida
      </h2>
      <p className="subtle-note">
        Valor e descrição, e pronto — a data é hoje e a categoria e o pagamento já vêm preenchidos
        com o seu último uso.
      </p>
      <form className="form-stack" onSubmit={submit}>
        <div className="field-grid">
          <label>
            Valor
            <div className="amount-input">
              <span>R$</span>
              <input
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                placeholder="0,00"
                required
                aria-label="Valor da compra"
              />
            </div>
          </label>
          <label>
            Descrição
            <input
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={120}
              placeholder="Ex.: mercado"
              aria-label="Descrição da compra"
            />
          </label>
        </div>
        <div className="field-grid">
          <label>
            Categoria
            <select
              value={category}
              onChange={(event) => {
                setCategory(event.target.value as Category);
                setCategoryTouched(true);
              }}
              aria-label="Categoria da compra"
            >
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label>
            Pagamento
            <select
              value={paymentValue}
              onChange={(event) => setPayment(event.target.value)}
              aria-label="Forma de pagamento"
            >
              <option value="pix">Pix</option>
              <option value="debito">Débito</option>
              <option value="dinheiro">Dinheiro</option>
              {p.creditCards.map((card) => (
                <option key={card.id} value={`card:${card.id}`}>
                  Cartão {card.name}
                  {card.last_four_digits ? ` •••• ${card.last_four_digits}` : ""}
                </option>
              ))}
            </select>
          </label>
          {paymentIsValidCard && (
            <label>
              Parcelas
              <select
                value={installmentCount}
                onChange={(event) => setInstallments(Number(event.target.value))}
                aria-label="Número de parcelas"
              >
                {Array.from({ length: 48 }, (_, i) => i + 1).map((count) => (
                  <option key={count} value={count}>
                    {count}x {count === 1 ? "à vista" : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {paymentIsValidCard && installmentCount > 1 && (
          <p className="subtle-note" role="status">
            O valor será dividido em {installmentCount}x e lançado nas faturas dos próximos meses.
          </p>
        )}
        {suggestion && suggestion === category && description.trim().length >= 3 && (
          <p className="subtle-note" role="status">
            Categoria sugerida: <strong>{suggestion}</strong> — troque acima se não for essa.
          </p>
        )}
        <div className="form-stack">
          <span className="field-label">
            Dividir com <span className="text-muted-foreground font-normal">opcional · sem limite de pessoas</span>
          </span>
          {shareWith.map((person, index) => (
            <div key={index} className="field-grid">
              <label>
                Pessoa {index + 1}
                <input
                  value={person}
                  onChange={(event) =>
                    setShareWith((current) =>
                      current.map((name, i) => (i === index ? event.target.value : name)),
                    )
                  }
                  maxLength={120}
                  placeholder="Nome da pessoa"
                />
              </label>
              <Button
                type="button"
                variant="outline"
                onClick={() => setShareWith((current) => current.filter((_, i) => i !== index))}
              >
                Remover
              </Button>
            </div>
          ))}
          <Button type="button" variant="outline" onClick={() => setShareWith((current) => [...current, ""])}>
            + Adicionar pessoa
          </Button>
        </div>
        {sharePreview && (
          <p className="subtle-note" role="status">
            Divisão igual entre {sharePreview.shares.length} pessoas:{" "}
            {sharePreview.shares.map((share, index) => (
              <span key={index}>
                {index === 0 ? "você" : sharePreview.people[index - 1]} {money(share)}
                {index < sharePreview.shares.length - 1 ? " · " : ""}
              </span>
            ))}
            . O valor exibido é por parcela; cada pessoa terá um recebimento mensal
            {paymentIsValidCard ? " a partir do vencimento da fatura." : " neste mês."}
          </p>
        )}
        <Button size="lg" type="submit" disabled={busy || p.loading}>
          {busy ? "Salvando…" : "Registrar compra"}
          <Check />
        </Button>
      </form>
    </section>
  );
}
