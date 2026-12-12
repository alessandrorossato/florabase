import argparse
import json
from pathlib import Path

from florabase.api.stability import public_slice
from florabase.main import app

PUBLIC_SNAPSHOT = Path(__file__).resolve().parents[1] / "tests/fixtures/openapi-public-v1.json"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    parser.add_argument(
        "--public-snapshot",
        action="store_true",
        help="deliberately record the stable API slice; tests refuse breaking changes to it",
    )
    args = parser.parse_args()

    if args.public_snapshot:
        PUBLIC_SNAPSHOT.write_text(
            json.dumps(public_slice(app.openapi()), indent=2, sort_keys=True) + "\n",
            encoding="utf-8",
        )
        return

    destination = Path(__file__).resolve().parents[1] / "openapi.json"
    generated = json.dumps(app.openapi(), indent=2, sort_keys=True) + "\n"

    if args.check:
        if destination.read_text(encoding="utf-8") != generated:
            raise SystemExit("backend/openapi.json is stale; run make api-generate")
        return

    destination.write_text(generated, encoding="utf-8")


if __name__ == "__main__":
    main()
