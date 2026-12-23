"""Reviewed literal WGSRPD/ISO crosswalk; absence never authorizes a fallback.

v3 places a level-3 unit on the one country it belongs to, using the ISO codes of the official
WGSRPD level-4 table, and says when the unit is only a part of that country. Units that span
several countries are never placed.
"""

from types import MappingProxyType

from florabase.native_range_enrichment.schemas import SourceAssertion

GEOGRAPHY_SOURCE = ("unicode_cldr", "48.2.1", "iso_3166_1_alpha_2")
CROSSWALK_VERSIONS = MappingProxyType(
    {
        version: tuple(f"wcvp{version}-wgsrpd2-cldr48.2.1-v{n}" for n in (1, 2, 3))
        for version in ("15", "16")
    }
)
# The eleven pairs shared by v1 and v2. See the WGSRPD evidence in the native-range runbook.
_RETAINED = {
    "BOL": "BO",
    "BUL": "BG",
    "CBD": "KH",
    "HUN": "HU",
    "LAO": "LA",
    "OMA": "OM",
    "PAR": "PY",
    "PER": "PE",
    "THA": "TH",
    "URU": "UY",
    "VIE": "VN",
}
_V1_EQUIVALENT = MappingProxyType(_RETAINED | {"COS": "CR"})
EQUIVALENT = MappingProxyType(
    _RETAINED
    | {
        "ALB": "AL",
        "BLR": "BY",
        "DEN": "DK",
        "GER": "DE",
        "ICE": "IS",
        "POL": "PL",
        "ROM": "RO",
        "SWE": "SE",
        "SWI": "CH",
    }
)


def _pairs(text: str) -> dict[str, str]:
    return dict(pair.split("=") for pair in text.split())


# Units that match one country exactly, beyond the twenty pairs of v2.
_WHOLE = MappingProxyType(
    _pairs(
        """
        AFG=AF ALG=DZ ANT=AQ ARU=AW BAH=BS BAN=BD BEN=BJ BER=BM BKN=BF BLZ=BZ BOT=BW BOU=BV
        BUR=BI CAF=CF CAY=KY CGS=IO CHA=TD CKI=CC CMN=CM CON=CG CUB=CU CVI=CV CYP=CY DJI=DJ
        DOM=DO ELS=SV ERI=ER ETH=ET FAL=FK FIJ=FJ FOR=FO FRG=GF GAB=GA GAM=GM GHA=GH GNB=GW
        GNL=GL GUA=GT GUI=GN GUY=GY HMD=HM IRN=IR IRQ=IQ IVO=CI JAM=JM KAZ=KZ KEN=KE KGZ=KG
        KUW=KW LBR=LR LBY=LY LES=LS MDG=MG MDV=MV MLI=ML MLW=MW MON=MN MOZ=MZ MRS=MH MTN=MR
        NEP=NP NET=NL NGA=NG NGR=NE NOR=NO NRU=NR NUE=NU NWC=NC PAK=PK PAN=PA PHI=PH PIT=PN
        PUE=PR REU=RE RWA=RW SAU=SA SEN=SN SIE=SL SOM=SO SRL=LK SUR=SR SVA=SJ SWZ=SZ TAN=TZ
        TCI=TC TKM=TM TOG=TG TON=TO TRT=TT TUN=TN TUV=TV TZK=TJ UGA=UG UZB=UZ VAN=VU WAL=WF
        WSA=EH XMS=CX ZAI=CD ZAM=ZM ZIM=ZW
        """
    )
)
# Units within 2% of one country's land area; the note names the difference.
_NEARLY_WHOLE = MappingProxyType(
    {
        "ANG": ("AO", "Excludes Cabinda."),
        "AUT": ("AT", "Also covers Liechtenstein."),
        "CLM": ("CO", "Excludes small Caribbean and Pacific islands."),
        "COS": ("CR", "Excludes Cocos Island."),
        "FIN": ("FI", "Also covers Åland."),
        "HAI": ("HT", "Also covers Navassa Island."),
        "HON": ("HN", "Excludes small Caribbean islands."),
        "JAP": ("JP", "Excludes the Ryukyu, Ogasawara and Volcano Islands."),
        "MOR": ("MA", "Also covers the Spanish North African territories."),
        "MYA": ("MM", "Excludes the Coco Islands."),
        "NIC": ("NI", "Excludes small Caribbean islands."),
        "TAI": ("TW", "Excludes Kinmen and Matsu."),
        "VEN": ("VE", "Excludes the Venezuelan Antilles."),
        "YEM": ("YE", "Excludes Socotra."),
    }
)
# Units inside one country, by country.
_PARTS = MappingProxyType(
    {
        "AO": "CAB",
        "AR": "AGE AGS AGW",
        "AU": "MAQ NSW NTA QLD SOA TAS VIC WAU",
        "BR": "BZC BZE BZL BZN BZS",
        "CA": "ABT BRC LAB MAN NBR NSC NUN NWT ONT PEI QUE SAS YUK",
        "CK": "COO",
        "CL": "CLC CLN CLS DSV EAS JNF",
        "CN": "CHC CHH CHI CHM CHN CHQ CHT CHX",
        "EC": "ECU GAL",
        "EG": "EGY SIN",
        "ES": "BAL CNY",
        "FR": "COR",
        "GB": "GRB",
        "GQ": "EQG",
        "GR": "EAI GRC KRI",
        "GS": "SGE SSA",
        "ID": "JAW MOL SUL SUM",
        "IN": "ASS IND LDV NCB WHM",
        "IT": "SAR",
        "JP": "KZN MCS NNS OGA",
        "KI": "GIL PHX",
        "MU": "MAU ROD",
        "MX": "MXC MXE MXG MXI MXN MXS MXT",
        "NA": "CPV NAM",
        "NZ": "ATP CTM KER NZN NZS",
        "PF": "MRQ SCI TUA TUB",
        "PG": "BIS",
        "PT": "AZO MDR POR SEL",
        "RU": (
            "ALT AMU BRY CTA IRK KAM KHA KRA KUR MAG NCS PRM RUC RUE RUN RUS RUW SAK TVA WSB YAK"
        ),
        "SB": "SCZ",
        "SC": "ALD SEY",
        "SH": "ASC STH TDC",
        "TF": "ASP CRZ KEG",
        "TR": "TUE TUR",
        "UA": "KRY",
        "UM": "HBI WAK",
        "US": (
            "ALA ALU ARI ARK ASK CAL CNT COL DEL FLA GEO IDA ILL INI IOW KAN KTY LOU "
            "MAI MAS MIC MIN MNT MRY MSI MSO NCA NDA NEB NEV NWH NWJ NWM NWY OHI OKL "
            "ORE PEN RHO SCA SDA TEN TEX UTA VER VRG WAS WDC WIS WVA WYO"
        ),
        "VE": "VNA",
        "YE": "SOC",
        "ZA": "CPP MPE NAT OFS TVL",
    }
)
# Parts of one country that also take in small territories, under 2% of the unit's land area.
_PARTS_WITH_TERRITORIES = MappingProxyType(
    {
        "AND": ("IN", "Also covers the Coco Islands (Myanmar)."),
        "CHS": ("CN", "Also covers Hong Kong, Macao, Kinmen and Matsu."),
        "FRA": ("FR", "Also covers Monaco and the Channel Islands."),
        "HAW": ("US", "Also covers Johnston and Midway."),
        "ITA": ("IT", "Also covers San Marino and Vatican City."),
        "NFL": ("CA", "Also covers St. Pierre and Miquelon."),
        "SIC": ("IT", "Also covers Malta."),
        "SPA": ("ES", "Also covers Andorra and Gibraltar."),
    }
)
# Units across several countries: never placed, kept as text with the countries to choose from.
SPLITS = MappingProxyType(
    {
        "BGM": ("BE", "LU"),
        "BLT": ("EE", "LV", "LT", "RU"),
        "BOR": ("BN", "ID", "MY"),
        "COM": ("KM", "YT"),
        "CPI": ("PF", "CR", "CO"),
        "CRL": ("FM", "PW"),
        "CZE": ("CZ", "SK"),
        "EHM": ("IN", "BT"),
        "GGI": ("GQ", "ST"),
        "GST": ("BH", "QA", "AE"),
        "IRE": ("IE", "GB"),
        "KOR": ("KP", "KR"),
        "LBS": ("LB", "SY"),
        "LEE": ("AG", "AI", "BL", "BQ", "GP", "KN", "MF", "MS", "SX", "VE", "VG", "VI"),
        "LIN": ("KI", "UM"),
        "LSI": ("ID", "TL"),
        "MCI": ("TF",),
        "MLY": ("MY", "SG"),
        "MRN": ("GU", "MP"),
        "NFK": ("NF", "AU"),
        "NLA": ("CW", "BQ"),
        "NWG": ("ID", "PG"),
        "PAL": ("IL", "JO", "PS"),
        "SAM": ("WS", "AS"),
        "SCS": (),
        "SOL": ("SB", "PG"),
        "SUD": ("SD", "SS"),
        "SWC": ("CO", "HN", "NI"),
        "TCS": ("GE", "AM", "AZ"),
        "TOK": ("TK", "CK", "AS"),
        "UKR": ("UA", "MD"),
        "WIN": ("BB", "DM", "GD", "LC", "MQ", "VC"),
        "YUG": ("BA", "HR", "ME", "MK", "RS", "SI"),
    }
)
_SPLIT_NOTES = MappingProxyType(
    {
        "MCI": "The official table and ISO name different countries. Choose the right one by hand.",
        "SCS": "Source unit is claimed by several countries. It is kept as text.",
    }
)
PART_UNITS = MappingProxyType(
    {unit: iso for iso, units in _PARTS.items() for unit in units.split()}
    | {unit: iso for unit, (iso, _note) in _PARTS_WITH_TERRITORIES.items()}
)
COUNTRY_UNITS = MappingProxyType(
    EQUIVALENT | _WHOLE | {unit: iso for unit, (iso, _note) in _NEARLY_WHOLE.items()}
)
PLACED = MappingProxyType(COUNTRY_UNITS | PART_UNITS)


def current_crosswalk(source_version: str) -> str:
    return CROSSWALK_VERSIONS[source_version][-1]


def frozen_equivalences(source_version: str, crosswalk_version: str) -> MappingProxyType[str, str]:
    first, second, current = CROSSWALK_VERSIONS[source_version]
    if crosswalk_version == first:
        return _V1_EQUIVALENT
    if crosswalk_version == second:
        return EQUIVALENT
    if crosswalk_version == current:
        return PLACED
    raise ValueError("Unreviewed crosswalk for this WCVP release")


def covers_country(iso: str, units: set[str]) -> bool:
    """Whether these units together make up the whole country."""
    if any(COUNTRY_UNITS.get(unit) == iso for unit in units):
        return True
    if any(iso in countries for countries in SPLITS.values()):
        return False
    return {unit for unit, country in PART_UNITS.items() if country == iso} <= units


def classify(row: dict[str, str]) -> SourceAssertion:
    code = row["area_code_l3"]
    status = "native"
    if row["introduced"] == "1":
        status = "introduced"
    if row["extinct"] != "0" or row["location_doubtful"] != "0":
        status = "qualified"
    mapping = "unresolved"
    note = "No reviewed country for this source unit. It is kept as text."
    if code in COUNTRY_UNITS:
        mapping = "equivalent"
        note = "Reviewed level-3 / ISO equivalence."
        if code in _NEARLY_WHOLE:
            note += f" {_NEARLY_WHOLE[code][1]}"
    elif code in PART_UNITS:
        mapping = "part_of_country"
        note = "Source unit is a part of this country."
        if code in _PARTS_WITH_TERRITORIES:
            note += f" {_PARTS_WITH_TERRITORIES[code][1]}"
    elif code in SPLITS:
        mapping = "unsupported_split"
        note = _SPLIT_NOTES.get(
            code, "Source unit spans several countries. Choose the right ones by hand."
        )
    if status != "native":
        note += " Introduced, extinct or doubtful evidence is context only."
    return SourceAssertion(
        assertion_id=row["plant_locality_id"],
        original=row,
        status=status,
        mapping=mapping,
        note=note,
    )
