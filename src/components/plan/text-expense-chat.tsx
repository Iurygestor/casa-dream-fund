import { useMemo, useState } from "react";
import { MessageSquareText, Send, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePlan } from "@/components/plan/provider";
import { categories, isoDate, type Category } from "@/lib/finance";
import {
  describeParsedExpense,
  parseExpenseText,
  type ParsedExpense,
} from "@/lib/text-expense";
import { answerFinanceQuestion } from "@/lib/agent-chat";
import { suggestQuickCategory } from "@/lib/quick-purchase";
import { loadCategorizationRules } from "@/lib/categorization";

type ChatMessage = { from: "user" | "agent"; text: string };
type Pending = { text: string; parsed: ParsedExpense };
type QuickReplies =
  | { kind: "card" }
  | { kind: "installments" }
  | { kind: "payment" }
  | null;

/**
 * Registrar despesa por texto e perguntar sobre as finanças, como num chat
 * — sem IA, só análise lógica (src/lib/text-expense.ts e src/lib/agent-chat.ts).
 * O usuário escreve a frase, o agente entende valor, forma de pagamento e
 * parcelas, pergunta o que faltar e só salva depois da confirmação. Perguntas
 * como "quanto gastei esse mês?" são respondidas com os números do plano.
 */
export function TextExpenseChat({ full = false }: { full?: boolean }) {
  const p = usePlan();
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      from: "agent",
      text: "Me conta a despesa numa frase — tipo “comprei 45 reais no cartão C6” ou “parcelei 900 em 3x no cartão”. Também respondo como tá seu financeiro. Só salvo depois que você confirmar.",
    },
  ]);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [quickReplies, setQuickReplies] = useState<QuickReplies>(null);
  const [category, setCategory] = useState<Category>("Outros");
  const [busy, setBusy] = useState(false);

  const cards = useMemo(
    () => p.creditCards.map((c) => ({ id: c.id, name: c.name, institution: c.institution })),
    [p.creditCards],
  );

  function push(from: ChatMessage["from"], text: string) {
    setMessages((ms) => [...ms, { from, text }]);
  }

  function suggestCategoryFor(description: string): Category {
    if (!p.user) return "Outros";
    const rules = loadCategorizationRules(p.user.id);
    return suggestQuickCategory(description, rules, p.transactions) ?? "Outros";
  }

  /** Decide o próximo passo depois de analisar uma frase. */
  function handleParsed(parsed: ParsedExpense, text: string) {
    if (parsed.missingAmount) {
      push("agent", "Qual foi o valor?");
      setPending({ text, parsed });
      setQuickReplies(null);
      return;
    }
    if (parsed.cardAmbiguous) {
      push("agent", "Você tem mais de um cartão — qual deles?");
      setPending({ text, parsed });
      setQuickReplies({ kind: "card" });
      return;
    }
    if (parsed.cardNotFound !== null) {
      push(
        "agent",
        p.creditCards.length === 0
          ? "Você ainda não tem cartão cadastrado. Qual foi a forma de pagamento?"
          : "Não achei esse cartão cadastrado. Qual foi a forma de pagamento?",
      );
      setPending({ text, parsed });
      setQuickReplies({ kind: "payment" });
      return;
    }
    if (parsed.needsInstallments) {
      push("agent", "Vai ser dividido? Em quantas vezes?");
      setPending({ text, parsed });
      setQuickReplies({ kind: "installments" });
      return;
    }
    setPending({ text, parsed });
    setQuickReplies(null);
    setCategory(parsed.type === "despesa" ? suggestCategoryFor(parsed.description) : "Outros");
    push("agent", `Entendi assim: ${describeParsedExpense(parsed, cards)}. Confere?`);
  }

  function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    if (!p.user) {
      p.setAuthOpen(true);
      return;
    }
    push("user", trimmed);
    setInput("");
    // Perguntas sobre as finanças primeiro; o resto tenta virar lançamento.
    if (!pending) {
      const answer = answerFinanceQuestion(trimmed, {
        settings: p.settings,
        transactions: p.transactions,
        invoices: p.creditCardInvoices,
      });
      if (answer) {
        push("agent", answer);
        return;
      }
    }
    const combined = pending ? `${pending.text} ${trimmed}` : trimmed;
    const reparsed = parseExpenseText(combined, cards);
    // A resposta pode completar a frase anterior sem repetir o que já foi
    // respondido por botão (cartão, parcelas): mantém esses acertos.
    const merged: ParsedExpense = pending
      ? {
          ...reparsed,
          payment: reparsed.payment ?? pending.parsed.payment,
          installments:
            reparsed.installments > 1 ? reparsed.installments : pending.parsed.installments,
          needsInstallments:
            reparsed.needsInstallments &&
            (reparsed.installments > 1 ? reparsed.installments : pending.parsed.installments) ===
              1,
          cardAmbiguous: reparsed.payment ? false : reparsed.cardAmbiguous,
          cardNotFound: reparsed.payment ? null : reparsed.cardNotFound,
        }
      : reparsed;
    if (merged.payment?.method === "credit_card" && merged.installments > 1) {
      merged.payment = { ...merged.payment, installments: merged.installments };
    }
    handleParsed(merged, combined);
  }

  /** Respostas rápidas: preenchem o que faltava sem reescrever a frase. */
  function answerQuick(value: string) {
    if (!pending) return;
    const parsed = pending.parsed;
    if (quickReplies?.kind === "card") {
      const card = cards.find((c) => c.id === value);
      if (!card) return;
      push("user", `Cartão ${card.name}`);
      handleParsed(
        { ...parsed, payment: { method: "credit_card", cardId: card.id, installments: parsed.installments } },
        pending.text,
      );
      return;
    }
    if (quickReplies?.kind === "installments") {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1 || n > 48) return;
      push("user", n === 1 ? "À vista" : `${n}x`);
      const payment =
        parsed.payment?.method === "credit_card"
          ? { ...parsed.payment, installments: n }
          : parsed.payment;
      handleParsed({ ...parsed, installments: n, needsInstallments: false, payment }, pending.text);
      return;
    }
    if (quickReplies?.kind === "payment") {
      if (value !== "pix" && value !== "debito" && value !== "dinheiro") return;
      push("user", value === "pix" ? "Pix" : value === "debito" ? "Débito" : "Dinheiro");
      handleParsed({ ...parsed, payment: { method: value } }, pending.text);
    }
  }

  async function confirmSave() {
    if (!pending || !p.user) return;
    const parsed = pending.parsed;
    if (parsed.amount === null) return;
    setBusy(true);
    const saved =
      parsed.type === "despesa" && parsed.shareWith
        ? await p.addSharedExpense(
            {
              date: isoDate(),
              type: parsed.type,
              amount: parsed.amount,
              category,
              description: parsed.description,
            },
            parsed.payment ?? undefined,
            [parsed.shareWith],
          )
        : await p.add(
            {
              date: isoDate(),
              type: parsed.type,
              amount: parsed.amount,
              category: parsed.type === "despesa" ? category : null,
              description: parsed.description,
            },
            false,
            parsed.type === "despesa" ? (parsed.payment ?? undefined) : undefined,
          );
    setBusy(false);
    if (!saved) {
      push("agent", "Não consegui salvar — tenta de novo?");
      return;
    }
    push("agent", `Salvo! ${describeParsedExpense(parsed, cards)}.`);
    setPending(null);
    setQuickReplies(null);
  }

  function cancel() {
    push("agent", "Beleza, descartei esse lançamento.");
    setPending(null);
    setQuickReplies(null);
  }

  const confirmReady =
    pending !== null &&
    pending.parsed.amount !== null &&
    !pending.parsed.missingAmount &&
    !pending.parsed.cardAmbiguous &&
    pending.parsed.cardNotFound === null &&
    !pending.parsed.needsInstallments &&
    quickReplies === null;

  return (
    <section
      className={`panel settings-panel${full ? " text-chat-full" : ""}`}
      aria-label={full ? "Agente" : "Registrar despesa por texto"}
    >
      <h2>
        <MessageSquareText size={17} />
        {full ? "Agente" : "Registrar por texto"}
      </h2>
      <p className="subtle-note">
        {full
          ? "Escreva como falaria no chat — eu entendo a despesa, pergunto o que faltar e só salvo depois que você confirmar."
          : "Escreva como falaria no chat — valor, pagamento e parcelas — ou pergunte como tá seu financeiro. Nada é salvo sem você confirmar."}
      </p>
      <div className="text-chat-messages">
        {messages.map((m, i) => (
          <div
            key={i}
            className={`text-chat-message ${m.from === "user" ? "text-chat-user" : "text-chat-agent"}`}
          >
            {m.text}
          </div>
        ))}
      </div>
      {quickReplies?.kind === "card" && (
        <div className="text-chat-quick">
          {cards.map((card) => (
            <Button key={card.id} type="button" variant="outline" size="sm" onClick={() => answerQuick(card.id)}>
              Cartão {card.name}
            </Button>
          ))}
        </div>
      )}
      {quickReplies?.kind === "installments" && (
        <div className="text-chat-quick">
          <Button type="button" variant="outline" size="sm" onClick={() => answerQuick("1")}>
            À vista
          </Button>
          {[2, 3, 6, 12].map((n) => (
            <Button key={n} type="button" variant="outline" size="sm" onClick={() => answerQuick(String(n))}>
              {n}x
            </Button>
          ))}
        </div>
      )}
      {quickReplies?.kind === "payment" && (
        <div className="text-chat-quick">
          <Button type="button" variant="outline" size="sm" onClick={() => answerQuick("pix")}>
            Pix
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => answerQuick("debito")}>
            Débito
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => answerQuick("dinheiro")}>
            Dinheiro
          </Button>
        </div>
      )}
      {confirmReady && pending && (
        <div className="text-chat-confirm">
          <strong>{describeParsedExpense(pending.parsed, cards)}</strong>
          <span className="subtle-note">{pending.parsed.description}</span>
          {pending.parsed.type === "despesa" && (
            <label>
              Categoria
              <select value={category} onChange={(e) => setCategory(e.target.value as Category)}>
                {categories.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
          )}
          <div className="settings-save">
            <Button type="button" variant="outline" onClick={cancel}>
              <X size={15} /> Descartar
            </Button>
            <Button type="button" onClick={() => void confirmSave()} disabled={busy}>
              <Check size={15} /> {busy ? "Salvando…" : "Salvar"}
            </Button>
          </div>
        </div>
      )}
      <form
        className="text-chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          maxLength={500}
          placeholder="Ex.: comprei 45 reais no cartão C6"
          aria-label="Descreva a despesa"
        />
        <Button type="submit" size="icon" aria-label="Enviar" disabled={busy || p.loading}>
          <Send size={16} />
        </Button>
      </form>
    </section>
  );
}
