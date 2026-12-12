import { describe, expect, it } from "vitest";
import { pageHead } from "./metadata";

describe("pageHead", () => {
  it("usa Grana no título e no og:title", () => {
    const head = pageHead("Início", "Resumo do mês");
    expect(head.meta).toContainEqual({ title: "Início · Grana" });
    expect(head.meta).toContainEqual({
      property: "og:title",
      content: "Início · Grana",
    });
    expect(JSON.stringify(head)).not.toContain("Plano Casa");
  });
});
