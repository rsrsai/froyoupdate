#!/usr/bin/env python3
"""Email the reminders written by cleaning_reminder.py --json (read from stdin).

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


def send(messages, env):
    """Send what can be sent and return a list of what went wrong."""
    missing = [name for name in REQUIRED if not env.get(name)]
    if missing:
        return ["These repository secrets are not set: " + ", ".join(missing)]
    try:
        addresses = json.loads(env["REMINDER_EMAILS"])
    except ValueError:
        addresses = None
    if not isinstance(addresses, dict):
        return ['REMINDER_EMAILS must look like {"person-1": "address"}']
    addresses.setdefault("organizer", env["MAIL_USERNAME"])

    problems = []
    host = env.get("MAIL_HOST") or "smtp.gmail.com"
    with smtplib.SMTP_SSL(host, 465, timeout=30, context=ssl.create_default_context()) as server:
        server.login(env["MAIL_USERNAME"], env["MAIL_PASSWORD"])
        for item in messages:
            to = item["to"]
            if not addresses.get(to):
                problems.append(f"REMINDER_EMAILS has no address for {to}")
                continue
            try:
                message = EmailMessage()
                message["Subject"] = item["subject"]
                message["From"] = env["MAIL_USERNAME"]
                message["To"] = addresses[to]
                message.set_content(item["body"])
                server.send_message(message)
            except (smtplib.SMTPException, ValueError) as error:
                problems.append(f"The email to {to} failed with {type(error).__name__}")
            else:
                print(f"Sent the email to {to}.")
    return problems


def main():
    messages = json.load(sys.stdin)
    try:
        problems = send(messages, os.environ)
    except smtplib.SMTPAuthenticationError:
        problems = ["The mail server refused MAIL_USERNAME and MAIL_PASSWORD"]
    except (smtplib.SMTPException, OSError) as error:
        problems = [f"The mail server failed with {type(error).__name__}"]
    if problems:
        sys.exit("\n".join(problems))


if __name__ == "__main__":
    main()
