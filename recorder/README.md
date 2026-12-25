# Recorder

A small [Cloudflare Worker](https://developers.cloudflare.com/workers/) that lets
people without a GitHub account save to this repository. The page links to its
forms, and each save is a commit.

```text
Mark as cleaned → /      cleaners' code → data/cleanings/<week>.json
Edit            → /edit  planner's code → data/cleanings/<week>.json
Plan this week  → /plan  planner's code → data/schedule.json
Change people   → /people  planner's code → data/people.json
```

## Set it up

You need a free [Cloudflare account](https://dash.cloudflare.com/sign-up). Everything
is done in the browser, once this folder and the data files are on `main`.

1. **Get a GitHub token.** [Create a fine-grained token](https://github.com/settings/personal-access-tokens/new).
   Under **Repository access**, choose **Only select repositories** and this
   repository. Under **Permissions**, give **Contents** read and write, and nothing
   else. Keep the page open, because the token is shown only once.
2. **Create the service.** In the [Cloudflare dashboard](https://dash.cloudflare.com/),
   open **Workers & Pages**, choose **Create application**, then **GitHub**, and pick
   this repository. Name it `froyo-recorder`, leave the root directory and the build
   command empty, and choose **Save and Deploy**.
3. **Add three secrets.** In the new service, open **Settings**, find **Variables and
   Secrets**, and add these with the type **Secret**. Then choose **Deploy**.

   | Name | Value |
   | --- | --- |
   | `GITHUB_TOKEN` | The token from step 1 |
   | `RECORD_CODE` | A code to give to the cleaners |
   | `PLAN_CODE` | A different code, for whoever plans the weeks |

   The type matters: with **Text**, anyone who can open the Cloudflare account can read
   the values. Each code needs at least 12 characters and should be hard to guess. Never put
   the token or the codes in a file here.
4. **Try it.** Open the service's address, such as
   `https://froyo-recorder.<you>.workers.dev`. It should show the form. Before the
   secrets are added, it says "Not set up yet".
5. **Connect the page.** Set `RECORDER_URL`, in the script near the end of `index.html`, to that
   address, without a slash at the end. The page then shows its **Mark as cleaned**
   and planning links.

To change a code, for example when someone leaves, edit its secret in the same
place. When the token expires, saving stops until you make a new one and replace
`GITHUB_TOKEN`.

Cloudflare rebuilds the service whenever `main` changes, which includes every saved
record. To rebuild only when the service itself changes, set its
[build watch path](https://developers.cloudflare.com/workers/ci-cd/builds/build-watch-paths/)
to `recorder/*, wrangler.toml`.

If you prefer a terminal, run `npx wrangler@4 deploy` at the top of the repository, then
`npx wrangler@4 secret put <name>` for each secret.

## What it accepts

- Anyone with the cleaners' code can record for anyone on the list. The record shows who
  they said cleaned, which is not proof.
- The machine and person must be in the data files. The date can be today or up
  to 90 days ago, and does not need to be in the plan.
- Several people can share a machine, in the plan and in a record.
- Each machine has one record per week, and recording never overwrites it. The planner
  can correct or remove a record of any age with the edit form. Git keeps the old version.
- A plan can be saved for this week and the year ahead. Saving replaces that week's
  plan and leaves the other weeks alone. A machine can be planned before you know who
  will clean it.
- Names are initials or a first name, up to 20 characters, without contact details.
  The planner can change them, add people, and clear a name to stop offering it. A
  changed name also shows on saved plans and cleanings.
- A cleaner can type initials that are not on the list. That person is then added to it.
- Each visitor address gets about 20 requests a minute, to slow down guessing.

The token can change any file in the repository except workflows, so it stays in
Cloudflare as a secret and is never sent to the browser.

## The links

```text
<address>/?machine=machine-1&person=person-1&cleaned_on=2026-12-16
<address>/plan?week=2026-12-28
<address>/people
<address>/edit?week=2026-12-28&machine=machine-1
```

Every page has tabs for the four forms and the main page. `/edit` without parameters
lists the saved cleanings to choose from. The other parameters are optional and only
prefill the form.
Repeat `person` to tick several people.

## Tests

`node --test recorder/test/recorder.test.mjs`, from the top of the repository,
needs only Node.js. It uses a stand-in for GitHub and changes nothing real.
