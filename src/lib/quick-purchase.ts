import { categories, isValidInstallments, type Transaction } from "@/lib/finance";
import {
  loadCategorizationRules,
  suggestCategory,
  type CategorizationRule,
} from "@/lib/categorization";

export type Category = (typeof categories)[number];

export type QuickPurchasePayment = "pix" | "debito" | "dinheiro" | "card";

export type QuickPurchasePrefs = {
  category: Category;
  payment: QuickPurchasePayment;
  cardId: string | null;
  installments: number;
};

export const DEFAULT_QUICK_PURCHASE_PREFS: QuickPurchasePrefs = {
  category: "Outros",
  payment: "pix",
  cardId: null,
  installments: 1,
};

const storageKey = (userId: string) => `grana:quick-purchase:${userId}`;

function isCategory(value: unknown): value is Category {
  return typeof value === "string" && (categories as readonly string[]).includes(value);
}

function isQuickPayment(value: unknown): value is QuickPurchasePayment {
  return (
    value === "pix" || value === "debito" || value === "dinheiro" || value === "card"
  );
}

/**
 * Última categoria, forma de pagamento e parcelamento usados na compra
 * rápida, por usuário. Retorna os padrões (categoria "Outros", Pix, à vista)
 * quando não há nada salvo ou o conteúdo está corrompido.
 */
export function loadQuickPurchasePrefs(userId: string): QuickPurchasePrefs {
  try {
    if (typeof localStorage === "undefined") return DEFAULT_QUICK_PURCHASE_PREFS;
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return DEFAULT_QUICK_PURCHASE_PREFS;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return DEFAULT_QUICK_PURCHASE_PREFS;
    const record = parsed as Record<string, unknown>;
    return {
      category: isCategory(record["category"]) ? record["category"] : "Outros",
      payment: isQuickPayment(record["payment"]) ? record["payment"] : "pix",
      cardId: typeof record["cardId"] === "string" ? record["cardId"] : null,
      installments: isValidInstallments(record["installments"])
        ? record["installments"]
        : 1,
    };
  } catch {
    return DEFAULT_QUICK_PURCHASE_PREFS;
  }
}

export function saveQuickPurchasePrefs(userId: string, prefs: QuickPurchasePrefs): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(storageKey(userId), JSON.stringify(prefs));
  } catch {
    // Armazenamento indisponível/cheio: a preferência vale só para a sessão.
  }
}

/**
 * Palavras comuns de mercado e do dia a dia, para sugerir a categoria já na
 * primeira compra — antes de o usuário ter regras ou histórico. As regras
 * salvas e o histórico do usuário têm prioridade sobre estas palavras.
 */
const KEYWORD_CATEGORIES: { words: string[]; category: Category }[] = [
  {
    words: ["mercado", "supermercado", "feira", "padaria", "açougue", "hortifruti"],
    category: "Alimentação",
  },
  { words: ["posto", "gasolina", "combustível", "etanol"], category: "Gasolina" },
  { words: ["farmácia", "remédio", "drogaria"], category: "Saúde" },
  { words: ["aluguel", "condomínio"], category: "Aluguel" },
  { words: ["academia", "gym"], category: "Academia" },
  { words: ["internet", "wifi", "wi-fi"], category: "Internet" },
  { words: ["faculdade", "mensalidade"], category: "Faculdade" },
];

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function keywordCategory(description: string): Category | null {
  const normalized = normalize(description);
  for (const entry of KEYWORD_CATEGORIES) {
    if (entry.words.some((word) => normalized.includes(normalize(word)))) return entry.category;
  }
  return null;
}

/**
 * Sugestão de categoria para a compra rápida, nesta ordem: regras do
 * usuário e histórico (como no /lancar) e, sem correspondência, as palavras
 * comuns acima. Devolve `null` quando nada sugere uma categoria.
 */
export function suggestQuickCategory(
  description: string,
  rules: CategorizationRule[] = [],
  transactions: Transaction[] = [],
): Category | null {
  if (description.trim().length < 3) return null;
  const fromRules = suggestCategory(description, rules, transactions).category;
  if (fromRules) return fromRules;
  return keywordCategory(description);
}

/** Regras salvas do usuário (atalho para o formulário de compra rápida). */
export function loadQuickCategoryRules(userId: string): CategorizationRule[] {
  return loadCategorizationRules(userId);
}
