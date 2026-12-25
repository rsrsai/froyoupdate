# Weekly cleaning reminder

The [Cleaning reminder workflow](../.github/workflows/cleaning-reminder.yml)
opens a GitHub issue that says who cleans which machine next week. It works the
turn out from `data/rotation.json`, `data/machines.json` and `data/people.json`.

- **When:** Fridays at 9:07 AM UTC, for the week that starts on the next Monday.
  This is a guess to confirm. Change `cron` and `timezone` in the workflow.
- **Who sees it:** everyone who watches the repository. If the person has a
  `github` login in `data/people.json`, the issue also mentions them.
- **Placeholder data:** scheduled runs send nothing while any of the three files
  has `"placeholder": true`.
- **Repeat runs:** a week that already has a reminder does not get a second one.

## Try it

On your computer, without sending anything:

```sh
python3 scripts/cleaning_reminder.py --today 2026-12-25
python3 -m unittest discover tests
```

On GitHub, open **Actions > Cleaning reminder > Run workflow**. It only shows the
text unless you tick the box to open the issue.

GitHub turns off scheduled workflows in a public repository after 60 days
without activity. If that happens, turn it back on from the Actions tab.
