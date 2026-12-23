from pydantic import BaseModel


class Town(BaseModel):
    name: str
    # First-level division (region, state), when the source names one.
    region: str | None
    # ISO 3166-1 alpha-2; the interface names the country.
    country_code: str
    latitude: float
    longitude: float
    population: int


class TownSearchResponse(BaseModel):
    items: list[Town]
    # Credit the source asks for; null when this build carries no town list.
    attribution: str | None
