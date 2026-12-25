#!/usr/bin/env python3
"""Work out who cleans which machine next week and write the reminder text.

Reads data/machines.json, data/people.json and data/rotation.json. It only
prints the reminder; .github/workflows/cleaning-reminder.yml sends it.
"""

import argparse
import json
import re
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
GITHUB_LOGIN = re.compile(r"[A-Za-z0-9](?:-?[A-Za-z0-9]){0,38}")


def monday_of(day):
    return day - timedelta(days=day.weekday())


def planned_turn(rotation, week):
    """Return (machine id, person id) for the week starting on Monday `week`.

    This is the only place that knows the rotation rule.
    """
    start = date.fromisoformat(rotation["startWeek"])
    if start.weekday() != 0:
        raise ValueError(f"startWeek {start} is not a Monday")
    n = (week - start).days // 7
    if n < 0:
        raise ValueError(f"no turn is planned for {week}: the rotation starts on {start}")
    machines, people = rotation["machineOrder"], rotation["personOrder"]
    if not machines or not people:
        raise ValueError("machineOrder and personOrder must not be empty")
    return machines[n % len(machines)], people[n % len(people)]


def find(items, item_id, kind):
    for item in items:
        if item["id"] == item_id:
            return item
    raise ValueError(f"the rotation names {kind} {item_id!r}, which is not in the data")


def build_reminder(data_dir, today=None):
    def load(name):
        return json.loads((Path(data_dir) / name).read_text(encoding="utf-8"))

    rotation = load("rotation.json")
    machines = load("machines.json")
    people = load("people.json")

    today = today or datetime.now(ZoneInfo(rotation["timezone"])).date()
    week = monday_of(today) + timedelta(days=7)
    machine_id, person_id = planned_turn(rotation, week)
    machine = find(machines["machines"], machine_id, "machine")
    person = find(people["people"], person_id, "person")

    who = person["name"]
    login = person.get("github")
    if login:
        if not GITHUB_LOGIN.fullmatch(login):
            raise ValueError(f"{person_id} has an invalid GitHub login")
        who += f" (@{login})"

    placeholder = any(f.get("placeholder", False) for f in (rotation, machines, people))
    body = (
        f"Next week **{who}** cleans **{machine['name']}**.\n\n"
        f"The week runs from Monday {week} to Sunday {week + timedelta(days=6)}.\n"
    )
    if placeholder:
        body = "> This uses placeholder data, so the names are made up.\n\n" + body
    return {
        "week": week.isoformat(),
        "title": f"Cleaning reminder for the week of {week}: {person['name']}, {machine['name']}",
        "body": body,
        "placeholder": placeholder,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--today", type=date.fromisoformat, metavar="YYYY-MM-DD",
                        help="pretend today is this date")
    parser.add_argument("--data", type=Path, default=ROOT / "data", help="the data folder")
    parser.add_argument("--json", action="store_true", help="print JSON instead of text")
    args = parser.parse_args()
    try:
        reminder = build_reminder(args.data, args.today)
    except (OSError, KeyError, ValueError) as error:
        sys.exit(f"Cannot write the reminder: {type(error).__name__}: {error}")
    if args.json:
        print(json.dumps(reminder))
    else:
        print(f"{reminder['title']}\n\n{reminder['body']}", end="")


if __name__ == "__main__":
    main()
