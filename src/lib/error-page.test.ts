import { describe, expect, it } from "vitest";
import { renderErrorPage } from "./error-page";

describe("renderErrorPage", () => {
  it("mostra a página de erro em pt-BR", () => {
    const html = renderErrorPage();
    expect(html).toContain('lang="pt-BR"');
    expect(html).toContain("<title>Esta página não carregou</title>");
    expect(html).toContain("<h1>Esta página não carregou</h1>");
    expect(html).toContain("Algo deu errado por aqui.");
    expect(html).toContain("Tentar novamente");
    expect(html).toContain("Voltar para o início");
  });

  it("não deixa resto de texto em inglês", () => {
    const html = renderErrorPage();
    expect(html).not.toContain("This page didn't load");
    expect(html).not.toContain("Something went wrong");
    expect(html).not.toContain("Try again");
    expect(html).not.toContain("Go home");
    expect(html).not.toContain('lang="en"');
  });

  it("mantém as ações de recarregar e voltar ao início", () => {
    const html = renderErrorPage();
    expect(html).toContain("location.reload()");
    expect(html).toContain('href="/"');
  });
});
