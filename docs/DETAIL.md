## Start in a workspace

1. Install GitHub CLI 2.81 or later on the DSH host. If needed, sign in with `gh auth login --web`.
2. Select **GitHub** in the sidebar. Check the account and select the repository beside the heading to switch projects.
3. Choose Issues or Pull requests. Search by keyword, or enter `#128` and press Enter to open an item.
4. In Releases, filter loaded versions by title or tag. Expand a release to read notes and open attachments.

## Find and browse repositories

Search by name or enter `owner/repo` in the top bar. When a workspace has no GitHub remote, the panel lists repositories available to the current account. Open **Code** to browse files, switch branches and read the README. GitHub attachments and repository images load as they approach the viewport. Click to load images from third-party sites.

Click **Star** or **Starred** in the repository header or search results to change your GitHub star immediately. You can also clone a repository, fork it to your account or create a personal repository. New repositories default to private. Creating one does not upload local files.

## Review and troubleshoot

- Use `/github-pr` or the **+** menu to quote a PR with its branches, revision, status, change counts and description excerpt.
- Filter loaded **Threads** by resolution or age. Hand one to the agent for an approval-gated reply or resolution.
- In **Re-review**, select your submitted review or a PR commit. Mark the current revision when finished. Choose again if history changed. Opening a PR never marks it reviewed.
- Open **Actions** or follow a failed check to a run. Inspect jobs, steps and the log tail. Masking can miss secrets. Check the excerpt before sharing. This panel cannot rerun or dispatch workflows.
- Use **Commits** for branch history and comparisons. Save the current repository in the picker. The host stores favorites and review marks per account. Recent selections stay in the current window.

## Work with an agent

Choose **+ → Import GitHub issue** in a conversation or use `/github-issue`. Search by keyword, enter `#128` or paste an issue URL. Select a result to add a removable quote to the current draft. You decide when to send it.

**Hand off to agent** prepares an editable DSH draft. You can also start with an individual comment, review or failing check. Verify the workspace and quoted content before sending. Keep the heading and URL together to return to GitHub from the sent message.

## Publish changes

Check the account, destination and proposed changes before confirming a write. Agent writes require DSH approval. Switching accounts or signing out affects other programs using the same local gh credentials.
