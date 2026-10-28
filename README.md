# dsh-gh

GitHub for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness): sign in once, then let the agent
work with pull requests, commits, pushes, and any repository the account can see — the same workflow the GitHub
plugin gives you in Codex.

- **Sign in inside the plugin** — GitHub CLI login, OAuth device flow, or a pasted personal access token.
- **Pull requests** — list open/closed PRs and read metadata, files, diffs, checks, reviews, and review threads;
  create, update, review with inline comments on diff lines, comment, and merge.
- **Commits** — history, single commits with patches, and comparisons between refs.
- **Push changes** — `gh_push_files` commits file contents straight to a remote branch through the Git Data API
  (no clone needed), and `gh_git_push` pushes the workspace branch.
- **Browse any repository** — repositories, trees, files, and code/issue/PR/commit search across GitHub.
- **Issues and Actions** — read, create, and update issues; inspect runs, logs, and rerun workflows.
- **Approval-gated writes** — every mutation asks the user first and can be restricted by an allowlist; reads
  never prompt.

## Requirements

- DeepSeek Harness `0.2.1` or newer.
- The [GitHub CLI](https://cli.github.com/) (`gh`) on `PATH`. The plugin uses it as its execution layer, so it
  inherits `gh`'s authentication, pagination, and enterprise-host support.
- Node.js 22.19 or newer (only for building from source).

## Install

Install straight from the repository:

```sh
dsh plugin --profile desktop add github:contraliz/dsh-gh
```

Or from a local checkout:

```sh
git clone https://github.com/contraliz/dsh-gh
dsh plugin --profile desktop add link:$PWD/dsh-gh
```

From the Plugins page: **Settings → Plugins → Install plugin**, and paste `github:contraliz/dsh-gh`. The package
is not on npm yet; once it is, `dsh plugin --profile desktop add dsh-gh` will work the same way.

Restart DSH after installing. A GitHub button appears at the left of the chat composer.

## Connecting an account

Click the GitHub button and pick one of:

| Method | What it does |
| --- | --- |
| **Use the GitHub CLI login** | Adopts the credential `gh auth login` already stored on this machine. |
| **Sign in with a browser** | Runs the OAuth device flow: the panel shows a code, you approve it on GitHub. Needs `oauthClientId`. |
| **Paste a personal access token** | Validates the token and stores it in the DSH credential store. |

The token is stored in the DSH credentials seam when the host provides one, otherwise in
`$DSH_HOME/.dsh-gh/auth.json` with `0600` permissions. It is never returned to the browser, written to a tool
result, or included in a log line.

For the browser flow, register an OAuth App (Settings → Developer settings → OAuth Apps), enable **Device flow**,
and put its client id in the profile configuration:

```yaml
- id: dsh-gh
  name: 'dsh-gh'
  config:
    oauthClientId: Iv23li...
```

## Configuration

| Field | Default | Meaning |
| --- | --- | --- |
| `host` | `github.com` | GitHub host; set a hostname for GitHub Enterprise. |
| `authSources` | `['stored', 'gh', 'env']` | Credential lookup order. |
| `tokenEnv` | `GITHUB_TOKEN` | Environment variable consulted by the `env` source. |
| `oauthClientId` | `''` | OAuth App client id for the device flow. |
| `oauthScopes` | `repo, read:org, workflow, read:user` | Scopes requested by the device flow. |
| `workspaceDir` | session cwd | Fallback working directory for git calls. |
| `allowedActions` | `['*']` | Write actions the approval gate permits. |
| `readOnly` | `false` | Register only read tools: pure writes are absent, while `gh_workflow` and `gh_api` stay and refuse their own mutations. |
| `maxReadChars` | `40000` | Cap on text returned by one read. |
| `maxDiffChars` | `60000` | Cap on diff/patch text. |
| `commandTimeoutMs` | `60000` | Timeout for one `gh` invocation. |
| `showLoginUi` | `true` | Register the composer button, overlay, and settings card. |

Write action names: `pr.create`, `pr.update`, `pr.review`, `pr.comment`, `pr.merge`, `issue.create`, `issue.update`,
`push.files`, `push.git`, `workflow`, `api.write`.

## Tools

| Tool | Purpose |
| --- | --- |
| `gh_account` | Connected login, host, scopes, credential source, profile. |
| `gh_repo` | View, list, or search repositories. |
| `gh_file` | Read a file or list a directory at any ref. |
| `gh_tree` | Repository tree at a ref. |
| `gh_search` | Search code, issues, PRs, commits, or repositories. |
| `gh_commit` | Get a commit, list history, or compare refs. |
| `gh_pr` | List pull requests (`action: "list"`) or read one (`action: "read"`): metadata, files, diff, checks, reviews, threads, comments. |
| `gh_pr_create` | Open a pull request. |
| `gh_pr_update` | Edit, toggle draft, change reviewers or labels. |
| `gh_pr_review` | Approve, comment, or request changes with optional inline `comments`; resolve threads. |
| `gh_pr_comment` | Conversation comment on a PR. |
| `gh_pr_merge` | Merge with merge/squash/rebase. |
| `gh_issue` / `gh_issue_create` / `gh_issue_update` | Read, create, and update issues. |
| `gh_push_files` | Commit file changes to a branch without a clone. |
| `gh_git_push` | Push the workspace branch with the connected credential. |
| `gh_checks` | CI checks for a PR or ref. |
| `gh_workflow` | List/view runs, read logs, rerun, dispatch. Reads never prompt. |
| `gh_api` | Escape hatch for any REST endpoint; non-GET methods ask. |

## Security model

- The token is injected into child processes through `GH_TOKEN`, never on a command line.
- `git push` uses a one-shot `GIT_ASKPASS` helper that reads the token from the child environment, so it never
  appears in `ps`, `.git/config`, or captured output.
- Captured `gh`/`git` output is redacted before it reaches a tool result.
- Writes pass through the host's `tools/pre-execute` approval gate, classified per action: `gh_workflow`
  `rerun`/`dispatch` and non-GET `gh_api` prompt, while `logs`, `list-runs`, and GET calls do not. `readOnly`
  removes pure writes entirely and leaves the mixed tools refusing their own mutations.
- `gh_git_push` uses `--force-with-lease` instead of `--force`, and only when the caller asks for it.

## Development

```sh
npm install
npm run build          # tsc + client bundle validation
npm test               # unit tests (no network)
DSH_GH_E2E=1 npm run test:e2e   # real GitHub tests against DSH_GH_E2E_REPO
```

Commit the rebuilt `dist/` and `lib/` output with the source change; the repository ships the built artifacts so a
profile install works without a build step.

The host half is TypeScript with no runtime dependency on `@deepseek-ai/*` packages, so it loads from a profile
install without the official packages being resolvable. The browser half is a hand-written
`window.__ModuleLoader__.load()` bundle in `lib/client.js`.

## Relationship to the Codex GitHub plugin

Codex's GitHub plugin is a connector: ChatGPT owns the OAuth grant and the connector exposes 91 tools. This plugin
is the DeepSeek Harness equivalent with the same capabilities, but the credential belongs to the plugin, the tool
surface is consolidated to 20 tools to protect the context window, and every write is approval-gated.

## License

MIT
