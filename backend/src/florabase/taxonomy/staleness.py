"""When does a confirmed WFO link need another look? Only when the botanical name changed."""

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.taxonomy.schemas import TaxonomyEvidence


def name_key(value: str | None) -> str:
    return " ".join((value or "").split()).casefold()


def has_name_snapshot(evidence: TaxonomyEvidence) -> bool:
    return evidence.identity_scientific_name is not None


def species_changed(evidence: TaxonomyEvidence, identity: BotanicalIdentity) -> bool:
    """Like ``identity_changed``, for what is read per species: the cultivar does not count."""
    if has_name_snapshot(evidence):
        return name_key(identity.scientific_name) != name_key(evidence.identity_scientific_name)
    return identity_changed(evidence, identity)


def identity_changed(evidence: TaxonomyEvidence, identity: BotanicalIdentity) -> bool:
    """Compare names, not ``updated_at``: enrichment, notes, covers and synonyms also touch that.

    Evidence saved before TAXONOMY-005 has no name snapshot. It counts as changed only when the
    identity row moved on and its name is no longer the linked name. Cultivar identities link to
    their species, so their ``scientific_name`` is compared in the same way.
    """
    if has_name_snapshot(evidence):
        return name_key(identity.scientific_name) != name_key(
            evidence.identity_scientific_name
        ) or name_key(identity.cultivar_name) != name_key(evidence.identity_cultivar_name)
    return evidence.identity_updated_at != identity.updated_at and name_key(
        identity.scientific_name
    ) != name_key(evidence.taxon.scientific_name)
