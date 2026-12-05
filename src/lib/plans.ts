/**
 * Planos do produto (passo 14 do PLANO-INICIAL.md) — só dados, sem cobrança.
 *
 * Não há provedor de pagamento conectado (Stripe, Mercado Pago etc.), então
 * todo usuário é Free. O preço do Pro está marcado como "a definir" de
 * propósito: fixar preço antes de validar o custo do agregador por usuário
 * conectado seria inventar um número — ver `docs/saas.md`.
 */

export type PlanTierId = "free" | "pro";

export type PlanTier = {
  id: PlanTierId;
  name: string;
  /** Preço mensal em reais; `null` = a definir (decisão comercial pendente). */
  priceMonthlyBrl: number | null;
  priceLabel: string;
  features: string[];
  limits: {
    plans: number;
    bankImport: boolean;
    alerts: boolean;
    agent: boolean;
    multipleGoals: boolean;
  };
};

export const FREE_TIER: PlanTier = {
  id: "free",
  name: "Free",
  priceMonthlyBrl: 0,
  priceLabel: "Grátis",
  features: [
    "1 plano da casa",
    "Lançamentos manuais",
    "Orçamento mensal",
    "Projeção e reserva",
    "Importação manual de extrato (CSV/OFX)",
  ],
  limits: {
    plans: 1,
    bankImport: false,
    alerts: false,
    agent: false,
    multipleGoals: false,
  },
};

export const PRO_TIER: PlanTier = {
  id: "pro",
  name: "Pro",
  priceMonthlyBrl: null,
  priceLabel: "A definir",
  features: [
    "Tudo do Free",
    "Importação automática do banco (piloto)",
    "Alertas e lembretes avançados",
    "Agente financeiro com recomendações",
    "Metas múltiplas",
  ],
  limits: {
    plans: 1,
    bankImport: true,
    alerts: true,
    agent: true,
    multipleGoals: true,
  },
};

export const PLAN_TIERS: PlanTier[] = [FREE_TIER, PRO_TIER];

/** Sem provedor de pagamento conectado, todo usuário é Free. */
export function getPlanForUser(): PlanTier {
  return FREE_TIER;
}

/** Verdadeiro quando algum dia houver cobrança ativa — hoje, sempre falso. */
export function isPaymentProviderConnected(): boolean {
  return false;
}
