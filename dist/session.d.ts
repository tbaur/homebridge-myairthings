/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview One poll: device list, samples, and the wait until the next one.
 *
 * A sensor page and the token refresh are one poll. Retries inside a poll
 * do not exist. The next poll waits the interval, unless the client was
 * rejected or the hourly budget was spent. A rejected client is retried
 * quickly at first, then at the interval, but never more often than every
 * five minutes.
 *
 * After the samples, a poll reads the rating ranges of each monitor that
 * is due. A failed read there is logged and tried again later. It does not
 * fail the poll, because the samples are already read.
 */
import type { CloudClient } from './api/client';
import type { PluginLogger, PollOutcome } from './types';
interface SessionOptions {
    client: CloudClient;
    log: PluginLogger;
    intervalMs: number;
    /** The sensors that an earlier run stored for a monitor, for a device list that comes without them. */
    storedSensors?: (serialNumber: string) => readonly string[] | undefined;
    now?: () => number;
}
/** Polls Airthings and turns failures into a wait, not a tight loop. */
export declare class CloudSession {
    private readonly options;
    private devices;
    private listReadAt;
    private polls;
    /**
     * A complete device list was read, but no poll has completed with it yet.
     * Removal counts fresh lists, so the next completed poll still reports it.
     */
    private listUnreported;
    /** Rejected-client polls in a row. Cleared only by an accepted poll. */
    private authStreak;
    private authOpen;
    /** Unreachable polls in a row. A rejected client does not count. */
    private outageStreak;
    private authLogged;
    private outageLogged;
    /** Failed polls since the last accepted one, and when the first of them ran. */
    private failedPolls;
    private failingSince?;
    private readonly announcedUnknown;
    private readonly thresholds;
    constructor(options: SessionOptions);
    abort(): void;
    poll(): Promise<PollOutcome>;
    private isListDue;
    private load;
    /** A device without its sensor list keeps the one it had, in this run or in the accessory cache. */
    private retainSensors;
    /** Read the rating ranges of each monitor whose tile they rate, when they are due. */
    private refreshThresholds;
    private budgetAllowsThresholds;
    private noteThresholds;
    private noteThresholdFailure;
    private fail;
    private logAuth;
    private logOutage;
    private noteFailure;
    private noteRecovery;
    private logUnmapped;
    private logIgnored;
    private now;
}
/** The wait after this many rejected polls in a row: the ladder, then the interval, and at least five minutes. */
export declare function backoffMs(failures: number, intervalMs: number): number;
export {};
