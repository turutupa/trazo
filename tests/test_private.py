"""One rule for a private day: what the page marks as private (the badge, the slash menu, src/private.js) is what the server
keeps from the AI, however the line is written."""
import importlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from test_writing import ESBUILD, ROOT, browser, press, serve

sys.path.insert(0, str(ROOT))
BADGE = "the AI never reads this day"
YES = ["> [!private]", ">[!private]", ">  [!private]", ">\t[!private]", "> [!PRIVATE]", "> [!Private] with words", "  > [!private]", "\t>[!private]",
       ">\u00a0[!private]", "\ufeff> [!private]", ">\u2003[!private]", "> [!private]words", "a\n> [!private]\nb", "8:30\na\n\n21:10\n> [!private]\nb", "> a quote\n> [!private]"]
NO = ["[!private]", "> a [!private]", "a > [!private]", "> > [!private]", "> [private]", "> [! private]", "> [!private", "\\> [!private]", "> [!pr\u0131vate]", "> [!q] [!private]",
      ">\x1c[!private]", "a\x0b> [!private]", "a\u2028> [!private]"]
ENDS = ["a\r\n> [!private]\r\nb", "a\r> [!private]"]


@unittest.skipUnless(shutil.which("node"), "needs node")
class Rule(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        env = mock.patch.dict(os.environ, {"DIARY_DIR": f"{tmp.name}/diary", "TRAZO_HOME": f"{tmp.name}/home", "LLM_URL": "http://127.0.0.1:9/v1/chat/completions"})
        env.start()
        cls.addClassCleanup(env.stop)
        import server
        cls.server = importlib.reload(server)

    def test_the_page_and_the_server_agree(self):
        texts = [*YES, *NO, *ENDS]
        code = (ROOT / "src/private.js").read_text(encoding="utf-8") + f"\nconsole.log(JSON.stringify({json.dumps(texts)}.map(isPrivate)));"
        page = json.loads(subprocess.run(["node", "--input-type=module", "-"], input=code, capture_output=True, text=True, encoding="utf-8", check=True, timeout=60).stdout)
        for text, there in zip(texts, page):
            with self.subTest(text=text):
                self.assertEqual((there, self.server.is_private(text)), (text not in NO,) * 2)

    def test_a_day_that_is_private_where_it_is_saved_is_not_asked_about(self):
        text = "I walked along the river and thought about tomorrow, the harbour, the ferry, bread, salt, apples and the long winter evenings"
        day = self.server.day_path("2026-12-18")
        day.parent.mkdir(parents=True, exist_ok=True)
        with mock.patch.object(self.server, "ENGINE", None), mock.patch.object(self.server, "pick_style", return_value=("open", "Ask.")), mock.patch.object(self.server, "call_llm", return_value='{"question": "What did you think about?"}') as model:
            day.write_text(text, encoding="utf-8")
            self.server.ask("2026-12-18", text, text, [], manual=True)
            self.assertEqual(model.call_count, 1)
            day.write_text(f"{text}\n> [!private]", encoding="utf-8")
            self.assertEqual(self.server.ask("2026-12-18", text, text, [], manual=True), {"kind": "none"})
            self.assertEqual(model.call_count, 1)

    @unittest.skipUnless(ESBUILD.exists() and browser(), "needs npm's packages and a browser")
    def test_the_badge_is_on_those_days_and_no_other(self):
        texts = [t for t in (*YES, *NO) if t.isprintable() or "\n" in t or "\t" in t]
        for mode in ("plain", "plain near"):
            got = press(serve(type(self)), {mode: [[f"{t}\nend|", "", "seen"] for t in texts]})[mode]
            for text, (_, _, seen) in zip(texts, got):
                with self.subTest(mode=mode, text=text):
                    self.assertEqual(any(BADGE in line for line in seen), self.server.is_private(text))


if __name__ == "__main__":
    unittest.main()
