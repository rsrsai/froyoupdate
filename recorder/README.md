# Recorder

A small [Cloudflare Worker](https://developers.cloudflare.com/workers/) that lets
people without a GitHub account record a cleaning. The page links to it, it shows
a form, and it saves each record as a commit to `data/cleanings/`.

```text
Mark as cleaned → form, with the shared code → commit to data/cleanings/<week>.json
```

## Set it up

You need a free Cloudflare account and [Node.js](https://nodejs.org/). The data
files must already be on `main`.

1. [Create a fine-grained GitHub token](https://github.com/settings/personal-access-tokens/new).
   Under **Repository access**, choose **Only select repositories** and this
   repository. Under **Permissions**, give **Contents** read and write, and nothing else.
   When the token expires, recording stops until you repeat this step and step 3.
2. Think of a code for the cleaners: at least 12 characters, and hard to guess.
3. From this folder, run these commands. Paste the token and the code when asked,
   and never put either of them in a file here.

   ```sh
   npx wrangler@4 login
   npx wrangler@4 deploy
   npx wrangler@4 secret put GITHUB_TOKEN
   npx wrangler@4 secret put RECORD_CODE
   ```

4. `deploy` prints the address, such as `https://froyo-recorder.<you>.workers.dev`.
   Open it and record a real cleaning to check that it works.
5. Set `RECORDER_URL`, near the top of `assets/app.js`, to that address. The page
   then shows its **Mark as cleaned** links.

To change the code, for example when someone leaves, run the last command again.

## What it accepts

- Anyone with the code can record for anyone on the list. The record shows who
  they said cleaned, which is not proof.
- The machine and person must be in the data files. The date can be any day from
  `startWeek` in `data/rotation.json` up to today.
- Each machine has one record per week, and a record is never overwritten. To
  correct one, edit its file in `data/cleanings/`.
- Each visitor address gets about 20 requests a minute, to slow down guessing.

The token can change any file in the repository except workflows, so it stays in
Cloudflare as a secret and is never sent to the browser.

## The link

```text
<address>?machine=machine-1&person=person-1&cleaned_on=2026-12-16
```

All three are optional and only prefill the form.

## Tests

`node --test recorder/test/recorder.test.mjs`, from the top of the repository,
needs only Node.js. It uses a stand-in for GitHub and changes nothing real.
