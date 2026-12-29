"""Lists' two screens, all lists and one of them, in the real page (tests/two_screens.mjs): the way to a list's name and
back, lists sorted, renamed, deleted and brought back, and that no word is lost on the way: words not saved yet, two
windows, what stands in no list, and pages of the version before. Skipped where node, its packages or a browser are missing.
python3 -B -m unittest discover -s tests -p test_two_screens.py"""
import json
import shutil
import subprocess
import unittest

from test_writing import ESBUILD, ROOT, browser


@unittest.skipUnless(shutil.which("node") and ESBUILD.exists() and browser(), "needs node, npm's packages and a browser")
class TwoScreens(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        done = subprocess.run(["node", str(ROOT / "tests/two_screens.mjs"), browser()], capture_output=True, text=True, encoding="utf-8", timeout=430)
        if done.returncode:
            raise AssertionError(done.stderr + done.stdout[-3000:])
        cls.got = json.loads(done.stdout.strip().splitlines()[-1])

    def check(self, name):
        self.assertIn(name, self.got, "the driver did not get to it")
        ok, *seen = self.got[name]
        self.assertTrue(ok, f"{name}: {json.dumps(seen, ensure_ascii=False)}")

    def test_the_file_is_read_and_written_letter_for_letter(self): self.check("round-trip")
    def test_two_pages_joined_keep_every_word(self): self.check("merge-keeps-words")
    def test_the_name_in_vim(self): self.check("name-vim")
    def test_the_name_in_standard_and_emacs_keys(self): self.check("name-plain")
    def test_the_name_one_is_on_is_seen(self): self.check("name-seen")
    def test_the_name_over_a_table(self): self.check("name-over-table")
    def test_escape_in_vim(self): self.check("escape-vim")
    def test_escape_over_a_table_as_markdown(self): self.check("escape-table")
    def test_vim_chosen_before_lists_is_opened(self): self.check("keys-chosen-first")
    def test_vim_inside_a_list(self): self.check("vim-inside")
    def test_a_heading_typed_in_a_list_is_a_small_one(self): self.check("small-heading")
    def test_what_is_code_and_what_a_name(self): self.check("fences")
    def test_a_block_of_code_ends_with_its_list(self): self.check("fences-apart")
    def test_what_goes_when_a_list_is_left(self): self.check("tidied")
    def test_a_lists_lines_put_together(self): self.check("together")
    def test_code_in_a_list(self): self.check("code")
    def test_code_begun_over_a_list_that_has_some(self): self.check("code-begun")
    def test_a_small_headings_mark_deleted(self): self.check("heading-gone")
    def test_keys_right_after_going_to_the_next_list(self): self.check("hop-at-once")
    def test_undo_in_the_message_is_for_that_deletion(self): self.check("undo-that-one")
    def test_undo_when_another_window_kept_the_list(self): self.check("undo-kept-elsewhere")
    def test_a_key_held_down_deletes_one(self): self.check("held-down")
    def test_deleted_and_brought_back(self): self.check("delete-undo")
    def test_deleted_in_another_window(self): self.check("deleted-elsewhere")
    def test_sorted_by_keys_and_by_mouse(self): self.check("sort")
    def test_renamed_and_a_name_taken_refused(self): self.check("rename")
    def test_what_stands_in_no_list(self): self.check("loose")
    def test_words_not_saved_yet_and_back_to_all_lists(self): self.check("unsaved-and-back")
    def test_only_empty_points_go_when_a_list_is_left(self): self.check("tidy")
    def test_a_quote_and_code_stay_when_a_list_is_left(self): self.check("tidy-keeps")
    def test_two_windows(self): self.check("two-windows")
    def test_a_page_of_the_version_before(self): self.check("older-page")
    def test_keep_into_a_new_list(self): self.check("keep-new")
    def test_an_empty_list(self): self.check("empty-list")
    def test_a_narrow_window(self): self.check("narrow")
    def test_how_it_looks(self): self.check("looks")

    def test_no_errors_in_the_page(self):
        self.assertNotIn("errors", self.got)
        self.assertNotIn("broke", self.got)


if __name__ == "__main__":
    unittest.main()
