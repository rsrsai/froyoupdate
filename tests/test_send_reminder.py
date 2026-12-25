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

MESSAGES = [{"to": "p4", "subject": "Reminder", "body": "Person 4 cleans Machine 1.\n"},
            {"to": "organizer", "subject": "Nobody", "body": "Nobody cleans Machine 2.\n"}]
ENV = {"MAIL_USERNAME": "sender@example.com", "MAIL_PASSWORD": "pw",
       "REMINDER_EMAILS": json.dumps({"p1": "one@example.com", "p4": "four@example.com"})}


class SendTest(unittest.TestCase):
    def run_main(self, env=ENV, refuse=None):
        """Return (what the public log shows, the fake mail server)."""
        log = io.StringIO()
        with mock.patch.object(smtplib, "SMTP_SSL") as smtp, \
                mock.patch.dict(os.environ, env, clear=True), \
                mock.patch.object(sys, "stdin", io.StringIO(json.dumps(MESSAGES))), \
                contextlib.redirect_stdout(log):
            server = smtp.return_value.__enter__.return_value
            server.send_message.side_effect = refuse
            try:
                send_reminder.main()
            except SystemExit as stop:
                log.write(str(stop))
        return log.getvalue(), server

    def test_each_message_goes_to_its_own_address(self):
        log, server = self.run_main()
        sent = [call.args[0] for call in server.send_message.call_args_list]
        self.assertEqual([m["To"] for m in sent], ["four@example.com", "sender@example.com"])
        self.assertEqual([m.get_content() for m in sent], [m["body"] for m in MESSAGES])
        self.assertEqual(log, "Sent the email to p4.\nSent the email to organizer.\n")

    def test_one_missing_address_does_not_stop_the_others(self):
        log, server = self.run_main({**ENV, "REMINDER_EMAILS": '{"p1": "one@example.com"}'})
        self.assertEqual(server.send_message.call_count, 1)
        self.assertIn("no address for p4", log)

    def test_failures_never_show_an_address(self):
        refused = smtplib.SMTPRecipientsRefused({"four@example.com": (550, b"four@example.com unknown")})
        for env, refuse, expected in (
            (ENV, refused, "SMTPRecipientsRefused"),
            ({**ENV, "MAIL_PASSWORD": ""}, None, "not set: MAIL_PASSWORD"),
            ({**ENV, "REMINDER_EMAILS": "four@example.com"}, None, "must look like"),
            ({**ENV, "REMINDER_EMAILS": '{"p4": "four@example.com\\nBcc: x"}'}, None, "ValueError"),
        ):
            log, _ = self.run_main(env, refuse)
            self.assertIn(expected, log)
            self.assertNotIn("@", log)


if __name__ == "__main__":
    unittest.main()
