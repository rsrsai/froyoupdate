#!/usr/bin/env python3
"""Email a reminder written by cleaning_reminder.py --json (read from stdin).

Settings come from the environment; docs/reminder.md explains them. The
workflow log is public, so this never prints an address or a mail server reply.
"""

import json
import os
import smtplib
import ssl
import sys
from email.message import EmailMessage

REQUIRED = ("MAIL_USERNAME", "MAIL_PASSWORD", "REMINDER_EMAILS")


def send(reminder, env):
    missing = [name for name in REQUIRED if not env.get(name)]
    if missing:
        raise ValueError("these repository secrets are not set: " + ", ".join(missing))
    try:
        addresses = json.loads(env["REMINDER_EMAILS"])
    except ValueError:
        addresses = None
    if not isinstance(addresses, dict):
        raise ValueError('REMINDER_EMAILS must look like {"person-1": "address"}')
    if not addresses.get(reminder["person"]):
        raise ValueError(f"REMINDER_EMAILS has no address for {reminder['person']}")

    message = EmailMessage()
    message["Subject"] = reminder["title"]
    message["From"] = env["MAIL_USERNAME"]
    message["To"] = addresses[reminder["person"]]
    message.set_content(reminder["body"])
    host = env.get("MAIL_HOST") or "smtp.gmail.com"
    with smtplib.SMTP_SSL(host, 465, timeout=30, context=ssl.create_default_context()) as server:
        server.login(env["MAIL_USERNAME"], env["MAIL_PASSWORD"])
        server.send_message(message)


def main():
    reminder = json.load(sys.stdin)
    try:
        send(reminder, os.environ)
    except smtplib.SMTPAuthenticationError:
        sys.exit("Not sent: the mail server refused MAIL_USERNAME and MAIL_PASSWORD.")
    except (smtplib.SMTPException, OSError) as error:
        sys.exit(f"Not sent: the mail server failed with {type(error).__name__}.")
    except ValueError as error:
        sys.exit(f"Not sent: {error}")
    print(f"Sent the reminder to {reminder['person']}.")


if __name__ == "__main__":
    main()
