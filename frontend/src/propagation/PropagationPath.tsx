import "./material-lineage.css";
import { getT } from "../i18n";
import { propagationCatalog } from "../i18n/catalogs/propagation";
const t = getT(propagationCatalog);

export interface PropagationPathNode {
  type: string;
  label: string;
  href: string;
  state?: string;
  current?: boolean;
}

export function PropagationPath({
  title = t("propagationPath.propagationPath"),
  stages,
  listLabel,
}: {
  title?: string;
  stages: PropagationPathNode[][];
  listLabel?: string;
}) {
  const populated = stages.filter((nodes) => nodes.length > 0);
  return (
    <section className="propagation-path material-lineage" aria-label={title}>
      <h4>{title}</h4>
      <ol aria-label={listLabel}>
        {populated.map((nodes, index) => (
          <li
            key={`${String(index)}:${nodes.map(({ href }) => href).join(":")}`}
          >
            <div className="propagation-path-stage">
              {nodes.map((node) => (
                <a
                  className="propagation-path-node"
                  href={node.href}
                  aria-current={node.current ? "page" : undefined}
                  key={node.href}
                >
                  <span className="eyebrow">{node.type}</span>
                  <strong>{node.label}</strong>
                  {node.state && (
                    <small>
                      {node.state === "reversed"
                        ? t("propagationPath.reversed")
                        : node.state}
                    </small>
                  )}
                </a>
              ))}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
