import json
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
from cleaning_reminder import build_reminders  # noqa: E402

FRIDAY = date(2026, 12, 25)


class ReminderTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Path(folder.name)
        self.write("machines", {"machines": [{"id": f"m{i}", "name": f"Machine {i}"} for i in (1, 2, 3)]})
        self.write("people", {"people": [{"id": f"p{i}", "name": f"Person {i}"} for i in (1, 2)]})

    def write(self, name, value):
        (self.data / f"{name}.json").write_text(json.dumps(value))

    def reminders(self, *entries, week="2026-12-28", today=FRIDAY):
        self.write("schedule", {"timezone": "America/New_York", "weeks": {week: list(entries)}})
        return build_reminders(self.data, today)

    def test_one_email_per_person_with_all_their_machines(self):
        messages = self.reminders({"machine": "m1", "person": "p1"}, {"machine": "m2", "person": "p2"},
                                  {"machine": "m3", "person": "p1"})
        self.assertEqual([m["to"] for m in messages], ["p1", "p2"])
        self.assertIn("Person 1 cleans Machine 1 and Machine 3.", messages[0]["body"])
        self.assertIn("Person 2 cleans Machine 2.", messages[1]["body"])

    def test_shared_machine(self):
        messages = self.reminders({"machine": "m1", "people": ["p1", "p2"]}, {"machine": "m2", "people": ["p1"]})
        self.assertEqual([m["to"] for m in messages], ["p1", "p2"])
        self.assertIn("Person 1 cleans Machine 1 and Machine 2.\n\nMachine 1 is shared with Person 2.\n\nThe week",
                      messages[0]["body"])
        self.assertIn("Person 2 cleans Machine 1.\n\nMachine 1 is shared with Person 1.\n", messages[1]["body"])

    def test_machine_without_a_person_goes_to_the_organizer(self):
        messages = self.reminders({"machine": "m1", "person": "p1"}, {"machine": "m2"})
        self.assertEqual([m["to"] for m in messages], ["p1", "organizer"])
        self.assertIn("Machine 2 should be cleaned, but nobody is assigned", messages[1]["body"])
        self.assertNotIn("Machine 1", messages[1]["body"])

    def test_undecided_week_goes_to_the_organizer(self):
        for messages in (self.reminders(), self.reminders(week="2027-03-22")):
            self.assertEqual([m["to"] for m in messages], ["organizer"])
            self.assertIn("No machines are chosen", messages[0]["body"])

    def test_every_day_of_a_week_points_at_the_next_monday(self):
        entry = {"machine": "m1", "person": "p1"}
        for day in (21, 25, 27):
            self.assertEqual(self.reminders(entry, today=date(2026, 12, day))[0]["to"], "p1")
        self.assertEqual(self.reminders(entry, today=date(2026, 12, 28))[0]["to"], "organizer")

    def test_unknown_id(self):
        for entry in ({"machine": "gone", "person": "p1"}, {"machine": "m1", "person": "gone"}):
            with self.assertRaisesRegex(ValueError, "gone"):
                self.reminders(entry)


if __name__ == "__main__":
    unittest.main()
