/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/** `site/test.ts`, the Test Info page, started in jsdom on a web-platform-test. */

import test from 'node:test';
import assert from 'node:assert/strict';

import { type Harness, fixture, setupPage } from './dom-harness.ts';
import { issuesFromBucket, withRenamedTests } from './wpt-fixture.ts';
import type { BucketFile } from '../lib/formats/buckets.ts';
import { start } from '../site/test.ts';
import { testPageUrl } from '../site/test-link.ts';

const WPT = fixture<BucketFile>('wpt-00.json');

const WPT_DIR = 'testing/web-platform/tests/';
const COOP_TEST = `${WPT_DIR}html/cross-origin-opener-policy/resource-popup.https.html`;
/** Disabled: its only runs are skips. */
const SKIPPED_TEST = `${WPT_DIR}webusb/usb.serviceworker.https.html`;

const ORIGIN = 'https://tests.firefox.dev/';

interface Logged {
    errors: unknown[][];
    warnings: unknown[][];
}

/**
 * Starts the page at a URL, recording `console.error` and `console.warn`
 * meanwhile. `before` runs between the page's setup and its start, for a hold.
 */
function begin(
    url: string,
    files: Record<string, unknown>,
    before: (page: Harness) => void = () => {}
): { page: Harness; logged: Logged; started: Promise<void> } {
    const page = setupPage({ page: 'test', url, files });
    before(page);
    const logged: Logged = { errors: [], warnings: [] };
    const { error, warn } = console;
    console.error = (...args: unknown[]): void => void logged.errors.push(args);
    console.warn = (...args: unknown[]): void => void logged.warnings.push(args);
    const started = start().finally(() => {
        console.error = error;
        console.warn = warn;
    });
    return { page, logged, started };
}

async function load(url: string, files: Record<string, unknown>): Promise<{ page: Harness; logged: Logged }> {
    const { page, logged, started } = begin(url, files);
    await started;
    return { page, logged };
}

/** Lets the page's fetches and renders run until `done`, which a click started. */
async function until(done: () => boolean): Promise<void> {
    for (let turn = 0; turn < 500 && !done(); turn++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
    assert.ok(done(), 'the page never got there');
}

function urlOf(testPath: string): string {
    return `${ORIGIN}test.html?test=${encodeURIComponent(testPath)}`;
}

/** The test the page's URL names now. */
function testOfUrl(page: Harness): string | null {
    return new URLSearchParams(page.window.location.search).get('test');
}

function variantsSection(page: Harness): HTMLElement | null {
    return page.document.getElementById('variants-section');
}

/** The rows of the variants, in the order drawn: not those of a section open under one. */
function variantRows(page: Harness): HTMLElement[] {
    return [
        ...page.document.querySelectorAll<HTMLElement>('#variants-section > .issue-section > .issue-item'),
    ];
}

/** A row's parts as text: its count, its badges, its name. */
function cellsOf(row: HTMLElement): string[] {
    return [...row.children].map((cell) => cell.textContent ?? '');
}

/** The lines of a run table, each as its cells' text. */
function runLines(container: Element): string[][] {
    return [...container.querySelectorAll('.issue-runs tr')].map((line) =>
        [...line.children].map((cell) => cell.textContent ?? '')
    );
}

/** A test's page drawn whole: `summaries` is 2 on a file's, the file's and the variant's. */
function assertHealthy(page: Harness, logged: Logged, message: string, summaries = 1): void {
    assert.deepEqual(logged.errors, [], `${message}: nothing logged as an error`);
    assert.equal(page.document.getElementById('error')!.style.display, 'none', message);
    assert.equal(page.content.querySelectorAll('.summary-stat').length, 6 * summaries, message);
    assert.notEqual(page.content.querySelector('.job-table'), null, message);
    for (const line of page.content.querySelectorAll<HTMLElement>('.status-line')) {
        assert.equal(line.style.color, '', `${message}: the status line is not an error`);
        assert.doesNotMatch(line.textContent ?? '', /error|not found/i, message);
    }
}

// --- a test ---------------------------------------------------------------

test('a wpt test is read from the wpt bucket, and without a variant asks for nothing else', async () => {
    const { page, logged } = await load(urlOf(COOP_TEST), { 'wpt-00.json': WPT });
    try {
        // The wpt bucket, though the name ends in `.html`. No variant, so no
        // list of variants to look for.
        assert.deepEqual(page.requested, ['wpt-00.json']);
        assertHealthy(page, logged, COOP_TEST);
        assert.deepEqual(logged.warnings, []);
        assert.equal(page.content.querySelector('.harness-badge')!.textContent, 'WPT');
        assert.equal(page.content.querySelector('.test-variant-line'), null);
        assert.equal(variantsSection(page), null);
    } finally {
        page.restore();
    }
});

test('an issue opens to its runs: the date, the job linked to its task, and the links out', async () => {
    const { page } = await load(urlOf(COOP_TEST), { 'wpt-00.json': WPT });
    try {
        const issue = page.content.querySelector<HTMLElement>('#issue-details-section .issue-item')!;
        assert.deepEqual(cellsOf(issue), ['2', 'TIMEOUT', 'Test exceeded time limit']);
        issue.click();
        const runs = page.content.querySelector('#issue-0-runs')!;
        assert.deepEqual(runLines(runs.parentElement!).slice(0, 2), [
            ['2026-11-22', 'test-linux2404-64/debug-web-platform-tests-nofis-33', 'View: Profile Job'],
            ['2026-11-21', 'test-linux2404-64/debug-web-platform-tests-nofis-32', 'View: Profile Job'],
        ]);

        // The task's page, its profile searched for this test, its Treeherder job.
        const [first] = runs.querySelectorAll('tr');
        const links = [...first!.querySelectorAll('a')].map((a) => a.getAttribute('href'));
        assert.deepEqual(links, [
            'task.html?task=CLry8KtFR-eAY4VGehyChQ.0' +
                '&test=testing%2Fweb-platform%2Ftests%2Fhtml%2Fcross-origin-opener-policy%2Fresource-popup.https.html',
            'https://profiler.firefox.com/from-url/' +
                'https%3A%2F%2Ffirefox-ci-tc.services.mozilla.com%2Fapi%2Fqueue%2Fv1%2Ftask%2F' +
                'CLry8KtFR-eAY4VGehyChQ%2Fruns%2F0%2Fartifacts%2Fpublic%2Fprofile_run-task-resource-usage.json' +
                '?profileName=test-linux2404-64%2Fdebug-web-platform-tests-nofis-33%20(CLry8KtFR-eAY4VGehyChQ.0)' +
                '&markerSearch=resource-popup.https.html',
            'https://treeherder.mozilla.org/jobs?repo=mozilla-central' +
                '&selectedTaskRun=CLry8KtFR-eAY4VGehyChQ.0' +
                '&revision=254865aba31f7e1570dc915e5821972b2464fe6f',
        ]);
    } finally {
        page.restore();
    }
});

// --- the URL ---------------------------------------------------------------

const VARIANT = '?url=/common/blank.html&x=1#frag';
const VARIANT_TEST = `${COOP_TEST}${VARIANT}`;

test('a wpt path with ? # & = and / in its variant survives the link into the page', async () => {
    // `withDevParams` inserts before a `#`, and must not take the variant's for one.
    const linking = setupPage({ page: 'test', url: `${ORIGIN}tests.html?data-source=local` });
    let href: string;
    try {
        href = testPageUrl(VARIANT_TEST);
    } finally {
        linking.restore();
    }
    assert.equal(
        href,
        'test.html?test=testing%2Fweb-platform%2Ftests%2Fhtml%2Fcross-origin-opener-policy%2F' +
            'resource-popup.https.html%3Furl%3D%2Fcommon%2Fblank.html%26x%3D1%23frag' +
            '&data-source=local'
    );

    const renamed = new Map([[COOP_TEST, VARIANT_TEST]]);
    const { page, logged } = await load(new URL(href, ORIGIN).href, {
        // `08` is where the path with its variant hashes to.
        'wpt-08.json': withRenamedTests(WPT, renamed),
    });
    try {
        // A variant: the list of its file's variants is looked for, and is not published.
        assert.deepEqual(page.requested, ['wpt-08.json', 'wpt-issues.json']);
        assertHealthy(page, logged, VARIANT_TEST);
        assert.deepEqual(logged.warnings, []);
        assert.equal(page.window.__testState!()!.testPath, VARIANT_TEST);

        // The name is the file, and the variant a line of its own.
        const name = 'resource-popup.https.html';
        assert.equal(page.content.querySelector('h1')!.firstChild!.textContent, name);
        assert.equal(page.content.querySelector('.test-variant-line')!.textContent, `variant${VARIANT}`);
        assert.equal(page.document.title, `${name} - Test Info`);
        // Five folders and the file: the `/` of the variant made no sixth.
        const folders = [...page.content.querySelectorAll('.path-segment')];
        assert.deepEqual(
            folders.map((link) => link.textContent),
            ['testing', 'web-platform', 'tests', 'html', 'cross-origin-opener-policy']
        );
        assert.equal(
            folders.at(-1)!.getAttribute('href'),
            'tests.html?path=testing%2Fweb-platform%2Ftests%2Fhtml%2Fcross-origin-opener-policy'
        );
        const file = page.content.querySelector('.path-file')!;
        assert.equal(file.textContent, name);
        assert.equal(
            file.getAttribute('href'),
            `https://searchfox.org/mozilla-central/source/${COOP_TEST}`
        );
        assert.equal(page.content.querySelector('.test-path-line')!.textContent, `${COOP_TEST}📋 Copy`);

        // The links out of the page carry the variant whole.
        page.content.querySelector<HTMLElement>('#issue-details-section .issue-item')!.click();
        const [task, profile] = [...page.content.querySelectorAll('#issue-0-runs a')].map((a) =>
            a.getAttribute('href')!
        );
        assert.equal(new URLSearchParams(task!.slice(task!.indexOf('?'))).get('test'), VARIANT_TEST);
        assert.equal(new URLSearchParams(task!.slice(task!.indexOf('?'))).get('data-source'), 'local');
        assert.ok(
            profile!.endsWith(
                '&markerSearch=resource-popup.https.html%3Furl%3D%2Fcommon%2Fblank.html%26x%3D1%23frag'
            ),
            profile
        );
    } finally {
        page.restore();
    }
});

test('a test of another harness never asks for a list of variants', async () => {
    const cases: [string, string, string][] = [
        ['xpcshell-00.json', 'xpcshell', 'XPCShell'],
        ['mochitest-00.json', 'mochitest', 'Mochitest'],
    ];
    for (const [filename, harness, label] of cases) {
        const bucket = fixture<BucketFile>(filename);
        const testPath = `${bucket.tables.testPaths[bucket.testInfo.testPathIds[0]!]}/${bucket.tables.testNames[bucket.testInfo.testNameIds[0]!]}`;
        // The issues file is on offer: not asking for it is the page's decision.
        const { page, logged } = await load(urlOf(testPath), {
            [filename]: bucket,
            [`${harness}-issues.json`]: issuesFromBucket(bucket),
        });
        try {
            assert.deepEqual(page.requested, [filename], testPath);
            assert.equal(page.content.querySelector('.harness-badge')!.textContent, label);
            assert.equal(variantsSection(page), null, testPath);
            assertHealthy(page, logged, testPath);
            assert.deepEqual(logged.warnings, []);
        } finally {
            page.restore();
        }
    }
});

// --- a wpt file, and its variants -----------------------------------------

/** Four fixture tests made variants of one file, and one made its prefix trap. */
const VARIANTS = new Map([
    [COOP_TEST, `${COOP_TEST}?a`],
    [`${WPT_DIR}device-bound-session-credentials/refresh-does-not-send-challenge.https.html`, `${COOP_TEST}?b`],
    // Only passed, and before the skipped one in the file.
    [`${WPT_DIR}html/interaction/focus/focusgroup/tentative/focusgroupstart-basic.html`, `${COOP_TEST}?c`],
    [SKIPPED_TEST, `${COOP_TEST}?d`],
    [`${WPT_DIR}WebCryptoAPI/modern-algos/import_export/Argon2_importKey.https.any.html`, `${COOP_TEST}x`],
]);
const VARIANT_BUCKET = withRenamedTests(WPT, VARIANTS);

/**
 * The files of the renamed fixture: its bucket under the name each variant
 * hashes to (`?a` to `02`, `?b` to `03`…), and its issues file.
 */
function variantFiles(): Record<string, unknown> {
    const files: Record<string, unknown> = { 'wpt-issues.json': issuesFromBucket(VARIANT_BUCKET) };
    for (const suffix of ['00', '02', '03', '04', '05']) {
        files[`wpt-${suffix}.json`] = VARIANT_BUCKET;
    }
    return files;
}

test('a wpt file named without a variant is the page of its variants, one opened at a time', async () => {
    const { page, logged } = await load(urlOf(COOP_TEST), variantFiles());
    try {
        // Not in its bucket, so the lists of every test, of which the wpt one
        // is kept: the variants are read from it, not fetched again.
        assert.deepEqual(page.requested, [
            'wpt-00.json',
            'xpcshell-issues.json',
            'mochitest-issues.json',
            'wpt-issues.json',
        ]);
        assert.deepEqual(logged.errors, []);
        assert.deepEqual(logged.warnings, []);
        assert.equal(page.content.querySelector('h1')!.textContent, 'resource-popup.https.htmlWPT');
        assert.equal(page.content.querySelector('.test-variant-line'), null);
        assert.equal(page.document.title, 'resource-popup.https.html - Test Info');
        assert.deepEqual(
            [...page.content.querySelectorAll('.summary-stat')].map((stat) => stat.textContent),
            ['20Runs', '90%Pass %', '0Failures', '2Timeouts', '0Crashes', '8Skips']
        );
        // No test's sections until one is opened.
        assert.equal(page.content.querySelector('.job-table'), null);
        assert.equal(page.window.__testState!(), null);

        // Every variant is a row: the one that failed, those expected to fail
        // or skipped, then the one that only passed.
        assert.equal(variantsSection(page)!.querySelector('h2')!.textContent, 'Variants');
        const rows = variantRows(page);
        assert.deepEqual(rows.map(cellsOf), [
            ['8', 'TIMEOUT25.0%', '?a'],
            ['4', 'EXPECTED FAIL', '?b'],
            ['0', 'SKIP', '?d'],
            ['8', 'PASS', '?c'],
        ]);
        assert.equal(rows[0]!.querySelector('.issue-count')!.getAttribute('title'), '8 runs');
        assert.ok(rows.every((row) => row.getAttribute('role') === 'button'));
        assert.ok(rows.every((row) => row.getAttribute('aria-expanded') === 'false'));

        // Opening a variant draws its sections under it, and puts it in the URL.
        rows[0]!.click();
        assert.equal(testOfUrl(page), `${COOP_TEST}?a`);
        assert.equal(rows[0]!.getAttribute('aria-expanded'), 'true');
        const detail = rows[0]!.nextElementSibling!;
        assert.ok(detail.classList.contains('row-detail'));
        await until(() => detail.querySelector('.job-table') !== null);
        assert.deepEqual(page.requested.slice(4), ['wpt-02.json']);
        assert.equal(page.window.__testState!()!.testPath, `${COOP_TEST}?a`);
        assert.ok(detail.contains(page.content.querySelector('.job-table')));
        assert.equal(detail.querySelectorAll('.summary-stat').length, 6);
        assert.equal(detail.querySelector('.test-header'), null);

        // Closing it lets it go.
        rows[0]!.click();
        assert.equal(testOfUrl(page), COOP_TEST);
        assert.equal(detail.isConnected, false);
        assert.equal(rows[0]!.getAttribute('aria-expanded'), 'false');
        assert.equal(page.window.__testState!(), null);

        // One open at a time: opening another closes the first.
        rows[0]!.click();
        rows[1]!.click();
        assert.equal(testOfUrl(page), `${COOP_TEST}?b`);
        await until(() => page.window.__testState!()?.testPath === `${COOP_TEST}?b`);
        assert.equal(rows[0]!.getAttribute('aria-expanded'), 'false');
        assert.equal(page.content.querySelectorAll('.row-detail').length, 1);
        assert.equal(page.content.querySelectorAll('#runtime-sections').length, 1);
        // The bucket of `?a` was kept: opening it again fetched nothing.
        assert.equal(page.requested.filter((name) => name === 'wpt-02.json').length, 1);
    } finally {
        page.restore();
    }
});

test('a variant opened while another loads is the one drawn', async () => {
    const { page } = await load(urlOf(COOP_TEST), variantFiles());
    try {
        page.hold('wpt-02.json');
        const [first, second] = variantRows(page);
        first!.click();
        second!.click();
        await until(() => page.window.__testState!()?.testPath === `${COOP_TEST}?b`);
        page.release('wpt-02.json');
        for (let turn = 0; turn < 20; turn++) {
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
        assert.equal(page.window.__testState!()!.testPath, `${COOP_TEST}?b`);
        assert.equal(page.content.querySelectorAll('.row-detail').length, 1);
        assert.equal(page.content.querySelectorAll('.job-table').length, 1);
        assert.equal(first!.getAttribute('aria-expanded'), 'false');
    } finally {
        page.restore();
    }
});

test("a variant's URL draws its page first, then moves it under its row in its file's", async () => {
    const { page, logged, started } = begin(urlOf(`${COOP_TEST}?a`), variantFiles(), (held) =>
        held.hold('wpt-issues.json')
    );
    try {
        // Its own page, while the list of its file's variants is on its way.
        await until(() => page.content.querySelector('.job-table') !== null);
        assert.equal(page.content.querySelector('.test-variant-line')!.textContent, 'variant?a');
        assert.equal(variantsSection(page), null);
        const sections = page.content.querySelector('.variant-sections')!;
        const jobTable = page.content.querySelector('.job-table')!;

        page.release('wpt-issues.json');
        await started;
        assertHealthy(page, logged, 'a variant opened from its URL', 2);
        assert.deepEqual(logged.warnings, []);
        const [row] = variantRows(page);
        assert.equal(cellsOf(row!).at(-1), '?a');
        assert.equal(row!.getAttribute('aria-expanded'), 'true');
        // The very same sections, moved rather than fetched and drawn again.
        assert.equal(row!.nextElementSibling!.firstElementChild, sections);
        assert.ok(sections.contains(jobTable));
        assert.deepEqual(page.requested, ['wpt-02.json', 'wpt-issues.json']);
        assert.equal(page.content.querySelector('.test-variant-line'), null);
        assert.equal(testOfUrl(page), `${COOP_TEST}?a`);

        // And it closes as one opened by a click does.
        row!.click();
        assert.equal(testOfUrl(page), COOP_TEST);
        assert.equal(page.content.querySelector('.job-table'), null);
    } finally {
        page.restore();
    }
});

test('a variant that only passed is the last row, and opens from its URL as the others do', async () => {
    const { page } = await load(urlOf(`${COOP_TEST}?c`), variantFiles());
    try {
        const rows = variantRows(page);
        assert.deepEqual(rows.map((row) => cellsOf(row).at(-1)), ['?a', '?b', '?d', '?c']);
        assert.deepEqual(
            rows.map((row) => row.getAttribute('aria-expanded')),
            ['false', 'false', 'false', 'true']
        );
        assert.ok(rows[3]!.nextElementSibling!.contains(page.content.querySelector('.job-table')));
    } finally {
        page.restore();
    }
});

test('a click that ends a text selection does not open the row, and the keyboard does', async () => {
    const { page } = await load(urlOf(COOP_TEST), variantFiles());
    try {
        const [row] = variantRows(page);
        const details = (): number => variantsSection(page)!.querySelectorAll('.row-detail').length;
        // Dragging across a variant to select it ends in a click on the row.
        const range = page.document.createRange();
        range.selectNodeContents(row!.querySelector('.issue-message')!);
        page.window.getSelection()!.addRange(range);
        row!.click();
        assert.equal(details(), 0);
        assert.equal(testOfUrl(page), COOP_TEST);

        row!.dispatchEvent(new page.window.KeyboardEvent('keydown', { key: ' ' }));
        assert.equal(details(), 1);
        assert.equal(row!.getAttribute('aria-expanded'), 'true');
        row!.dispatchEvent(new page.window.KeyboardEvent('keydown', { key: 'Enter' }));
        assert.equal(details(), 0);
        assert.equal(row!.getAttribute('aria-expanded'), 'false');
    } finally {
        page.restore();
    }
});

test("a variant's own page stays when its file's list cannot be read, or has no other variant", async () => {
    const expected = await load(urlOf(`${COOP_TEST}?a`), { ...variantFiles(), 'wpt-issues.json': undefined });
    const page = expected.page.content.innerHTML;
    try {
        assertHealthy(expected.page, expected.logged, 'not published');
        assert.deepEqual(expected.logged.warnings, []);
        assert.equal(expected.page.content.querySelector('.test-variant-line')!.textContent, 'variant?a');
    } finally {
        expected.page.restore();
    }

    const text = JSON.stringify(issuesFromBucket(VARIANT_BUCKET));
    const cases: [string, unknown, number][] = [
        ['truncated', new Response(text.slice(0, text.length >> 1), { status: 200 }), 1],
        // The fixture as it is: `?a` is the only variant of its file.
        ['alone', issuesFromBucket(withRenamedTests(WPT, new Map([[COOP_TEST, `${COOP_TEST}?a`]]))), 0],
    ];
    for (const [name, issues, warnings] of cases) {
        const { page: alone, logged } = await load(urlOf(`${COOP_TEST}?a`), {
            ...variantFiles(),
            'wpt-issues.json': issues,
        });
        try {
            assertHealthy(alone, logged, name);
            assert.equal(alone.content.innerHTML, page, name);
            assert.equal(logged.warnings.length, warnings, name);
            if (warnings > 0) {
                assert.match(String(logged.warnings[0]![0]), /wpt-issues\.json/, name);
            }
        } finally {
            alone.restore();
        }
    }
});
