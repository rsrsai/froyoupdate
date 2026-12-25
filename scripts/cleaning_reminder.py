#!/usr/bin/env python3
"""Work out who cleans which machines next week and write the reminders.

Reads data/schedule.json, data/machines.json and data/people.json. It only
prints the reminders; scripts/send_reminder.py emails them.
"""

import argparse
import json
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
ORGANIZER = "organizer"  # whoever decides the schedule


def monday_of(day):
    return day - timedelta(days=day.weekday())


def join(names):
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


def people_of(entry):
    """The ids of the people on a planned entry. Older entries hold a single "person"."""
    return entry.get("people") or ([entry["person"]] if entry.get("person") else [])


def build_reminders(data_dir, today=None):
    """Return one message per person cleaning next week.

    The organizer also gets one if nothing is decided, or a machine has nobody.
    """
    def load(name):
        return json.loads((Path(data_dir) / name).read_text(encoding="utf-8"))

    def name_of(items, item_id):
        for item in items:
            if item["id"] == item_id:
                return item["name"]
        raise ValueError(f"the schedule names {item_id!r}, which is not in the data")

    schedule, machines, people = load("schedule.json"), load("machines.json"), load("people.json")
    today = today or datetime.now(ZoneInfo(schedule["timezone"])).date()
    week = monday_of(today) + timedelta(days=7)

    turns, unassigned = {}, []
    for entry in schedule["weeks"].get(week.isoformat(), []):
        machine = name_of(machines["machines"], entry["machine"])
        cleaners = people_of(entry)
        for person in cleaners:
            turns.setdefault(person, []).append((machine, [p for p in cleaners if p != person]))
        if not cleaners:
            unassigned.append(machine)

    dates = f"The week runs from Monday {week} to Sunday {week + timedelta(days=6)}.\n"
    messages = []
    for person, tasks in turns.items():
        cleans = [machine for machine, _ in tasks]
        body = f"Next week {name_of(people['people'], person)} cleans {join(cleans)}.\n\n"
        for machine, others in tasks:
            if others:
                body += f"{machine} is shared with {join([name_of(people['people'], p) for p in others])}.\n"
        if any(others for _, others in tasks):
            body += "\n"
        body += dates
        if people.get("placeholder"):
            body += "\nThe list of people is still placeholder data.\n"
        messages.append({"to": person, "body": body,
                         "subject": f"Cleaning reminder for the week of {week}: {join(cleans)}"})
    if unassigned:
        messages.append({"to": ORGANIZER,
                         "subject": f"Nobody is cleaning {join(unassigned)} in the week of {week}",
                         "body": f"Next week {join(unassigned)} should be cleaned, but nobody is "
                                 f"assigned yet.\n\n{dates}\nAdd who cleans in data/schedule.json.\n"})
    elif not turns:
        messages.append({"to": ORGANIZER,
                         "subject": f"No cleaning is planned for the week of {week}",
                         "body": f"No machines are chosen for next week yet.\n\n{dates}\n"
                                 "Add the machines and who cleans them in data/schedule.json.\n"})
    return messages


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--today", type=date.fromisoformat, metavar="YYYY-MM-DD",
                        help="pretend today is this date")
    parser.add_argument("--data", type=Path, default=ROOT / "data", help="the data folder")
    parser.add_argument("--json", action="store_true", help="print JSON instead of text")
    args = parser.parse_args()
    try:
        messages = build_reminders(args.data, args.today)
    except (OSError, KeyError, ValueError) as error:
        sys.exit(f"Cannot write the reminders: {type(error).__name__}: {error}")
    if args.json:
        print(json.dumps(messages))
    else:
        print("\n".join(f"To: {m['to']}\nSubject: {m['subject']}\n\n{m['body']}" for m in messages), end="")


if __name__ == "__main__":
    main()
