/** JSON values shared by the profile owner and the GitHub main panel. */
export declare const NOTES_PER_PAGE = 20;
export declare const MAX_PANEL_PAGES = 1000;
export type Kind = 'issue' | 'pr';
export type State = 'open' | 'closed' | 'merged';
export type Filter = 'all' | 'mine' | 'assigned' | 'review';
export type Sort = 'created' | 'updated' | 'comments';
export interface Repository {
    name: string;
    private: boolean;
    description: string;
    defaultBranch: string;
}
export interface Release {
    id: number;
    tag: string;
    name: string;
    author: string;
    date: string;
    draft: boolean;
    prerelease: boolean;
    body: string;
    truncated: boolean;
    assets: {
        name: string;
        size: number;
        url: string;
    }[];
    assetCount: number;
    url: string;
}
export interface Page<T> {
    items: T[];
    more: boolean;
    /** Search index total, where available. */
    total?: number;
    /** The search service cut the results short. */
    incomplete?: boolean;
}
export interface Entry {
    number: number;
    title: string;
    author: string;
    state: State;
    updatedAt: string;
    comments: number;
    labels: string[];
    assignees: string[];
    draft: boolean;
}
export interface Detail extends Entry {
    body: string;
    createdAt: string;
    /** Prevent writing a shortened body back to GitHub. */
    truncated: boolean;
    pull?: {
        sha: string;
        base: string;
        head: string;
        additions: number;
        deletions: number;
        files: number;
        mergeable: boolean | null;
        mergeStatus: string;
    };
}
export interface Commit {
    sha: string;
    title: string;
    author: string;
    date: string;
}
export interface Note {
    commit?: string;
    id: number;
    author: string;
    body: string;
    createdAt: string;
    truncated: boolean;
    state?: string;
    path?: string;
    line?: number;
}
export interface Change {
    path: string;
    previous?: string;
    status: string;
    additions: number;
    deletions: number;
    patch: string | null;
    truncated: boolean;
}
export interface Check {
    name: string;
    workflow: string;
    state: string;
    bucket: 'pass' | 'fail' | 'pending' | 'skipping' | 'cancel' | 'unknown';
    link?: string;
}
export interface Target {
    repo: string;
    kind: Kind;
    number: number;
}
export interface ListQuery {
    repo: string;
    kind: Kind;
    state: State | 'all';
    sort: Sort;
    filter: Filter;
    query: string;
    page: number;
}
export interface Thread {
    id: string;
    path: string;
    line?: number;
    resolved: boolean;
    outdated: boolean;
    patch: string;
    comments: {
        author: string;
        body: string;
    }[];
    truncated: boolean;
}
export interface Workflow {
    id: number;
    name: string;
    state: string;
    path: string;
}
export interface Run {
    id: number;
    name: string;
    branch: string;
    state: string;
    date: string;
}
export interface Job {
    id: number;
    name: string;
    state: string;
    steps: {
        name: string;
        state: string;
        start: string;
        end: string;
    }[];
}
export interface SourceEntry {
    name: string;
    sha: string;
    kind: 'folder' | 'file' | 'symlink' | 'submodule';
    size?: number;
}
export interface SourceFile {
    content: string | null;
    truncated: boolean;
    name?: string;
    path?: string;
}
export interface ReadParams {
    source: {
        repo: string;
        branch: string | null;
    };
    tree: {
        repo: string;
        sha: string;
    };
    blob: {
        repo: string;
        sha: string;
    };
    image: {
        repo: string;
        sha: string;
        path: string;
    };
    readme: {
        repo: string;
        sha: string;
    };
    branches: {
        repo: string;
        page: number;
    };
    history: {
        repo: string;
        sha: string | null;
        page: number;
    };
    workflows: {
        repo: string;
        page: number;
    };
    runs: {
        repo: string;
        workflow: number;
        page: number;
    };
    jobs: {
        repo: string;
        run: number;
        page: number;
    };
    log: {
        repo: string;
        job: number;
    };
    commits: Target & {
        page: number;
    };
    compare: {
        repo: string;
        base: string;
        head: string;
        page: number;
    };
    threads: Target & {
        cursor: string | null;
    };
    releases: {
        repo: string;
        page: number;
    };
    repos: {
        query: string;
        page: number;
        scope?: 'mine' | 'public';
    };
    repository: {
        repo: string;
    };
    list: ListQuery;
    detail: Target;
    notes: Target & {
        section: 'comments' | 'reviews' | 'inline';
        page: number;
    };
    files: Target & {
        page: number;
    };
    checks: Target;
    labels: {
        repo: string;
        page: number;
    };
    assignees: {
        repo: string;
        page: number;
    };
}
export interface ReadResults {
    source: {
        branch: string;
        description: string;
        head: (Commit & {
            tree: string;
        }) | null;
    };
    tree: {
        entries: SourceEntry[];
        truncated: boolean;
    };
    blob: SourceFile;
    image: {
        mime: string;
        data: string;
    } | null;
    readme: SourceFile | null;
    branches: Page<{
        name: string;
        sha: string;
    }>;
    history: Page<Commit>;
    workflows: Page<Workflow>;
    runs: Page<Run>;
    jobs: Page<Job>;
    log: {
        tail: string;
        truncated: boolean;
    };
    commits: Page<Commit>;
    compare: {
        status: 'ahead' | 'behind' | 'diverged' | 'identical';
        total: number;
        items: Commit[];
        files: Change[];
        incomplete: boolean;
    };
    threads: {
        items: Thread[];
        next: string | null;
    };
    releases: Page<Release>;
    repos: Page<Repository>;
    repository: Repository;
    list: Page<Entry>;
    detail: Detail;
    notes: Page<Note>;
    files: Page<Change>;
    checks: Check[];
    labels: Page<string>;
    assignees: Page<string>;
}
export type ReadRequest = {
    [K in keyof ReadParams]: {
        op: K;
    } & ReadParams[K];
}[keyof ReadParams];
export interface Status {
    changes?: number;
    login: string | null;
    source: 'gh' | 'env' | null;
    accounts: string[];
    scopes: string[];
    host: string;
    readOnly: boolean;
    allowedActions: string[];
    workspace: {
        repo: string | null;
        branch: string | null;
        remote: string | null;
    };
}
interface Assignments {
    labels?: string[];
    assignees?: string[];
}
export type ReviewEvent = 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES';
export type MergeMethod = 'merge' | 'squash' | 'rebase';
export type Mutation = ({
    type: 'newIssue';
    repo: string;
    title: string;
    body: string;
} & Assignments) | {
    type: 'newPull';
    repo: string;
    title: string;
    body: string;
    head: string;
    base: string;
    draft: boolean;
} | (Target & {
    type: 'edit';
    updatedAt: string;
    title?: string;
    body?: string;
} & Assignments) | (Target & {
    type: 'state';
    updatedAt: string;
    state: 'open' | 'closed';
}) | (Target & {
    type: 'comment';
    body: string;
}) | (Target & {
    type: 'review';
    kind: 'pr';
    sha: string;
    base: string;
    event: ReviewEvent;
    body: string;
}) | (Target & {
    type: 'merge';
    kind: 'pr';
    sha: string;
    base: string;
    method: MergeMethod;
});
export type WriteAction = 'issue.create' | 'issue.update' | 'pr.create' | 'pr.update' | 'pr.comment' | 'pr.review' | 'pr.merge';
export interface Ticket {
    ticket: string;
    login: string;
    host: string;
    expires: number;
}
export interface Preview extends Ticket {
    mutation: Mutation;
    title?: string;
    head?: string;
    mergeStatus?: string;
}
export interface Written {
    number: number;
    /** GitHub can silently ignore fields without triage permission. */
    ignored: ('assignees' | 'labels')[];
}
export type RepoAction = 'clone' | 'fork' | 'star' | 'create';
export interface Creation {
    description: string;
    private: boolean;
    autoInit: boolean;
}
export interface RepoStats {
    name: string;
    stars: number;
    starred: boolean;
    forks: number;
    language?: string;
    color?: string;
    pushed?: string;
}
export interface RepoResult {
    action: RepoAction | 'unstar';
    repo: string;
    target: string;
}
export interface RepoPreview extends Ticket, RepoResult {
    creation?: Creation;
}
export interface PanelParams extends ReadParams {
    favorites: {
        repo?: string;
        pin?: boolean;
    };
    baseline: {
        repo: string;
        number: number;
        sha?: string;
    };
    status: {
        workspaceId?: string;
        refresh?: boolean;
    };
    preview: {
        mutation: Mutation;
    };
    confirm: {
        ticket: string;
    };
    repoStats: {
        repos: string[];
    };
    repoPreview: {
        repo: string;
        action: RepoAction;
        root?: string;
        creation?: Creation;
    };
    repoConfirm: {
        ticket: string;
    };
    dismiss: {
        ticket: string;
    };
}
export interface PanelResults extends ReadResults {
    favorites: string[] | null;
    baseline: {
        local: boolean;
        sha: string | null;
    };
    status: Status;
    preview: Preview;
    confirm: Written;
    repoPreview: RepoPreview;
    repoStats: RepoStats[];
    repoConfirm: RepoResult;
    dismiss: null;
}
export type RequestData = {
    [K in keyof PanelParams]: {
        op: K;
    } & PanelParams[K];
}[keyof PanelParams];
export type ResponseData = {
    ok: true;
    value: PanelResults[keyof PanelResults];
} | {
    ok: false;
    code: string;
};
export {};
