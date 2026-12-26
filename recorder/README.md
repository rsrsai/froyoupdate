# Recorder

A small [Cloudflare Worker](https://developers.cloudflare.com/workers/) that lets
people without a GitHub account save to this repository. The page links to its
forms, and each save is a commit.

```text
Mark as cleaned → /        everyone on the allow list → data/cleanings/<week>.json
Edit            → /edit    admin only                 → data/cleanings/<week>.json
Plan this week  → /plan    admin only                 → data/schedule.json
Change people   → /people  admin only                 → data/people.json, and the allow list
```

People sign in with their email address and a code that is sent to it, through
[Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/).
Only addresses on the allow list get a code. Nobody can sign up.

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
3. **Add two secrets.** In the new service, open **Settings**, find **Variables and
   Secrets**, and add these with the type **Secret**. Then choose **Deploy**.

   | Name | Value |
   | --- | --- |
   | `GITHUB_TOKEN` | The token from step 1 |
   | `ADMIN_EMAILS` | The admin's email address. Separate several with commas |

   The type matters: with **Text**, anyone who can open the Cloudflare account can read
   the values. Never put the token or an email address in a file here, because this
   repository is public.
4. **Turn on sign-in.** See below. Until then, every page says "Sign-in needed".
5. **Connect the page.** Set `RECORDER_URL`, in the script near the end of `index.html`, to that
   address, without a slash at the end. The page then shows its **Mark as cleaned**
   and planning links.

When the token expires, saving stops until you make a new one and replace
`GITHUB_TOKEN` in the same place.

Saving a cleaning or a plan changes `main` too, and would deploy the service again each time. To
deploy only when the service itself changes, set its
[build watch path](https://developers.cloudflare.com/workers/ci-cd/builds/build-watch-paths/)
to `recorder/*, wrangler.toml`.

If you prefer a terminal, run `npx wrangler@4 deploy` at the top of the repository, then
`npx wrangler@4 secret put <name>` for each secret.

## The addresses

| Address | Shows | Set in |
| --- | --- | --- |
| `froyocrew.com` | The main page | Cloudflare, the `froyo-page` service's **Domains** tab |
| `forms.froyocrew.com` | These forms | Cloudflare, the `froyo-recorder` service's **Domains** tab |

The main page has its own service, `froyo-page`. Its settings are in `page/wrangler.toml`, its
deploy command is `npx wrangler deploy -c page/wrangler.toml`, and its build watch path is
`index.html, page/*, .assetsignore`. `.assetsignore` lists what it publishes.

The data is not part of that. Two routes, `froyocrew.com/data/*` and `www.froyocrew.com/data/*`,
send those addresses to `froyo-recorder`, which reads the files from this repository. A save
therefore shows on the page within about 20 seconds, without deploying anything. The copy of `data/`
that `froyo-page` publishes is only as new as its last deploy, and is not shown while the routes exist.

GitHub Pages stays on, with `froyocrew.com` as its custom domain, only so that the old `github.io`
address leads here.

A new address for the forms must first be added as a public hostname to the application under
**Turn on sign-in**. Without that, every page there says "Sign-in needed".

The old addresses lead to the new ones. GitHub does that for the main page. For the forms, the
service does it, from `OLD_HOST` to `FORMS_ADDRESS` in `wrangler.toml`. Leave the `workers.dev`
address on and in the sign-in application, or saved links to it stop working.

## Turn on sign-in

1. **Start Zero Trust.** In the [Cloudflare dashboard](https://dash.cloudflare.com/),
   open **Zero Trust**, choose a team name and the **Free** plan. Cloudflare asks for
   payment details on this plan too, but
   [doesn't charge for it](https://developers.cloudflare.com/cloudflare-one/setup).
   It covers 50 people.
2. **Turn on emailed codes.** In **Zero Trust**, open **Integrations**, then **Identity
   providers**. If **One-time PIN** is not listed, choose **Add new identity provider**
   and add it.
3. **Protect the forms.** In **Zero Trust**, open **Access controls**, then
   **Applications**, and add a **self-hosted** application. Its public hostname is the
   service's whole address, such as `froyo-recorder.<you>.workers.dev`, with no path. Give
   it a policy with the action **Allow** that includes only **Emails**, and list the admin
   and everyone who cleans. Don't allow a whole domain such as `gmail.com`: that would
   let in everyone who has an address there.
4. **Connect the service.** Set `ACCESS_TEAM` and `ACCESS_AUD` in `wrangler.toml`. The
   file says what they are. The service checks that each visitor was signed in by exactly
   this application. If you delete the application and make it again, `ACCESS_AUD` changes.
5. **Try it** in a private window. The admin sees all the tabs, and everyone else
   only **Record**. An address that isn't on the list never gets a code, although
   the sign-in page doesn't say so.

To change the admin, edit `ADMIN_EMAILS`; the admin has to be on the allow list too.

## Add and remove people

The admin does this on `/people`, with a short name and an email address for each person.
An address added there goes onto the policy's allow list, so that person can sign in right
away. Someone removed there is shut out within about a minute, even while signed in.
Addresses never go into this repository: which person has which address is kept in a
Cloudflare key-value store, which the first deploy creates.

This needs a secret named `ACCESS_TOKEN`, next to the others. It is a
[Cloudflare API token](https://dash.cloudflare.com/profile/api-tokens) for this account
only, with the one permission **Access: Apps and Policies**, **Edit**. Without it, the
page changes only names, and the allow list can be changed only in Cloudflare.
`ACCESS_ACCOUNT` in `wrangler.toml` is the account's id. If the application has several
policies, the page changes the first one that allows specific emails.

People sign in again when their session ends. To make that less often, open the
application under **Zero Trust**, **Access**, **Applications**, and set a longer session
duration, such as one month. Someone you remove in Cloudflare instead of on `/people` can
stay signed in until then, unless you also revoke their session there.

## What it accepts

- Anyone who can sign in can record for anyone on the list. The record shows who
  they said cleaned, which is not proof. It also shows who last saved it, by the short name
  that their email is linked to on `/people`. Records are public, so the email itself is never in them.
- Every form says what still has to be filled in, and saves nothing until then. Typing initials
  for someone else is optional, and so is leaving a machine out of a plan.
- The start and end time are required, except when correcting a cleaning that was saved without
  them. Tapping an empty one fills in the current time. An end
  time can be past midnight, up to 6 hours after the start.
- The machine and person must be in the data files. The date can be today or up
  to 90 days ago, and does not need to be in the plan.
- Several people can share a machine, in the plan and in a record.
- Each machine has one record per week, and recording never overwrites it. The admin
  can correct or remove a record of any age with the edit form. Git keeps the old version.
- A plan can be saved for this week and the year ahead. Saving replaces that week's
  plan and leaves the other weeks alone. Machines already cleaned that week are not offered,
  and keep what was planned for them. A plan names no people, because
  anyone can clean. An older plan keeps the people it had, but nothing shows them.
- Names are initials or a first name, up to 20 characters, without contact details.
  The admin can change them, add people, and clear a name to stop offering it. A
  changed name also shows on saved plans and cleanings.
- Anyone who records can type initials that are not on the list. That person is then added to it.
- Each person gets about 20 requests a minute.
- A form sent from another website is refused, so a link elsewhere can't save in your name.

The token can change any file in the repository except workflows, so it stays in
Cloudflare as a secret and is never sent to the browser.

## Next week's plan

The service fills in next week's plan every night, and again after each saved cleaning, so
that the page and the reminder always have one.

- It takes as many machines as the latest planned week before it had, starting with those
  cleaned longest ago. A machine without a recent cleaning comes first.
- It names no people. Anyone can clean a machine and record it.
- Once the admin saves that week on `/plan`, it is never changed again, even if it was cleared.
- **Fill in from past cleanings** on `/plan` suggests such a plan for any week, without saving it.

## The links

```text
<address>/?machine=machine-1&person=person-1&cleaned_on=2026-12-16
<address>/plan?week=2026-12-28
<address>/people
<address>/edit?week=2026-12-28&machine=machine-1
```

Every page has tabs for the forms that you can use and the main page. `/edit` without parameters
lists the saved cleanings to choose from. The other parameters are optional and only
prefill the form.
Repeat `person` to tick several people.

## Tests

`node --test recorder/test/recorder.test.mjs`, from the top of the repository,
needs only Node.js. It uses a stand-in for GitHub and changes nothing real.
