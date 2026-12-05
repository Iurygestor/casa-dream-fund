import { describe, expect, it, beforeEach } from "vitest";
import {
  isAnalyticsEnabled,
  loadAnalyticsEvents,
  logAnalyticsEvent,
  maybeLogReturnedWeek2,
  setAnalyticsEnabled,
} from "./analytics";

const userId = "user-analytics-test";

beforeEach(() => {
  localStorage.clear();
});

describe("analytics local (opt-in)", () => {
  it("começa desligado e não registra nada", () => {
    expect(isAnalyticsEnabled(userId)).toBe(false);
    logAnalyticsEvent(userId, "first_transaction");
    expect(loadAnalyticsEvents(userId)).toEqual([]);
  });

  it("com opt-in, registra eventos de primeira vez uma só vez", () => {
    setAnalyticsEnabled(userId, true);
    logAnalyticsEvent(userId, "first_transaction");
    logAnalyticsEvent(userId, "first_transaction");
    logAnalyticsEvent(userId, "first_budget");
    const events = loadAnalyticsEvents(userId);
    expect(events.map((e) => e.name)).toEqual(["first_transaction", "first_budget"]);
  });

  it("desligar o opt-in volta a não registrar", () => {
    setAnalyticsEnabled(userId, true);
    setAnalyticsEnabled(userId, false);
    expect(isAnalyticsEnabled(userId)).toBe(false);
    logAnalyticsEvent(userId, "account_created");
    expect(loadAnalyticsEvents(userId)).toEqual([]);
  });

  it("returned_week_2 só registra a partir de 14 dias da criação da conta", () => {
    setAnalyticsEnabled(userId, true);
    maybeLogReturnedWeek2(userId, "2026-11-20T00:00:00.000Z", new Date("2026-12-01T00:00:00.000Z"));
    expect(loadAnalyticsEvents(userId)).toEqual([]);
    maybeLogReturnedWeek2(userId, "2026-11-20T00:00:00.000Z", new Date("2026-12-05T00:00:00.000Z"));
    expect(loadAnalyticsEvents(userId).map((e) => e.name)).toEqual(["returned_week_2"]);
  });
});
