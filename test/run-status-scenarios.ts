/**
 * The run-status rule, case by case, as mozilla-central's
 * `testing/timings/profile-worker.js` decides it. `test/model.test.ts` reads the
 * table through `lib/model/run-status.ts`, `test/try-parity.test.ts` through the
 * two readers of a profile.
 */

/** The fields of a `Test` marker the rule reads. */
export interface TestMarkerCase {
    status?: string;
    /** The status that was expected, when it is not `status`. */
    expected?: string;
    known_intermittent?: string;
    color?: string;
    unexpected_subtests?: number;
    message?: string;
}

/** A `TestStatus` marker of the test. */
export interface StatusLineCase {
    /** The marker's name. */
    name: string;
    color?: string;
    /** What was expected first, when it is not this result. */
    expected?: string;
    subtest?: string;
    message?: string;
    /** When it was logged, negative before the first run. The lines that do not say are at 1, 2, 3… */
    at?: number;
}

export interface RunCase {
    test: TestMarkerCase;
    /** `null`: the run is not recorded. */
    status: string | null;
    message: string | null;
    /**
     * What the status lines of the run say, failures first. None when absent.
     * `null`: a line that says nothing, which the readers of a profile leave out.
     */
    lines?: (string | null)[];
    /** A first attempt: it did not pass, has no `expected`, and the test ran again among the retries. */
    isRetried?: boolean;
    /** It is one of the runs the harness made again. */
    isRerun?: boolean;
}

/** One test: its first run, from 0 to 9, and what was logged about it. */
export interface RunStatusScenario extends RunCase {
    label: string;
    /** The test as its markers name it, and its path. */
    id: string;
    path: string;
    logged: StatusLineCase[];
    /** The runs after the first. */
    later?: (RunCase & { start: number; end: number })[];
    /** When the tests that failed ran again. */
    retry?: [start: number, end: number];
}

const WILL_RETRY = 'Test failed or timed out, will retry';

export const RUN_STATUS_SCENARIOS: RunStatusScenario[] = [
    // A first attempt has no `expected`: the `retry` group says it was one.
    {
        label: 'a first attempt that failed, and its rerun',
        id: 'xpcshell.toml:toolkit/x/test_retried_fail.js',
        path: 'toolkit/x/test_retried_fail.js',
        test: { status: 'FAIL', color: 'orange', message: WILL_RETRY },
        logged: [
            { name: 'FAIL', color: 'orange', message: '[run_test : 12] 2 == 1' },
            { name: 'FAIL', color: 'orange', message: '[run_test : 12] 2 == 1', at: 61 },
        ],
        status: 'FAIL',
        message: '[run_test : 12] 2 == 1',
        lines: ['[run_test : 12] 2 == 1'],
        isRetried: true,
        retry: [50, 90],
        later: [
            {
                start: 60,
                end: 69,
                test: { status: 'FAIL', expected: 'PASS', color: 'orange', message: 'xpcshell return code: 0' },
                status: 'FAIL',
                message: '[run_test : 12] 2 == 1',
                lines: ['[run_test : 12] 2 == 1'],
                isRerun: true,
            },
        ],
    },
    {
        label: 'a first attempt that timed out, and its rerun that passed',
        id: 'toolkit/x/test_retried_timeout.js',
        path: 'toolkit/x/test_retried_timeout.js',
        test: { status: 'TIMEOUT', color: 'yellow', message: 'Test timed out' },
        logged: [],
        status: 'TIMEOUT',
        message: 'Test timed out',
        isRetried: true,
        retry: [50, 90],
        later: [{ start: 60, end: 69, test: { status: 'PASS', color: 'green' }, status: 'PASS', message: null, isRerun: true }],
    },
    {
        label: 'a first attempt that crashed, and its rerun that timed out',
        id: 'toolkit/x/test_retried_crash.js',
        path: 'toolkit/x/test_retried_crash.js',
        test: { status: 'CRASH', color: 'red', message: 'Test crashed, will retry' },
        logged: [],
        status: 'CRASH',
        message: 'Test crashed, will retry',
        isRetried: true,
        retry: [50, 90],
        later: [
            {
                start: 60,
                end: 69,
                test: { status: 'TIMEOUT', expected: 'PASS', color: 'yellow', message: 'Test timed out' },
                status: 'TIMEOUT',
                message: 'Test timed out',
                isRerun: true,
            },
        ],
    },
    {
        // A job stopped before its `retry` group leaves nothing to tell the two apart.
        label: 'the same timeout when the test did not run again',
        id: 'toolkit/x/test_timeout_alone.js',
        path: 'toolkit/x/test_timeout_alone.js',
        test: { status: 'TIMEOUT', color: 'yellow', message: 'Test timed out' },
        logged: [],
        status: 'EXPECTED-FAIL',
        message: 'Test timed out',
    },
    {
        label: 'a rerun that starts a few milliseconds before its retry group',
        id: 'toolkit/x/test_early_rerun.js',
        path: 'toolkit/x/test_early_rerun.js',
        test: { status: 'TIMEOUT', color: 'yellow', message: 'Test timed out' },
        logged: [],
        status: 'TIMEOUT',
        message: 'Test timed out',
        isRetried: true,
        retry: [54.4, 90],
        later: [{ start: 50, end: 59, test: { status: 'PASS', color: 'green' }, status: 'PASS', message: null, isRerun: true }],
    },
    {
        label: 'a test that ran twice, the second time not as a retry',
        id: 'toolkit/x/test_twice.js',
        path: 'toolkit/x/test_twice.js',
        test: { status: 'TIMEOUT', color: 'yellow', message: 'Test timed out' },
        logged: [],
        status: 'EXPECTED-FAIL',
        message: 'Test timed out',
        retry: [50, 90],
        later: [{ start: 20, end: 29, test: { status: 'PASS', color: 'green' }, status: 'PASS', message: null }],
    },
    {
        // It says what was expected, so it needs no rerun to be a failure.
        label: 'a failure that was not expected, and a later run among the retries',
        id: 'toolkit/x/test_unexpected_then_rerun.js',
        path: 'toolkit/x/test_unexpected_then_rerun.js',
        test: { status: 'FAIL', expected: 'PASS', color: 'orange', message: 'xpcshell return code: 1' },
        logged: [],
        status: 'FAIL',
        message: 'xpcshell return code: 1',
        retry: [50, 90],
        later: [{ start: 60, end: 69, test: { status: 'PASS', color: 'green' }, status: 'PASS', message: null, isRerun: true }],
    },
    {
        label: 'a skip, and a later run among the retries',
        id: 'toolkit/x/test_skip_then_rerun.js',
        path: 'toolkit/x/test_skip_then_rerun.js',
        test: { status: 'SKIP', color: 'yellow', message: 'skip-if: debug' },
        logged: [],
        status: 'SKIP',
        message: 'skip-if: debug',
        retry: [50, 90],
        later: [{ start: 60, end: 69, test: { status: 'PASS', color: 'green' }, status: 'PASS', message: null, isRerun: true }],
    },

    // What the manifest says.
    {
        label: 'fail-if, and the test failed',
        id: 'toolkit/x/test_fail_if.js',
        path: 'toolkit/x/test_fail_if.js',
        test: { status: 'FAIL', color: 'green' },
        logged: [],
        status: 'EXPECTED-FAIL',
        message: null,
    },
    {
        label: 'fail-if, and the test passed',
        id: 'toolkit/x/test_fail_if_passed.js',
        path: 'toolkit/x/test_fail_if_passed.js',
        test: { status: 'PASS', expected: 'FAIL', color: 'orange' },
        logged: [],
        status: 'UNEXPECTED-PASS',
        message: null,
    },
    {
        label: 'a skip that says why',
        id: 'toolkit/x/test_skip_if.js',
        path: 'toolkit/x/test_skip_if.js',
        test: { status: 'SKIP', color: 'yellow', message: "skip-if: os == 'linux'" },
        logged: [],
        status: 'SKIP',
        message: "skip-if: os == 'linux'",
    },
    {
        label: 'a skip that gives no reason',
        id: 'toolkit/x/test_skip_no_reason.js',
        path: 'toolkit/x/test_skip_no_reason.js',
        test: { status: 'SKIP', color: 'yellow' },
        logged: [],
        status: null,
        message: null,
    },

    // The lines of a run, and only its own.
    {
        label: 'a pass with a failure logged after SimpleTest.finish()',
        id: 'browser/x/test_late_failure.html',
        path: 'browser/x/test_late_failure.html',
        test: { status: 'PASS', color: 'orange', unexpected_subtests: 1, message: 'Test had failures, will retry' },
        logged: [{ name: 'FAIL', color: 'orange', message: 'logged result after SimpleTest.finish()' }],
        status: 'FAIL',
        message: 'logged result after SimpleTest.finish()',
        lines: ['logged result after SimpleTest.finish()'],
        // A failure by what was logged: its rerun is not what says so.
        retry: [50, 90],
        later: [{ start: 60, end: 69, test: { status: 'PASS', color: 'green' }, status: 'PASS', message: null, isRerun: true }],
    },
    {
        label: 'a pass with a failure counted, and no line for it',
        id: 'browser/x/test_counted_failure.html',
        path: 'browser/x/test_counted_failure.html',
        test: { status: 'PASS', color: 'orange', unexpected_subtests: 1, message: 'Test had failures, will retry' },
        logged: [],
        status: 'FAIL',
        message: 'Test had failures, will retry',
    },
    {
        label: 'a todo that passed',
        id: 'browser/x/test_todo.html',
        path: 'browser/x/test_todo.html',
        test: { status: 'PASS', color: 'orange', unexpected_subtests: 1 },
        logged: [{ name: 'UNEXPECTED-PASS', color: 'orange', message: 'this works now' }],
        status: 'UNEXPECTED-PASS',
        message: null,
        lines: ['this works now'],
    },
    {
        label: 'a failed check that has a name and no message',
        id: 'browser/x/browser_named_check.js',
        path: 'browser/x/browser_named_check.js',
        test: { status: 'FAIL', expected: 'PASS', color: 'orange', unexpected_subtests: 1, message: 'finished in 12ms' },
        logged: [{ name: 'FAIL', color: 'orange', subtest: 'Test timed out.' }],
        status: 'FAIL',
        message: 'Test timed out.',
        lines: ['Test timed out.'],
    },
    {
        label: 'an error logged first gives a failure its message',
        id: 'toolkit/x/test_error_line.js',
        path: 'toolkit/x/test_error_line.js',
        test: { status: 'FAIL', expected: 'PASS', color: 'orange', message: 'xpcshell return code: 0' },
        logged: [
            { name: 'ERROR', color: 'red', message: 'Unexpected exception' },
            { name: 'FAIL', color: 'orange', message: '[run_test : 3] false == true' },
        ],
        status: 'FAIL',
        message: 'Unexpected exception',
        lines: ['Unexpected exception', '[run_test : 3] false == true'],
    },
    {
        label: 'an error logged in a run that passed',
        id: 'toolkit/x/test_error_noise.js',
        path: 'toolkit/x/test_error_noise.js',
        test: { status: 'PASS', color: 'green' },
        logged: [{ name: 'ERROR', color: 'red', message: 'noise' }],
        status: 'PASS',
        message: null,
        lines: ['noise'],
    },
    {
        // The harness had already reported the test: its marker is green.
        label: 'a failure logged after the run ended',
        id: 'browser/x/test_after.html',
        path: 'browser/x/test_after.html',
        test: { status: 'PASS', color: 'green' },
        logged: [{ name: 'FAIL', color: 'orange', message: 'Extra popuphiding event fired', at: 40 }],
        status: 'FAIL',
        message: 'Extra popuphiding event fired',
        lines: ['Extra popuphiding event fired'],
    },
    {
        label: 'a failure logged after each of two runs counts for the run before it',
        id: 'browser/x/test_after_each.html',
        path: 'browser/x/test_after_each.html',
        test: { status: 'PASS', color: 'green' },
        logged: [
            { name: 'FAIL', color: 'orange', message: 'between the runs', at: 15 },
            { name: 'FAIL', color: 'orange', message: 'after the last run', at: 40 },
        ],
        status: 'FAIL',
        message: 'between the runs',
        lines: ['between the runs'],
        later: [
            {
                start: 20,
                end: 29,
                test: { status: 'PASS', color: 'green' },
                status: 'FAIL',
                message: 'after the last run',
                lines: ['after the last run'],
            },
        ],
    },
    {
        label: 'a failure logged before the first run of the test',
        id: 'browser/x/test_before.html',
        path: 'browser/x/test_before.html',
        test: { status: 'PASS', color: 'green' },
        logged: [{ name: 'FAIL', color: 'orange', message: 'too early', at: -1 }],
        status: 'PASS',
        message: null,
    },
    {
        label: 'a failure logged the millisecond a run ends and the next one starts',
        id: 'browser/x/test_boundary.html',
        path: 'browser/x/test_boundary.html',
        test: { status: 'PASS', color: 'orange', unexpected_subtests: 1, message: 'Test had failures, will retry' },
        logged: [{ name: 'FAIL', color: 'orange', message: 'on the boundary', at: 9 }],
        status: 'FAIL',
        message: 'on the boundary',
        lines: ['on the boundary'],
        later: [{ start: 9, end: 19, test: { status: 'PASS', color: 'green' }, status: 'PASS', message: null }],
    },
];

/** A run of the profile below, with what the table says of it. */
export interface ScenarioRun extends RunCase {
    label: string;
    /** The index of its `Test` marker. */
    marker: number;
    path: string;
    start: number;
    end: number;
}

/** How far apart the scenarios are in the profile. */
const SLOT = 100;

/**
 * One profile with every scenario, each in a time slot of its own, and its
 * runs in marker order. A log line that is no result sits in every first run.
 */
export function scenariosProfile(scenarios: readonly RunStatusScenario[] = RUN_STATUS_SCENARIOS): {
    profile: unknown;
    runs: ScenarioRun[];
} {
    const strings: string[] = ['test'];
    const stringId = (value: string): number => {
        const known = strings.indexOf(value);
        return known === -1 ? strings.push(value) - 1 : known;
    };
    const name: number[] = [];
    const data: unknown[] = [];
    const startTime: number[] = [];
    const endTime: number[] = [];
    const push = (markerName: string, markerData: unknown, start: number, end: number): number => {
        name.push(stringId(markerName));
        data.push(markerData);
        startTime.push(start);
        endTime.push(end);
        return name.length - 1;
    };
    const runs: ScenarioRun[] = [];

    scenarios.forEach((scenario, index) => {
        const { id, path } = scenario;
        const origin = index * SLOT;

        scenario.logged.forEach((line, offset) => {
            const at = origin + (line.at ?? 1 + offset);
            push(
                line.name,
                {
                    type: 'TestStatus',
                    test: id,
                    ...(line.subtest === undefined ? {} : { subtest: line.subtest }),
                    ...(line.color === undefined ? {} : { color: line.color }),
                    ...(line.expected === undefined ? {} : { expected: line.expected }),
                    ...(line.message === undefined ? {} : { message: line.message }),
                },
                at,
                at
            );
        });
        push('INFO', { type: 'TestStatus', test: id, message: 'a log line' }, origin + 5, origin + 5);

        const first = { ...scenario, start: 0, end: 9 };
        for (const run of [first, ...(scenario.later ?? [])]) {
            const marker = push(
                'test',
                { type: 'Test', test: id, name: id.split('/').pop(), ...run.test },
                origin + run.start,
                origin + run.end
            );
            runs.push({
                label: run === first ? scenario.label : `${scenario.label}: the run at ${run.start}`,
                marker,
                path,
                start: origin + run.start,
                end: origin + run.end,
                test: run.test,
                status: run.status,
                message: run.message,
                lines: run.lines ?? [],
                isRetried: run.isRetried ?? false,
                isRerun: run.isRerun ?? false,
            });
        }
        if (scenario.retry !== undefined) {
            // Named as the runs are, like the group markers of a real profile.
            push('test', { type: 'Text', text: 'retry' }, origin + scenario.retry[0], origin + scenario.retry[1]);
        }
    });

    return {
        profile: {
            meta: { startTime: 0 },
            threads: [{ stringArray: strings, markers: { length: name.length, name, data, startTime, endTime } }],
        },
        runs,
    };
}
