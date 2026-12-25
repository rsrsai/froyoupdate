# froyoupdate
Froyo update

A weekly record of which froyo machine was cleaned and by whom. The data lives
in this repository as JSON files, so git keeps the history of every change.

> **Some data here is placeholder data.** The machines and timezone are real. The
> people, order of turns and cleanings are made up. Files with `"placeholder": true` still need real values.

> **This repository is public.** Never commit phone numbers, email addresses or
> other contact details. Use a real name only if that person agrees to it being public.

## Data format

| File | Holds |
| --- | --- |
| `data/machines.json` | The machines |
| `data/people.json` | The people who clean |
| `data/rotation.json` | Whose turn it is, and on which machine |
| `data/cleanings/<week>.json` | What was actually cleaned that week |

A **week** runs Monday to Sunday and is named by the date of its Monday, as
`YYYY-MM-DD`. "Today" is worked out in the `timezone` set in `data/rotation.json`.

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

Other files refer to the `id`, so never change or reuse one. Change `name`
freely. When a machine or person leaves, take them out of the rotation but keep
them in these lists, so that old records still show a name.

### Rotation

```json
{
  "timezone": "America/New_York",
  "startWeek": "2026-12-28",
  "machineOrder": [
    "machine-1", "machine-2", "machine-3", "machine-4",
    "machine-5", "machine-6", "machine-7"
  ],
  "personOrder": ["person-1", "person-2", "person-3", "person-4"]
}
```

One person cleans one machine each week. Both lists move forward one place a
week and start again at the end:

```text
n       = whole weeks from startWeek to the week in question
machine = machineOrder[n mod length of machineOrder]
person  = personOrder[n mod length of personOrder]
```

Weeks before `startWeek` have no planned turn. With the data above:

| Week | Machine | Person |
| --- | --- | --- |
| 2026-12-28 | machine-1 | person-1 |
| 2027-01-04 | machine-2 | person-2 |
| 2027-01-11 | machine-3 | person-3 |
| 2027-01-18 | machine-4 | person-4 |
| 2027-01-25 | machine-5 | person-1 |
| 2027-02-01 | machine-6 | person-2 |
| 2027-02-08 | machine-7 | person-3 |
| 2027-02-15 | machine-1 | person-4 |

If the two lists have the same length, each person always gets the same machine.

To change the order, edit the lists and set `startWeek` to the first week of the
new order. Past records are separate files, so they do not change.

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
- `cleanings` is a list, so an extra machine cleaned that week can be added.
- `machine` and `person` say what really happened, which may differ from the
  rotation, for example after a swap.
- `cleanedOn` is the date of the cleaning and falls inside that week.
- No file means no cleaning has been recorded for that week. A page can find the
  records by trying each Monday, without needing a list of files.

## Guesses to confirm

- One machine is cleaned each week, by one person.
- Machines and people each take turns in a fixed order, starting with Machine 1
  in the week of 2026-12-28.
- Weeks start on Monday.
- There are four people.
