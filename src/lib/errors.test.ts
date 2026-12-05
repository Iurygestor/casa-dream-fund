import { describe, expect, it } from "vitest";
import { describeError } from "@/lib/errors";

describe("describeError", () => {
  it("usa a mensagem de um Error comum", () => {
    expect(describeError(new Error("Falha de rede."))).toBe("Falha de rede.");
  });

  it("inclui código e detalhes de um erro no formato do Supabase", () => {
    const error = {
      message: 'new row violates row-level security policy for table "credit_cards"',
      code: "42501",
      details: null,
      hint: null,
    };
    expect(describeError(error)).toBe(
      'new row violates row-level security policy for table "credit_cards" (código 42501)',
    );
  });

  it("cai para o fallback quando não há mensagem aproveitável", () => {
    expect(describeError(null)).toBe("Erro desconhecido.");
    expect(describeError(undefined)).toBe("Erro desconhecido.");
    expect(describeError("")).toBe("Erro desconhecido.");
    expect(describeError(42, "Sem salvar.")).toBe("Sem salvar.");
  });

  it("usa a mensagem de uma string lançada", () => {
    expect(describeError("Tabela não encontrada.")).toBe("Tabela não encontrada.");
  });

  it("trunca mensagens muito longas", () => {
    const long = "x".repeat(500);
    const result = describeError(new Error(long));
    expect(result.length).toBeLessThanOrEqual(300);
    expect(result.endsWith("…")).toBe(true);
  });
});
