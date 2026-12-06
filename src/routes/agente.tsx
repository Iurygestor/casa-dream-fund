import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { usePlan } from "@/components/plan/provider";
import { TextExpenseChat } from "@/components/plan/text-expense-chat";
import { loadAgentFabState, showAgentFab } from "@/components/plan/agent-fab";
import { pageHead } from "@/lib/metadata";

/**
 * O Agente é só o chat, estilo ChatGPT: escreve, ele entende, pergunta o
 * que faltar e salva depois da confirmação. O resumo do dia e as
 * recomendações vivem no dashboard — aqui não há mais painel nenhum.
 */
export const Route = createFileRoute("/agente")({
  head: () =>
    pageHead(
      "Agente",
      "Converse com o agente: registre despesas por texto e pergunte como tá seu financeiro.",
    ),
  component: AgentPage,
});

function AgentPage() {
  const p = usePlan();
  const storageUserId = p.user?.id ?? "guest";
  const [fabHidden, setFabHidden] = useState(false);

  useEffect(() => {
    const refresh = () => setFabHidden(loadAgentFabState(storageUserId).hidden);
    refresh();
    window.addEventListener("grana:agent-fab-changed", refresh);
    return () => window.removeEventListener("grana:agent-fab-changed", refresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.user?.id]);

  return (
    <>
      <TextExpenseChat full />
      {fabHidden && (
        <p className="subtle-note">
          A bolinha do agente está escondida.{" "}
          <Button variant="link" onClick={() => showAgentFab(storageUserId)}>
            Mostrar a bolinha do agente em todas as telas
          </Button>
        </p>
      )}
    </>
  );
}
