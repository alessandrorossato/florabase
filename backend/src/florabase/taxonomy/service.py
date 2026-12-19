"""Read-only collection projection and explicit version-checked source relationships."""

from collections.abc import Sequence
from datetime import UTC, datetime
from uuid import UUID, uuid7

from pydantic import ValidationError
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_identities.schemas import normalize_optional_text
from florabase.explore import service as collection
from florabase.explore.schemas import CollectionRecordCategory, RepresentationScope
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.schemas import (
    IdentityTaxonomy,
    TaxonomyConfirmMethod,
    TaxonomyCounts,
    TaxonomyCover,
    TaxonomyEvidence,
    TaxonomyIdentity,
    TaxonomyLink,
    TaxonomyLinkWrite,
    TaxonomyNode,
    TaxonomyNodeDetail,
    TaxonomyRecheckAudit,
    TaxonomyRelated,
    TaxonomyTree,
)
from florabase.taxonomy.source import (
    ROOT,
    SourcePreparingError,
    SourceUnavailableError,
    WfoMetadata,
    WfoSource,
    WfoTaxon,
    path,
)
from florabase.taxonomy.staleness import identity_changed


class TaxonomyConflictError(Exception):
    pass


class TaxonomyNotFoundError(Exception):
    pass


def link_response(link: WfoLink, identity: BotanicalIdentity) -> TaxonomyLink:
    evidence = TaxonomyEvidence.model_validate(link.evidence)
    return TaxonomyLink(
        version=link.version,
        evidence=evidence,
        confirmed_at=link.confirmed_at,
        stale=identity_changed(evidence, identity),
    )


def confirm(
    database: Session,
    identity_id: UUID,
    payload: TaxonomyLinkWrite,
    source: WfoSource,
    *,
    method: TaxonomyConfirmMethod | None = None,
    last_recheck: TaxonomyRecheckAudit | None = None,
    fill_authorship: bool = True,
) -> TaxonomyLink:
    metadata = source.metadata()
    nodes = source.hierarchy([payload.source_taxon_id])
    classification = path(nodes, payload.source_taxon_id)
    if metadata.checksum != payload.checksum or not classification:
        raise TaxonomyConflictError(
            "Inspect and confirm a classified taxon from the reviewed WFO release."
        )
    identity = database.scalar(
        select(BotanicalIdentity)
        .where(BotanicalIdentity.id == identity_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if identity is None:
        raise TaxonomyNotFoundError("Botanical identity not found.")
    link = database.get(WfoLink, identity_id, populate_existing=True)
    if (
        link.version if link else None
    ) != payload.expected_version or identity.updated_at != payload.identity_updated_at:
        raise TaxonomyConflictError(
            "Identity or taxonomy link changed. Reload and review before confirming."
        )
    taxon = nodes[payload.source_taxon_id]
    if fill_authorship and identity.authorship is None and taxon.authorship:
        try:
            normalized_authorship = normalize_optional_text(taxon.authorship)
        except ValueError:
            normalized_authorship = None
        if normalized_authorship is not None and len(normalized_authorship) <= 255:
            identity.authorship = normalized_authorship
            database.flush()
    if link is None:
        link = WfoLink(identity_id=identity_id)
        database.add(link)
    link.version = uuid7()
    link.external_id = payload.source_taxon_id
    evidence_payload = TaxonomyEvidence(
        source=metadata,
        taxon=taxon,
        classification=classification,
        identity_updated_at=identity.updated_at,
        identity_scientific_name=identity.scientific_name,
        identity_cultivar_name=identity.cultivar_name,
        method=method,
        last_recheck=last_recheck,
    ).model_dump(mode="json")
    if method is None:
        evidence_payload.pop("method", None)
    if last_recheck is None:
        evidence_payload.pop("last_recheck", None)
    link.evidence = evidence_payload
    link.confirmed_at = datetime.now(UTC)
    _mark_wfo_source_linked(database, identity_id)
    database.flush()
    return link_response(link, identity)


def _mark_wfo_source_linked(database: Session, identity_id: UUID) -> None:
    """A confirmed link settles any stored automatic WFO review (ENRICHMENT-005)."""
    from florabase.enrichment_sources.model import EnrichmentSourceState

    database.execute(
        update(EnrichmentSourceState)
        .where(
            EnrichmentSourceState.identity_id == identity_id,
            EnrichmentSourceState.source_key == "wfo",
            EnrichmentSourceState.status != "linked",
        )
        .values(status="linked", reason_code=None, reason=None)
    )


def unlink(database: Session, identity_id: UUID, version: UUID) -> None:
    identity = database.scalar(
        select(BotanicalIdentity).where(BotanicalIdentity.id == identity_id).with_for_update()
    )
    if identity is None:
        raise TaxonomyNotFoundError("Botanical identity not found.")
    link = database.get(WfoLink, identity_id, populate_existing=True)
    if link is None or link.version != version:
        raise TaxonomyConflictError("Taxonomy link changed. Reload before unlinking.")
    database.delete(link)
    database.flush()


def counts(identities: Sequence[TaxonomyIdentity]) -> TaxonomyCounts:
    return TaxonomyCounts(
        represented=len(identities),
        living=sum(i.living_records > 0 for i in identities),
        current=sum(i.current_records > 0 for i in identities),
        historical=sum(i.current_records == 0 for i in identities),
    )


def project(
    identities: list[TaxonomyIdentity],
    nodes: dict[str, WfoTaxon],
    metadata: WfoMetadata | None,
    message: str | None,
    q: str = "",
) -> TaxonomyTree:
    query = q.strip().casefold()
    filtered = [
        i
        for i in identities
        if not query
        or any(
            query in value.casefold()
            for value in (
                i.display_label,
                i.common_name or "",
                *[nodes[n].scientific_name for n in i.classification_ids],
            )
        )
    ]
    contributions: dict[str, list[TaxonomyIdentity]] = {}
    for identity in filtered:
        for node_id in identity.classification_ids:
            contributions.setdefault(node_id, []).append(identity)
    projected = [
        TaxonomyNode(
            taxon=nodes[key],
            parent_id=None if key == ROOT else nodes[key].parent_source_taxon_id,
            counts=counts(values),
            identity_ids=[i.id for i in values],
        )
        for key, values in contributions.items()
    ]
    projected.sort(key=lambda n: (n.taxon.scientific_name.casefold(), n.taxon.source_taxon_id))
    return TaxonomyTree(
        source=metadata,
        source_available=metadata is not None,
        message=message,
        identities=filtered,
        nodes=projected,
        counts=counts(filtered),
        unresolved=sum(not i.classification_ids for i in filtered),
    )


def tree(
    database: Session,
    source: WfoSource,
    *,
    scope: RepresentationScope = "all",
    record: Sequence[CollectionRecordCategory] = (),
    q: str = "",
    include_covers: bool = False,
) -> TaxonomyTree:
    statement = (
        collection.filtered_projection(scope, record=record)
        .order_by(
            BotanicalIdentity.scientific_name.collate("C"),
            BotanicalIdentity.cultivar_name.nulls_first(),
            BotanicalIdentity.id,
        )
        .limit(5001)
    )
    rows = database.execute(statement).all()
    if len(rows) > 5000:
        raise TaxonomyConflictError(
            "Collection taxonomy supports up to 5,000 eligible identities. Narrow the filters."
        )
    identities = [
        TaxonomyIdentity(
            **collection.collection_response(row[0], row[1], row[2], row[3], scope).model_dump()
        )
        for row in rows
    ]
    # Stable Unicode order, independent of database collation and result insertion order.
    identities.sort(
        key=lambda i: (
            i.scientific_name.casefold(),
            i.cultivar_name is not None,
            (i.cultivar_name or "").casefold(),
            str(i.id),
        )
    )
    local = {row[0].id: row[0] for row in rows}
    links = (
        {
            link.identity_id: link
            for link in database.scalars(select(WfoLink).where(WfoLink.identity_id.in_(local)))
        }
        if local
        else {}
    )
    # ENRICHMENT-005: the automatic WFO run stores a plain reason ("cultivar", "synonym of …").
    reasons = _stored_wfo_reasons(database, [i for i in local if i not in links])
    metadata: WfoMetadata | None = None
    nodes: dict[str, WfoTaxon] = {}
    message: str | None = None
    preparing = False
    try:
        metadata = source.metadata()
        nodes = source.hierarchy([link.external_id for link in links.values()])
        for identity in identities:
            link = links.get(identity.id)
            if link is None:
                identity.unresolved_reason = reasons.get(
                    identity.id, "Not linked to taxonomy source"
                )
                continue
            identity.source_taxon_id = link.external_id
            try:
                saved = link_response(link, local[identity.id])
            except ValidationError:
                identity.unresolved_reason = "Stored source evidence is invalid; review the link"
                continue
            if saved.stale:
                identity.unresolved_reason = (
                    "Identity changed since source confirmation; review the link"
                )
            elif (
                saved.evidence.source.checksum != metadata.checksum
                or saved.evidence.source.version != metadata.version
            ):
                identity.unresolved_reason = "Source version mismatch; review the link"
            else:
                classification = path(nodes, link.external_id)
                if (
                    not classification
                    or classification != saved.evidence.classification
                    or nodes.get(link.external_id) != saved.evidence.taxon
                ):
                    identity.unresolved_reason = (
                        "Source placement no longer agrees with confirmed evidence"
                    )
                    continue
                identity.classification_ids = [n.source_taxon_id for n in classification]
                if saved.evidence.taxon.taxonomic_status == "synonym":
                    identity.synonym_of = classification[-1].scientific_name
    except SourceUnavailableError as error:
        metadata, nodes, message = None, {}, str(error)
        preparing = isinstance(error, SourcePreparingError)
        for identity in identities:
            identity.classification_ids = []
            identity.unresolved_reason = (
                "Taxonomy source unavailable"
                if identity.id in links
                else "Not linked to taxonomy source"
            )
    result = project(identities, nodes, metadata, message, q)
    result.source_preparing = preparing
    if include_covers and result.identities:
        add_covers(database, result.identities)
    return result


def _stored_wfo_reasons(database: Session, identity_ids: list[UUID]) -> dict[UUID, str]:
    from florabase.enrichment_sources.model import EnrichmentSourceState

    if not identity_ids:
        return {}
    rows = database.execute(
        select(EnrichmentSourceState.identity_id, EnrichmentSourceState.reason).where(
            EnrichmentSourceState.identity_id.in_(identity_ids),
            EnrichmentSourceState.source_key == "wfo",
            EnrichmentSourceState.status.in_(("needs_review", "not_found")),
            EnrichmentSourceState.reason.is_not(None),
        )
    )
    return {identity_id: reason for identity_id, reason in rows.all() if reason}


def add_covers(database: Session, identities: list[TaxonomyIdentity]) -> None:
    """One bounded metadata query; images retain the existing authenticated thumbnail route."""
    from florabase.attachments.model import Attachment, AttachmentState
    from florabase.collection_photos.model import BotanicalIdentityCoverImage, MediaAsset

    eligible = {identity.id: identity for identity in identities}
    statement = (
        select(
            BotanicalIdentityCoverImage.botanical_identity_id,
            MediaAsset.id,
            Attachment.sha256,
            MediaAsset.attribution,
            MediaAsset.licence_label,
            MediaAsset.licence_url,
            MediaAsset.source_url,
        )
        .select_from(BotanicalIdentityCoverImage)
        .join(MediaAsset, MediaAsset.id == BotanicalIdentityCoverImage.media_asset_id)
        .join(Attachment, Attachment.id == MediaAsset.attachment_id)
        .where(
            BotanicalIdentityCoverImage.botanical_identity_id.in_(eligible),
            MediaAsset.state == "active",
            Attachment.state == AttachmentState.ACTIVE,
        )
    )
    for (
        identity_id,
        asset_id,
        checksum,
        attribution,
        licence,
        licence_url,
        source_url,
    ) in database.execute(statement):
        eligible[identity_id].cover = TaxonomyCover(
            asset_id=asset_id,
            thumbnail_url=f"/api/v1/media-assets/{asset_id}/thumbnail?v={checksum}",
            attribution=attribution,
            licence_label=licence,
            licence_url=licence_url,
            source_url=source_url,
        )


def node_detail(result: TaxonomyTree, node_id: str) -> TaxonomyNodeDetail:
    node = next((n for n in result.nodes if n.taxon.source_taxon_id == node_id), None)
    if node is None:
        raise TaxonomyNotFoundError(
            "Selected taxon is missing or has no identities under these filters."
        )
    eligible = set(node.identity_ids)
    genera = [
        n.taxon
        for n in result.nodes
        if n.taxon.rank == "genus" and eligible.intersection(n.identity_ids)
    ]
    return TaxonomyNodeDetail(
        node=node,
        represented_genera=genera,
        identities=[i for i in result.identities if i.id in eligible],
    )


def identity_taxonomy(
    database: Session,
    source: WfoSource,
    identity_id: UUID,
    scope: RepresentationScope,
    record: Sequence[CollectionRecordCategory],
    q: str,
) -> IdentityTaxonomy:
    identity = database.get(BotanicalIdentity, identity_id)
    if identity is None:
        raise TaxonomyNotFoundError("Botanical identity not found.")
    link = database.get(WfoLink, identity_id)
    saved = link_response(link, identity) if link else None
    try:
        metadata = source.metadata()
    except SourceUnavailableError as error:
        return IdentityTaxonomy(
            source_available=False,
            source_preparing=isinstance(error, SourcePreparingError),
            message=str(error),
            link=saved,
        )
    related: list[TaxonomyRelated] = []
    if (
        saved
        and not saved.stale
        and saved.evidence.source.checksum == metadata.checksum
        and saved.evidence.source.version == metadata.version
    ):
        result = tree(database, source, scope=scope, record=record, q=q)
        # Source identity may be reference-only; peers always use the filtered represented set.
        target_nodes = source.hierarchy([link.external_id]) if link else {}
        target = path(target_nodes, link.external_id) if link else []
        if target != saved.evidence.classification:
            return IdentityTaxonomy(
                source_available=True,
                source=metadata,
                link=saved,
                message="Source placement differs from confirmed evidence; review the link.",
            )
        rank_nodes = [
            (n.source_taxon_id, n.rank)
            for n in reversed(target)
            if n.rank in {"genus", "family", "order"}
        ]
        for peer in result.identities:
            if peer.id == identity_id or not peer.classification_ids:
                continue
            if peer.classification_ids[-1] == target[-1].source_taxon_id:
                related.append(TaxonomyRelated(identity=peer, relation="Same source taxon"))
            else:
                for ident, rank in rank_nodes:
                    if ident in peer.classification_ids:
                        relation = {
                            "genus": "Same genus",
                            "family": "Same family",
                            "order": "Same order",
                        }[rank]
                        related.append(TaxonomyRelated(identity=peer, relation=relation))
                        break
        priorities = {"Same source taxon": 0, "Same genus": 1, "Same family": 2, "Same order": 3}
        related.sort(
            key=lambda r: (
                priorities[r.relation],
                r.identity.display_label.casefold(),
                str(r.identity.id),
            )
        )
    return IdentityTaxonomy(source_available=True, source=metadata, link=saved, related=related)
