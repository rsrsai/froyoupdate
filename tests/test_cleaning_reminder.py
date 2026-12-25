import json
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
from cleaning_reminder import build_reminder  # noqa: E402


class ReminderTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Path(folder.name)
        self.write("machines", {"machines": [{"id": f"m{i}", "name": f"Machine {i}"} for i in (1, 2, 3)]})
        self.people = [{"id": f"p{i}", "name": f"Person {i}"} for i in (1, 2, 3, 4)]
        self.write("people", {"people": self.people})
        self.rotation = {"timezone": "UTC", "startWeek": "2026-12-07",
                         "machineOrder": ["m1", "m2", "m3"], "personOrder": ["p1", "p2", "p3", "p4"]}
        self.write("rotation", self.rotation)

    def write(self, name, value):
        (self.data / f"{name}.json").write_text(json.dumps(value))

    def title(self, day):
        return build_reminder(self.data, date.fromisoformat(day))["title"]

    def test_every_day_of_a_week_points_at_the_next_monday(self):
        for day in ("2026-12-21", "2026-12-25", "2026-12-27"):
            self.assertEqual(self.title(day),
                             "Cleaning reminder for the week of 2026-12-28: Person 4, Machine 1")
        self.assertIn("2027-01-04: Person 1, Machine 2", self.title("2026-12-28"))

    def test_start_week_and_before_it(self):
        self.assertIn("2026-12-07: Person 1, Machine 1", self.title("2026-12-04"))
        with self.assertRaisesRegex(ValueError, "rotation starts"):
            self.title("2026-11-27")

    def test_mentions_a_valid_login_only(self):
        self.people[3]["github"] = "octo-cat"
        self.write("people", {"people": self.people})
        self.assertIn("Person 4 (@octo-cat)", build_reminder(self.data, date(2026, 12, 25))["body"])
        self.people[3]["github"] = "a/b @c"
        self.write("people", {"people": self.people})
        with self.assertRaisesRegex(ValueError, "invalid GitHub login"):
            self.title("2026-12-25")

    def test_unknown_id_and_placeholder(self):
        self.write("rotation", {**self.rotation, "placeholder": True})
        self.assertTrue(build_reminder(self.data, date(2026, 12, 25))["placeholder"])
        self.write("rotation", {**self.rotation, "machineOrder": ["gone"]})
        with self.assertRaisesRegex(ValueError, "gone"):
            self.title("2026-12-25")


if __name__ == "__main__":
    unittest.main()
