import { createFileRoute, Link } from "@tanstack/react-router";
import { PageHeading, CloudNotice } from "@/components/plan/shared";
import { pageHead } from "@/lib/metadata";

export const Route = createFileRoute("/privacidade")({
  head: () =>
    pageHead(
      "Política de privacidade",
      "Como o Grana trata seus dados pessoais — rascunho aguardando revisão jurídica.",
    ),
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <>
      <PageHeading
        eyebrow="DOCUMENTO"
        title="Política de privacidade"
        description="Como tratamos os seus dados, em linguagem direta."
      />
      <section className="panel settings-panel">
        <h2>1. Quais dados coletamos</h2>
        <p className="subtle-note">
          Coletamos o mínimo necessário para o app funcionar: seu e-mail e nome de exibição (conta),
          os parâmetros do seu plano (saldo inicial, rendimento, aporte, FGTS, meta) e os
          lançamentos, orçamentos e faturas que você registra. Se você ligar a integração bancária,
          também guardamos as transações importadas que você confirmar.
        </p>
        <h2>2. Onde seus dados ficam</h2>
        <p className="subtle-note">
          Seus dados ficam no Supabase (banco de dados e autenticação), com acesso restrito à sua
          conta por regras de segurança (RLS owner-only). Regras de categorização, regras
          recorrentes e importações bancárias pendentes ficam, por enquanto, só no seu navegador
          (localStorage) — ver docs/automation-tables.md — e não sincronizam entre aparelhos.
        </p>
        <h2>3. O que não coletamos</h2>
        <p className="subtle-note">
          Não pedimos nem guardamos senha do seu banco, número completo de cartão, CVV ou token de
          acesso em texto claro. A integração bancária usa consentimento no ambiente do
          banco/agregador. Métricas de uso só existem se você ligar o opt-in em Ajustes — por
          padrão, desligado — e ficam só no seu navegador, sem envio externo.
        </p>
        <h2>4. Seus direitos (LGPD)</h2>
        <p className="subtle-note">
          Nos termos da Lei Geral de Proteção de Dados (Lei 13.709/2018), você tem direito a
          confirmar a existência de tratamento, acessar seus dados, corrigi-los, pedir a
          anonimização, bloqueio ou eliminação, e revogar consentimentos. Você pode exportar seus
          dados em CSV em Ajustes e pedir a exclusão da conta pelo canal de suporte (a definir — ver
          docs/saas.md).
        </p>
        <h2>5. Compartilhamento</h2>
        <p className="subtle-note">
          Não vendemos seus dados nem os compartilhamos com terceiros para fins de marketing. Quando
          a integração bancária estiver ligada, os dados necessários à sincronização são
          compartilhados apenas com o agregador escolhido, nos limites do consentimento que você der
          — e você pode revogar esse consentimento a qualquer momento.
        </p>
        <h2>6. Retenção</h2>
        <p className="subtle-note">
          Guardamos seus dados enquanto sua conta existir. Ao excluir a conta, seus lançamentos,
          orçamentos e parâmetros são apagados. Cópias de segurança, se houver, seguem o ciclo de
          retenção do provedor de infraestrutura.
        </p>
        <h2>7. Contato</h2>
        <p className="subtle-note">
          O canal de contato do encarregado de dados ainda será definido (ver docs/saas.md). Até lá,
          use o suporte do aplicativo.
        </p>
        <p className="subtle-note">
          <strong>Rascunho — precisa de revisão jurídica antes de publicar.</strong>
        </p>
        <p className="subtle-note">
          <Link to="/termos">Ler os Termos de Uso</Link> ·{" "}
          <Link to="/ajustes">Voltar para Ajustes</Link>
        </p>
      </section>
      <CloudNotice />
    </>
  );
}
