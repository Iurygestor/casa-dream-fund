import { categories, type Transaction } from "@/lib/finance";

export type Category = (typeof categories)[number];

export type CategorizationRule = {
  id: string;
  /** Substring minúscula e sem acento da descrição que dispara a regra. */
  pattern: string;
  category: Category;
  hits: number;
  correct: number;
  wrong: number;
};

export type CategorySuggestion = {
  category: Category | null;
  confidence: "high" | "medium" | "low";
  reason: string;
};

const STOPWORDS = new Set([
  "de",
  "do",
  "da",
  "dos",
  "das",
  "em",
  "no",
  "na",
  "nos",
  "nas",
  "para",
  "com",
  "e",
  "o",
  "a",
  "os",
  "as",
  "um",
  "uma",
  "ao",
  "pagamento",
  "pgto",
  "compra",
]);

export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function tokens(value: string): string[] {
  return normalizeText(value)
    .split(" ")
    .filter((token) => token.length >= 3 && !STOPWORDS.has(token));
}

/** Padrão de uma descrição: a descrição normalizada (até 60 caracteres). */
export function patternFromDescription(description: string): string {
  return normalizeText(description).slice(0, 60);
}

function newId() {
  try {
    return crypto.randomUUID();
  } catch {
    return `cat-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
  }
}

/**
 * Sugere a categoria de uma despesa, nesta ordem:
 * 1. regra do usuário cujo padrão aparece na descrição (a de mais acertos);
 * 2. histórico do usuário (descrições parecidas já categorizadas);
 * 3. nenhuma sugestão.
 */
export function suggestCategory(
  description: string,
  rules: CategorizationRule[],
  transactions: Transaction[],
): CategorySuggestion {
  const normalized = normalizeText(description);
  if (!normalized) {
    return {
      category: null,
      confidence: "low",
      reason: "Descreva o lançamento para receber uma sugestão.",
    };
  }
  const matching = rules
    .filter((rule) => rule.pattern && normalized.includes(rule.pattern))
    .sort((a, b) => b.correct - a.correct || b.hits - a.hits);
  const rule = matching[0];
  if (rule) {
    return {
      category: rule.category,
      confidence: rule.correct >= 2 ? "high" : "medium",
      reason: `Regra salva para "${rule.pattern}" (${rule.correct} acerto${rule.correct === 1 ? "" : "s"}).`,
    };
  }
  const descriptionTokens = new Set(tokens(description));
  const byCategory = new Map<Category, number>();
  for (const transaction of transactions) {
    if (transaction.type !== "despesa" || !transaction.category) continue;
    const shared = tokens(transaction.description).filter((token) =>
      descriptionTokens.has(token),
    ).length;
    if (shared > 0) {
      byCategory.set(transaction.category, (byCategory.get(transaction.category) ?? 0) + shared);
    }
  }
  const best = [...byCategory.entries()].sort((a, b) => b[1] - a[1])[0];
  if (best) {
    return {
      category: best[0],
      confidence: best[1] >= 2 ? "medium" : "low",
      reason: "Você já usou essa categoria para descrições parecidas.",
    };
  }
  return {
    category: null,
    confidence: "low",
    reason: "Nenhuma regra ou lançamento parecido encontrado.",
  };
}

/**
 * Aprende com uma correção de categoria: atualiza a regra do padrão (conta
 * acerto quando a sugestão foi confirmada e erro quando foi corrigida) ou
 * cria uma regra nova. Devolve as regras atualizadas, sem mutar o original.
 */
export function learnFromCorrection(
  description: string,
  oldCategory: Category | null,
  newCategory: Category,
  rules: CategorizationRule[],
): CategorizationRule[] {
  const pattern = patternFromDescription(description);
  if (!pattern) return rules;
  const index = rules.findIndex((rule) => rule.pattern === pattern);
  if (index < 0) {
    return [
      ...rules,
      { id: newId(), pattern, category: newCategory, hits: 1, correct: 1, wrong: 0 },
    ];
  }
  const rule = rules[index] as CategorizationRule;
  const wasWrong =
    oldCategory !== null && oldCategory !== newCategory && oldCategory === rule.category;
  const confirmed = oldCategory === newCategory;
  const updated: CategorizationRule = {
    ...rule,
    category: newCategory,
    hits: rule.hits + 1,
    correct: rule.correct + (confirmed || oldCategory === null ? 1 : 0),
    wrong: rule.wrong + (wasWrong ? 1 : 0),
  };
  return rules.map((item, i) => (i === index ? updated : item));
}

const storageKey = (userId: string) => `grana:categorization:${userId}`;

function parseStoredRule(value: unknown): CategorizationRule | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (
    typeof raw["pattern"] !== "string" ||
    !raw["pattern"] ||
    typeof raw["category"] !== "string" ||
    !(categories as readonly string[]).includes(raw["category"])
  ) {
    return null;
  }
  const count = (field: unknown) =>
    typeof field === "number" && Number.isFinite(field) && field >= 0 ? Math.floor(field) : 0;
  return {
    id: typeof raw["id"] === "string" ? raw["id"] : newId(),
    pattern: raw["pattern"],
    category: raw["category"] as Category,
    hits: count(raw["hits"]),
    correct: count(raw["correct"]),
    wrong: count(raw["wrong"]),
  };
}

/**
 * Persistência local (por usuário) enquanto a tabela `categorization_rules`
 * não existe no banco — ver `docs/automation-tables.md`.
 */
export function loadCategorizationRules(userId: string): CategorizationRule[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => parseStoredRule(item))
      .filter((rule): rule is CategorizationRule => rule !== null);
  } catch {
    return [];
  }
}

export function saveCategorizationRules(userId: string, rules: CategorizationRule[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(storageKey(userId), JSON.stringify(rules));
  } catch {
    // Armazenamento indisponível/cheio: as regras ficam só na sessão.
  }
}
