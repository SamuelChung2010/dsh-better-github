/** A browser supplies a parent directory, never a Git URL or a shell command. */
import { lstat, mkdir, realpath } from 'node:fs/promises';
import { delimiter, dirname, isAbsolute, join, parse, relative, resolve } from 'node:path';
import { githubHost } from './config.js';
import { GhError, isRepository, redact } from './gh.js';
import { gitTransportArgs, runGit } from './git.js';
const windows = process.platform === 'win32';
const device = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(?:\.|$)/iu;
const unsafe = /[\p{Cc}\p{Cf}\p{Cs}<>:"|?*\\]|[. ]$|^\.git$/iu;
function fail(code) {
    throw new GhError(code, 'Unable to clone the selected repository into this directory.');
}
/** Check every component without following a symlink or junction to the next one. */
async function parentDirectory(root) {
    if (typeof root !== 'string' || !isAbsolute(root) || root.length > 4096 || root.includes(delimiter)
        || redact(root) !== root || (windows ? !/^[a-z]:[\\/]/iu.test(root) : /^\/\/|^\/(?:dev|proc|sys)(?:\/|$)/u.test(root))) {
        fail('clone-root');
    }
    const base = parse(root).root;
    const parts = root.slice(base.length).split(windows ? /[\\/]/u : '/').filter(Boolean);
    if (parts.length > 128 || parts.some(part => unsafe.test(part) || device.test(part)))
        fail('clone-root');
    try {
        let current = base;
        for (const part of parts) {
            current = join(current, part);
            const stat = await lstat(current);
            if (!stat.isDirectory() || stat.isSymbolicLink())
                fail('clone-root');
        }
        const physical = await realpath(current);
        if (relative(resolve(root), physical) !== '')
            fail('clone-root');
        return physical;
    }
    catch {
        fail('clone-root');
    }
}
/** Preview must not create folders. An empty directory or a dangling link also counts as occupied. */
export async function cloneDestination(root, repo) {
    if (!isRepository(repo) || redact(repo) !== repo)
        fail('validation');
    const name = repo.split('/')[1];
    if (name.startsWith('.') || unsafe.test(name) || device.test(name))
        fail('validation');
    const destination = join(await parentDirectory(root), name);
    try {
        await lstat(destination);
    }
    catch (error) {
        if (error.code === 'ENOENT')
            return destination;
        fail('clone-root');
    }
    fail('clone-exists');
}
export async function cloneRepository(destination, repo, options) {
    if (options.signal?.aborted)
        fail('cancelled');
    if (typeof destination !== 'string' || destination !== await cloneDestination(dirname(destination), repo))
        fail('validation');
    const host = githubHost(options.host);
    if (options.signal?.aborted)
        fail('cancelled');
    // Exclusive mkdir closes the preview/confirm race. Never remove a directory
    // recursively after a failed transport, since it may now contain user files.
    try {
        await mkdir(destination, { mode: 0o700 });
    }
    catch (error) {
        fail(error.code === 'EEXIST' ? 'clone-exists' : 'clone-root');
    }
    try {
        const result = await runGit(destination, [
            ...gitTransportArgs(), '-c', 'core.hooksPath=/dev/null',
            'clone', '--no-local', '--no-recurse-submodules', '--template=',
            '--', 'https://' + host + '/' + repo + '.git', '.',
        ], { signal: options.signal, timeoutMs: options.timeoutMs, cloneHost: host });
        if (result.code === 0)
            return;
    }
    catch (error) {
        if (options.signal?.aborted)
            fail('cancelled');
        if (error instanceof Error && error.name === 'TimeoutError')
            fail('timeout');
    }
    fail('clone-failed');
}
//# sourceMappingURL=clone.js.map