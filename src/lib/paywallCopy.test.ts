import { describe, expect, it } from "vitest";

import * as copy from "./paywallCopy";
import {
  annualBadge,
  offerNotice,
  offerRetryable,
  PAYWALL_PLAN_LABEL,
  paywallCtaLabel,
  paywallPriceHint,
  paywallRenewalTerms,
  purchaseNotice,
  trialHint,
} from "./paywallCopy";

describe("copy del paywall (#144)", () => {
  it("los términos llevan el precio de la tienda, la duración y la renovación", () => {
    const terms = paywallRenewalTerms({ priceString: "L 124.00", productName: "Bible AI Honduras Pro" });
    expect(terms).toContain("L 124.00");
    expect(terms).toContain("mensual");
    expect(terms).toContain("Se renueva automáticamente");
    expect(terms).toContain("Bible AI Honduras Pro");
  });

  it("sin nombre de la tienda usa el de la app", () => {
    expect(paywallRenewalTerms({ priceString: "US$4.99", productName: "  " })).toMatch(/^Bible AI Honduras Pro:/);
  });

  it("el copy no trae un precio escrito a mano", () => {
    expect(copy).not.toHaveProperty("PAYWALL_DISPLAY_PRICE");
    expect(paywallPriceHint()).not.toMatch(/\d/);
    expect(paywallRenewalTerms({ priceString: "<precio>" }).replace("24 horas", "")).not.toMatch(/\d/);
  });

  it("mientras carga avisa; con precio no hay aviso", () => {
    expect(offerNotice(undefined)).toContain("Buscando el precio");
    expect(offerNotice({ ok: true, offer: { priceString: "US$4.99", title: null } })).toBeNull();
  });

  it("solo los fallos de red y de offering se pueden reintentar", () => {
    expect(offerRetryable({ ok: false, reason: "network_error" })).toBe(true);
    expect(offerRetryable({ ok: false, reason: "offering_unavailable" })).toBe(true);
    expect(offerRetryable({ ok: false, reason: "not_configured" })).toBe(false);
    expect(offerRetryable({ ok: false, reason: "dev_build_required" })).toBe(false);
    expect(offerRetryable(undefined)).toBe(false);
  });

  it("cancelar la compra no es un error; los demás fallos tienen su aviso", () => {
    expect(purchaseNotice({ ok: false, reason: "user_cancelled" }, "purchase")).toBeNull();
    expect(purchaseNotice({ ok: true }, "purchase")).toBeNull();
    expect(purchaseNotice({ ok: false, reason: "network_error" }, "purchase")).toContain("conexión");
    expect(purchaseNotice({ ok: false, reason: "purchase_failed" }, "restore")).toContain("restaurar");
    expect(purchaseNotice({ ok: false, reason: "offering_unavailable" }, "purchase")).toContain("no está disponible");
  });
});

describe("paywall de dos planes con prueba gratis (docs/premium.md)", () => {
  it("con prueba: cuándo se cobra, cuánto, que se renueva sola y cómo cancelar", () => {
    const terms = paywallRenewalTerms({ priceString: "L 620.00", plan: "annual", trialDays: 7 });
    expect(terms).toContain("7 días gratis");
    expect(terms).toContain("suscripción anual de L 620.00");
    expect(terms).toContain("primer cobro");
    expect(terms).toContain("cuando termina la prueba");
    expect(terms).toContain("se renueva automáticamente cada año");
    expect(terms).toContain("Suscripciones en iPhone");
    expect(terms).toContain("Pagos y suscripciones en Android");
    expect(terms).toContain("24 horas antes de que termine la prueba");
  });

  it("sin prueba (ya la usó): no promete días gratis", () => {
    const terms = paywallRenewalTerms({ priceString: "L 74.00", plan: "monthly", trialDays: null });
    expect(terms).not.toContain("gratis");
    expect(terms).toContain("Se renueva automáticamente cada mes");
    expect(paywallCtaLabel(null)).toBe("Empezar con Pro");
    expect(trialHint(null)).toBeNull();
  });

  it("CTA, etiquetas y marca del anual", () => {
    expect(paywallCtaLabel(7)).toBe("Probar 7 días gratis");
    expect(trialHint(7)).toBe("Primeros 7 días gratis");
    expect(PAYWALL_PLAN_LABEL).toEqual({ monthly: "Mensual", annual: "Anual" });
    expect(paywallPriceHint("annual")).toBe("al año · se renueva sola");
    expect(annualBadge(30)).toBe("El que más ahorra · 30 % menos");
    expect(annualBadge(null)).toBe("El que más ahorra");
  });

  it("ningún texto de plan trae un precio escrito a mano", () => {
    expect(paywallPriceHint("annual")).not.toMatch(/\d/);
    expect(paywallRenewalTerms({ priceString: "<precio>", plan: "annual" }).replace("24 horas", "")).not.toMatch(/\d/);
  });
});
