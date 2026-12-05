import { createFileRoute, Link } from "@tanstack/react-router";
import { PageHeading, CloudNotice } from "@/components/plan/shared";
import { pageHead } from "@/lib/metadata";

export const Route = createFileRoute("/termos")({
  head: () =>
    pageHead(
      "Termos de uso",
      "Termos de uso do Grana / Plano Casa — rascunho aguardando revisão jurídica.",
    ),
  component: TermsPage,
});

function TermsPage() {
  return (
    <>
      <PageHeading
        eyebrow="DOCUMENTO"
        title="Termos de uso"
        description="As regras de uso do Grana (Plano Casa)."
      />
      <section className="panel settings-panel">
        <h2>1. O que o Grana faz</h2>
        <p className="subtle-note">
          O Grana é um aplicativo de planejamento financeiro pessoal: você registra receitas,
          despesas, aportes e retiradas, define uma meta (a entrada da casa) e acompanha uma
          projeção de quanto tempo falta para alcançá-la.
        </p>
        <h2>2. Projeções são estimativas, não aconselhamento financeiro</h2>
        <p className="subtle-note">
          Todos os valores exibidos — saldo da reserva, rendimento, projeção e data prevista da meta
          — são estimativas calculadas a partir dos dados que você informou e da taxa de rendimento
          que você configurou. Eles não são garantidos, não consideram tributos nem variações de
          mercado, e não constituem aconselhamento de investimento. A decisão de onde aplicar seu
          dinheiro é sua, e o Grana não se responsabiliza por ela.
        </p>
        <h2>3. Sua conta e seus dados</h2>
        <p className="subtle-note">
          Você cria uma conta com e-mail e senha e é responsável por manter sua senha em sigilo.
          Seus lançamentos, orçamentos e parâmetros ficam associados à sua conta e só você os vê.
          Você pode exportar todos os seus dados em CSV a qualquer momento, em Ajustes.
        </p>
        <h2>4. Integração bancária (piloto)</h2>
        <p className="subtle-note">
          A importação automática de transações do banco é um piloto: depende de um agregador
          terceiro e do consentimento que você der no seu banco. As transações importadas nascem
          como pendentes de revisão e só entram no seu plano quando você confirma. Sincronização por
          polling não é tempo real garantido.
        </p>
        <h2>5. Uso aceitável</h2>
        <p className="subtle-note">
          Não use o Grana para registrar informações falsas com a intenção de enganar terceiros, nem
          para qualquer finalidade ilegal. Reservamo-nos o direito de encerrar contas que violem
          estes termos.
        </p>
        <h2>6. Exclusão de conta</h2>
        <p className="subtle-note">
          Você pode pedir a exclusão da sua conta e dos seus dados a qualquer momento, pelo canal de
          suporte (a definir — ver docs/saas.md). A exclusão remove seus lançamentos, orçamentos e
          parâmetros.
        </p>
        <h2>7. Alterações destes termos</h2>
        <p className="subtle-note">
          Estes termos podem mudar. Quando mudarem de forma relevante, você será avisado dentro do
          aplicativo antes de a nova versão passar a valer.
        </p>
        <p className="subtle-note">
          <strong>Rascunho — precisa de revisão jurídica antes de publicar.</strong>
        </p>
        <p className="subtle-note">
          <Link to="/privacidade">Ler a Política de Privacidade</Link> ·{" "}
          <Link to="/ajustes">Voltar para Ajustes</Link>
        </p>
      </section>
      <CloudNotice />
    </>
  );
}
