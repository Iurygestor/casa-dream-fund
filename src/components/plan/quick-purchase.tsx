import { useEffect, useMemo, useState } from "react";
import { Check, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePlan } from "@/components/plan/provider";
import { categories, isoDate, parseDecimal } from "@/lib/finance";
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
 * (regras do usuário, histórico e palavras comuns de mercado). O formulário
 * completo continua em /lancar — isto aqui é só o atalho de poucos toques.
 */
export function QuickPurchase() {
  const p = usePlan();
  const userId = p.user?.id ?? "guest";
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<Category>(() => loadQuickPurchasePrefs(userId).category);
  const [payment, setPayment] = useState<string>(() => {
    const prefs = loadQuickPurchasePrefs(userId);
    return prefs.payment === "card" && prefs.cardId ? `card:${prefs.cardId}` : "pix";
  });
  const [categoryTouched, setCategoryTouched] = useState(false);
  const [busy, setBusy] = useState(false);

  // Quando a conta termina de carregar, traz a última preferência do usuário.
  useEffect(() => {
    if (!p.user || amount || description) return;
    const prefs = loadQuickPurchasePrefs(p.user.id);
    setCategory(prefs.category);
    setPayment(prefs.payment === "card" && prefs.cardId ? `card:${prefs.cardId}` : "pix");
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
  const paymentValue = payment === "pix" || paymentIsValidCard ? payment : "pix";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const value = parseDecimal(amount);
    if (!Number.isFinite(value) || value <= 0) return;
    setBusy(true);
    const saved = await p.add(
      {
        date: isoDate(),
        type: "despesa",
        amount: value,
        category,
        description: description.trim() || category,
      },
      false,
      paymentIsValidCard
        ? { method: "credit_card", cardId: selectedCardId, installments: 1 }
        : undefined,
    );
    setBusy(false);
    if (!saved) return;
    if (p.user) {
      saveQuickPurchasePrefs(p.user.id, {
        category,
        payment: paymentIsValidCard ? "card" : "pix",
        cardId: paymentIsValidCard ? selectedCardId : null,
      });
    }
    setAmount("");
    setDescription("");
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
              {p.creditCards.map((card) => (
                <option key={card.id} value={`card:${card.id}`}>
                  Cartão {card.name}
                  {card.last_four_digits ? ` •••• ${card.last_four_digits}` : ""}
                </option>
              ))}
            </select>
          </label>
        </div>
        {suggestion && suggestion === category && description.trim().length >= 3 && (
          <p className="subtle-note" role="status">
            Categoria sugerida: <strong>{suggestion}</strong> — troque acima se não for essa.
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
