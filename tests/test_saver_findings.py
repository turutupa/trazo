"""The findings of reviews 3 and 4 about saving, each played in the real page (tests/saver_findings.mjs) in vim and in plain keys,
through a small proxy (tests/saver_proxy.mjs) that holds, refuses, loses or delays the page's writes. Each test judges
only what a person could see: the words on the page, the file on disk, the word "Saved". So they hold for any way of
saving. Skipped where node, its packages or a browser are missing.
python3 -B -m unittest discover -s tests -p test_saver_findings.py"""
import json
import shutil
import subprocess
import unittest

from test_writing import ESBUILD, ROOT, browser

MODES = ("vim", "plain")


@unittest.skipUnless(shutil.which("node") and ESBUILD.exists() and browser(), "needs node, npm's packages and a browser")
class Findings(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        done = subprocess.run(["node", str(ROOT / "tests/saver_findings.mjs"), browser()], capture_output=True, text=True, encoding="utf-8", timeout=960)
        if done.returncode:
            raise AssertionError(done.stderr + done.stdout[-3000:])
        cls.got = json.loads(done.stdout.strip().splitlines()[-1])

    def check(self, name):
        for mode in MODES:
            with self.subTest(mode=mode):
                key = f"{name} {mode}"
                self.assertIn(key, self.got, "the driver did not get to it")
                ok, *seen = self.got[key]
                self.assertTrue(ok, f"{key}: {json.dumps(seen, ensure_ascii=False)}")

    # REVIEW3-read 1 (and REVIEW3-run's first): "!" saved with a late answer, the line deleted, the window left and come
    # back to, undone; the two writes end in order before the undo's 0.7 s. The file must hold Tea! (it was deleted), and
    # :w must not say "Saved" while it does not
    def test_1_an_undone_deletion_is_saved_and_saved_means_saved(self): self.check("1-saved-but-deleted")

    # REVIEW3-read 2 (and REVIEW3-run's second): a deletion in Notes refused (500), undone, the window closed within
    # 0.7 s; Notes opened again: the line is still there, on the page and on disk
    def test_2_a_refused_deletion_undone_stays_undone(self): self.check("2-refused-deletion-undone")

    # REVIEW3-read 3: a new list written, its answer lost (the server wrote it), a point added under it before the retry,
    # which is refused (409) and joined: the point stays in its own list
    def test_3_a_retry_keeps_a_point_in_its_list(self): self.check("3-retry-moves-a-point")

    # REVIEW3-read 4: a deletion in Notes held, the window hidden (a second save lands first), back, undone, the first
    # save lands (409): the undo stays, on the page and on disk
    def test_4_hidden_during_a_slow_save_the_undo_stays(self): self.check("4-hidden-slow-save-undo")

    # REVIEW3-read 5: a deletion in Notes written, its answer late, undone, the window closed; another editor adds a
    # point meanwhile; Notes opened again: the undone line and the other editor's point are both there
    def test_5_an_edit_elsewhere_does_not_undo_an_undo(self): self.check("5-outside-edit-and-undo")

    # REVIEW3-read 6: a point added in diary A, its save refused, and before the retry the address serves diary B: B is
    # left as it was
    def test_6_a_retry_never_writes_into_another_diary(self): self.check("6-retry-into-another-diary")

    # REVIEW3-read "as before", first: the saves sent as the window closes refused; opened again with the server
    # working: Tea! on the page and on disk
    def test_as_before_a_refused_closing_save_is_not_lost(self): self.check("before-a-refused-closing-save")

    # REVIEW3-read "as before", second: a day's deletion held, undone, the window closed; the undo arrives, then the
    # deletion: the file holds Tea (after the page is opened again; seen at once too, in the output)
    def test_as_before_a_late_deletion_does_not_win(self): self.check("before-b-late-deletion")

    # ---- REVIEW3-run, what is not one of the above (its BLOCKS 2 is read 2; its AS BEFORE 2, an older save of a day
    # arriving after the one sent by closing, is the same as read's second "as before")
    # run BLOCKS 1: a word written, its save slow (2.5 s); dd while it goes; the window left and come back to; u: the
    # line is on disk, also after closing and opening again
    def test_run_1_a_line_cut_during_a_slow_save_and_undone_is_saved(self): self.check("run-1-slow-save-dd-leave-u")

    # run BLOCKS 1, the second way: dd, the window left (sent twice: the first refused, the second written), back, u
    def test_run_1b_a_line_cut_left_twice_and_undone_is_saved(self): self.check("run-1b-leave-twice-first-refused-u")

    # run WORSE 1: Notes, dd, written but the answer lost, u: the line is back on disk, also after closing and opening
    def test_run_w1a_lists_undo_after_a_lost_answer_is_saved(self): self.check("run-w1a-lost-answer-dd-u")

    # run WORSE 1, written on in the same line after the lost answer: one line "Stalker by Tarkovsky", not two
    def test_run_w1b_lists_written_on_after_a_lost_answer_is_one_line(self): self.check("run-w1b-lost-answer-written-on")

    # run WORSE 2: Notes, a save on its way refused while the one sent by hiding is written; dd, u meanwhile: both lines
    def test_run_w2_lists_a_refused_save_does_not_join_its_own_window(self): self.check("run-w2-refused-save-hidden-save-written")

    # run WORSE 3: Notes, a slow reading on coming back does not take a point written meanwhile off the page
    def test_run_w3_lists_a_slow_reading_takes_nothing_off_the_page(self): self.check("run-w3-slow-reading-on-coming-back")

    # run WORSE 4: a day, while one save hangs (10 s), a word written after it reaches the disk
    def test_run_w4_a_hanging_save_does_not_stop_the_next(self): self.check("run-w4-one-save-hangs")

    # run AS BEFORE 1: a day, dd, written but the answer lost, u: the line is back on disk
    def test_run_ab1_a_day_undo_after_a_lost_answer_is_saved(self): self.check("run-ab1-day-lost-answer-dd-u")

    # ---- REVIEW4-read
    # 1: yesterday's Tea deleted (the file gone), undone, the window closed at once with its saves held; opened again,
    # then the saves let through: yesterday is shown with Tea, and its file holds Tea again
    def test_read4_1_a_past_day_undone_and_closed_is_not_lost(self): self.check("read4-1-missing-past-day")

    # 2: " ", a new line, "@ 09:00", a new line and "Cake" written after today's Tea, the window closed, the saves written
    # but their answers lost; opened again: the file still reads Tea, then 09:00 and Cake, and the page shows the two cards
    def test_read4_2_a_day_read_back_in_its_other_form_is_left_as_it_is(self): self.check("read4-2-a-days-other-form")

    # 3: today's Tea deleted, its save refused, undone, and the window killed with no event (its page process crashed);
    # opened again: Tea on disk and on the page
    def test_read4_3_a_window_killed_after_an_undo_deletes_nothing(self): self.check("read4-3-killed-after-undo")

    # 4: Notes never opened in diary A, the address then serving diary B; "Keep this" on A's line: B gets no kept.md
    def test_read4_4_keep_this_never_writes_into_another_diary(self): self.check("read4-4-first-reading-another-diary")

    # ---- the net under the saving: earlier versions (<home>/earlier/<diary>/<day>/), never in the diary's folder
    # net 1: a day of two lines all deleted, its file removed: one earlier version holds both lines, the diary none
    def test_net_1_a_removed_day_is_kept_as_an_earlier_version(self): self.check("net-1-a-removed-day-is-kept")

    # net 2: the earlier versions cannot be kept; all of a day deleted: the file stays (500, tried again), the page does
    # not say it is saved, and after an undo the two lines are on the page and on disk
    def test_net_2_no_day_is_removed_without_its_earlier_version(self): self.check("net-2-no-removal-without-its-version")

    def test_no_errors_in_the_page(self):
        self.assertNotIn("errors", self.got)
        self.assertNotIn("broke", self.got)


if __name__ == "__main__":
    unittest.main()
