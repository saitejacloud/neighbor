# Publishing neighbor (steps for Sai)

Status 8 Dec 2026: on Sai's go, the build assistant pushed `main` to
https://github.com/saitejacloud/neighbor (main only, no tags, no force) and deployed the 11 Workers
to his Cloudflare account on `neighbor-agents.workers.dev` (`neighbor` was taken). Try it at
https://neighbor-asker.neighbor-agents.workers.dev/. Nothing is posted on Devpost; that needs its own go.
Everything below happens on your personal GitHub (`saitejacloud`), Cloudflare and Devpost
accounts, not on any employer account.

## 0. Before you publish (already done, rerun if the code changed)

- Secrets scan of the whole git history and the working tree: gitleaks 8.30.1, no real findings (`docs/publish-checks.md`).
- No employer or customer names in the tree or history. All data, companies and names are invented.
- `LICENSE` is Apache-2.0; `NOTICE` and `THIRD_PARTY.md` list the copyright holder (Sai Teja Dodda) and every dependency.
- `npm ci && npm test` passes from a fresh clone.
- `docs/demo-script.md` is a **draft**; you rewrite the narration in your own words before recording.

## 1. Create the empty repository on GitHub

1. Sign in at https://github.com as `saitejacloud`.
2. Click the **+** at the top right → **New repository**.
3. **Owner:** `saitejacloud`. **Repository name:** `neighbor`.
4. **Description:** `neighbor: a minimal-disclosure "is it just us?" protocol for open agentic websites (Open Agentic Web Challenge entry).`
5. Choose **Public**.
6. Leave **all three** boxes empty: **Add a README file: off**, **Add .gitignore: None**, **Choose a license: None**.
   (They already exist in the repo; adding them on GitHub would create a second root commit and the push would be rejected.)
7. Click **Create repository**. You get a page titled "Quick setup" with an empty repo. Stop there.

## 2. Pick one way to put the code there

### Option A (you push from your own computer)

The build assistant prepares a git bundle file, `common-cause.bundle` (main branch only,
verified to clone). Ask it to copy the file to a folder on your PC. Then, in a terminal (Git
installed) in that folder:

```shell
git clone common-cause.bundle neighbor
cd neighbor
git remote set-url origin https://github.com/saitejacloud/neighbor.git

# Your own identity for every commit from now on (the earlier commits keep the neutral
# author "common-cause-dev"; BUILD_LOG.md says so. History was rewritten once, with your approval,
# only to drop an employer reference; authors and dates were kept):
git config user.name  "Sai Teja Dodda"
git config user.email "<your-id>+saitejacloud@users.noreply.github.com"

git log --oneline | head -3      # expect the SHA I give you at the top
git push -u origin main          # pushes only the main branch
```

- Your noreply address is on GitHub: profile photo → **Settings** → **Emails** → "Keep my email
  addresses private" shows `<number>+saitejacloud@users.noreply.github.com`. Use that, not a work address.
- On the first push, Git Credential Manager opens a browser to sign in to GitHub. Sign in as `saitejacloud`.
- Do not push other branches or tags. Open https://github.com/saitejacloud/neighbor and check the file list and the license badge.

### Option B (I push, with a token limited to this one repo)

1. On GitHub: profile photo (top right) → **Settings** → left sidebar, at the bottom **Developer settings**
   → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
2. **Token name:** `neighbor-push`. **Expiration:** **Custom**, about 60 days out (a date near 1 Feb 2027).
3. **Resource owner:** `saitejacloud`.
4. **Repository access:** **Only select repositories** → choose `saitejacloud/neighbor`. (The repo must exist first, step 1.)
5. **Permissions** → **Repository permissions** → **Contents:** **Read and write**. Leave everything else "No access"
   (**Metadata: Read-only** is added automatically and is fine).
6. Click **Generate token** and copy it (shown once).
7. Give it to me through the secure secret request in the chat, never pasted as plain text. Say "go" when the repo exists and the token is shared.
8. I will run `git push -u origin main` (main only, no force, no tags) and report the result.
9. Afterwards delete the token: **Settings → Developer settings → Fine-grained tokens →** the token → **Delete**, or keep it
   until the Cloudflare/Devpost work is finished if you want me to push fixes. It expires on its own.

## 3. After the push (GitHub, optional but useful)

- Repo page → the gear next to **About**: add the description, the topics `mcp`, `agentic-web`,
  `privacy`, `prio3`, `secure-aggregation`, and tick nothing else.
- **Settings → General →** turn off Wikis and Projects if you do not use them.
- Do not post in the challenge forum or Discussions until you decide to (I never post for you).

## 4. Cloudflare (hosting)

See `docs/hosting-cloudflare.md` for the recommended design and the exact clicks (about 15 minutes).
Nothing is deployed until you say go.

## 5. Devpost (only you can do these)

Registration is done. You need to:

1. Open the Open Agentic Web Challenge page on Devpost while signed in, and click the button that starts a
   project/submission (the label differs; it is on the challenge page's "Enter a submission" or "My project" area).
2. **Project name:** neighbor. **Tagline:** `Status pages answer "is it down?" neighbor answers "is it wrong?"`
3. **Story/description:** I will give you text from the README (problem, what it does, how it was built, limits). Edit it in your own words.
4. **Built with:** Node.js, JavaScript, MCP, Prio3 (Divvi Up VDAF), Cloudflare Workers, the agentic-web runtime.
5. **Try it out links:** the live asker URL (after hosting) and `https://github.com/saitejacloud/neighbor`.
6. **Image gallery:** screenshots from `evidence/s5/`. **Video:** the YouTube link (Thu 7 Jan), recorded in your own voice.
7. Read the challenge rules for any required fields (for example an AI-use disclosure; `BUILD_LOG.md` is the honest record)
   and fill them. Save as draft.
8. **Submit yourself** on Fri 8 Jan. The hard deadline is Mon 11 Jan 10:00 am CT. I never click Submit.
