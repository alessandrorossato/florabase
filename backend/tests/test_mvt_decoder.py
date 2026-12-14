import gzip
from pathlib import Path

import pytest
from support.mvt_builder import field, tile, varint

from florabase.external_botany import mvt
from florabase.external_botany.mvt import MvtCell, MvtDecodeError, decode_occurrence_mvt

FIXTURE = Path(__file__).parent / "fixtures" / "gbif" / "welwitschia_mirabilis_1_1_1.mvt"


def test_decodes_live_gbif_square_fixture() -> None:
    layer = decode_occurrence_mvt(FIXTURE.read_bytes())

    assert layer is not None
    assert layer.name == "occurrence"
    assert layer.extent == 4096
    assert len(layer.cells) == 21
    assert sum(cell.count for cell in layer.cells) == 978
    # squareSize=16 means 16 extent units per square: 256 squares per tile side (R=512 at z=1).
    assert all(cell.max_x - cell.min_x == 16 for cell in layer.cells)
    assert all(cell.max_y - cell.min_y == 16 for cell in layer.cells)
    assert MvtCell(min_x=272, min_y=336, max_x=288, max_y=352, count=20) in layer.cells


def test_decodes_gzip_and_ignores_other_layers() -> None:
    payload = tile([(0, 0, 3)], layer_name="other") + tile([(32, 48, 7)])
    layer = decode_occurrence_mvt(gzip.compress(payload))

    assert layer is not None
    assert layer.cells == (MvtCell(min_x=32, min_y=48, max_x=48, max_y=64, count=7),)
    assert decode_occurrence_mvt(tile([(0, 0, 3)], layer_name="other")) is None
    assert decode_occurrence_mvt(b"") is None


def test_skips_features_without_positive_count() -> None:
    layer = decode_occurrence_mvt(tile([(0, 0, 0)]))
    assert layer is not None
    assert layer.cells == ()


@pytest.mark.parametrize(
    "payload",
    [
        b"\x1a\x05abc",  # truncated layer
        b"\x1f\x8bnot-gzip",
        field(3, 2, field(5, 0, 0)),  # zero extent
        b"\x1a" + b"\xff" * 11,  # overlong varint
        field(3, 2, field(1, 3, b"")),  # unsupported wire type
        field(3, 2, field(2, 2, field(2, 2, varint(5) + varint(0)))),  # tag index out of range
    ],
)
def test_rejects_malformed_payloads(payload: bytes) -> None:
    with pytest.raises(MvtDecodeError):
        decode_occurrence_mvt(payload)


def test_rejects_non_integer_count_property() -> None:
    layer = field(15, 0, 2) + field(1, 2, b"occurrence")
    layer += field(2, 2, field(2, 2, varint(0) + varint(0)) + field(3, 0, 3))
    layer += field(3, 2, b"total") + field(4, 2, field(1, 2, b"many")) + field(5, 0, 4096)
    with pytest.raises(MvtDecodeError):
        decode_occurrence_mvt(field(3, 2, layer))


def test_enforces_layer_and_decompression_caps(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(MvtDecodeError):
        decode_occurrence_mvt(tile([]) * (mvt.MAX_LAYERS + 1))

    monkeypatch.setattr(mvt, "MAX_UNCOMPRESSED_BYTES", 1024)
    with pytest.raises(MvtDecodeError):
        decode_occurrence_mvt(gzip.compress(b"\x00" * 2048))
    with pytest.raises(MvtDecodeError):
        decode_occurrence_mvt(b"\x00" * 2048)

    monkeypatch.setattr(mvt, "MAX_FEATURES_PER_LAYER", 2)
    with pytest.raises(MvtDecodeError):
        decode_occurrence_mvt(tile([(0, 0, 1), (16, 0, 1), (32, 0, 1)]))
