import styles from "@/styles.css?raw";
import { describe, expect, it } from "vitest";

// Responsividade mobile (390px) — guarda de regressão das correções da
// auditoria estática de 2026-12-09. A folha é lida como texto porque o
// jsdom não aplica CSS: o teste trava a existência das regras, não prova
// o layout — a verificação visual em 390px continua pendente no app
// publicado.
describe("Responsividade mobile (390px)", () => {
  it("diálogos de fatura têm margem lateral no celular", () => {
    for (const selector of [".invoice-detail-dialog", ".invoice-edit-dialog"]) {
      expect(styles).toMatch(
        new RegExp(`${selector.replace(".", "\\.")}\\s*\\{[^}]*width:\\s*min\\(100% - 28px`),
      );
    }
  });

  it("linha de fatura empilha total e restante em vez de espremê-los lado a lado", () => {
    expect(styles).toMatch(
      /\.card-invoice-list \.transaction-value\s*\{[^}]*flex-direction:\s*column/,
    );
  });

  it("valores da faixa-resumo da home podem quebrar em vez de cortar com reticências", () => {
    expect(styles).toMatch(
      /@media \(max-width: 600px\)[\s\S]*?\.month-strip-stats strong\s*\{[^}]*white-space:\s*normal/,
    );
  });

  it("campo do chat tem borda visível e altura de toque", () => {
    expect(styles).toMatch(
      /\.text-chat-input input\s*\{[^}]*border:\s*1px solid var\(--border\)[^}]*min-height:\s*46px/,
    );
    expect(styles).toMatch(/\.text-chat-input button\s*\{[^}]*min-width:\s*44px/);
  });

  it("campos do diálogo de edição e da confirmação do chat têm estilo visível", () => {
    expect(styles).toMatch(/\.income-edit-form input,[^}]*border:\s*1px solid var\(--border\)/);
    expect(styles).toMatch(
      /\.text-chat-confirm select,[^}]*border:\s*1px solid var\(--border\)/,
    );
  });

  it("prévia de extrato quebra em linhas no celular em vez de cortar os botões", () => {
    expect(styles).toMatch(
      /@media \(max-width: 560px\)[\s\S]*?\.statement-row\s*\{[^}]*flex-wrap:\s*wrap/,
    );
    expect(styles).toMatch(
      /\.statement-row \.income-entry-actions button\s*\{[^}]*flex:\s*1/,
    );
  });

  it("seletor de categoria da prévia de extrato tem estilo visível", () => {
    expect(styles).toMatch(
      /\.statement-row select\s*\{[^}]*border:\s*1px solid var\(--border\)/,
    );
  });
});
