import { createHash } from 'node:crypto';
import { GhError, isRepository } from './gh.js';
import { isSha } from './projections.js';
const capacity = 500;
function specFor(name, valid) {
    return {
        name, version: 1, tables: {},
        global: {
            initial: [],
            schema: {
                parse(raw) {
                    if (!Array.isArray(raw) || raw.length > capacity || raw.some(entry => !Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' ||
                        !/^[a-f0-9]{64}$/u.test(entry[0]) || !valid(entry[1])))
                        throw new Error('Invalid GitHub preferences');
                    return raw;
                },
            },
        },
    };
}
const review = specFor('dsh_better_github_review', isSha);
const pins = specFor('dsh_better_github_pins', (value) => typeof value === 'string' && isRepository(value));
function scope(...parts) {
    return createHash('sha256').update(parts.join(':').toLowerCase()).digest('hex');
}
/** Lazy per-plugin handles. Serialize read/modify/write across windows, including disposal. */
export function baselines(provider) {
    const domains = new Map();
    let chain = Promise.resolve();
    let closed = false;
    function use(spec, signal, fn) {
        const task = chain.then(async () => {
            if (closed)
                throw new GhError('cancelled', 'Plugin unloaded');
            signal.throwIfAborted();
            const service = provider();
            if (!service?.open)
                return fn();
            try {
                const domain = domains.get(spec) ?? await service.open(spec);
                domains.set(spec, domain);
                signal.throwIfAborted();
                return await fn(domain.global);
            }
            catch {
                signal.throwIfAborted();
                throw new GhError('storageError', 'Could not access GitHub preferences');
            }
        });
        chain = task.then(() => { }, () => { });
        return task;
    }
    return {
        access(host, login, repo, number, sha, signal) {
            if (!isRepository(repo) || !Number.isSafeInteger(number) || number < 1 || number > 2147483647 ||
                (sha !== undefined && !isSha(sha)))
                throw new GhError('validation', 'Invalid baseline');
            const key = scope(host, login, repo, number);
            return use(review, signal, async (slot) => {
                if (!slot)
                    return { local: true, sha: null };
                const marks = slot.get();
                if (!sha)
                    return { local: false, sha: marks.find(([id]) => id === key)?.[1] ?? null };
                const next = marks.filter(([id]) => id !== key);
                next.push([key, sha]);
                await slot.set(next.slice(-capacity));
                return { local: false, sha };
            });
        },
        favorites(host, login, repo, pin, signal) {
            if ((repo !== undefined || pin !== undefined) && (typeof repo !== 'string' || !isRepository(repo) || typeof pin !== 'boolean')) {
                throw new GhError('validation', 'Invalid favorite');
            }
            const key = scope(host, login);
            return use(pins, signal, async (slot) => {
                if (!slot)
                    return null;
                const all = slot.get();
                const mine = all.filter(([id]) => id === key).map(([, name]) => name);
                if (!repo)
                    return mine;
                const items = mine.filter(name => name.toLowerCase() !== repo.toLowerCase());
                if (pin)
                    items.unshift(repo);
                const next = all.filter(([id]) => id !== key);
                for (const item of items.slice(0, 20))
                    next.push([key, item]);
                await slot.set(next.slice(-capacity));
                return items.slice(0, 20);
            });
        },
        async close() {
            closed = true;
            await chain;
            await Promise.all([...domains.values()].map(domain => domain.close()));
        },
    };
}
//# sourceMappingURL=baselines.js.map