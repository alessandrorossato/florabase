"""Lossless location metadata stripping for field-capture uploads (FIELD-CAPTURE-001, ADR 0018).

- JPEG: rewrites pre-SOS marker segments without re-encoding DCT pixels. Drops APP1 XMP,
  APP2 MPF, APP13 IPTC, strips APP1 Exif down to a minimal IFD0 carrying only Orientation
  (in-place where the original Exif segment sat), and stops at the first real EOI (FF D9) so
  appended MPF/HDR gain maps, vendor trailers, and Motion Photo clips are removed.
- WebP: rewrites RIFF chunks without re-encoding VP8/VP8L bitstreams. Drops EXIF and XMP
  chunks and clears the corresponding VP8X header flag bits.
- PNG: inspects chunks and returns bytes unchanged unless eXIf or text chunks (tEXt/zTXt/iTXt)
  are present, in which case Pillow re-encodes cleanly without metadata chunks.
"""

from __future__ import annotations

import struct
from io import BytesIO

from PIL import Image

_EXIF_HEADER = b"Exif\x00\x00"
_MPF_HEADER = b"MPF\x00"
_XMP_PREFIXES = (
    b"http://ns.adobe.com/xap/1.0/\x00",
    b"http://ns.adobe.com/xmp/extension/\x00",
)
_ORIENTATION_TAG = 0x0112
_PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
_PNG_METADATA_CHUNKS = {b"eXIf", b"tEXt", b"zTXt", b"iTXt"}


def _extract_exif_orientation(exif_payload: bytes) -> int | None:
    """Read TIFF IFD0 Orientation (0x0112) from an APP1 Exif segment payload (after Exif\\0\\0)."""
    if len(exif_payload) < 8:
        return None
    byte_order = exif_payload[:2]
    if byte_order == b"II":
        endian = "<"
    elif byte_order == b"MM":
        endian = ">"
    else:
        return None
    magic, ifd0_offset = struct.unpack_from(f"{endian}HI", exif_payload, 2)
    if magic != 42 or ifd0_offset < 8 or ifd0_offset + 2 > len(exif_payload):
        return None
    entry_count = struct.unpack_from(f"{endian}H", exif_payload, ifd0_offset)[0]
    offset = ifd0_offset + 2
    for _ in range(entry_count):
        if offset + 12 > len(exif_payload):
            break
        tag, field_type, count = struct.unpack_from(f"{endian}HHI", exif_payload, offset)
        if tag == _ORIENTATION_TAG and field_type == 3 and count >= 1:
            orientation = struct.unpack_from(f"{endian}H", exif_payload, offset + 8)[0]
            if 1 <= orientation <= 8:
                return int(orientation)
            return None
        offset += 12
    return None


def _build_orientation_exif_segment(orientation: int) -> bytes:
    """Build a minimal APP1 Exif segment containing only IFD0 Orientation."""
    # Big-endian TIFF header (8 bytes): 'MM', 42, IFD0 offset 8.
    # IFD0 (2 + 12 + 4 = 18 bytes): 1 entry (Orientation, SHORT=3, count=1, value), next IFD=0.
    tiff = struct.pack(">2sHI", b"MM", 42, 8)
    tiff += struct.pack(">H", 1)
    tiff += struct.pack(">HHIHH", _ORIENTATION_TAG, 3, 1, orientation, 0)
    tiff += struct.pack(">I", 0)
    payload = _EXIF_HEADER + tiff
    return b"\xff\xe1" + struct.pack(">H", len(payload) + 2) + payload


def _copy_jpeg_scan_until_eoi(data: bytes, pos: int, out: bytearray) -> None:
    """Copy entropy-coded scan data (and any progressive scans) up to the first real EOI (FF D9)."""
    length = len(data)
    while pos < length:
        next_ff = data.find(b"\xff", pos)
        if next_ff == -1:
            out.extend(data[pos:])
            return
        out.extend(data[pos:next_ff])
        pos = next_ff
        while pos < length and data[pos] == 0xFF:
            pos += 1
        if pos >= length:
            out.append(0xFF)
            return
        marker = data[pos]
        pos += 1
        if marker == 0x00 or 0xD0 <= marker <= 0xD7 or marker == 0x01:
            out.extend(bytes((0xFF, marker)))
            continue
        if marker == 0xD9:
            out.extend(b"\xff\xd9")
            return
        if pos + 2 <= length:
            seg_len = struct.unpack_from(">H", data, pos)[0]
            if seg_len >= 2 and pos + seg_len <= length:
                out.extend(bytes((0xFF, marker)))
                out.extend(data[pos : pos + seg_len])
                pos += seg_len
                continue
        out.extend(bytes((0xFF, marker)))
        out.extend(data[pos:])
        return


def _strip_jpeg(data: bytes) -> bytes:
    if len(data) < 4 or data[:2] != b"\xff\xd8":
        return data
    out = bytearray(b"\xff\xd8")
    pos = 2
    length = len(data)
    orientation_emitted = False

    while pos < length:
        if data[pos] != 0xFF:
            # Unexpected non-marker bytes before SOS: preserve remainder untouched.
            out.extend(data[pos:])
            return bytes(out)
        while pos < length and data[pos] == 0xFF:
            pos += 1
        if pos >= length:
            break
        marker = data[pos]
        pos += 1

        # Start of Scan (DA): copy SOS header and entropy data up to the first real EOI (FF D9).
        if marker == 0xDA:
            out.extend(b"\xff\xda")
            if pos + 2 <= length:
                sos_len = struct.unpack_from(">H", data, pos)[0]
                if sos_len >= 2 and pos + sos_len <= length:
                    out.extend(data[pos : pos + sos_len])
                    _copy_jpeg_scan_until_eoi(data, pos + sos_len, out)
                    return bytes(out)
            out.extend(data[pos:])
            return bytes(out)
        if marker == 0xD9:
            out.extend(b"\xff\xd9")
            return bytes(out)

        # Standalone markers without length (RST0..RST7, TEM).
        if 0xD0 <= marker <= 0xD7 or marker == 0x01:
            out.extend(bytes((0xFF, marker)))
            continue

        if pos + 2 > length:
            out.extend(bytes((0xFF, marker)))
            out.extend(data[pos:])
            return bytes(out)
        seg_len = struct.unpack_from(">H", data, pos)[0]
        if seg_len < 2 or pos + seg_len > length:
            out.extend(bytes((0xFF, marker)))
            out.extend(data[pos:])
            return bytes(out)
        seg_payload = data[pos + 2 : pos + seg_len]
        seg_end = pos + seg_len

        if marker == 0xE1:
            if seg_payload.startswith(_EXIF_HEADER):
                if not orientation_emitted:
                    orientation = _extract_exif_orientation(seg_payload[len(_EXIF_HEADER) :])
                    if orientation is not None:
                        out.extend(_build_orientation_exif_segment(orientation))
                        orientation_emitted = True
                pos = seg_end
                continue
            if any(seg_payload.startswith(prefix) for prefix in _XMP_PREFIXES):
                pos = seg_end
                continue
        elif marker == 0xE2 and seg_payload.startswith(_MPF_HEADER):
            # APP2 MPF (Multi-Picture Format) can reference/embed secondary images with EXIF GPS.
            pos = seg_end
            continue
        elif marker == 0xED:
            # APP13 (IPTC/Photoshop) may carry location metadata.
            pos = seg_end
            continue

        out.extend(bytes((0xFF, marker)))
        out.extend(data[pos:seg_end])
        pos = seg_end

    return bytes(out)


def _strip_webp(data: bytes) -> bytes:
    if len(data) < 12 or data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        return data
    chunks: list[tuple[bytes, bytes]] = []
    pos = 12
    length = len(data)
    dropped = False

    while pos + 8 <= length:
        fourcc = data[pos : pos + 4]
        chunk_size = struct.unpack_from("<I", data, pos + 4)[0]
        payload_start = pos + 8
        payload_end = payload_start + chunk_size
        if payload_end > length:
            return data
        payload = data[payload_start:payload_end]
        pos = payload_end + (chunk_size & 1)
        if fourcc in (b"EXIF", b"XMP "):
            dropped = True
            continue
        chunks.append((fourcc, payload))

    if not dropped:
        return data

    body = bytearray(b"WEBP")
    for fourcc, payload in chunks:
        if fourcc == b"VP8X" and len(payload) >= 1:
            # Clear EXIF (bit 3 = 0x08) and XMP (bit 2 = 0x04) flags in VP8X.
            mutable = bytearray(payload)
            mutable[0] &= ~(0x08 | 0x04)
            payload = bytes(mutable)
        body.extend(fourcc)
        body.extend(struct.pack("<I", len(payload)))
        body.extend(payload)
        if len(payload) & 1:
            body.append(0)

    return b"RIFF" + struct.pack("<I", len(body)) + bytes(body)


def _png_has_metadata_chunks(data: bytes) -> bool:
    if len(data) < 8 or not data.startswith(_PNG_SIGNATURE):
        return False
    pos = 8
    length = len(data)
    while pos + 12 <= length:
        chunk_len = struct.unpack_from(">I", data, pos)[0]
        chunk_type = data[pos + 4 : pos + 8]
        if chunk_type in _PNG_METADATA_CHUNKS:
            return True
        pos += 12 + chunk_len
        if chunk_type == b"IEND":
            break
    return False


def _strip_png(data: bytes) -> bytes:
    if not _png_has_metadata_chunks(data):
        return data
    with Image.open(BytesIO(data)) as image:
        image.load()
        output = BytesIO()
        image.save(output, format="PNG")
        return output.getvalue()


def strip_location_metadata(data: bytes, media_type: str) -> bytes:
    """Strip EXIF/XMP/IPTC location metadata while preserving pixels losslessly for JPEG/WebP."""
    if media_type == "image/jpeg":
        return _strip_jpeg(data)
    if media_type == "image/webp":
        return _strip_webp(data)
    if media_type == "image/png":
        return _strip_png(data)
    return data
