import contextlib
import io
import json
import os
import smtplib
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import send_reminder  # noqa: E402

REMINDER = {"person": "p4", "title": "Reminder", "body": "Person 4 cleans Machine 1.\n"}
ENV = {"MAIL_USERNAME": "sender@example.com", "MAIL_PASSWORD": "pw",
       "REMINDER_EMAILS": json.dumps({"p1": "one@example.com", "p4": "four@example.com"})}


class SendTest(unittest.TestCase):
    def run_main(self, env=ENV, refuse=None):
        """Return (what the public log shows, the fake mail server)."""
        log = io.StringIO()
        with mock.patch.object(smtplib, "SMTP_SSL") as smtp, \
                mock.patch.dict(os.environ, env, clear=True), \
                mock.patch.object(sys, "stdin", io.StringIO(json.dumps(REMINDER))), \
                contextlib.redirect_stdout(log):
            server = smtp.return_value.__enter__.return_value
            server.send_message.side_effect = refuse
            try:
                send_reminder.main()
            except SystemExit as stop:
                log.write(str(stop))
        return log.getvalue(), server

    def test_emails_only_the_person_whose_turn_it_is(self):
        log, server = self.run_main()
        message = server.send_message.call_args.args[0]
        self.assertEqual(message["To"], "four@example.com")
        self.assertEqual(message.get_content(), REMINDER["body"])
        self.assertEqual(log, "Sent the reminder to p4.\n")

    def test_failures_never_show_an_address(self):
        refused = smtplib.SMTPRecipientsRefused({"four@example.com": (550, b"four@example.com unknown")})
        for env, refuse, expected in (
            (ENV, refused, "SMTPRecipientsRefused"),
            ({**ENV, "MAIL_PASSWORD": ""}, None, "not set: MAIL_PASSWORD"),
            ({**ENV, "REMINDER_EMAILS": "four@example.com"}, None, "must look like"),
            ({**ENV, "REMINDER_EMAILS": '{"p1": "one@example.com"}'}, None, "no address for p4"),
            ({**ENV, "REMINDER_EMAILS": '{"p4": "four@example.com\\nBcc: x"}'}, None, "Not sent"),
        ):
            log, _ = self.run_main(env, refuse)
            self.assertIn(expected, log)
            self.assertNotIn("@", log)


if __name__ == "__main__":
    unittest.main()
