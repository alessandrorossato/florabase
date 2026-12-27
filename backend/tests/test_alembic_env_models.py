import ast
import importlib
import inspect
from pathlib import Path

from florabase.db.base import UNMODELLED_TABLES, Base, include_alembic_object

BACKEND_ROOT = Path(__file__).resolve().parents[1]
SRC_PACKAGE_ROOT = BACKEND_ROOT / "src" / "florabase"
ALEMBIC_ENV_PATH = BACKEND_ROOT / "alembic" / "env.py"


def _alembic_env_imports() -> tuple[set[str], dict[str, set[str]]]:
    tree = ast.parse(ALEMBIC_ENV_PATH.read_text(encoding="utf-8"), filename=str(ALEMBIC_ENV_PATH))
    modules: set[str] = set()
    symbols_by_module: dict[str, set[str]] = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                modules.add(alias.name)
        elif isinstance(node, ast.ImportFrom) and node.module is not None:
            modules.add(node.module)
            symbols_by_module.setdefault(node.module, set()).update(
                alias.name for alias in node.names
            )
    return modules, symbols_by_module


def _mapped_table_models_by_module() -> dict[str, set[str]]:
    models_by_module: dict[str, set[str]] = {}
    for path in sorted(SRC_PACKAGE_ROOT.rglob("*.py")):
        rel = path.relative_to(BACKEND_ROOT / "src").with_suffix("")
        parts = list(rel.parts)
        if parts[-1] == "__init__":
            parts = parts[:-1]
        module_name = ".".join(parts)
        module = importlib.import_module(module_name)
        defined_models = {
            name
            for name, obj in inspect.getmembers(module, inspect.isclass)
            if obj.__module__ == module_name
            and issubclass(obj, Base)
            and obj is not Base
            and "__tablename__" in obj.__dict__
        }
        if defined_models:
            models_by_module[module_name] = defined_models
    return models_by_module


def test_alembic_env_explicitly_imports_every_model_module_and_table_class() -> None:
    imported_modules, imported_symbols = _alembic_env_imports()
    mapped_models = _mapped_table_models_by_module()
    assert mapped_models, "Expected at least one mapped SQLAlchemy model under florabase."

    missing_modules = sorted(set(mapped_models) - imported_modules)
    assert not missing_modules, (
        "Every module defining a mapped table must be imported explicitly in "
        f"backend/alembic/env.py; missing modules: {missing_modules}"
    )

    missing_classes: dict[str, list[str]] = {}
    for module_name, class_names in sorted(mapped_models.items()):
        imported = imported_symbols.get(module_name, set())
        missing = sorted(class_names - imported)
        if missing:
            missing_classes[module_name] = missing

    assert not missing_classes, (
        "Every mapped model class must be imported explicitly by name in "
        f"backend/alembic/env.py; missing classes: {missing_classes}"
    )


def test_unmodelled_table_filter_excludes_only_exact_app_metadata_table() -> None:
    assert set(UNMODELLED_TABLES) == {"app_metadata"}
    assert include_alembic_object(None, "app_metadata", "table", True, None) is False
    assert include_alembic_object(None, "app_metadata_extra", "table", True, None) is True
    assert include_alembic_object(None, "app_metadata", "index", True, None) is True
    assert include_alembic_object(None, "users", "table", True, None) is True
