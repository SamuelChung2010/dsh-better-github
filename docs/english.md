# DSH Better GitHub

Use the **GitHub** entry in the DeepSeek Harness sidebar to browse issues, pull requests and releases for your workspace. Prepare an agent task from a discussion, review comment or failed check, then edit the draft before sending it. The plugin uses the host theme, language, dialogs, native session references and agent approval controls.

[中文](../README.md) · [Screenshots and acceptance notes](verification.md) · [Agent tools](tools.md)

## Install

Tested with DeepSeek Harness **0.4.0-rc.1** on Windows, with compatibility paths for 0.3.0-rc.5 and 0.3.0-rc.4. Install Git and [GitHub CLI](https://cli.github.com/) 2.81.0 or newer on the DSH host. If you already have a working gh login, the plugin reuses it. Otherwise run `gh auth login --hostname github.com --web` in a terminal.

Start the desktop app once to initialize its profile, then fully exit DSH. Install GitHub Release 0.5.0.

```sh
dsh plugin --profile desktop add "https://github.com/SamuelChung2010/dsh-better-github/releases/download/v0.5.0/dsh-better-github-0.5.0.tgz"
```

You can also install this version from [npm](https://www.npmjs.com/package/dsh-better-github).

```sh
dsh plugin --profile desktop add dsh-better-github@0.5.0
```

For Web, replace `desktop` with `web`. To download the [archive](https://github.com/SamuelChung2010/dsh-better-github/releases/download/v0.5.0/dsh-better-github-0.5.0.tgz) without installing it, use PowerShell on Windows.

```powershell
curl.exe -fsSL -o dsh-better-github-0.5.0.tgz https://github.com/SamuelChung2010/dsh-better-github/releases/download/v0.5.0/dsh-better-github-0.5.0.tgz
```

Verify the [SHA-256 digest](https://github.com/SamuelChung2010/dsh-better-github/releases/download/v0.5.0/dsh-better-github-0.5.0.tgz.sha256) before installing the local file from the download directory.

```powershell
Get-FileHash -Algorithm SHA256 .\dsh-better-github-0.5.0.tgz
dsh plugin --profile desktop add "file:$($PWD.Path.Replace('\', '/'))/dsh-better-github-0.5.0.tgz"
```

On macOS or Linux, replace `curl.exe` with `curl` and install with `dsh plugin --profile desktop add "file:$PWD/dsh-better-github-0.5.0.tgz"`. These systems have not been tested on hardware.

Restart DSH. Look under installed plugins and open **GitHub** in the sidebar or under **More**. There is no account button in the composer. If migrating from `dsh-gh`, disable the old plugin to avoid duplicate capabilities. The new plugin uses `bgh_*` names and does not read, copy or remove old plugin credentials.

Workspace compatibility: on DSH 0.4 the plugin resolves the selected workspace's default-environment main directory, while older hosts use the legacy workspace path. Multi-folder workspaces currently use that main directory rather than following a session into a secondary folder. An unresolved workspace never borrows another configured directory's repository.

## Review and troubleshoot

- Use `/github-pr` or the **+** menu to quote a PR with its branches, revision, status, change counts and description excerpt.
- Filter loaded **Threads** by resolution or age. Hand one to the agent for an approval-gated reply or resolution.
- In **Re-review**, select your submitted review or a PR commit. Mark the current revision when finished. Choose again if history changed. Opening a PR never marks it reviewed.
- Open **Actions** or follow a failed check to a run. Inspect jobs, steps and the log tail. Masking can miss secrets. Check the excerpt before sharing. This panel cannot rerun or dispatch workflows.
- Use **Commits** for branch history and comparisons. Save the current repository in the picker. The host stores favorites and review marks per account. Recent selections stay in the current window.

## Find and browse repositories

Search by name or enter `owner/repo` in the top bar. When a workspace has no GitHub remote, the panel lists repositories available to the current account. Open **Code** to browse files, switch branches and read the README. GitHub attachments and repository images load as they approach the viewport. Click to load images from third-party sites.

Click **Star** or **Starred** in the repository header or search results to change your GitHub star immediately. You can also clone a repository, fork it to your account or create a personal repository. New repositories default to private. Creating one does not upload local files.

## Work with a repository

- Choose **+ → Import GitHub issue** or use `/github-issue` in the composer. Switch repositories or states, type keywords or `#128`, or paste a full issue URL from the configured host. Use the arrow keys and Enter to select. Hover over the [native quote](screenshots/issue-quote-dark.png) to inspect or remove it. Your draft stays editable until you send it.

- Use the repo name next to the heading to select a public or private repository. Enter an exact `owner/repo` or search by name. Switching the browsing target leaves local Git untouched.
- Select **Issues** or **Pull requests** and use the state, assignment and sort filters. Enter `#128` to open a number, or a keyword and Enter to open a matching item. Escape clears the search.
- Create, edit, comment, close and reopen issues. Manage labels and assignees. Use Markdown preview to read formatted text. **Preview changes** separately shows the account, target and exact fields for confirmation.
- Open PRs from pushed branches, including drafts. Edit, comment, close or reopen, inspect file patches, reviews and checks, then review or merge an eligible revision. Inline review submission is available through the agent tool.
- Use **Hand off to agent** to prepare a draft, never sent automatically. Keep the object heading and URL together to retain the native reference. A context menu on supported assistant links also opens the panel. With a different workspace you can review the draft first. With no matching workspace you can copy it.

## Permissions and privacy

Account commands change the local gh login for all clients and must be run in your terminal. Click **Refresh** afterwards. Environment-backed logins must be managed outside DSH. The [gh credential store](https://cli.github.com/manual/gh_auth_login) may fall back to plaintext when the OS credential store is unavailable.

Star changes take effect on click. Other remote changes require panel confirmation or native DSH agent approval. To disable plugin writes set `readOnly: true` under the `dsh-better-github` entry in the profile's `cordis.patch.yml`. Other plugins and shell tools retain their own permissions. A lost response does not establish whether GitHub applied a change. Copy the draft and check the repository before trying again. Treat all external text as untrusted and check private material before sharing it with the configured model.

## Update or remove

Exit DSH and run `dsh plugin --profile desktop remove dsh-better-github`, substituting the profile in use. To update, run the install command with the new version, review custom settings, and restart. To uninstall, remove any custom settings you added. Existing DSH messages and your gh login remain intact.

## Build locally

Use Node.js 22.19 or newer. Run `npm ci`, `npm run typecheck`, `npm run test:all` and `npm run pack:local`. Additional checks use an isolated local DSH instance and fake repositories. No real GitHub write was part of acceptance.

Based on [contraliz/dsh-gh](https://github.com/contraliz/dsh-gh) by Ethan Qin. [MIT](../LICENSE) · [Third-party notices](../THIRD_PARTY_NOTICES.md). Independently maintained.
