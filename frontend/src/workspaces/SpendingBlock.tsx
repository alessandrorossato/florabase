import { useId, useState } from "react";

import { useOptionalAuth } from "../auth/context";
import { AsyncBoundary } from "../components/async/AsyncBoundary";
import { SkeletonText, SkeletonValue } from "../components/async/Skeleton";
import { useAsyncResource } from "../components/async/useAsyncResource";
import { formatMoney } from "../i18n/format";
import { cachedWorkspaceExtras, rememberWorkspaceExtras } from "./extrasCache";
import {
  averageAmount,
  getSourcingSummary,
  isZeroAmount,
  moneyList,
  type SourcingSummary,
} from "./spending";
import { getT } from "../i18n";
import { suppliersCatalog } from "../i18n/catalogs/suppliers";
import { workspacesCatalog } from "../i18n/catalogs/workspaces";
const t = getT(workspacesCatalog);
const tSuppliers = getT(suppliersCatalog);

const kindLabels: Record<
  SourcingSummary["by_supplier_kind"][number]["kind"],
  string
> = {
  seller: tSuppliers("supplierScreen.seller"),
  nursery: tSuppliers("supplierScreen.nursery"),
  supermarket: tSuppliers("supplierScreen.supermarket"),
  person: tSuppliers("supplierScreen.person"),
  exchange: tSuppliers("supplierScreen.exchange"),
  other: tSuppliers("supplierScreen.other"),
};

interface SpendingKpi {
  label: string;
  value: string;
  hint: string;
  href?: string;
  amounts?: true;
}

const joined = (parts: (string | false)[]) => parts.filter(Boolean).join(" · ");

function spendingKpis(value: SourcingSummary): SpendingKpi[] {
  const { spend, orders, free, wild, purchased_without_order: loose } = value;
  // A currency with only free orders is already told by the free count.
  const costly = spend.filter((item) => !isZeroAmount(item.total));
  const shown = costly.length ? costly : spend;
  const shipping = spend.filter((item) => !isZeroAmount(item.shipping));
  const kpis: SpendingKpi[] = [];
  if (spend.length)
    kpis.push({
      label: t("spending.totalSpent"),
      value: moneyList(
        shown.map((item) => ({ currency: item.currency, amount: item.total })),
      ),
      hint: shipping.length
        ? t("spending.includingShipping", {
            amount: moneyList(
              shipping.map((item) => ({
                currency: item.currency,
                amount: item.shipping,
              })),
            ),
          })
        : t("spending.noShipping"),
      amounts: true,
    });
  kpis.push(
    {
      label: t("spending.orders"),
      value: String(orders.count),
      hint: joined([
        spend.length > 0 &&
          t("spending.averageOrder", {
            amount: moneyList(
              shown.map((item) => ({
                currency: item.currency,
                amount: averageAmount(item.total, item.priced_orders),
              })),
            ),
          }),
        orders.unpriced > 0 &&
          t("spending.withoutAPrice", { count: orders.unpriced }),
      ]),
      href: "#/orders",
    },
    {
      label: t("spending.free"),
      value: String(
        free.zero_cost_orders +
          free.gift_exchange_seed_lots +
          free.gift_exchange_vegetative_lots +
          free.gift_exchange_plants,
      ),
      hint:
        joined([
          free.zero_cost_orders > 0 &&
            t("spending.freeOrders", { count: free.zero_cost_orders }),
          free.gift_exchange_seed_lots > 0 &&
            t("spending.giftSeedLots", { count: free.gift_exchange_seed_lots }),
          free.gift_exchange_vegetative_lots > 0 &&
            t("spending.giftCuttings", {
              count: free.gift_exchange_vegetative_lots,
            }),
          free.gift_exchange_plants > 0 &&
            t("spending.giftPlants", { count: free.gift_exchange_plants }),
        ]) || t("spending.freeNone"),
    },
    {
      // A collected lot can belong to a wild acquisition, so the two are never added up.
      label: t("spending.wild"),
      value: String(
        wild.self_collected_seed_lots + wild.self_collected_vegetative_lots,
      ),
      hint: joined([
        t("spending.wildLots"),
        wild.wild_acquisitions > 0 &&
          t("spending.wildAcquisitions", { count: wild.wild_acquisitions }),
        wild.propagated_from_wild_acquisitions > 0 &&
          t("spending.fromWildAcquisitions", {
            count: wild.propagated_from_wild_acquisitions,
          }),
      ]),
    },
    {
      label: t("spending.withoutOrder"),
      value: String(loose.seed_lots + loose.vegetative_lots),
      hint: joined([
        t("spending.seedLots", { count: loose.seed_lots }),
        t("spending.cuttings", { count: loose.vegetative_lots }),
      ]),
    },
  );
  return kpis;
}

function SpendingSkeleton() {
  return (
    <dl>
      {Array.from({ length: 5 }, (_, index) => (
        <div key={index}>
          <dt>
            <SkeletonText />
          </dt>
          <dd>
            <strong>
              <SkeletonValue />
            </strong>
            <span>
              <SkeletonText size="long" />
            </span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Spending({ value }: { value: SourcingSummary }) {
  const suppliersId = useId();
  const kindsId = useId();
  const year = value.period.year;
  return (
    <>
      <dl>
        {spendingKpis(value).map((kpi) => (
          <div key={kpi.label}>
            <dt>{kpi.href ? <a href={kpi.href}>{kpi.label}</a> : kpi.label}</dt>
            <dd>
              <strong
                className={kpi.amounts ? "workspace-home__amounts" : undefined}
              >
                {kpi.value}
              </strong>
              {kpi.hint && <span>{kpi.hint}</span>}
            </dd>
          </div>
        ))}
      </dl>
      {value.spend.length === 0 && (
        <p className="workspace-home__spending-note">
          {t("spending.nothingPriced")}
        </p>
      )}
      {year !== null && value.undated_records > 0 && (
        <p className="workspace-home__spending-note">
          {t("spending.undated", {
            count: value.undated_records,
            year: String(year),
          })}
        </p>
      )}
      {value.by_supplier.length > 0 && (
        <div className="workspace-home__breakdowns">
          <section aria-labelledby={suppliersId}>
            <h3 id={suppliersId}>{t("spending.topSuppliers")}</h3>
            <ul>
              {value.by_supplier.map(
                ({ supplier, currency, total, orders }) => (
                  <li key={`${supplier.id}:${currency}`}>
                    <a href={`#/suppliers/${supplier.id}`}>{supplier.name}</a>
                    <strong>{formatMoney(total, currency)}</strong>
                    <small>{t("spending.orderCount", { count: orders })}</small>
                  </li>
                ),
              )}
            </ul>
          </section>
          <section aria-labelledby={kindsId}>
            <h3 id={kindsId}>{t("spending.byKind")}</h3>
            <ul>
              {value.by_supplier_kind.map(
                ({ kind, currency, total, orders }) => (
                  <li key={`${kind}:${currency}`}>
                    <span>{kindLabels[kind]}</span>
                    <strong>{formatMoney(total, currency)}</strong>
                    <small>{t("spending.orderCount", { count: orders })}</small>
                  </li>
                ),
              )}
            </ul>
          </section>
        </div>
      )}
    </>
  );
}

/** What was spent, and what came free or from the wild, in one period (ORDER-002). */
export function SpendingBlock() {
  const headingId = useId();
  const capability = useOptionalAuth()?.capability;
  const [year, setYear] = useState("");
  // The choice of years outlives a period that is still loading or could not be read.
  const [years, setYears] = useState<number[] | null>(() => {
    const cached = capability && cachedWorkspaceExtras(capability, "sourcing");
    return cached?.spending?.[""]?.available_years ?? null;
  });
  const { state, reload } = useAsyncResource<SourcingSummary>({
    resourceKey: `spending:${year}`,
    initial: (owner) =>
      cachedWorkspaceExtras(owner, "sourcing")?.spending?.[year],
    load: async (owner, signal) => {
      const value = await getSourcingSummary(year, owner, signal);
      // An answer without its parts counts as unavailable, not a crash of the whole page.
      const partial = value as Partial<SourcingSummary> | null;
      if (partial?.period == null || partial.spend == null)
        throw new Error("incomplete sourcing summary");
      if (!signal.aborted) {
        rememberWorkspaceExtras(owner, "sourcing", {
          spending: {
            ...cachedWorkspaceExtras(owner, "sourcing")?.spending,
            [year]: value,
          },
        });
        setYears(value.available_years);
      }
      return value;
    },
  });
  // Nothing was ever read: the rest of the page stands on its own.
  if (state.status === "error" && years === null) return null;
  const choices = years ?? [];
  return (
    <section
      className="workspace-home__glance workspace-home__spending"
      aria-labelledby={headingId}
    >
      <div className="workspace-home__spending-header">
        <h2 id={headingId}>{t("spending.spending")}</h2>
        <label>
          {t("spending.period")}
          <select
            value={year}
            onChange={(event) => {
              setYear(event.currentTarget.value);
            }}
          >
            <option value="">{t("spending.allTime")}</option>
            {choices.map((item) => (
              <option key={item} value={String(item)}>
                {item}
              </option>
            ))}
          </select>
        </label>
      </div>
      <AsyncBoundary
        state={state}
        onRetry={reload}
        loadingLabel={t("spending.loading")}
        skeleton={<SpendingSkeleton />}
        errorMessage={t("spending.couldNotLoad")}
      >
        {(value) => <Spending value={value} />}
      </AsyncBoundary>
    </section>
  );
}
