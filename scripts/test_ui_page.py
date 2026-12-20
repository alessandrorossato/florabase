"""Run with python3 -m unittest discover -s scripts -p test_ui_page.py."""

import re
import tempfile
import unittest
from pathlib import Path

from ui_page import ROOT, scaffold


def _extract_interface_props(ts_source: str, interface_name: str) -> set[str]:
    match = re.search(
        rf"export interface {interface_name}[^{{]*\{{(.*?)\n\}}",
        ts_source,
        re.DOTALL,
    )
    if not match:
        raise AssertionError(f"Could not find interface {interface_name}")
    return set(re.findall(r"^\s+([A-Za-z_][A-Za-z0-9_]*)\??:", match.group(1), re.M))


def _extract_jsx_props(tsx_source: str, component_name: str) -> set[str]:
    start = tsx_source.find(f"<{component_name}")
    if start == -1:
        raise AssertionError(f"Could not find <{component_name}> in generated source")
    idx = start + len(component_name) + 1
    depth = 0
    props: set[str] = set()
    buf: list[str] = []
    while idx < len(tsx_source):
        ch = tsx_source[idx]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
        elif depth == 0 and ch == ">":
            break
        elif depth == 0:
            buf.append(ch)
        idx += 1
    header = "".join(buf)
    props.update(re.findall(r"\b([A-Za-z_][A-Za-z0-9_]*)=", header))
    return props


class ScaffoldTests(unittest.TestCase):
    def test_all_compositions_and_no_implicit_route_or_api(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name, archetype, expected in [
                ("InventoryExample", "directory", "DirectoryPage"),
                ("ActivityExample", "activity", "PageFrame"),
                ("RecordExample", "record", "RecordFrame"),
            ]:
                paths = scaffold(root, name, archetype)
                self.assertEqual(len(paths), 3)
                source = paths[0].read_text()
                self.assertIn(expected, source)
                if archetype != "record":
                    self.assertIn("PageFrame", source)
                self.assertNotIn("PageHeader", source)
                self.assertNotIn("ActivityPage", source)
                self.assertNotIn("DetailHeader", source)
                self.assertNotIn("fetch(", source)
                self.assertFalse((root / "frontend/src/App.tsx").exists())
                before = paths[0].read_bytes()
                with self.assertRaises(FileExistsError):
                    scaffold(root, name, archetype)
                self.assertEqual(paths[0].read_bytes(), before)

    def test_generated_props_match_real_frame_interfaces(self) -> None:
        record_props = _extract_interface_props(
            (ROOT / "frontend/src/components/detail/RecordFrame.tsx").read_text(),
            "RecordFrameProps",
        ) | {"className"}
        page_props = _extract_interface_props(
            (ROOT / "frontend/src/components/PageFrame.tsx").read_text(),
            "PageFrameProps",
        )
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            rec_src = scaffold(root, "RecordPropsCheck", "record")[0].read_text()
            used_rec = _extract_jsx_props(rec_src, "RecordFrame")
            self.assertTrue(used_rec, "expected props on generated <RecordFrame>")
            self.assertEqual(used_rec - record_props, set())
            self.assertIn('role="tabpanel"', rec_src)
            self.assertIn('id="panel-overview"', rec_src)

            for name, archetype in [
                ("DirPropsCheck", "directory"),
                ("ActPropsCheck", "activity"),
            ]:
                src = scaffold(root, name, archetype)[0].read_text()
                used_page = _extract_jsx_props(src, "PageFrame")
                self.assertTrue(used_page, f"expected props on <PageFrame> for {archetype}")
                self.assertEqual(used_page - page_props, set())

    def test_symlinked_output_cannot_escape_source(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "frontend/src"
            source.mkdir(parents=True)
            outside = root / "outside"
            outside.mkdir()
            (source / "ui-pages").symlink_to(outside, target_is_directory=True)
            with self.assertRaises(ValueError):
                scaffold(root, "Escape", "directory")
            self.assertEqual(list(outside.iterdir()), [])

    def test_invalid_input_and_dry_run_do_not_write(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in [
                "../Outside",
                "/Absolute",
                "lowercase",
                "A/B",
                "A;touch",
                "A" * 65,
            ]:
                with self.assertRaises(ValueError):
                    scaffold(root, name, "directory")
            with self.assertRaises(ValueError):
                scaffold(root, "Calendar", "unimplemented")
            self.assertEqual(
                len(scaffold(root, "Inventory", "directory", dry_run=True)), 3
            )
            self.assertFalse((root / "frontend").exists())


if __name__ == "__main__":
    unittest.main()
