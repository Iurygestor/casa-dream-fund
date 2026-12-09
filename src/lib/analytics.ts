/**
 * Métricas de produto (passo 14 do PLANO-INICIAL.md) — log LOCAL, sem envio.
 *
 * Nada aqui sai do navegador: não há endpoint, SDK ou provedor de analytics
 * conectado. Os eventos só são registrados quando o usuário liga o opt-in em
 * Ajustes (desligado por padrão) e ficam em `localStorage`, por usuário, para
 * uma futura exportação/consolidação — que ainda não existe.
 */

export type AnalyticsEventName =
  "account_created" | "first_transaction" | "first_budget" | "returned_week_2";

export type AnalyticsEvent = {
  name: AnalyticsEventName;
  at: string;
  // `| undefined` explícito: o projeto usa `exactOptionalPropertyTypes`, e
  // `logAnalyticsEvent` grava o campo mesmo sem propriedades.
  properties?: Record<string, string | number | boolean> | undefined;
};

const optInKey = (userId: string) => `grana:analytics-optin:${userId}`;
const eventsKey = (userId: string) => `grana:analytics:${userId}`;

const FIRST_TIME_EVENTS: AnalyticsEventName[] = [
  "account_created",
  "first_transaction",
  "first_budget",
  "returned_week_2",
];

/** Opt-in de métricas: desligado por padrão; o usuário liga em Ajustes. */
export function isAnalyticsEnabled(userId: string): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(optInKey(userId)) === "1";
  } catch {
    return false;
  }
}

export function setAnalyticsEnabled(userId: string, enabled: boolean): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (enabled) localStorage.setItem(optInKey(userId), "1");
    else localStorage.removeItem(optInKey(userId));
  } catch {
    // Armazenamento indisponível: a preferência não persiste.
  }
}

export function loadAnalyticsEvents(userId: string): AnalyticsEvent[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(eventsKey(userId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e): e is AnalyticsEvent =>
        !!e &&
        typeof e === "object" &&
        typeof (e as Record<string, unknown>)["name"] === "string" &&
        typeof (e as Record<string, unknown>)["at"] === "string",
    );
  } catch {
    return [];
  }
}

function saveAnalyticsEvents(userId: string, events: AnalyticsEvent[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(eventsKey(userId), JSON.stringify(events.slice(-200)));
  } catch {
    // Armazenamento indisponível/cheio: os eventos ficam só na sessão.
  }
}

/**
 * Registra um evento local. Eventos de "primeira vez" só são registrados
 * uma vez por usuário. Não faz nada quando o opt-in está desligado.
 */
export function logAnalyticsEvent(
  userId: string,
  name: AnalyticsEventName,
  properties?: Record<string, string | number | boolean>,
): void {
  if (!isAnalyticsEnabled(userId)) return;
  const events = loadAnalyticsEvents(userId);
  if (FIRST_TIME_EVENTS.includes(name) && events.some((e) => e.name === name)) return;
  saveAnalyticsEvents(userId, [...events, { name, at: new Date().toISOString(), properties }]);
}

/**
 * Registra `returned_week_2` uma única vez, quando o usuário volta ao app
 * pelo menos 14 dias depois da criação da conta.
 */
export function maybeLogReturnedWeek2(
  userId: string,
  accountCreatedAt: string,
  today = new Date(),
): void {
  if (!isAnalyticsEnabled(userId)) return;
  const created = new Date(accountCreatedAt).getTime();
  if (Number.isNaN(created)) return;
  const days = (today.getTime() - created) / 86400000;
  if (days >= 14) logAnalyticsEvent(userId, "returned_week_2", { days: Math.floor(days) });
}

/** Apaga o histórico local de eventos (usado ao desligar o opt-in, se quiser). */
export function clearAnalyticsEvents(userId: string): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.removeItem(eventsKey(userId));
  } catch {
    // Nada a fazer: o armazenamento já está indisponível.
  }
}
