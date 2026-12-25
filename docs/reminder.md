# Weekly cleaning reminder

The [Cleaning reminder workflow](../.github/workflows/cleaning-reminder.yml)
emails everyone who cleans next week and says which machines. It reads next
week's entries from `data/schedule.json`, and names from `data/machines.json` and
`data/people.json`.

- **When:** Fridays at 9:07 AM US Eastern time, for the week that starts on the next Monday.
  The day and time are guesses to confirm. Change `cron` and `timezone` in the workflow.
- **Who gets it:** each person gets one email with their own machines.
- **Nothing decided yet:** if no machines are chosen for next week, or a machine
  has nobody assigned, the organizer gets an email that says so. The organizer is
  the sending address, unless `REMINDER_EMAILS` has an `organizer`. This is a
  guess to confirm.
- **Turning it on:** scheduled runs send nothing until the secrets below are set.
- **Placeholder people:** while `data/people.json` has `"placeholder": true`, the
  email says so.

## Set up the email

This repository is public, so never put an address or password in a file. Save
them under **Settings > Secrets and variables > Actions**, as repository secrets:

| Secret | Holds |
| --- | --- |
| `MAIL_USERNAME` | The address that sends the reminder |
| `MAIL_PASSWORD` | Its password. For Gmail, an [app password](https://support.google.com/accounts/answer/185833), not the normal one |
| `REMINDER_EMAILS` | Each person's `id` from `data/people.json` and their address |

`REMINDER_EMAILS` looks like this:

```json
{ "person-1": "first@example.com", "person-2": "second@example.com" }
```

The sender is assumed to be Gmail. For another provider, add a repository
**variable** named `MAIL_HOST` with its mail server, which must accept a
password over SSL on port 465.

## Try it

On your computer, without sending anything:

```sh
python3 scripts/cleaning_reminder.py --today 2026-12-25
python3 -m unittest discover tests
```

On GitHub, open **Actions > Cleaning reminder > Run workflow**. It only shows the
text unless you tick the box to send the emails.

GitHub turns off scheduled workflows in a public repository after 60 days
without activity. If that happens, turn it back on from the Actions tab.
