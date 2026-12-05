import {
  categories,
  dateSchema,
  parseDecimal,
  transactionSchema,
  type Transaction,
} from "@/lib/finance";

export type Category = (typeof categories)[number];

/**
 * Uma linha de extrato/fatura, com o valor assinado: negativo é saída
 * (despesa), positivo é entrada (recebimento). A categoria é a sugestão
 * (ver `src/lib/categorization.ts`) e só vale para despesas.
 */
export type StatementRow = {
  date: string;
  description: string;
  amount: number;
  category: Category | null;
};

export type StatementParseResult = {
  rows: StatementRow[];
  errors: { line: number; message: string }[];
};

/** Mesma chave de deduplicação do `importCsv`: data+tipo+valor+categoria+descrição. */
export function statementDedupeKey(
  t: Pick<Transaction, "date" | "type" | "amount" | "category" | "description">,
) {
  return [t.date, t.type, t.amount, t.category ?? "", t.description].join("|");
}

/** Converte uma linha de extrato em lançamento: valor negativo vira despesa, positivo vira recebimento. */
export function statementRowToTransaction(row: StatementRow): Omit<Transaction, "id"> {
  if (!Number.isFinite(row.amount) || row.amount === 0)
    throw new Error("Valor zero não pode virar lançamento.");
  const type = row.amount < 0 ? "despesa" : "recebimento";
  const { id: _id, ...parsed } = transactionSchema.parse({
    date: row.date,
    type,
    amount: Math.abs(row.amount),
    category: type === "despesa" ? row.category : null,
    description: row.description.trim().slice(0, 500) || "Lançamento importado",
  });
  return parsed;
}

/**
 * Remove as linhas que já existem nas transações do usuário (mesma chave do
 * `importCsv`) e as repetidas dentro do próprio extrato.
 */
export function dedupeStatementRows(
  rows: StatementRow[],
  existingTransactions: Transaction[],
): { unique: StatementRow[]; duplicates: StatementRow[] } {
  const seen = new Set(existingTransactions.map((t) => statementDedupeKey(t)));
  const unique: StatementRow[] = [];
  const duplicates: StatementRow[] = [];
  for (const row of rows) {
    const key = statementDedupeKey(statementRowToTransaction(row));
    if (seen.has(key)) {
      duplicates.push(row);
      continue;
    }
    seen.add(key);
    unique.push(row);
  }
  return { unique, duplicates };
}

function parseStatementDate(raw: string): string | null {
  const s = raw.trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    const date = `${iso[1]}-${iso[2]}-${iso[3]}`;
    return dateSchema.safeParse(date).success ? date : null;
  }
  const br = s.match(/^(\d{2})[\/-](\d{2})[\/-](\d{4})$/);
  if (br) {
    const date = `${br[3]}-${br[2]}-${br[1]}`;
    return dateSchema.safeParse(date).success ? date : null;
  }
  const compact = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compact) {
    const date = `${compact[1]}-${compact[2]}-${compact[3]}`;
    return dateSchema.safeParse(date).success ? date : null;
  }
  return null;
}

const normalizeHeader = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s_]+/g, "");

function splitLine(line: string, separator: string): string[] {
  const cells: string[] = [];
  let cell = "",
    quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (char === separator && !quoted) {
      cells.push(cell);
      cell = "";
    } else cell += char;
  }
  cells.push(cell);
  return cells.map((part) => part.trim());
}

type ColumnMap = {
  date: number;
  description: number;
  amount: number;
  sign: number;
  category: number;
};

function detectColumns(headerCells: string[]): ColumnMap | null {
  const normalized = headerCells.map(normalizeHeader);
  const find = (...names: string[]) => normalized.findIndex((cell) => names.includes(cell));
  const date = find("data");
  const description = find(
    "descricao",
    "historico",
    "memo",
    "lancamento",
    "estabelecimento",
    "descricao/historico",
  );
  const amount = find("valor");
  if (date < 0 || description < 0 || amount < 0) return null;
  return {
    date,
    description,
    amount,
    sign: find(
      "tipo",
      "debito/credito",
      "debito",
      "credito",
      "entrada/saida",
      "natureza",
      "d/c",
      "dc",
    ),
    category: find("categoria"),
  };
}

function signFromValue(raw: string): 1 | -1 | null {
  const value = normalizeHeader(raw);
  if (["d", "debito", "saida", "s", "deb", "-"].includes(value) || value.includes("deb")) return -1;
  if (["c", "credito", "entrada", "e", "cred", "+"].includes(value) || value.includes("cred"))
    return 1;
  return null;
}

/**
 * Lê um CSV de extrato/fatura. Aceita colunas data, descrição e valor (com
 * sinal débito/crédito e formato pt-BR via `parseDecimal`), com cabeçalho
 * detectado — ou, sem cabeçalho, a ordem data, descrição, valor. Linhas
 * inválidas são relatadas em `errors` e ignoradas.
 */
export function parseStatementCsv(text: string): StatementParseResult {
  const lines = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((line) => line.trim());
  const rows: StatementRow[] = [];
  const errors: StatementParseResult["errors"] = [];
  if (!lines.length) return { rows, errors };
  const firstLine = lines[0] ?? "";
  const separator =
    (firstLine.match(/;/g) ?? []).length >= (firstLine.match(/,/g) ?? []).length ? ";" : ",";
  const headerCells = splitLine(firstLine, separator);
  let columns = detectColumns(headerCells);
  let startIndex = 1;
  if (!columns) {
    // Sem cabeçalho reconhecível: tenta a ordem data, descrição, valor.
    columns = { date: 0, description: 1, amount: 2, sign: -1, category: -1 };
    startIndex = 0;
  }
  lines.slice(startIndex).forEach((line, index) => {
    const lineNumber = index + startIndex + 1;
    const cells = splitLine(line, separator);
    const date = parseStatementDate(cells[columns.date] ?? "");
    if (!date) {
      errors.push({ line: lineNumber, message: "Data inválida. Use AAAA-MM-DD ou DD/MM/AAAA." });
      return;
    }
    const description = (cells[columns.description] ?? "").trim();
    if (!description) {
      errors.push({ line: lineNumber, message: "Descrição vazia." });
      return;
    }
    let amount = parseDecimal(cells[columns.amount] ?? "");
    if (!Number.isFinite(amount) || amount === 0) {
      errors.push({ line: lineNumber, message: "Valor inválido ou zero." });
      return;
    }
    if (columns.sign >= 0) {
      const sign = signFromValue(cells[columns.sign] ?? "");
      if (sign === -1) amount = -Math.abs(amount);
      else if (sign === 1) amount = Math.abs(amount);
    }
    const categoryRaw = columns.category >= 0 ? (cells[columns.category] ?? "").trim() : "";
    const category = (categories as readonly string[]).includes(categoryRaw)
      ? (categoryRaw as Category)
      : null;
    rows.push({ date, description, amount, category });
  });
  return { rows, errors };
}

function ofxTag(block: string, tag: string): string | null {
  const match = block.match(new RegExp(`<${tag}>\\s*([^<\\n\\r]*)`, "i"));
  return match?.[1]?.trim() || null;
}

/**
 * Parser simples de OFX/SGML: extrai DTPOSTED, TRNAMT e MEMO/NAME de cada
 * STMTTRN. Blocos sem data ou valor válidos são relatados em `errors`.
 */
export function parseStatementOfx(text: string): StatementParseResult {
  const rows: StatementRow[] = [];
  const errors: StatementParseResult["errors"] = [];
  const blocks =
    text.match(/<STMTTRN>([\s\S]*?)(?:<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi) ?? [];
  blocks.forEach((block, index) => {
    const line = index + 1;
    const posted = ofxTag(block, "DTPOSTED");
    const date = posted ? parseStatementDate(posted.slice(0, 8)) : null;
    if (!date) {
      errors.push({ line, message: "DTPOSTED inválido ou ausente." });
      return;
    }
    const amountRaw = ofxTag(block, "TRNAMT");
    const amount = amountRaw === null ? NaN : Number(amountRaw.replace(",", "."));
    if (!Number.isFinite(amount) || amount === 0) {
      errors.push({ line, message: "TRNAMT inválido ou zero." });
      return;
    }
    const description = ofxTag(block, "MEMO") ?? ofxTag(block, "NAME") ?? "Lançamento do extrato";
    rows.push({ date, description, amount, category: null });
  });
  if (!blocks.length)
    errors.push({ line: 1, message: "Nenhuma transação (STMTTRN) encontrada no arquivo OFX." });
  return { rows, errors };
}
