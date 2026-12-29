"""The Terminal's afterglow (src/motion-terminal.js) in the real page, headless, light and dark, 980 px at 2x: the block the
cursor leaves, the letter under it and the way it swept over glow exactly over the text, and so does a typed letter; a
quick writer's keys keep only one running animation for each kind of glow, not one for every key; and a key changes
nothing of the afterglow in its own task, only in the frame it causes. tests/motion.mjs drives the page; what a key costs
in time is measured by tests/cost.mjs."""
import tempfile
import unittest

from test_motion import Diary, needs_browser


@needs_browser
class Afterglow(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)
        diary = Diary(cls.tmp.name, "glow")
        cls.addClassCleanup(diary.stop)
        cls.got = dict(zip(("light", "dark"), diary.run([["glow", {"tone": "light"}], ["glow", {"tone": "dark"}]])))
        cls.cooled = diary.run([["cooled"]])[0]

    def test_the_way_glows_over_its_own_letters(self):
        for tone, r in self.got.items():
            with self.subTest(tone):
                letter, way = r["word"]
                self.assertEqual([letter["text"], way["text"]], ["T", "he "])
                self.assertEqual(letter["sparks"], [letter["letters"]])        # the letter the cursor left, exactly over it
                self.assertEqual(letter["blocks"], [letter["letters"]])        # and the block it left, where the cursor stood
                self.assertEqual(way["sparks"], [way["letters"]])              # the letters it swept over
                self.assertEqual(r["down"]["sparks"], [r["down"]["letters"]])  # j: the letter it left in the line above
                self.assertEqual(r["typed"]["text"], "x")
                self.assertEqual(r["typed"]["sparks"], [r["typed"]["letters"]])
                self.assertEqual(r["errors"], [])

    def test_quick_keys_keep_few_animations_running(self):
        # (one for each kind of glow: the blocks and the letters; before, every key started two of its own)
        for tone, r in self.got.items():
            with self.subTest(tone):
                self.assertGreaterEqual(r["running"], 1)
                self.assertLessEqual(r["running"], 2)
                self.assertEqual(r["after"], 0)                                # and none once everything has cooled

    def test_once_cooled_no_layer_is_kept(self):
        # (the scene kept the layers of every card that had glowed while its day stayed loaded, and looked through all of them
        # at every key; now only those of what glows now)
        r = self.cooled
        self.assertEqual(r["errors"], [])
        self.assertGreater(r["glowing"], 0)
        self.assertEqual(r["cooled"], 0)

    def test_a_key_changes_nothing_of_it_in_its_own_task(self):
        for tone, r in self.got.items():
            with self.subTest(tone):
                self.assertEqual(r["early"], 0)


if __name__ == "__main__":
    unittest.main()
