"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.CloudSession = void 0;
exports.backoffMs = backoffMs;
const plan_1 = require("./readings/plan");
const thresholds_1 = require("./readings/thresholds");
const settings_1 = require("./settings");
const errors_1 = require("./utils/errors");
const report_1 = require("./readings/report");
const redact_1 = require("./utils/redact");
const BACKOFF_MS = [5_000, 15_000, 30_000, 60_000, 120_000, 300_000];
const SETTLED_BACKOFF_MS = 300_000;
/** Polls Airthings and turns failures into a wait, not a tight loop. */
class CloudSession {
    options;
    devices;
    listReadAt = 0;
    polls = 0;
    /**
     * A complete device list was read, but no poll has completed with it yet.
     * Removal counts fresh lists, so the next completed poll still reports it.
     */
    listUnreported = false;
    /** Rejected-client polls in a row. Cleared only by an accepted poll. */
    authStreak = 0;
    authOpen = false;
    /** Unreachable polls in a row. A rejected client does not count. */
    outageStreak = 0;
    authLogged = false;
    outageLogged = false;
    /** Failed polls since the last accepted one, and when the first of them ran. */
    failedPolls = 0;
    failingSince;
    announcedUnknown = new Set();
    thresholds = new Map();
    constructor(options) {
        this.options = options;
    }
    abort() {
        this.options.client.abort();
    }
    async poll() {
        const now = this.now();
        const blocked = this.options.client.blockedForMs(now);
        if (blocked > 0) {
            return idle(blocked);
        }
        try {
            const view = await this.load();
            this.authStreak = 0;
            this.authOpen = false;
            this.outageStreak = 0;
            this.noteRecovery();
            return {
                waitMs: this.options.intervalMs,
                unreachable: false,
                authFailed: false,
                cloudOffline: false,
                reportSignals: true,
                countAs: 'ok',
                view,
            };
        }
        catch (error) {
            return this.fail(error);
        }
    }
    isListDue() {
        return this.polls % settings_1.DEVICE_LIST_EVERY === 0 || this.now() - this.listReadAt >= settings_1.DEVICE_LIST_MAX_AGE_MS;
    }
    async load() {
        if (this.devices === undefined || this.isListDue()) {
            try {
                const listed = this.retainSensors(await this.options.client.listDevices());
                this.devices = dedupe(listed, this.options.log);
                this.listUnreported = this.options.client.deviceListComplete?.() ?? true;
                this.polls = 0;
                this.listReadAt = this.now();
            }
            catch (error) {
                if (error instanceof errors_1.NoAccountsError && this.devices !== undefined) {
                    // This poll stops before samples. The remembered device list stays.
                    // polls = 1 keeps the later sample cadence, and the account list is tried again on that cadence.
                    this.polls = 1;
                    this.listReadAt = this.now();
                }
                throw error;
            }
        }
        // Count the poll before the sample read, so a failed read does not make
        // the next poll fetch the account and device lists again.
        this.polls += 1;
        const accountIds = this.devices.map((device) => device.accountId);
        const batch = await this.options.client.listSamples(accountIds);
        this.logUnmapped(this.devices);
        this.logIgnored(batch.ignored);
        await this.refreshThresholds(this.devices);
        const deviceListFresh = this.listUnreported;
        this.listUnreported = false;
        return {
            deviceListFresh,
            ignored: batch.ignored,
            listedSerials: this.devices.map((device) => device.serialNumber),
            emptyAccounts: this.options.client.emptyAccounts?.() ?? [],
            monitors: this.devices.flatMap((device) => publishable(device, batch.readings, this.thresholds.get(device.serialNumber)?.thresholds)),
        };
    }
    /** A device without its sensor list keeps the one it had, in this run or in the accessory cache. */
    retainSensors(incoming) {
        const prior = new Map((this.devices ?? []).map((device) => [device.serialNumber, device.sensors]));
        return incoming.map((device) => {
            if (!device.sensorsOmitted) {
                return device;
            }
            const kept = prior.get(device.serialNumber) ?? this.options.storedSensors?.(device.serialNumber);
            return kept === undefined ? { ...device, sensors: [] } : { ...device, sensors: kept, sensorsOmitted: false };
        });
    }
    /** Read the rating ranges of each monitor whose tile they rate, when they are due. */
    async refreshThresholds(devices) {
        const listed = new Set(devices.map((device) => device.serialNumber));
        for (const serial of [...this.thresholds.keys()]) {
            if (!listed.has(serial)) {
                this.thresholds.delete(serial);
            }
        }
        const started = this.now();
        for (const device of devices) {
            const state = this.thresholds.get(device.serialNumber);
            if (!ratesTile(device) || (state !== undefined && state.nextAt > this.now())) {
                continue;
            }
            if (!this.budgetAllowsThresholds() || this.now() - started >= settings_1.THRESHOLDS_PASS_MS) {
                return;
            }
            try {
                const rows = await this.options.client.listThresholds(device.accountId, device.apiSerialNumber);
                this.noteThresholds(device, (0, thresholds_1.deviceThresholds)(rows), state);
            }
            catch (error) {
                if (error instanceof errors_1.AbortedError) {
                    throw error;
                }
                this.noteThresholdFailure(device, error, state);
                if (error instanceof errors_1.RateLimitedError) {
                    return;
                }
            }
        }
    }
    budgetAllowsThresholds() {
        const budget = this.options.client.rateBudget?.();
        return budget === undefined || budget.remaining > settings_1.THRESHOLDS_BUDGET_RESERVE;
    }
    noteThresholds(device, thresholds, state) {
        const who = (0, redact_1.forLog)(deviceLabel(device));
        if (state?.failureLogged === true) {
            this.options.log.info(`${who}: Airthings rating ranges read again`);
        }
        if (state?.thresholds === undefined) {
            const sensors = (0, thresholds_1.ratedSensors)(thresholds);
            this.options.log.debug(`${who}: Airthings rating ranges for ${sensors.length > 0 ? sensors.join(', ') : 'no sensor on the tile'}`);
        }
        else if (!(0, thresholds_1.sameThresholds)(state.thresholds, thresholds)) {
            this.options.log.info(`${who}: Airthings rating ranges changed`);
        }
        this.thresholds.set(device.serialNumber, {
            thresholds,
            nextAt: this.now() + settings_1.THRESHOLDS_REFRESH_MS,
            failureLogged: false,
        });
    }
    noteThresholdFailure(device, error, state) {
        const waitMs = thresholdRetryMs(error);
        if (state?.failureLogged !== true) {
            // A 401 or 403 here is this monitor's ranges being refused. The samples
            // were just read with the same token, so it is not the credentials.
            const reason = error instanceof errors_1.AuthError ? 'Airthings refused them for this monitor' : (0, errors_1.describeError)(error);
            const line = `${(0, redact_1.forLog)(deviceLabel(device))}: could not read the Airthings rating ranges: ${reason}`;
            // A rate-limit message already says when to retry.
            if (error instanceof errors_1.RateLimitedError) {
                this.options.log.info(line);
            }
            else {
                this.options.log.warn(`${line}. Trying again in ${(0, report_1.formatDuration)(waitMs)}`);
            }
        }
        this.thresholds.set(device.serialNumber, {
            thresholds: state?.thresholds,
            nextAt: this.now() + waitMs,
            failureLogged: true,
        });
    }
    fail(error) {
        if (error instanceof errors_1.AbortedError) {
            return idle(this.options.intervalMs);
        }
        if (error instanceof errors_1.RateLimitedError) {
            this.noteRecovery();
            this.options.log.info(error.message);
            return idle(error.retryAfterMs);
        }
        if (error instanceof errors_1.AuthError) {
            this.noteFailure();
            this.logAuth();
            this.authStreak += 1;
            this.authOpen = true;
            return {
                waitMs: backoffMs(this.authStreak, this.options.intervalMs),
                unreachable: this.authStreak >= settings_1.FAILURES_BEFORE_STALE,
                authFailed: true,
                cloudOffline: false,
                reportSignals: true,
                countAs: 'error',
            };
        }
        if (error instanceof errors_1.NoAccountsError) {
            this.noteRecovery();
            return {
                waitMs: this.options.intervalMs,
                unreachable: false,
                authFailed: this.authOpen,
                cloudOffline: false,
                reportSignals: false,
                countAs: 'error',
            };
        }
        if (countsAsOutage(error)) {
            this.noteFailure();
            this.logOutage(error);
            this.outageStreak += 1;
            const cloudOffline = !this.authOpen && this.outageStreak >= settings_1.FAILURES_BEFORE_STALE;
            return {
                waitMs: this.options.intervalMs,
                unreachable: this.outageStreak >= settings_1.FAILURES_BEFORE_STALE,
                authFailed: this.authOpen,
                cloudOffline,
                reportSignals: true,
                countAs: 'error',
            };
        }
        this.options.log.error(`Airthings poll failed: ${(0, errors_1.describeError)(error)}`);
        return {
            waitMs: this.options.intervalMs,
            unreachable: false,
            authFailed: this.authOpen,
            cloudOffline: false,
            reportSignals: false,
            countAs: 'error',
        };
    }
    logAuth() {
        if (this.authLogged) {
            return;
        }
        this.authLogged = true;
        this.options.log.error('Airthings rejected the client credentials');
    }
    logOutage(error) {
        const line = `Airthings is unreachable: ${(0, errors_1.describeError)(error)}`;
        if (this.outageLogged) {
            this.options.log.debug(line);
            return;
        }
        this.outageLogged = true;
        this.options.log.warn(line);
    }
    noteFailure() {
        this.failedPolls += 1;
        this.failingSince ??= this.now();
    }
    noteRecovery() {
        const failed = this.failedPolls;
        const since = this.failingSince;
        this.failedPolls = 0;
        this.failingSince = undefined;
        if (!this.authLogged && !this.outageLogged) {
            return;
        }
        this.authLogged = false;
        this.outageLogged = false;
        const polls = failed === 1 ? '1 failed poll' : `${failed} failed polls`;
        const elapsed = since === undefined ? 0 : this.now() - since;
        const duration = elapsed >= 60_000 ? ` (${(0, report_1.formatDuration)(elapsed)})` : '';
        this.options.log.info(`Airthings is reachable again after ${polls}${duration}`);
    }
    logUnmapped(devices) {
        for (const device of devices) {
            const names = (0, plan_1.unknownSensorNames)(device.sensors);
            if (names.length === 0) {
                continue;
            }
            const key = `${device.serialNumber}:${names.join(',')}`;
            if (this.announcedUnknown.has(key)) {
                continue;
            }
            this.announcedUnknown.add(key);
            this.options.log.info(`${(0, redact_1.forLog)(device.name)} reports unmapped sensors: ${names.map((name) => (0, redact_1.forLog)(name)).join(', ')}`);
        }
    }
    logIgnored(tokens) {
        for (const token of tokens) {
            if (this.announcedUnknown.has(token)) {
                continue;
            }
            this.announcedUnknown.add(token);
            const [serial = '', sensorType = '', unit = ''] = token.split('\t');
            const device = this.devices?.find((item) => item.serialNumber === serial);
            const who = device !== undefined && device.name.trim().length > 0 ? device.name : serial;
            const unitText = unit.length > 0 ? `unit "${(0, redact_1.forLog)(unit)}"` : 'no unit';
            this.options.log.info(`${(0, redact_1.forLog)(who)} did not use ${(0, redact_1.forLog)(sensorType)}; ${unitText} is not converted`);
        }
    }
    now() {
        return this.options.now?.() ?? Date.now();
    }
}
exports.CloudSession = CloudSession;
/** The wait after this many rejected polls in a row: the ladder, then the interval, and at least five minutes. */
function backoffMs(failures, intervalMs) {
    return BACKOFF_MS[Math.max(failures, 1) - 1] ?? Math.max(intervalMs, SETTLED_BACKOFF_MS);
}
/** A poll that did not learn whether Airthings is up. The last signal rows stay. */
function idle(waitMs) {
    return {
        waitMs,
        unreachable: false,
        authFailed: false,
        cloudOffline: false,
        reportSignals: false,
        countAs: 'wait',
    };
}
function countsAsOutage(error) {
    if (error instanceof errors_1.AuthError || error instanceof errors_1.RateLimitedError) {
        return false;
    }
    if (error instanceof errors_1.ConnectionError || error instanceof errors_1.ProtocolError) {
        return true;
    }
    if (error instanceof errors_1.HttpStatusError) {
        return error.status >= 500 || error.status === 408;
    }
    return false;
}
function dedupe(devices, log) {
    const seen = new Set();
    const unique = [];
    for (const device of devices) {
        if (seen.has(device.serialNumber)) {
            log.warn(`duplicate serial ${(0, redact_1.forLog)(device.serialNumber)} ignored`);
            continue;
        }
        seen.add(device.serialNumber);
        unique.push(device);
    }
    return unique;
}
/**
 * When to read a monitor's ranges again after a failure: the wait a 429
 * names, soon after a failure that may pass, and at the normal refresh after
 * a refusal or an answer that will not change on its own.
 */
function thresholdRetryMs(error) {
    if (error instanceof errors_1.RateLimitedError) {
        return error.retryAfterMs;
    }
    const lasting = error instanceof errors_1.AuthError
        || error instanceof errors_1.ProtocolError
        || (error instanceof errors_1.HttpStatusError && error.status < 500 && error.status !== 408);
    return lasting ? settings_1.THRESHOLDS_REFRESH_MS : settings_1.THRESHOLDS_RETRY_MS;
}
/** True when the device has a sensor that counts for the tile, so its ranges are worth a request. */
function ratesTile(device) {
    const plan = (0, plan_1.planFor)(device.sensors);
    return plan.radonShort || plan.radonLong || plan.carbonDioxide || plan.pm25 || plan.pm1 || plan.voc || plan.humidity;
}
function deviceLabel(device) {
    return device.name.trim().length > 0 ? device.name : device.serialNumber;
}
function publishable(device, readings, thresholds) {
    if (!(0, plan_1.hasPublishableSensor)((0, plan_1.planFor)(device.sensors))) {
        return [];
    }
    return [{
            accountId: device.accountId,
            serialNumber: device.serialNumber,
            name: device.name,
            type: device.type,
            productName: device.productName,
            sensors: device.sensors,
            samplePresent: readings.has(device.serialNumber),
            reading: readings.get(device.serialNumber) ?? { active: false },
            thresholds,
        }];
}
