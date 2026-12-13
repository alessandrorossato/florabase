import { Icon } from "../components/Icon";
import { getT } from "../i18n";
import { recordCatalog } from "../i18n/catalogs/record";

const t = getT(recordCatalog);

export function SupplierOrderFlow() {
  return (
    <section
      className="card record-flow-card"
      aria-labelledby="record-so-title"
    >
      <h2 id="record-so-title">{t("supplierOrder.title")}</h2>
      <ul className="record-grid">
        <li className="record-grid__item">
          <a href="#/suppliers?action=create" className="record-tile">
            <span className="record-tile__icon" aria-hidden="true">
              <Icon name="store" />
            </span>
            <span className="record-tile__body">
              <span className="record-tile__label">
                {t("supplierOrder.newSupplier")}
              </span>
              <span className="record-tile__desc">
                {t("supplierOrder.newSupplierDesc")}
              </span>
            </span>
          </a>
        </li>
        <li className="record-grid__item">
          <a href="#/orders?action=create" className="record-tile">
            <span className="record-tile__icon" aria-hidden="true">
              <Icon name="parcel" />
            </span>
            <span className="record-tile__body">
              <span className="record-tile__label">
                {t("supplierOrder.newOrder")}
              </span>
              <span className="record-tile__desc">
                {t("supplierOrder.newOrderDesc")}
              </span>
            </span>
          </a>
        </li>
      </ul>
    </section>
  );
}
