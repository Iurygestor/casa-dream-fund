/**
 * Mensagem de erro legível para o usuário, com a causa real do Supabase.
 *
 * Antes, os salvamentos de cartão/orçamento mostravam só uma frase genérica
 * ("Não foi possível salvar o cartão. Tente novamente.") e a causa — por
 * exemplo, a falta de política RLS de INSERT — ficava escondida no console.
 * Esta função extrai `message` (+ `code`/`details` quando o erro do
 * Supabase trouxer) para o toast mostrar o motivo de verdade.
 */

type SupabaseLikeError = {
  message?: unknown;
  code?: unknown;
  details?: unknown;
  hint?: unknown;
};

const MAX_LENGTH = 300;

function asText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Mensagem curta e útil a partir de qualquer erro lançado/capturado. */
export function describeError(error: unknown, fallback = "Erro desconhecido."): string {
  if (error instanceof Error && error.message.trim()) {
    return truncate(error.message.trim(), withCode(error));
  }
  if (error && typeof error === "object") {
    const like = error as SupabaseLikeError;
    const message = asText(like.message);
    if (message) return truncate(message, withCode(like));
  }
  if (typeof error === "string" && error.trim()) return truncate(error.trim());
  return fallback;
}

function withCode(error: unknown): { code?: string; details?: string } {
  if (!error || typeof error !== "object") return {};
  const like = error as SupabaseLikeError;
  const code = asText(like.code);
  const details = asText(like.details);
  return {
    ...(code ? { code } : {}),
    ...(details ? { details } : {}),
  };
}

function truncate(message: string, extra?: { code?: string; details?: string }): string {
  const parts = [message];
  if (extra?.code) parts.push(`(código ${extra.code})`);
  if (extra?.details) parts.push(extra.details);
  const joined = parts.join(" ");
  return joined.length > MAX_LENGTH ? `${joined.slice(0, MAX_LENGTH - 1)}…` : joined;
}
