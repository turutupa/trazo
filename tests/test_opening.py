"""The opening page: the app's own and the diary's must look the same, and the diary must not wait for the AI."""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def block(path):
    m = re.search(r"<!-- opening:.*?<!-- /opening -->", (ROOT / path).read_text(encoding="utf-8"), re.S)
    return m and m.group(0)


class Opening(unittest.TestCase):
    def test_both_pages_carry_the_same_block(self):
        shell = block("desktop/ui/index.html")
        self.assertTrue(shell)
        self.assertEqual(shell, block("static/index.html"))

    def test_the_app_writes_errors_into_the_block(self):
        self.assertIn("getElementById('opening-msg')", (ROOT / "desktop/src/main.rs").read_text(encoding="utf-8"))

    def test_the_days_do_not_wait_for_the_ai_settings(self):
        src = (ROOT / "src/app.js").read_text(encoding="utf-8")
        start = src[src.index("async function start()"):src.index("async function opened()")]
        self.assertNotRegex(start, r"await[^;]*loadSettings")

    def test_the_end_of_today_stays_in_view_while_photos_load(self):
        src = (ROOT / "src/app.js").read_text(encoding="utf-8")
        start = src[src.index("async function start()"):src.index("async function opened()")]
        self.assertRegex(start, r'focusCard\(today, "end", true\)[\s\S]*keepPlace\(\(\) => landing\([\w.]+, "end"\)')
        keep = src[src.index("function keepPlace("):src.index("function spotInView()")]
        self.assertIn("ResizeObserver", keep)
        self.assertIn("watchTakeoverFn", keep)        # and never pulls a page the writer has moved


if __name__ == "__main__":
    unittest.main()
