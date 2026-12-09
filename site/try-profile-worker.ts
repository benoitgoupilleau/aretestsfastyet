/**
 * The profile worker: one job's resource-usage profile in, one row per test run
 * out.
 *
 * Its own esbuild entry point, like `site/try-flakiness-worker.ts` and for the
 * reason given there, so the rules `lib/` owns are imported instead of copied.
 * What is left here is what only the page does: a row for a `Text` marker, the
 * `allMessages` of a row, and a row for a crash recorded against a manifest.
 */

import { normalizeMessage } from '../lib/model/failure-message.ts';
import { type ProfileThread, resolveStack } from '../lib/model/test-markers.ts';
import { normalizeTestPath, stripManifestPrefix } from '../lib/model/test-path.ts';
import type { Timing, TimingMessage } from './try-view.ts';

/** What the main thread posts in. */
export interface ProfileRequest {
    id: number;
    /** The raw bytes of one profile, transferred. */
    buffer: ArrayBuffer;
    jobName: string;
    taskId: string;
    retryId: number;
}

/** What the worker posts back. A profile it cannot read has no timings. */
export interface ProfileResponse {
    id: number;
    timings: Timing[];
    error?: string;
}

/** A row before the job is named on it. */
export type ProfileTiming = Omit<Timing, 'jobName' | 'taskId' | 'retryId'>;

/** As much of a profile as the worker reads. */
interface Profile {
    meta: { startTime: number };
    threads?: ProfileThread[];
}

type MarkerTable = NonNullable<ProfileThread['markers']>;

interface TimeRange {
    start: number;
    end: number;
}

interface CrashMarker {
    testPath: string;
    startTime: number;
    signature: string | null;
    minidump: string | null;
    /** A `CRASH` test run has claimed it. */
    consumed: boolean;
}

/** A `TestStatus` marker named `FAIL` or `ERROR`. */
interface StatusLine {
    test: string;
    time: number;
    message: string | null;
    statusName: string;
    stack: string | null;
}

function extractTextRanges(markers: MarkerTable, text: string): TimeRange[] {
    const ranges: TimeRange[] = [];
    for (let i = 0; i < markers.length!; i++) {
        const data = markers.data![i];
        if (data?.type === 'Text' && data.text === text) {
            ranges.push({ start: markers.startTime![i]!, end: markers.endTime![i]! });
        }
    }
    return ranges;
}

function isInRange(testStart: number, testEnd: number, ranges: readonly TimeRange[]): boolean {
    for (const range of ranges) {
        if (testStart < range.end && testEnd > range.start) {
            return true;
        }
    }
    return false;
}

/** The rows of one profile. Exported for the tests; touches no worker global. */
export function extractTestTimings(input: unknown): ProfileTiming[] {
    const profile = input as Profile | null | undefined;
    const thread = profile?.threads?.[0];
    if (!profile || !thread) {
        return [];
    }
    const { markers, stringArray } = thread;
    if (!markers?.data || !markers?.name || !stringArray) {
        return [];
    }
    const length = markers.length!;
    const markerName = markers.name;
    const markerData = markers.data;
    const startOf = (i: number): number => markers.startTime![i]!;
    const endOf = (i: number): number => markers.endTime![i]!;

    const parallelRanges = extractTextRanges(markers, 'parallel');
    // The harness wraps reruns of initially-failing tests in a "retry" marker.
    const retryRanges = extractTextRanges(markers, 'retry');

    const crashMarkers: CrashMarker[] = [];
    for (let i = 0; i < length; i++) {
        const data = markerData[i];
        if (data?.type === 'Crash' && data.test) {
            crashMarkers.push({
                testPath: data.test,
                startTime: startOf(i),
                signature: data.signature || null,
                minidump: data.minidump || null,
                consumed: false,
            });
        }
    }

    const failStringId = stringArray.indexOf('FAIL');
    const errorStringId = stringArray.indexOf('ERROR');
    const testStatusMarkers: StatusLine[] = [];
    for (let i = 0; i < length; i++) {
        const nameId = markerName[i];
        if (nameId !== failStringId && nameId !== errorStringId) {
            continue;
        }
        const data = markerData[i];
        if (!data || data.type !== 'TestStatus' || !data.test) {
            continue;
        }
        const stack = markers.stack ? resolveStack(markers.stack[i], thread) : null;
        testStatusMarkers.push({
            test: data.test,
            time: startOf(i),
            message: normalizeMessage(data.message),
            statusName: stringArray[nameId]!,
            stack,
        });
    }
    testStatusMarkers.sort((a, b) => a.test.localeCompare(b.test) || a.time - b.time);

    const testStringId = stringArray.indexOf('test');
    const timings: ProfileTiming[] = [];

    for (let i = 0; i < length; i++) {
        if (markerName[i] !== testStringId) {
            continue;
        }
        const data = markerData[i];
        if (!data) {
            continue;
        }

        let testPath: string | undefined;
        // As the `TestStatus` and `Crash` markers name the test.
        let fullTestId = '';
        let status = 'UNKNOWN';
        let message: string | null = null;
        const allMessages: TimingMessage[] = [];

        if (data.type === 'Test') {
            fullTestId = data.test || data.name || '';
            testPath = fullTestId;
            status = data.status || 'UNKNOWN';
            message = normalizeMessage(data.message);

            if (status === 'FAIL' && data.color === 'green') {
                status = 'EXPECTED-FAIL';
            } else if (status === 'PASS' && data.expected && data.expected !== 'PASS') {
                status = 'UNEXPECTED-PASS';
            } else if (['TIMEOUT', 'FAIL', 'CRASH', 'PASS'].includes(status) && parallelRanges.length) {
                status += isInRange(startOf(i), endOf(i), parallelRanges) ? '-PARALLEL' : '-SEQUENTIAL';
            }

            if (status.startsWith('FAIL') || status.startsWith('TIMEOUT') || status === 'ERROR') {
                const testStartTime = startOf(i);
                const testEndTime = endOf(i);
                for (const line of testStatusMarkers) {
                    const isInside =
                        line.test === fullTestId && line.time >= testStartTime && line.time <= testEndTime;
                    if (isInside && line.message) {
                        const entry: TimingMessage = { message: line.message, status: line.statusName };
                        if (line.stack) {
                            entry.stack = line.stack;
                        }
                        allMessages.push(entry);
                    }
                }
                if (allMessages.length > 0) {
                    message = allMessages[0]!.message;
                }
            }
        } else if (data.type === 'Text') {
            testPath = data.text;
            if (testPath?.startsWith('replaying full log for ')) {
                continue;
            }
        } else {
            continue;
        }

        // One derivation for both kinds of marker.
        const path = normalizeTestPath(testPath);
        if (path === null) {
            continue;
        }

        const timing: ProfileTiming = {
            path,
            duration: endOf(i) - startOf(i),
            status,
            timestamp: profile.meta.startTime + startOf(i),
            allMessages,
        };
        if (retryRanges.length && isInRange(startOf(i), endOf(i), retryRanges)) {
            timing.isRetry = true;
        }
        if (message) {
            timing.message = message;
        }

        if (status.startsWith('CRASH')) {
            const matchingCrash = crashMarkers.find(
                (crash) =>
                    crash.testPath === fullTestId &&
                    crash.startTime >= startOf(i) &&
                    crash.startTime <= endOf(i)
            );
            if (matchingCrash) {
                matchingCrash.consumed = true;
                if (matchingCrash.signature) {
                    timing.crashSignature = matchingCrash.signature;
                }
                if (matchingCrash.minidump) {
                    timing.minidump = matchingCrash.minidump;
                }
            }
        }

        timings.push(timing);
    }

    // A crash no running test claimed, eg. during the teardown of a manifest, gets
    // a row of its own: the log fallback only runs for a job with no blamed
    // failure. The file filter is not applied, so a crash recorded against a
    // manifest keeps its row, where `parseTestMarkers` drops it.
    for (const crash of crashMarkers) {
        if (crash.consumed) {
            continue;
        }
        const timing: ProfileTiming = {
            path: stripManifestPrefix(crash.testPath),
            duration: 0,
            status: 'CRASH',
            timestamp: profile.meta.startTime + crash.startTime,
            allMessages: [],
        };
        if (crash.signature) {
            timing.crashSignature = crash.signature;
            timing.message = crash.signature;
        }
        if (crash.minidump) {
            timing.minidump = crash.minidump;
        }
        timings.push(timing);
    }
    return timings;
}

// `self` does not exist under Node, where the tests import `extractTestTimings`.
if (typeof self !== 'undefined') {
    self.onmessage = (event: MessageEvent<ProfileRequest>): void => {
        const { id, buffer, jobName, taskId, retryId } = event.data;
        try {
            const json = new TextDecoder().decode(buffer);
            const timings = extractTestTimings(JSON.parse(json)).map((timing) => ({
                ...timing,
                jobName,
                taskId,
                retryId,
            }));
            const response: ProfileResponse = { id, timings };
            self.postMessage(response);
        } catch (error) {
            const response: ProfileResponse = {
                id,
                timings: [],
                error: error instanceof Error ? error.message : String(error),
            };
            self.postMessage(response);
        }
    };
}
