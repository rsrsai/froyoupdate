# Recorder

A small [Cloudflare Worker](https://developers.cloudflare.com/workers/) that lets
people without a GitHub account save to this repository. The page links to its two
forms, and each save is a commit.

```text
Mark as cleaned → /      cleaners' code → data/cleanings/<week>.json
Plan this week  → /plan  planner's code → data/schedule.json
```

## Set it up

You need a free Cloudflare account and [Node.js](https://nodejs.org/). The data
files must already be on `main`.

1. [Create a fine-grained GitHub token](https://github.com/settings/personal-access-tokens/new).
   Under **Repository access**, choose **Only select repositories** and this
   repository. Under **Permissions**, give **Contents** read and write, and nothing else.
   When the token expires, recording stops until you repeat this step and step 3.
2. Think of two different codes, one for the cleaners and one for whoever plans the
   weeks: at least 12 characters each, and hard to guess.
3. From this folder, run these commands. Paste the token and the codes when
   asked, and never put any of them in a file here.

   ```sh
   npx wrangler@4 login
   npx wrangler@4 deploy
   npx wrangler@4 secret put GITHUB_TOKEN
   npx wrangler@4 secret put RECORD_CODE
   npx wrangler@4 secret put PLAN_CODE
   ```

4. `deploy` prints the address, such as `https://froyo-recorder.<you>.workers.dev`.
   Open it and record a real cleaning to check that it works.
5. Set `RECORDER_URL`, near the top of `assets/app.js`, to that address, without a
   slash at the end. The page then shows its **Mark as cleaned** and planning links.

To change the code, for example when someone leaves, run its `secret put`
command again.

## What it accepts

- Anyone with the cleaners' code can record for anyone on the list. The record shows who
  they said cleaned, which is not proof.
- The machine and person must be in the data files. The date can be today or up
  to 90 days ago, and does not need to be in the plan.
- Each machine has one record per week, and a record is never overwritten. To
  correct one, edit its file in `data/cleanings/`.
- A plan can be saved for this week and the year ahead. Saving replaces that week's
  plan and leaves the other weeks alone. A machine can be planned before you know who
  will clean it.
- Each visitor address gets about 20 requests a minute, to slow down guessing.

The token can change any file in the repository except workflows, so it stays in
Cloudflare as a secret and is never sent to the browser.

## The links

```text
<address>/?machine=machine-1&person=person-1&cleaned_on=2026-12-16
<address>/plan?week=2026-12-28
```

Every parameter is optional and only prefills the form.

## Tests

`node --test recorder/test/recorder.test.mjs`, from the top of the repository,
needs only Node.js. It uses a stand-in for GitHub and changes nothing real.
