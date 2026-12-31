"""Question-style logic of the quiet AI, without a model: python3 -m unittest discover tests"""
import importlib
import json
import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

TODAY = "2026-12-21"
ENTRY = ("Presented the design to the team this morning and froze when the timeline question came up. "
         "I keep replaying the silence in the meeting room.")


def write(diary: Path, d: str, text: str):
    p = diary / d[:4] / f"{d}.md"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8")


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.diary = Path(self.tmp.name)
        os.environ["DIARY_DIR"] = str(self.diary)
        os.environ["TRAZO_HOME"] = str(self.diary / "home")       # (earlier versions are kept there)
        os.environ["LLM_URL"] = "http://127.0.0.1:9/v1/chat/completions"  # never called: call_llm is mocked
        import server
        self.s = importlib.reload(server)
        self.s._nudged.clear()

    def tearDown(self):
        self.tmp.cleanup()

    def style(self, asked=(), text=ENTRY, rel=(), **kw):
        body = self.s.strip_marks(text)
        with mock.patch.object(self.s.random, "random", return_value=0.99):  # no nudge
            return self.s.pick_style(TODAY, text, body, body, list(asked), list(rel), **kw)


class Styles(Base):
    def test_starts_with_meaning_or_a_step_back(self):
        self.assertEqual(self.style()[0], "meaning")
        self.assertEqual(self.style(last="meaning")[0], "distance")
        self.assertEqual(self.style(last="distance")[0], "meaning")

    def test_styles_of_one_day_differ_and_the_feeling_comes_late(self):
        used, last = [], ""
        for _ in range(4):
            last = self.style(["q"] * len(used), manual=True, last=last, used=used)[0]
            used.append(last)
        self.assertEqual(used, ["meaning", "distance", "feeling", "outward"])
        self.assertNotEqual(self.style(["q"] * 4, manual=True, last="outward", used=used)[0], "outward")

    def test_past_style_when_a_similar_day_exists(self):
        self.assertEqual(self.style(last="meaning", rel=[("2026-11-03", "x", 3.0)])[0], "past")

    def test_named_feeling_is_never_asked_for(self):
        text = ENTRY + "\n\n> [!feel] tense, tired"
        self.assertNotEqual(self.style(["q"] * 2, text=text, manual=True, last="distance", used=["meaning", "distance"])[0], "feeling")

    def test_one_a_day_on_its_own_and_one_follow_up(self):
        self.assertIsNotNone(self.style(shown=0))
        self.assertIsNone(self.style(shown=1))
        self.assertEqual(self.style(["q"], shown=1, follow=True)[0], "followup")
        self.assertIsNone(self.style(["q"], shown=2, follow=True))

    def test_a_question_asked_for_is_never_held_back(self):
        self.assertIsNotNone(self.style(["q"] * 9, shown=2, manual=True))


class Circling(Base):
    def setUp(self):
        super().setUp()
        # A realistic diary has many unrelated days; keyword search needs them to tell topics apart.
        other = ["Cooked soup with leeks and potatoes, the kitchen windows fogged up completely.",
                 "Long walk by the river, saw herons and a man fishing under the bridge.",
                 "Read half of the novel on the sofa while the rain kept going all afternoon.",
                 "Fixed the bike chain finally, hands black with grease, rode to the bakery.",
                 "Quiet Sunday, washed sheets, called nobody, watched an old film about sailors."]
        for i, t in enumerate(other * 2):
            write(self.diary, f"2026-09-{i + 1:02d}", t)

    def test_same_topic_on_three_recent_days_is_a_loop(self):
        for d in ("2026-12-10", "2026-12-14", "2026-12-18"):
            write(self.diary, d, "Froze again when the timeline question came up in the design meeting room.")
        self.assertEqual(self.style()[0], "loop")

    def test_two_days_is_not_a_loop(self):
        for d in ("2026-12-14", "2026-12-18"):
            write(self.diary, d, "Froze again when the timeline question came up in the design meeting room.")
        self.assertNotEqual(self.style()[0], "loop")

    def test_old_days_do_not_count(self):
        for d in ("2026-10-01", "2026-10-05", "2026-10-09"):
            write(self.diary, d, "Froze again when the timeline question came up in the design meeting room.")
        self.assertNotEqual(self.style()[0], "loop")

    def test_private_days_do_not_count(self):
        for d in ("2026-12-10", "2026-12-14", "2026-12-18"):
            write(self.diary, d, "> [!private]\nFroze again when the timeline question came up in the design meeting room.")
        self.assertNotEqual(self.style()[0], "loop")


class Nudges(Base):
    def nudge(self, asked=("q",), text=ENTRY):
        body = self.s.strip_marks(text)
        with mock.patch.object(self.s.random, "random", return_value=0.0):
            return self.s.pick_style(TODAY, text, body, body, list(asked), [])

    def test_nudge_names_an_absent_topic(self):
        name, instruction = self.nudge()
        self.assertEqual(name, "nudge")
        self.assertTrue(any(t in instruction for t in self.s.TOPICS))

    def test_never_as_first_question(self):
        self.assertNotEqual(self.nudge(asked=())[0], "nudge")

    def test_once_per_day(self):
        self.assertEqual(self.nudge()[0], "nudge")
        self.assertNotEqual(self.nudge()[0], "nudge")

    def test_topic_mentioned_this_week_is_not_nudged(self):
        (self.diary / "topics.txt").write_text("your sister: sister\n", encoding="utf-8")
        write(self.diary, "2026-12-19", "Called my sister about the holidays and the plans for the trip.")
        self.assertNotEqual(self.nudge()[0], "nudge")

    def test_private_days_do_not_hide_a_topic(self):
        (self.diary / "topics.txt").write_text("your sister: sister\n", encoding="utf-8")
        write(self.diary, "2026-12-19", "> [!private]\nCalled my sister about the holidays and the trip.")
        self.assertEqual(self.nudge()[0], "nudge")

    def test_custom_topics_file(self):
        (self.diary / "topics.txt").write_text("# comment\nyour climbing: climb, climbing\n", encoding="utf-8")
        name, instruction = self.nudge()
        self.assertEqual(name, "nudge")
        self.assertIn("your climbing", instruction)


class Ask(Base):
    def reply(self, **kw):
        return mock.patch.object(self.s, "call_llm", return_value=json.dumps(kw))

    def test_quote_only_in_past_style(self):
        write(self.diary, "2026-11-03", "By the time I got home it had faded, saying it out loud helped.")
        rel = [("2026-11-03", "By the time I got home it had faded", 3.0)]
        with self.reply(question="What helped last time?", quote_date="2026-11-03",
                        quote="saying it out loud helped"), \
             mock.patch.object(self.s, "related", return_value=rel), \
             mock.patch.object(self.s.random, "random", return_value=0.99):
            first = self.s.ask(TODAY, ENTRY, ENTRY, [])                  # meaning style: quote dropped
            third = self.s.ask(TODAY, ENTRY, ENTRY, [], last="meaning")  # past style: quote kept
        self.assertEqual(first["style"], "meaning")
        self.assertNotIn("quote", first)
        self.assertEqual(third["style"], "past")
        self.assertEqual(third["quote"], "saying it out loud helped")

    def test_style_instruction_reaches_the_model(self):
        with self.reply(question="x") as m, mock.patch.object(self.s.random, "random", return_value=0.99):
            self.s.ask(TODAY, ENTRY, ENTRY, [])
        user = m.call_args[0][0][1]["content"]
        self.assertIn(self.s.STYLES["meaning"], user)

    def test_cap_means_no_model_call(self):
        with self.reply(question="x") as m:
            r = self.s.ask(TODAY, ENTRY, ENTRY, ["q"], shown=self.s.OWN_PER_DAY)
        self.assertEqual(r["kind"], "none")
        m.assert_not_called()

    def test_follow_up_carries_the_answer_to_the_model(self):
        with self.reply(question="x\n y") as m:
            r = self.s.ask(TODAY, ENTRY, ENTRY, ["What now?"], shown=1, follow={"question": "What now?", "answer": "I need a slower week."})
        user = m.call_args[0][0][1]["content"]
        self.assertIn("I need a slower week.", user)
        self.assertIn(self.s.STYLES["followup"], user)
        self.assertEqual((r["style"], r["question"]), ("followup", "x y"))

    def test_crisis_wins_whatever_the_count(self):
        text = ENTRY + " Some days I want to die."
        with self.reply(question="x") as m:
            for kw in ({}, {"shown": 2}, {"manual": True}):
                self.assertEqual(self.s.ask(TODAY, text, ENTRY, [], **kw)["kind"], "care")
        m.assert_not_called()
        self.assertEqual(self.s.care(text)["n"], 1)
        self.assertEqual(self.s.care(ENTRY)["kind"], "none")
        self.assertEqual(self.s.care("> [!private]\n" + text)["kind"], "none")


class Entries(Base):
    """A line "@ 21:40" starts another entry in the same day's file; the search never sees it as words."""
    DAY = ("Morning swim before work, the pool was nearly empty and the water colder than usual.\n\n"
           "@ 21:40\nEvening again: dinner with Marta, we talked about the move for a long time.\n\n"
           "@ 23:05\n")

    def test_marker_lines_are_stripped(self):
        body = self.s.strip_marks(self.DAY)
        self.assertNotIn("@", body)
        self.assertNotIn("21:40", body)
        self.assertIn("dinner with Marta", body)

    def test_paragraphs_have_no_marker(self):
        ps = self.s.paragraphs(self.DAY)
        self.assertEqual(len(ps), 2)
        self.assertTrue(ps[1].startswith("Evening again"))

    def test_related_ignores_the_marker(self):
        write(self.diary, "2026-12-01", self.DAY)
        for i, t in enumerate(["Cooked soup with leeks and potatoes, the kitchen windows fogged up completely.",
                               "Long walk by the river, saw herons and a man fishing under the bridge.",
                               "Read half of the novel on the sofa while the rain kept going all afternoon."] * 2):
            write(self.diary, f"2026-09-{i + 1:02d}", t)
        found = self.s.related(TODAY, "dinner with Marta about the move")
        self.assertTrue(found)
        self.assertTrue(all("@" not in p and "21:40" not in p for _, p, _ in found))

    def test_only_a_whole_line_is_a_marker(self):
        text = "Meet @ 21:40 at the station, then the late train home to the flat by the river."
        self.assertIn("@ 21:40", self.s.strip_marks(text))
        for line in ("@ 21:40", "@21:40", "  @ 9:05  "):
            self.assertTrue(self.s.is_entry_line(line), line)
        for line in ("@ later", "@ 21:40 dinner", "~ 21:40", "## 21:40"):
            self.assertFalse(self.s.is_entry_line(line), line)

    def test_days_without_markers_are_unchanged(self):
        old = "## Monday\n\n> [!feel] tired\n\n~ at home\n\nA plain day, nothing much happened at all today really.\n\n---\n"
        self.assertEqual(self.s.strip_marks(old), "Monday\n\ntired\n\n\nA plain day, nothing much happened at all today really.\n\n---")

    def test_marker_is_not_sent_as_focus(self):
        with mock.patch.object(self.s, "call_llm", return_value=json.dumps({"question": "x"})) as m, \
             mock.patch.object(self.s.random, "random", return_value=0.99):
            self.s.ask(TODAY, ENTRY + "\n\n@ 21:40\n" + ENTRY, "@ 21:40\n" + ENTRY, [])
        self.assertNotIn("21:40", m.call_args[0][0][1]["content"])


class Prefs(Base):
    def setUp(self):
        super().setUp()
        self.s.PREFS_FILE = self.diary / "home" / "prefs.json"

    def test_round_trip_keeps_only_known_keys(self):
        self.s.save_prefs({"diary.theme": "dark", "diary.text": '{"weight":437}', "evil": "x", "diary.whisperHints": 3})
        self.assertEqual(self.s.load_prefs(), {"diary.theme": "dark", "diary.text": '{"weight":437}'})

    def test_patch_merges_and_rejects_long_values(self):
        self.s.save_prefs({"diary.theme": "dark"})
        self.s.save_prefs({"diary.text": "x" * 3000, "diary.whisperHints": "4"})
        self.assertEqual(self.s.load_prefs(), {"diary.theme": "dark", "diary.whisperHints": "4"})

    def test_keys_choice_is_kept(self):
        self.s.save_prefs({"diary.keys": "vim"})
        self.assertEqual(self.s.load_prefs(), {"diary.keys": "vim"})

    def test_marks_choice_is_kept(self):
        self.s.save_prefs({"diary.marks": "near"})
        self.assertEqual(self.s.load_prefs(), {"diary.marks": "near"})

    def test_adaptive_font_choice_is_kept(self):
        self.s.save_prefs({"diary.adaptive": '{"on":true,"mono":"plex-mono"}'})
        self.assertEqual(self.s.load_prefs(), {"diary.adaptive": '{"on":true,"mono":"plex-mono"}'})

    def test_broken_file_reads_as_empty(self):
        self.s.PREFS_FILE.parent.mkdir(parents=True)
        self.s.PREFS_FILE.write_text("{not json", encoding="utf-8")
        self.assertEqual(self.s.load_prefs(), {})

    def test_not_an_object_is_refused(self):
        with self.assertRaises(TypeError):
            self.s.save_prefs(["diary.theme"])

    def test_saves_at_once_all_land(self):
        # Settings saves on every slider step, from several server threads at a time.
        import threading
        errors = []

        def save(i):
            try:
                for _ in range(20):
                    self.s.save_prefs({"diary.text": str(i)} if i % 2 else {"diary.theme": str(i)})
            except Exception as e:   # any failed save is the bug
                errors.append(e)

        threads = [threading.Thread(target=save, args=(i,)) for i in range(8)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(errors, [])
        self.assertEqual(set(self.s.load_prefs()), {"diary.text", "diary.theme"})


class Home(unittest.TestCase):
    """The data folder moves once from its old name (~/.quiet-diary) to ~/.trazo, models and all."""
    def setUp(self):
        import ai_engine
        self.ai = ai_engine
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name)
        self.env = mock.patch.dict(os.environ, {}, clear=False)
        self.env.start()
        os.environ.pop("TRAZO_HOME", None); os.environ.pop("QD_HOME", None)

    def tearDown(self):
        self.env.stop(); self.tmp.cleanup()

    def test_old_folder_moves(self):
        (self.home / ".quiet-diary" / "models").mkdir(parents=True)
        (self.home / ".quiet-diary" / "prefs.json").write_text("{}", encoding="utf-8")
        with mock.patch.object(Path, "home", return_value=self.home):
            got = self.ai._home()
        self.assertEqual(got, self.home / ".trazo")
        self.assertTrue((got / "models").is_dir() and (got / "prefs.json").is_file())
        self.assertFalse((self.home / ".quiet-diary").exists())

    def test_existing_new_folder_wins(self):
        (self.home / ".quiet-diary").mkdir(); (self.home / ".trazo").mkdir()
        with mock.patch.object(Path, "home", return_value=self.home):
            self.assertEqual(self.ai._home(), self.home / ".trazo")
        self.assertTrue((self.home / ".quiet-diary").exists())   # left alone, never merged over

    def test_env_overrides(self):
        os.environ["TRAZO_HOME"] = str(self.home / "x")
        self.assertEqual(self.ai._home(), self.home / "x")


class SleepAndSpeed(unittest.TestCase):
    """Put to sleep by hand stays asleep until woken or the diary opens; speed shows only after 3 timed questions."""
    def setUp(self):
        import ai_engine
        self.ai = ai_engine
        self.tmp = tempfile.TemporaryDirectory()
        home = Path(self.tmp.name)
        self.patches = [mock.patch.object(ai_engine, "HOME", home),
                        mock.patch.object(ai_engine, "SETTINGS_FILE", home / "settings.json"),
                        mock.patch.object(ai_engine.Engine, "_watchdog", lambda self: None)]
        for p in self.patches: p.start()
        self.e = ai_engine.Engine()
        self.started = []
        self.e.server_exe = lambda: None          # ensure() must never start a process here
        self.ai.save_settings({"model": "qwen3.5-4b", "idle_minutes": 0})

    def tearDown(self):
        for p in self.patches: p.stop()
        self.tmp.cleanup()

    def test_sleep_holds_until_wake(self):
        self.e.sleep()
        self.assertTrue(self.e.held)
        self.assertTrue(self.e.status()["engine"]["held"])
        with mock.patch.object(self.e, "server_exe", side_effect=AssertionError("must not start while held")):
            self.e.ensure()
        self.e.wake()
        self.assertFalse(self.e.held)

    def test_opening_the_diary_wakes_it(self):
        self.e.sleep()
        self.e.ping(opened=False)
        self.assertTrue(self.e.held)
        self.e.ping(opened=True)
        self.assertFalse(self.e.held)

    def test_speed_only_after_three_questions(self):
        speed = lambda: next(m for m in self.ai.rate_models() if m["id"] == "qwen3.5-4b")["secs"]
        self.e.timed("qwen3.5-4b", 2.0); self.e.timed("qwen3.5-4b", 4.0)
        self.assertIsNone(speed())
        self.e.timed("qwen3.5-4b", 3.0)
        self.assertEqual(speed(), 3.0)

    def test_only_the_diary_may_ask_the_model(self):
        """llama-server answers any page open in a browser: it is given a key, not where other programs can read it."""
        import server
        m = next(m for m in self.ai.catalog()["models"] if m["id"] == "qwen3.5-4b")
        (Path(self.tmp.name) / m["file"]).write_bytes(b"")
        with mock.patch.object(self.ai, "MODELS", Path(self.tmp.name)), mock.patch.object(self.ai.subprocess, "Popen") as popen, \
             mock.patch.object(self.e, "server_exe", lambda: Path(self.tmp.name) / "llama-server"), mock.patch.object(self.e, "_warm_up"), \
             mock.patch.object(self.ai, "hardware", lambda: {"vram_gb": 0}):
            self.e.ensure()
        key = popen.call_args.kwargs["env"]["LLAMA_API_KEY"]
        self.assertGreater(len(key), 30)
        self.assertNotIn(key, " ".join(popen.call_args.args[0]))
        self.assertNotEqual(key, self.ai.Engine().key)
        answer = mock.MagicMock()
        answer.__enter__.return_value.read.return_value = b'{"choices": [{"message": {"content": "Hm?"}}]}'
        for url, sent in (("", f"Bearer {key}"), ("http://127.0.0.1:9/v1/chat/completions", None)):    # (never to a server of one's own)
            with mock.patch.object(server, "LLM_URL", url), mock.patch.object(server, "ENGINE", self.e), \
                 mock.patch.object(server.urllib.request, "urlopen", return_value=answer) as asked:
                self.assertEqual(server.call_llm([]), "Hm?")
            self.assertEqual(asked.call_args.args[0].get_header("Authorization"), sent)
        with mock.patch.object(self.ai.urllib.request, "urlopen") as asked:
            asked.return_value.__enter__.return_value.status = 200
            self.e._warm_up(mock.Mock(poll=lambda: None), threading.Event())
        self.assertEqual(asked.call_args.args[0].get_header("Authorization"), f"Bearer {key}")

    def test_every_model_has_a_depth(self):
        depths = [m["depth"] for m in self.ai.rate_models()]
        self.assertTrue(all(0 < d <= 1 for d in depths))
        self.assertEqual(len(set(depths)), len(depths))   # each candle its own height


class Hardware(unittest.TestCase):
    def test_dedicated_gpu_memory(self):
        import ai_engine
        hw = ai_engine._nvidia("NVIDIA RTX PRO 3000 Blackwell Generation Laptop GPU, 12227", 32.0)
        self.assertEqual(hw["vram_gb"], 11.9)
        self.assertNotIn("unified", hw)

    def test_shared_memory_gpu_reports_na(self):
        import ai_engine
        hw = ai_engine._nvidia("NVIDIA GB10, [N/A]", 119.6)
        self.assertEqual(hw["vram_gb"], 89.7)
        self.assertTrue(hw["unified"])


if __name__ == "__main__":
    unittest.main()
