import {
  parseDecimal,
  type TransactionPayment,
} from "./finance";

/**
 * Registrar despesa por texto, sem IA: só análise lógica (regras e
 * expressões regulares) sobre a frase do usuário.
 *
 * Ex.: "Acabei de comprar no cartão c6 crédito o valor de 45 reais"
 *   → R$ 45,00 · cartão C6 · à vista
 * Ex.: "comprei geladeira 1200 no cartão nubank em 12x"
 *   → R$ 1.200,00 · cartão Nubank · 12x de R$ 100,00
 *
 * O que a análise extrai da frase:
 * - valor: "R$ 45", "45 reais", "45,50" (só o número, quando é o único)
 * - forma de pagamento: pix, débito, dinheiro, cartão (com o nome do cartão)
 * - parcelas: "3x", "em 3 vezes", "parcelado em 3", "dividido em 3"
 * - tipo: "recebi ..." vira recebimento; o resto é despesa
 *
 * O que ela NÃO faz: não inventa nada que não esteja na frase. Se faltar
 * o valor, se o cartão citado não existir ou se "parcelado" vier sem o
 * número de vezes, o retorno marca o que falta e o chat pergunta.
 */

export type ExpenseCard = { id: string; name: string; institution: string };

export type ParsedExpense = {
  amount: number | null;
  type: "despesa" | "recebimento";
  description: string;
  payment: TransactionPayment | null;
  installments: number;
  /** "parcelado" sem dizer em quantas vezes. */
  needsInstallments: boolean;
  /** "cartão" citado sem nome e há mais de um cartão cadastrado. */
  cardAmbiguous: boolean;
  /** Nome do cartão citado que não existe (ou "" quando não há cartão). */
  cardNotFound: string | null;
  missingAmount: boolean;
  /** Nome de quem divide a despesa com o usuário ("dividido com <nome>"). */
  shareWith?: string;
};

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function cleanDescription(text: string): string {
  return text.trim().replace(/\s+/g, " ").slice(0, 500);
}

const AMOUNT_PATTERN =
  "(\\d{1,3}(?:\\.\\d{3})*,\\d{2}|\\d+,\\d{2}|\\d+(?:\\.\\d+)?)";

/** Extrai o número de parcelas; null quando a frase não fala em parcelas. */
function extractInstallments(normalized: string): number | null {
  const patterns = [
    /(\d{1,2})\s*x\b/,
    /\bem\s+(\d{1,2})\s+vezes\b/,
    /parcelad[oa]s?\s+(?:em\s+)?(\d{1,2})\b/,
    /dividid[oa]s?\s+(?:em\s+)?(\d{1,2})\b/,
    /(\d{1,2})\s+parcelas\b/,
  ];
  for (const pattern of patterns) {
    const match = normalized.match(pattern);
    if (match) {
      const n = Number(match[1]);
      if (Number.isInteger(n) && n >= 1 && n <= 48) return n;
    }
  }
  return null;
}

function mentionsInstallments(normalized: string): boolean {
  // "dividido com <nome>" não é parcelamento: não pode virar pergunta
  // de parcelas no chat.
  const withoutShare = normalized.replace(/dividid[oa]s?\s+com\b/g, " ");
  return /\bparcelad[oa]s?\b/.test(withoutShare) || /\bdividid[oa]s?\b/.test(withoutShare);
}

/** Extrai "dividido/dividir com <nome>" e devolve o nome com a inicial maiúscula. */
function extractShareWith(text: string): string | null {
  const match = text.match(/(?:dividid[oa]s?|dividir)\s+com\s+(?:a\s+|o\s+)?([a-zà-ú]+)/i);
  if (!match?.[1]) return null;
  const name = match[1].trim();
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Remove o trecho "dividido com <nome>" da descrição salva. */
function stripShareWith(text: string): string {
  return text.replace(/(?:dividid[oa]s?|dividir)\s+com\s+(?:a\s+|o\s+)?[a-zà-ú]+/i, " ");
}

/** Remove os trechos de parcelas para o número deles não virar valor. */
function stripInstallments(normalized: string): string {
  return normalized
    .replace(/\d{1,2}\s*x\b/g, " ")
    .replace(/em\s+\d{1,2}\s+vezes\b/g, " ")
    .replace(/parcelad[oa]s?\s+(?:em\s+)?\d{1,2}\b/g, "parcelado")
    .replace(/dividid[oa]s?\s+(?:em\s+)?\d{1,2}\b/g, "dividido")
    .replace(/\d{1,2}\s+parcelas\b/g, "parcelas");
}

function extractAmount(normalized: string): number | null {
  const clean = stripInstallments(normalized);
  const withCurrency = clean.match(new RegExp(`r\\$\\s*${AMOUNT_PATTERN}`));
  if (withCurrency?.[1]) {
    const value = parseDecimal(withCurrency[1]);
    if (Number.isFinite(value) && value > 0) return value;
  }
  const withReais = clean.match(new RegExp(`${AMOUNT_PATTERN}\\s*(?:reais|real)\\b`));
  if (withReais?.[1]) {
    const value = parseDecimal(withReais[1]);
    if (Number.isFinite(value) && value > 0) return value;
  }
  // Último recurso: um único número solto na frase ("gastei 45 no cartão").
  const numbers = [...clean.matchAll(/(\d+(?:[.,]\d+)?)/g)]
    .map((m) => m[1])
    .filter((raw): raw is string => raw !== undefined)
    .filter((raw) => {
      const value = parseDecimal(raw);
      return Number.isFinite(value) && value > 0;
    });
  if (numbers.length === 1) {
    const only = numbers[0];
    if (only === undefined) return null;
    return parseDecimal(only);
  }
  return null;
}

/** Remove nomes de cartão do texto usado na busca por valor e parcelas. */
function stripCardNames(normalized: string, cards: ExpenseCard[]): string {
  let text = normalized;
  for (const card of cards) {
    for (const candidate of [card.name, card.institution].map(normalize).filter(Boolean)) {
      text = text.split(candidate).join(" ");
      for (const word of candidate.split(/\s+/)) {
        if (word.length >= 2) {
          text = text.replace(new RegExp(`\\b${word}\\b`, "g"), " ");
        }
      }
    }
  }
  return text;
}

function cardMatches(card: ExpenseCard, normalized: string): boolean {
  const candidates = [card.name, card.institution].map(normalize).filter(Boolean);
  return candidates.some((candidate) => {
    if (normalized.includes(candidate)) return true;
    // Nome curto de banco ("c6", "inter"): vale a palavra exata.
    return candidate
      .split(/\s+/)
      .some((word) => word.length >= 2 && new RegExp(`\\b${word}\\b`).test(normalized));
  });
}

function detectPayment(
  normalized: string,
  cards: ExpenseCard[],
): { payment: TransactionPayment | null; cardAmbiguous: boolean; cardNotFound: string | null } {
  if (/\bpix\b/.test(normalized)) return { payment: { method: "pix" }, cardAmbiguous: false, cardNotFound: null };
  if (/\bdebito\b/.test(normalized)) return { payment: { method: "debito" }, cardAmbiguous: false, cardNotFound: null };
  if (/\bdinheiro\b/.test(normalized) || /\bespecie\b/.test(normalized)) {
    return { payment: { method: "dinheiro" }, cardAmbiguous: false, cardNotFound: null };
  }
  if (/\bcartao\b/.test(normalized) || /\bcredito\b/.test(normalized) || /\bfatura\b/.test(normalized)) {
    const matched = cards.filter((card) => cardMatches(card, normalized));
    if (matched.length === 1 && matched[0]) {
      return {
        payment: { method: "credit_card", cardId: matched[0].id, installments: 1 },
        cardAmbiguous: false,
        cardNotFound: null,
      };
    }
    if (matched.length > 1) return { payment: null, cardAmbiguous: true, cardNotFound: null };
    if (cards.length === 1 && cards[0]) {
      return {
        payment: { method: "credit_card", cardId: cards[0].id, installments: 1 },
        cardAmbiguous: false,
        cardNotFound: null,
      };
    }
    if (cards.length === 0) {
      return { payment: null, cardAmbiguous: false, cardNotFound: "" };
    }
    // Vários cartões e nenhum nome citado: precisa perguntar qual.
    return { payment: null, cardAmbiguous: true, cardNotFound: null };
  }
  return { payment: null, cardAmbiguous: false, cardNotFound: null };
}

export function parseExpenseText(text: string, cards: ExpenseCard[]): ParsedExpense {
  const normalized = normalize(text);
  const isIncome =
    /\brecebi\b/.test(normalized) ||
    /\brecebimento\b/.test(normalized) ||
    /\bsalario\b/.test(normalized) ||
    /\bme pagaram\b/.test(normalized) ||
    /\bcaiu\b/.test(normalized);
  // Nomes de cartão com dígito ("c6") não podem virar valor nem parcela:
  // a busca por valor e por parcelas usa o texto sem eles.
  const searchText = stripCardNames(normalized, cards);
  const installments = extractInstallments(searchText);
  const needsInstallments = installments === null && mentionsInstallments(normalized);
  const amount = extractAmount(searchText);
  const shareWith = isIncome ? null : extractShareWith(text);
  const detected = isIncome
    ? { payment: null, cardAmbiguous: false, cardNotFound: null }
    : detectPayment(normalized, cards);
  const payment =
    detected.payment?.method === "credit_card" && installments !== null
      ? { ...detected.payment, installments }
      : detected.payment;
  return {
    amount,
    type: isIncome ? "recebimento" : "despesa",
    description: cleanDescription(stripShareWith(text)),
    payment,
    installments: installments ?? 1,
    needsInstallments,
    cardAmbiguous: detected.cardAmbiguous,
    cardNotFound: detected.cardNotFound,
    missingAmount: amount === null,
    ...(shareWith ? { shareWith } : {}),
  };
}

/** Valor de cada parcela, arredondado para centavos. */
export function installmentValue(amount: number, installments: number): number {
  return Math.round((amount / installments) * 100) / 100;
}

const money = (v: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);

/** Linha de resumo para a confirmação antes de salvar. */
export function describeParsedExpense(parsed: ParsedExpense, cards: ExpenseCard[]): string {
  const parts: string[] = [];
  parts.push(parsed.amount !== null ? money(parsed.amount) : "valor não informado");
  if (parsed.type === "recebimento") {
    parts.push("recebimento");
    return parts.join(" · ");
  }
  const payment = parsed.payment;
  if (payment?.method === "credit_card") {
    const card = cards.find((c) => c.id === payment.cardId);
    parts.push(`Cartão ${card ? card.name : "de crédito"} (crédito)`);
    parts.push(
      parsed.installments > 1
        ? `${parsed.installments}x de ${money(installmentValue(parsed.amount ?? 0, parsed.installments))}`
        : "à vista",
    );
  } else if (payment) {
    parts.push(payment.method === "pix" ? "Pix" : payment.method === "debito" ? "Débito" : "Dinheiro");
  } else {
    parts.push("sem forma de pagamento");
  }
  if (parsed.shareWith) {
    parts.push(`dividido com ${parsed.shareWith}`);
  }
  return parts.join(" · ");
}
