from sqlalchemy.orm import DeclarativeBase

# Exact table names intentionally managed without SQLAlchemy ORM models.
# Never use prefixes or patterns here: every excluded table must be listed explicitly.
UNMODELLED_TABLES: frozenset[str] = frozenset({"app_metadata"})


def include_alembic_object(
    _object: object,
    name: str | None,
    type_: str,
    _reflected: bool,
    _compare_to: object,
) -> bool:
    return not (type_ == "table" and name in UNMODELLED_TABLES)


class Base(DeclarativeBase):
    pass
