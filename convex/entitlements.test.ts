import { convexTest } from "convex-test";
import type { GenericActionCtx } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import {
  BETA_ENTITLEMENT_SOURCE,
  authorizationHeaderIsValid,
  isPaymentsTestUser,
  handleRevenueCatWebhook,
  parseRevenueCatEvent,
  proStatusFromEvent,
} from "./entitlements";
import schema from "./schema";

const modules = {
  "./_generated/api.js": () => import("./_generated/api"),
  "./users.ts": () => import("./users"),
  "./entitlements.ts": () => import("./entitlements"),
};

function asUser(t: ReturnType<typeof convexTest>, clerkId: string) {
  return t.withIdentity({ subject: clerkId, issuer: "https://example-dev.clerk.accounts.dev" });
}

describe("authorizationHeaderIsValid", () => {
  it("acepta Bearer + secreto y rechaza el secreto incorrecto", () => {
    expect(authorizationHeaderIsValid("Bearer secret", "secret")).toBe(true);
    expect(authorizationHeaderIsValid("secret", "secret")).toBe(true);
    expect(authorizationHeaderIsValid("Bearer other", "secret")).toBe(false);
    expect(authorizationHeaderIsValid(null, "secret")).toBe(false);
    expect(authorizationHeaderIsValid("Bearer secret", undefined)).toBe(false);
  });
});

describe("proStatusFromEvent", () => {
  it("INITIAL_PURCHASE / RENEWAL / PRODUCT_CHANGE / UNCANCELLATION con pro desbloquean", () => {
    expect(proStatusFromEvent("INITIAL_PURCHASE", ["pro"])).toEqual({ isPro: true });
    expect(proStatusFromEvent("RENEWAL", ["pro"])).toEqual({ isPro: true });
    expect(proStatusFromEvent("PRODUCT_CHANGE", ["pro"])).toEqual({ isPro: true });
    expect(proStatusFromEvent("UNCANCELLATION", ["pro"])).toEqual({ isPro: true });
  });

  it("EXPIRATION o sin pro revoca; CANCELLATION con pro sigue activo", () => {
    expect(proStatusFromEvent("EXPIRATION", ["pro"])).toEqual({ isPro: false });
    expect(proStatusFromEvent("INITIAL_PURCHASE", [])).toEqual({ isPro: false });
    expect(proStatusFromEvent("CANCELLATION", ["pro"])).toEqual({ isPro: true });
    expect(proStatusFromEvent("CANCELLATION", [])).toEqual({ isPro: false });
  });
});

describe("entitlements.upsertFromWebhook", () => {
  it("una compra inicial marca Pro al usuario que ya existe", async () => {
    const t = convexTest(schema, modules);
    await asUser(t, "user_ana").mutation(api.users.upsert, {});

    const result = await t.mutation(internal.entitlements.upsertFromWebhook, {
      clerkId: "user_ana",
      isPro: true,
      expiresAt: 9_999_999_999_000,
    });
    expect(result.ignored).toBe(false);

    const mine = await asUser(t, "user_ana").query(api.entitlements.mine, {});
    expect(mine).toMatchObject({ isPro: true, expiresAt: 9_999_999_999_000 });
  });

  it("un app_user_id desconocido no crea usuario", async () => {
    const t = convexTest(schema, modules);
    const result = await t.mutation(internal.entitlements.upsertFromWebhook, {
      clerkId: "user_ghost",
      isPro: true,
    });
    expect(result).toEqual({ ignored: true });
    const users = await t.run((ctx) => ctx.db.query("users").collect());
    expect(users).toHaveLength(0);
  });

  it("EXPIRATION baja isPro", async () => {
    const t = convexTest(schema, modules);
    await asUser(t, "user_bob").mutation(api.users.upsert, {});
    await t.mutation(internal.entitlements.upsertFromWebhook, { clerkId: "user_bob", isPro: true });
    await t.mutation(internal.entitlements.upsertFromWebhook, { clerkId: "user_bob", isPro: false });
    expect(await asUser(t, "user_bob").query(api.entitlements.mine, {})).toMatchObject({ isPro: false });
  });

  it("mine es null sin sesión o sin fila, y Alice no ve el Pro de Bob", async () => {
    const t = convexTest(schema, modules);
    expect(await t.query(api.entitlements.mine, {})).toBeNull();

    const alice = asUser(t, "user_alice");
    const bob = asUser(t, "user_bob_e");
    await alice.mutation(api.users.upsert, {});
    await bob.mutation(api.users.upsert, {});
    expect(await alice.query(api.entitlements.mine, {})).toBeNull();

    await t.mutation(internal.entitlements.upsertFromWebhook, {
      clerkId: "user_alice",
      isPro: true,
    });
    expect(await alice.query(api.entitlements.mine, {})).toMatchObject({ isPro: true });
    expect(await bob.query(api.entitlements.mine, {})).toBeNull();
  });

  it("es idempotente: dos upserts no duplican la fila", async () => {
    const t = convexTest(schema, modules);
    await asUser(t, "user_dup").mutation(api.users.upsert, {});
    await t.mutation(internal.entitlements.upsertFromWebhook, { clerkId: "user_dup", isPro: true });
    await t.mutation(internal.entitlements.upsertFromWebhook, { clerkId: "user_dup", isPro: true });
    const rows = await t.run((ctx) => ctx.db.query("entitlements").collect());
    expect(rows).toHaveLength(1);
  });

  it("un Pro vencido se trata como free", async () => {
    const t = convexTest(schema, modules);
    await asUser(t, "user_stale").mutation(api.users.upsert, {});
    await t.mutation(internal.entitlements.upsertFromWebhook, {
      clerkId: "user_stale",
      isPro: true,
      expiresAt: 1,
    });
    expect(await asUser(t, "user_stale").query(api.entitlements.mine, {})).toMatchObject({
      isPro: false,
    });
  });
});

describe("parseRevenueCatEvent", () => {
  it("lee type, app_user_id, entitlement_ids y expiration_at_ms", () => {
    expect(
      parseRevenueCatEvent({
        event: {
          type: "INITIAL_PURCHASE",
          app_user_id: "user_clerk",
          entitlement_ids: ["pro"],
          expiration_at_ms: 1_700_000_000_000,
        },
      }),
    ).toEqual({
      type: "INITIAL_PURCHASE",
      appUserId: "user_clerk",
      entitlementIds: ["pro"],
      expirationAtMs: 1_700_000_000_000,
    });
  });

  it("rechaza cuerpos sin event.type o app_user_id", () => {
    expect(parseRevenueCatEvent(null)).toBeNull();
    expect(parseRevenueCatEvent({})).toBeNull();
    expect(parseRevenueCatEvent({ event: { type: "INITIAL_PURCHASE" } })).toBeNull();
  });
});

describe("handleRevenueCatWebhook", () => {
  const fixture = "secret";

  function ctx(t: ReturnType<typeof convexTest>) {
    return {
      runMutation: async (
        _ref: unknown,
        args: { clerkId: string; isPro: boolean; expiresAt?: number },
      ) => t.mutation(internal.entitlements.upsertFromWebhook, args),
    } as Pick<GenericActionCtx<DataModel>, "runMutation">;
  }

  function request(
    appUserId: string,
    type: string,
    entitlementIds: string[] | null,
    authorization?: string,
  ) {
    const headers = new Headers({ "Content-Type": "application/json" });
    if (authorization !== undefined) {
      headers.set("Authorization", authorization);
    }
    return new Request("https://example.convex.site/revenuecat", {
      method: "POST",
      headers,
      body: JSON.stringify({
        event: {
          type,
          app_user_id: appUserId,
          entitlement_ids: entitlementIds,
          expiration_at_ms: 1_800_000_000_000,
        },
      }),
    });
  }

  it("Authorization válida + INITIAL_PURCHASE con pro deja isPro true", async () => {
    const t = convexTest(schema, modules);
    await asUser(t, "user_hook").mutation(api.users.upsert, {});
    const response = await handleRevenueCatWebhook(
      ctx(t),
      request("user_hook", "INITIAL_PURCHASE", ["pro"], `Bearer ${fixture}`),
      fixture,
    );
    expect(response.status).toBe(200);
    expect(await asUser(t, "user_hook").query(api.entitlements.mine, {})).toMatchObject({
      isPro: true,
    });
  });

  it("Authorization incorrecta o ausente responde 401 y no escribe entitlements", async () => {
    const t = convexTest(schema, modules);
    await asUser(t, "user_401").mutation(api.users.upsert, {});

    expect(
      (
        await handleRevenueCatWebhook(
          ctx(t),
          request("user_401", "INITIAL_PURCHASE", ["pro"], "Bearer other"),
          fixture,
        )
      ).status,
    ).toBe(401);
    expect(
      (await handleRevenueCatWebhook(ctx(t), request("user_401", "INITIAL_PURCHASE", ["pro"]), fixture))
        .status,
    ).toBe(401);
    expect(
      (
        await handleRevenueCatWebhook(
          ctx(t),
          request("user_401", "INITIAL_PURCHASE", ["pro"], `Bearer ${fixture}`),
          undefined,
        )
      ).status,
    ).toBe(401);

    expect(await asUser(t, "user_401").query(api.entitlements.mine, {})).toBeNull();
    expect(await t.run((c) => c.db.query("entitlements").collect())).toHaveLength(0);
  });

  it("EXPIRATION deja isPro false", async () => {
    const t = convexTest(schema, modules);
    await asUser(t, "user_exp").mutation(api.users.upsert, {});
    await handleRevenueCatWebhook(
      ctx(t),
      request("user_exp", "INITIAL_PURCHASE", ["pro"], `Bearer ${fixture}`),
      fixture,
    );
    const expired = await handleRevenueCatWebhook(
      ctx(t),
      request("user_exp", "EXPIRATION", ["pro"], `Bearer ${fixture}`),
      fixture,
    );
    expect(expired.status).toBe(200);
    expect(await asUser(t, "user_exp").query(api.entitlements.mine, {})).toMatchObject({
      isPro: false,
    });
  });

  it("app_user_id desconocido responde 200 y no crea users", async () => {
    const t = convexTest(schema, modules);
    const response = await handleRevenueCatWebhook(
      ctx(t),
      request("user_nobody", "INITIAL_PURCHASE", ["pro"], `Bearer ${fixture}`),
      fixture,
    );
    expect(response.status).toBe(200);
    expect(await t.run((c) => c.db.query("users").collect())).toHaveLength(0);
    expect(await t.run((c) => c.db.query("entitlements").collect())).toHaveLength(0);
  });
});

describe("entitlements.grantProForBeta (#93)", () => {
  it("otorga Pro a mano y desbloquea igual que una compra real", async () => {
    const t = convexTest(schema, modules);
    await asUser(t, "user_tester").mutation(api.users.upsert, {});

    const result = await t.mutation(internal.entitlements.grantProForBeta, {
      clerkId: "user_tester",
    });
    expect(result).toMatchObject({ ignored: false, isPro: true });

    expect(await asUser(t, "user_tester").query(api.entitlements.mine, {})).toMatchObject({
      isPro: true,
    });
  });

  it("marca la fila con source beta_manual, no como si fuera del webhook", async () => {
    const t = convexTest(schema, modules);
    await asUser(t, "user_src").mutation(api.users.upsert, {});
    await t.mutation(internal.entitlements.grantProForBeta, { clerkId: "user_src" });

    const rows = await t.run((ctx) => ctx.db.query("entitlements").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe(BETA_ENTITLEMENT_SOURCE);
  });

  it("isPro:false revoca el Pro de cortesía", async () => {
    const t = convexTest(schema, modules);
    await asUser(t, "user_revoke").mutation(api.users.upsert, {});
    await t.mutation(internal.entitlements.grantProForBeta, { clerkId: "user_revoke" });
    await t.mutation(internal.entitlements.grantProForBeta, {
      clerkId: "user_revoke",
      isPro: false,
    });
    expect(await asUser(t, "user_revoke").query(api.entitlements.mine, {})).toMatchObject({
      isPro: false,
    });
  });

  it("respeta expiresAt: un Pro vencido se lee como free", async () => {
    const t = convexTest(schema, modules);
    await asUser(t, "user_exp").mutation(api.users.upsert, {});
    await t.mutation(internal.entitlements.grantProForBeta, {
      clerkId: "user_exp",
      expiresAt: 1_000,
    });
    expect(await asUser(t, "user_exp").query(api.entitlements.mine, {})).toMatchObject({
      isPro: false,
    });
  });

  it("un clerkId desconocido no crea usuario ni entitlement", async () => {
    const t = convexTest(schema, modules);
    const result = await t.mutation(internal.entitlements.grantProForBeta, {
      clerkId: "user_ghost_beta",
    });
    expect(result).toEqual({ ignored: true });
    expect(await t.run((ctx) => ctx.db.query("entitlements").collect())).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query("users").collect())).toHaveLength(0);
  });

  it("no duplica la fila si ya existía una del webhook", async () => {
    const t = convexTest(schema, modules);
    await asUser(t, "user_mix").mutation(api.users.upsert, {});
    await t.mutation(internal.entitlements.upsertFromWebhook, { clerkId: "user_mix", isPro: false });
    await t.mutation(internal.entitlements.grantProForBeta, { clerkId: "user_mix" });

    const rows = await t.run((ctx) => ctx.db.query("entitlements").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].isPro).toBe(true);
  });
});

describe("modo de prueba de pagos", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("isPaymentsTestUser solo acepta ids exactos de la lista", () => {
    expect(isPaymentsTestUser("user_a", "user_a, user_b")).toBe(true);
    expect(isPaymentsTestUser("user_b", "user_a, user_b")).toBe(true);
    expect(isPaymentsTestUser("user_c", "user_a, user_b")).toBe(false);
    expect(isPaymentsTestUser("user_a", undefined)).toBe(false);
    expect(isPaymentsTestUser("", "")).toBe(false);
  });

  it("sin la cuenta en PAYMENTS_TEST_USERS nadie se regala Pro", async () => {
    vi.stubEnv("PAYMENTS_TEST_USERS", "user_tester");
    const t = convexTest(schema, modules);
    const authed = asUser(t, "user_cualquiera");
    await authed.mutation(api.users.upsert, {});
    await expect(authed.mutation(api.entitlements.grantTestPro, {})).rejects.toThrow("modo de prueba");
    expect(await authed.query(api.entitlements.mine, {})).toBeNull();
  });

  it("una cuenta de prueba simula la compra: Pro por 30 días, y la puede cancelar", async () => {
    vi.stubEnv("PAYMENTS_TEST_USERS", "user_otro,user_tester");
    const t = convexTest(schema, modules);
    const authed = asUser(t, "user_tester");
    await authed.mutation(api.users.upsert, {});
    await expect(t.mutation(api.entitlements.grantTestPro, {})).rejects.toThrow("No autenticado");

    const before = Date.now();
    await authed.mutation(api.entitlements.grantTestPro, {});
    const mine = await authed.query(api.entitlements.mine, {});
    expect(mine?.isPro).toBe(true);
    expect(mine?.expiresAt).toBeGreaterThanOrEqual(before + 30 * 24 * 60 * 60 * 1000);

    await authed.mutation(api.entitlements.cancelTestPro, {});
    expect((await authed.query(api.entitlements.mine, {}))?.isPro).toBe(false);
  });
});

describe("firstProAt (conversiones nuevas)", () => {
  it("se fija la primera vez que la cuenta pasa a Pro y no cambia al renovar", async () => {
    const t = convexTest(schema, modules);
    await asUser(t, "user_first").mutation(api.users.upsert, {});
    await t.mutation(internal.entitlements.upsertFromWebhook, { clerkId: "user_first", isPro: false });
    let row = await t.run((ctx) => ctx.db.query("entitlements").unique());
    expect(row?.firstProAt).toBeUndefined();

    await t.mutation(internal.entitlements.upsertFromWebhook, { clerkId: "user_first", isPro: true });
    row = await t.run((ctx) => ctx.db.query("entitlements").unique());
    const first = row?.firstProAt;
    expect(first).toBeTypeOf("number");

    await t.mutation(internal.entitlements.upsertFromWebhook, { clerkId: "user_first", isPro: false });
    await t.mutation(internal.entitlements.upsertFromWebhook, { clerkId: "user_first", isPro: true });
    row = await t.run((ctx) => ctx.db.query("entitlements").unique());
    expect(row?.firstProAt).toBe(first);
  });
});

describe("firstProAt de filas Pro anteriores al campo", () => {
  it("una renovación de alguien que ya era Pro no cuenta como conversión de hoy", async () => {
    const t = convexTest(schema, modules);
    const userId = await asUser(t, "user_viejo").mutation(api.users.upsert, {});
    const rowId = await t.run((ctx) =>
      ctx.db.insert("entitlements", { userId, isPro: true, source: "revenuecat_webhook", updatedAt: 1 }),
    );
    const created = (await t.run((ctx) => ctx.db.get(rowId)))!._creationTime;
    await t.mutation(internal.entitlements.upsertFromWebhook, { clerkId: "user_viejo", isPro: true });
    expect((await t.run((ctx) => ctx.db.get(rowId)))?.firstProAt).toBe(created);
  });
});

describe("prueba gratis de 7 días (docs/premium.md)", () => {
  const SECRET = "secret";
  const hookCtx = (t: ReturnType<typeof convexTest>) =>
    ({
      runMutation: async (_ref: unknown, args: Record<string, unknown>) =>
        t.mutation(internal.entitlements.upsertFromWebhook, args as { clerkId: string; isPro: boolean }),
    }) as Pick<GenericActionCtx<DataModel>, "runMutation">;
  const send = (t: ReturnType<typeof convexTest>, event: Record<string, unknown>) =>
    handleRevenueCatWebhook(
      hookCtx(t),
      new Request("https://example.convex.site/revenuecat", {
        method: "POST",
        headers: { Authorization: `Bearer ${SECRET}`, "Content-Type": "application/json" },
        body: JSON.stringify({ event: { app_user_id: "user_trial", entitlement_ids: ["pro"], ...event } }),
      }),
      SECRET,
    );
  const row = (t: ReturnType<typeof convexTest>) => t.run((ctx) => ctx.db.query("entitlements").unique());

  it("parseRevenueCatEvent lee period_type, product_id e is_trial_conversion", () => {
    expect(
      parseRevenueCatEvent({
        event: { type: "RENEWAL", app_user_id: "u", period_type: "NORMAL", product_id: "pro_annual", is_trial_conversion: true },
      }),
    ).toMatchObject({ periodType: "NORMAL", productId: "pro_annual", isTrialConversion: true });
    expect(parseRevenueCatEvent({ event: { type: "RENEWAL", app_user_id: "u", period_type: 3 } })?.periodType).toBeUndefined();
  });

  it("un TRIAL da Pro pero no es conversión; la RENEWAL de conversión sí", async () => {
    const t = convexTest(schema, modules);
    await asUser(t, "user_trial").mutation(api.users.upsert, {});

    await send(t, { type: "INITIAL_PURCHASE", period_type: "TRIAL", product_id: "pro_annual", expiration_at_ms: Date.now() + 7 * 864e5 });
    let entitlement = await row(t);
    expect(entitlement).toMatchObject({ isPro: true, periodType: "TRIAL", productId: "pro_annual" });
    expect(entitlement?.trialStartedAt).toBeTypeOf("number");
    expect(entitlement?.firstProAt).toBeUndefined();
    expect(entitlement?.trialConvertedAt).toBeUndefined();
    expect(await asUser(t, "user_trial").query(api.entitlements.mine, {})).toMatchObject({ isPro: true });

    // Cancelar durante la prueba no es conversión ni reinicia la prueba.
    const started = entitlement?.trialStartedAt;
    await send(t, { type: "CANCELLATION", period_type: "TRIAL", product_id: "pro_annual" });
    entitlement = await row(t);
    expect(entitlement?.firstProAt).toBeUndefined();
    expect(entitlement?.trialStartedAt).toBe(started);

    await send(t, { type: "UNCANCELLATION", period_type: "TRIAL", product_id: "pro_annual" });
    await send(t, { type: "RENEWAL", period_type: "NORMAL", product_id: "pro_annual", is_trial_conversion: true });
    entitlement = await row(t);
    expect(entitlement?.periodType).toBe("NORMAL");
    expect(entitlement?.firstProAt).toBeTypeOf("number");
    expect(entitlement?.trialConvertedAt).toBe(entitlement?.firstProAt);

    // Una renovación más no mueve la fecha de conversión.
    const converted = entitlement?.firstProAt;
    await send(t, { type: "RENEWAL", period_type: "NORMAL", product_id: "pro_annual" });
    expect((await row(t))?.firstProAt).toBe(converted);
  });

  it("una prueba que vence sin pagar no cuenta como conversión", async () => {
    const t = convexTest(schema, modules);
    await asUser(t, "user_trial").mutation(api.users.upsert, {});
    await send(t, { type: "INITIAL_PURCHASE", period_type: "TRIAL", product_id: "pro_monthly" });
    await send(t, { type: "EXPIRATION", period_type: "TRIAL", product_id: "pro_monthly" });
    const entitlement = await row(t);
    expect(entitlement).toMatchObject({ isPro: false });
    expect(entitlement?.firstProAt).toBeUndefined();
    expect(entitlement?.trialConvertedAt).toBeUndefined();
  });

  it("una compra sin prueba (NORMAL) es conversión desde el primer cobro", async () => {
    const t = convexTest(schema, modules);
    await asUser(t, "user_trial").mutation(api.users.upsert, {});
    await send(t, { type: "INITIAL_PURCHASE", period_type: "NORMAL", product_id: "pro_monthly" });
    const entitlement = await row(t);
    expect(entitlement?.firstProAt).toBeTypeOf("number");
    expect(entitlement?.trialStartedAt).toBeUndefined();
    expect(entitlement?.trialConvertedAt).toBeUndefined();
  });
});
