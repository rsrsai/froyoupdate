# froyoupdate
Froyo update

A weekly record of which froyo machine was cleaned and by whom. The data lives
in this repository as JSON files, so git keeps the history of every change.

> **Some data here is placeholder data.** The machines, dates and timezone are
> real. The people and the recorded cleanings are made up. Files with
> `"placeholder": true` still need real values.

> **This repository is public.** Never commit phone numbers, email addresses or
> other contact details. Use a real name only if that person agrees to it being public.

## Data format

| File | Holds |
| --- | --- |
| `data/machines.json` | The machines |
| `data/people.json` | The people who clean |
| `data/schedule.json` | Which machines are planned for each week, and who cleans them |
| `data/cleanings/<week>.json` | What was actually cleaned that week |

A **week** runs Monday to Sunday and is named by the date of its Monday, as
`YYYY-MM-DD`. "Today" is worked out in the `timezone` set in `data/schedule.json`.

A file with `"placeholder": true` has made-up contents. Leave the field out, or
set it to `false`, once they are real.

### Machines and people

```json
{ "machines": [{ "id": "machine-1", "name": "Machine 1" }] }
```

```json
{ "people": [{ "id": "person-1", "name": "Placeholder Person 1" }] }
```

A person may also have an optional `"github"` field with their GitHub login, for
recording cleanings through GitHub. Like a real name, add it only if they agree.

A person with `"hidden": true` is no longer offered in the forms, but old records still
show their name.

Other files refer to the `id`, so never change or reuse one. Change `name`
freely. When a machine or person leaves, stop scheduling them but keep
them in these lists, so that old records still show a name.

### Schedule

The schedule is filled in by hand. Nothing is assigned automatically.

```json
{
  "timezone": "America/New_York",
  "weeks": {
    "2026-12-28": [
      { "machine": "machine-1", "person": "person-1" },
      { "machine": "machine-2" }
    ],
    "2027-01-04": []
  }
}
```

To plan a week, find its Monday in `data/schedule.json` and add one entry for
each machine to clean that week. This example is not the real schedule.

- A week can have any number of machines, each listed once.
- Leave out `person` until you know who will clean that machine.
- An empty list, or a week that is not in the file, means nothing is decided yet.
- To plan further ahead, add more Mondays.

### Cleanings

`data/cleanings/2026-12-14.json`:

```json
{
  "week": "2026-12-14",
  "cleanings": [
    { "machine": "machine-2", "person": "person-2", "cleanedOn": "2026-12-16" }
  ]
}
```

- `week` matches the file name.
- `cleanings` is a list, with one entry for each machine cleaned that
  week. A machine appears at most once a week.
- `machine` and `person` say what really happened, which may differ from the
  schedule, for example after a swap.
- `cleanedOn` is the date of the cleaning and falls inside that week.
- No file means no cleaning has been recorded for that week. A page can find the
  records by trying each Monday, without needing a list of files.

## Guess to confirm

- Weeks start on Monday.
