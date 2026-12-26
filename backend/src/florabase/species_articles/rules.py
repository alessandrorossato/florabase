"""Per-language heading rules for grouping Wikipedia species articles (ENRICHMENT-012)."""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from typing import Literal

ArticleGroupKey = Literal[
    "history",
    "uses",
    "features",
    "description",
    "cultivation",
    "distribution",
    "taxonomy",
    "more",
]

GROUP_ORDER: tuple[ArticleGroupKey, ...] = (
    "history",
    "uses",
    "features",
    "description",
    "cultivation",
    "distribution",
    "taxonomy",
    "more",
)


@dataclass(frozen=True, slots=True)
class LanguageRules:
    dropped: re.Pattern[str]
    groups: tuple[tuple[ArticleGroupKey, re.Pattern[str]], ...]
    health: re.Pattern[str]
    plain_headings: dict[ArticleGroupKey, frozenset[str]]
    normalize_accents: bool = False


def normalize_heading(heading: str) -> str:
    """Fold case, strip accents/diacritics, and normalise typographic apostrophes."""
    folded = heading.replace("\u2019", "'").replace("\u2018", "'").casefold()
    decomposed = unicodedata.normalize("NFKD", folded)
    return "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")


def _compile_groups(
    patterns: tuple[tuple[ArticleGroupKey, str], ...],
) -> tuple[tuple[ArticleGroupKey, re.Pattern[str]], ...]:
    return tuple((key, re.compile(pattern)) for key, pattern in patterns)


# Existing shared English + Italian rules, kept unchanged for EN, IT, and fallback grouping.
DEFAULT_RULES = LanguageRules(
    dropped=re.compile(
        r"^(?:(?:general |cited |explanatory |further )?(?:references?|sources?|notes?|footnotes?"
        r"|citations?|bibliography|literature cited|reading|links?)"
        r"(?: and (?:references?|sources?|notes?|further reading|external links))?"
        r"|works cited|see also|external links?|gallery|image gallery|images?|photo gallery"
        r"|note|note al testo|annotazioni|bibliografia.*|voci correlate|altri progetti.*"
        r"|collegamenti esterni|galleria.*|alcune immagini|immagini|riferimenti|fonti)$"
    ),
    groups=_compile_groups(
        (
            (
                "history",
                r"histor|etymolog|common names?|vernacular|\bnames?\b|naming|symbol"
                r"|cultur(?:e|al)\b"
                r"|folklore|mytholog|literature|discover|\bart\b|tradition|religio|legend"
                r"|storia|storic|etimolog|nomi\b|\bnome\b|simbol|\bcultura\b|cultural[ei]\b"
                r"|mitolog|letteratura|tradizion|leggend|araldica|\bscopert",
            ),
            (
                "uses",
                r"\buses?\b|\busage|medicin|culinary|\bfood|edib|nutrition|cuisine|herbal|pharmac"
                r"|therap|\btimber|\bwood\b"
                r"|\busi\b|\buso\b|utilizz|impiegh|impiego|medic[ho]|medicinal|cucina|culinar|gastronom"
                r"|alimenta|commestibil|nutrizional|fitoterap|erboris|farmac|officinal|terapeut|\blegno\b"
                r"|propriet[aà]|\bproperties\b",
            ),
            (
                "features",
                r"toxi|poison|carnivor|ecolog|conservation|pollinat|chemi|phytochem|constituent|genom"
                r"|genetic|behaviou?r|adaptation|invasive|threat|trapping|\btrap|fire\b"
                r"|tossic|velen|carnivor|conservazion|impollinaz|chimic|component|principi attivi"
                r"|genetica|curiosit|particolarit|adattament|invasiv|minacc|trappol|stato di",
            ),
            (
                "description",
                r"descri|morpholog|botany|characteristic|appearance|\bleaves|\bfoliage|\bflowers?\b"
                r"|\bfruits?\b|\bseeds?\b|\bgrowth\b"
                r"|morfolog|caratter|aspetto|portamento|\bfogli[ae]\b|\bfior[ei]\b|\bfrutt[oi]\b"
                r"|\bsem[ei]\b|\bradic[ei]\b|\btronco\b|biologia",
            ),
            (
                "cultivation",
                r"cultivation|cultivar|horticultur|propagat|garden|growing|\bcare\b|breeding|production"
                r"|agricultur|pests?\b|diseases?|varieties|harvest"
                r"|coltiva|cultivar|coltura|propagazion|moltiplicazion|giardin|produzion|avversit"
                r"|malatti|parassit|\bvariet[aà]\b|raccolta|potatura|esposizion|irrigazion|\bclima\b",
            ),
            (
                "distribution",
                r"distribution|habitat|\brange\b|occurrence|geograph"
                r"|distribuzion|areale|diffusion|provenienza|\borigin[ei]\b",
            ),
            (
                "taxonomy",
                r"taxonom|classification|systematic|phylogen|subspecies|synonym|subdivision|evolution"
                r"|tassonom|classificazion|sistematic|filogen|sottospeci|sinonim|specie\b|evoluzion",
            ),
        )
    ),
    health=re.compile(
        r"medic|pharmac|therap|herbal|culinary|\bfood|edib|nutrition|cuisine|toxi|poison"
        r"|farmac|terapeut|fitoterap|erboris|officinal|cucina|culinar|gastronom|alimenta"
        r"|commestibil|nutrizional|tossic|velen|health|research|sanitari|salute|propriet|propert"
        # A heading that names uses next to something else sits in another group.
        r"|\buses?\b|\busage|\busi\b|\buso\b|utili[sz]|utilizz|impiegh?[io]"
        r"|ethnobotan|etnobotan|remed|rimed"
        r"|safety|side effect|sicurezza|effetti collateral|indesiderat"
    ),
    plain_headings={
        "history": frozenset({"history", "storia"}),
        "uses": frozenset({"uses", "use", "usage", "usi", "uso", "utilizzi", "utilizzo"}),
        "description": frozenset({"description", "descrizione"}),
        "cultivation": frozenset({"cultivation", "coltivazione"}),
        "distribution": frozenset(
            {
                "distribution",
                "distribution and habitat",
                "habitat and distribution",
                "distribuzione",
                "distribuzione e habitat",
                "habitat e distribuzione",
            }
        ),
        "taxonomy": frozenset({"taxonomy", "tassonomia"}),
    },
    normalize_accents=False,
)

# French rules (matched on accent-stripped, casefolded headings).
_FRENCH_RULES = LanguageRules(
    dropped=re.compile(
        r"^(?:notes?(?: et references?)?"
        r"|references?(?: (?:tax[io]nomiques?|externes?|bibliographiques?))?"
        r"|voi[rs] aussi|articles? connexes?"
        r"|(?:autres )?liens? (?:externes?|internes?)"
        r"|annexes?|bibliographie.*|sources?(?: bibliographiques?)?"
        r"|galerie.*|(?:quelques )?(?:photos?|images?))$"
    ),
    groups=_compile_groups(
        (
            (
                "history",
                r"etymolog|histoire|histori|denominat|\bnoms?\b|vernaculair|appellation|phytonym"
                r"|legend|calendrier|langage des fleurs|culturel"
                r"|dans la culture|culture populaire|culture et traditions?"
                r"|dans les arts|\barts?\b|litteratur|symbol|croyanc|mytholog|tradition"
                r"|folklore|heraldique|domestication",
            ),
            (
                "uses",
                r"utilisat|\busages?\b|propriet|economi|medecin|medicinal|medicinaux|pharmac"
                r"|culinair|cuisine|gastronom|alimenta|consommation|nutrition"
                r"|medicament|remede|bienfait|phytotherap|homeopath|therapeut"
                r"|\bbois\b|\bvertus?\b|\bemplois?\b|ethnobotan",
            ),
            (
                "features",
                r"ecolog|conservat|protection|protege|menace|genetiqu|genom|composition|chimiqu"
                r"|constituant|principes? actifs?|envahissant|invasiv|invasif|pollinisat"
                r"|toxi(?:c|qu)|poison|veneneu|intoxicat"
                r"|particularit|\bpieges?\b|carnivor|adaptation|symbiose",
            ),
            (
                "description",
                r"descript|caracteristiqu|biologi|\bbotaniqu|morpholog|reproduct|floraison"
                r"|cycle de vie|confus|confondre|anatomi",
            ),
            (
                "cultivation",
                r"(?<!dans la )\bculture\b(?! populaire| et traditions?)"
                r"|cultiv|sylvicult|plantation|variete|maladi|virose|parasit|ravageur|ennemi|pathologi"
                r"|production|recolte|horticult|\bsemis\b|germinat|boutur|marcott|greff"
                r"|taille|entretien|selection|jardin|multiplication|arrosage",
            ),
            (
                "distribution",
                r"repartit|distribut|habitat|origin|biotope|geographi|aire de",
            ),
            (
                "taxonomy",
                r"systematiqu|tax[io]nom|classificat|synonym|sous-?espece|nomenclatur"
                r"|especes? proches?|hybride|phylogen|evolut",
            ),
        )
    ),
    health=re.compile(
        r"medecin|medica|medicinal|medicinaux|pharmac|therapeut|phytotherap|homeopath|posologi"
        r"|\bdoses?\b|remede|bienfait|principes? actifs?|agents? actifs?|psychotrop|\bcliniques?\b"
        r"|indication|\beffets?\b(?! sur les? (?:arbre|sol|batiment))|symptome|allerg|hypersensib"
        r"|\brisques?\b|securite d'emploi|\bsante\b|precaution|maladies? cardio|cancer|depressi"
        r"|\baction (?:anti|cardio|diuret|sedat)"
        r"|toxi(?:c|qu)|intoxicat|poison|venin|veneneu"
        r"|\baliment|consommation|comestibl|cuisine|culinair|gastronom|nutriti|vitamin|recette|boisson"
        r"|confus|confondre"
        r"|utilisat|\busages?\b|propriet|\bvertus?\b|ethnobotan|\bemplois?\b"
    ),
    plain_headings={
        "history": frozenset({"histoire", "historique"}),
        "uses": frozenset({"utilisation", "utilisations", "usage", "usages"}),
        "description": frozenset({"description"}),
        "cultivation": frozenset({"culture"}),
        "distribution": frozenset(
            {
                "repartition",
                "distribution",
                "repartition et habitat",
                "habitat et repartition",
                "distribution et habitat",
                "habitat et distribution",
            }
        ),
        "taxonomy": frozenset({"taxonomie", "taxinomie", "systematique"}),
    },
    normalize_accents=True,
)

# German rules (matched on accent-stripped, casefolded headings; compound words allowed).
_GERMAN_RULES = LanguageRules(
    dropped=re.compile(
        r"^(?:weblinks?|einzelnachweise|(?:weiterfuhrende )?literatur|siehe auch"
        r"|(?:quellen|nachweise|belege)(?: \([^)]*\))?"
        r"|(?:weitere )?(?:bilder|illustrationen|abbildungen|fotos)"
        r"|(?:bilder|foto)?galerie|historische abbildungen)$"
    ),
    groups=_compile_groups(
        (
            (
                "history",
                r"geschichte|kulturgeschichte|kulturell|etymolog|\bname\b|namen|namens"
                r"|ursprung des namens|wortherkunft|symbol|mytholog|legend|volksglaub"
                r"|aberglaub|brauchtum|rezeption|domestikation|heraldik|folklore"
                r"|in der literatur|\bkunst\b|\bmythos\b|im gedicht|in der kultur",
            ),
            (
                "uses",
                r"nutzung|verwendung|(?<!forst)wirtschaftlich|okonomisch|medizin|heilkund|heilpflanz"
                r"|heilmittel|arznei|pharmak|pharmaz|therap|anwendungsgebiet"
                r"|ernahrung|nahrungsmittel|lebensmittel|nahrwert|kuche|speisepflanz"
                r"|rauschmittel|genussmittel|\bholz\b|zierpflanz|ethnobotan",
            ),
            (
                "features",
                r"okolog|inhaltsstoff|zusammensetzung|wirkstoff|chemie|phytochem"
                r"|gift|toxik|toxiz|vergiftung|gefahrdung|naturschutz|\bschutz\b|artenschutz"
                r"|genetik|genom|neophyt|invasiv|gesundheitlich|gesundheitsrisik|schadigung"
                r"|ausbreitungs|bestaubung|karnivor|fleischfress",
            ),
            (
                "description",
                r"beschreibung|merkmal|morpholog|anatomi|fortpflanzung|blutezeit"
                r"|verwechslung|unterscheidung|ahnliche arten",
            ),
            (
                "cultivation",
                r"anbau|kultivierung|\bkultur\b|sorten|zuchtform|[ck]ultivar|zuchtung"
                r"|krankheit|schadling|herbivor|vermehrung|pflege|ernte|gartenbau|aussaat",
            ),
            (
                "distribution",
                r"vorkommen|verbreitung|standort|lebensraum|habitat|herkunft|heimat|ursprung",
            ),
            (
                "taxonomy",
                r"systematik|taxonom|nomenklatur|varietat|hybrid|unterart|subspezies"
                r"|synonym|phylogen|evolution|klassifikation",
            ),
        )
    ),
    health=re.compile(
        r"heilpflanz|heilkund|heilmittel|medizin|arznei|pharmak|pharmaz|therap|anwendungsgebiet"
        r"|wirkstoff|(?<!aus)(?<!umwelt)wirkung|\bwirkmechanis|gegenanzeig|kontraindikation|allergi"
        r"|\banwendung|\bbehandlung (?:leicht|schwer|von|bei)|symptom|depression"
        r"|dosierung|schwangerschaft|stillzeit|gesundheit|erste hilfe|immunbiologisch"
        r"|gift|toxik|toxiz|vergiftung"
        r"|kuche|nahrwert|nahrung(?:s|\b)|lebensmittel|ernahrung|\bspeise|essbar|gewurz"
        r"|zubereitung"
        r"|rauschmittel|genussmittel|verwechslung"
        r"|nutzung|verwendung|ethnobotan"
    ),
    plain_headings={
        "history": frozenset({"geschichte"}),
        "uses": frozenset({"verwendung", "nutzung"}),
        "description": frozenset({"beschreibung"}),
        "cultivation": frozenset({"anbau", "kultivierung"}),
        "distribution": frozenset(
            {
                "verbreitung",
                "vorkommen",
                "verbreitung und standort",
                "standort und verbreitung",
                "verbreitung und habitat",
                "habitat und verbreitung",
            }
        ),
        "taxonomy": frozenset({"systematik", "taxonomie"}),
    },
    normalize_accents=True,
)

# Spanish rules (matched on accent-stripped, casefolded headings).
_SPANISH_RULES = LanguageRules(
    dropped=re.compile(
        r"^(?:referencias?|notas?(?: y referencias?)?|enlaces? externos?"
        r"|bibliografia.*|vease tambien|galeria.*|imagenes?|fotos?)$"
    ),
    groups=_compile_groups(
        (
            (
                "history",
                r"\bnombres?\b|denominacion|histori|etimolog|simbol|mitolog|leyend|\bmitos?\b"
                r"|folclor|folklor|tradicion|heraldic|\bcultura\b|cultural"
                r"|referencias? biblic|en la literatura|en el arte|domesticacion",
            ),
            (
                "uses",
                r"\busos?\b|utilizacion|aprovechamiento|propiedad|medicin|farmac|terapeut"
                r"|fitoterap|tratamiento|gastronom|culinari|cocina|alimenta|alimentici"
                r"|consumo|nutricion|comestibl|economic|salud|etnobotan|\bmadera\b",
            ),
            (
                "features",
                r"toxic|intoxicac|venen|ecolog|conservacion|amenaza|composicion|quimic"
                r"|fitoquimic|principios? activos?|component|genetic|genom|citolog|invasor|invasiv"
                r"|curiosidad|captura|carnivor|trampa|polinizacion|manifestaciones? clinicas?",
            ),
            (
                "description",
                r"descrip|caracteristic|morfolog|fisiolog|anatomi|biologi"
                r"|reproduccion|floracion|especies? similares?|confusi",
            ),
            (
                "cultivation",
                r"cultiv|variedad|plaga|parasito|enfermedad|propagacion|multiplicacion|produccion"
                r"|jardineri|horticult|cosecha|poda|riego|[a-z]+icultura\b",
            ),
            (
                "distribution",
                r"distribucion|habitat|geografic|localizacion|origen|procedencia|difusion",
            ),
            (
                "taxonomy",
                r"taxonom|sinonim|subespecie|hibrid|evolucion|filogen|clasificacion|sistematic"
                r"|nomenclatur|\bespecies\b(?! similares| invasor| invasiv)",
            ),
        )
    ),
    health=re.compile(
        r"medicin|farmac|terapeut|fitoterap|tratamiento|indicacion|contraindicacion"
        r"|efectos? secundarios?|efectos? adversos?|sintom|posologi|dosis|precaucion"
        r"|salud|modo de empleo|clinica|\befectos?\b|interacciones|diagnostic|alergi"
        r"|cancer|carcino|mutagen"
        r"|toxic|intoxicac|venen|principios? activos?|fitoquimic"
        r"|culinari|cocina|gastronom|aliment|comestibl|nutricion|consumo"
        r"|confusi"
        r"|\busos?\b|utilizacion|propiedad|etnobotan|aprovechamiento"
    ),
    plain_headings={
        "history": frozenset({"historia"}),
        "uses": frozenset({"uso", "usos", "utilizacion"}),
        "description": frozenset({"descripcion"}),
        "cultivation": frozenset({"cultivo"}),
        "distribution": frozenset(
            {
                "distribucion",
                "distribucion y habitat",
                "habitat y distribucion",
            }
        ),
        "taxonomy": frozenset({"taxonomia"}),
    },
    normalize_accents=True,
)

_LANGUAGE_RULES: dict[str, LanguageRules] = {
    "fr": _FRENCH_RULES,
    "de": _GERMAN_RULES,
    "es": _SPANISH_RULES,
}


def rules_for_language(language: str | None) -> LanguageRules:
    code = (language or "").strip().casefold()
    return _LANGUAGE_RULES.get(code, DEFAULT_RULES)


def has_health_caution(heading: str, language: str | None = None) -> bool:
    code = (language or "").strip().casefold()
    if code in _LANGUAGE_RULES:
        return _LANGUAGE_RULES[code].health.search(normalize_heading(heading)) is not None
    if code in {"", "en", "it"}:
        return DEFAULT_RULES.health.search(heading.casefold()) is not None
    if DEFAULT_RULES.health.search(heading.casefold()) is not None:
        return True
    normalized = normalize_heading(heading)
    return any(rules.health.search(normalized) is not None for rules in _LANGUAGE_RULES.values())
