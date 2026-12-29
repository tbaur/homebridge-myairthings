"use strict";
/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview Consumer API client.
 *
 * One logical operation is a device list or a sensor page. The session, not
 * this class, decides whether an error is an outage.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.AirthingsClient = void 0;
const http_1 = require("./http");
const rate_limit_1 = require("./rate-limit");
const parse_1 = require("./parse");
const urls_1 = require("./urls");
const sample_1 = require("../readings/sample");
const settings_1 = require("../settings");
const errors_1 = require("../utils/errors");
const redact_1 = require("../utils/redact");
/** Talks to the consumer API. Holds the access token and the rate-limit clock. */
class AirthingsClient {
    options;
    transport;
    now;
    token;
    notBefore = 0;
    budget;
    listComplete = false;
    accountsWithoutDevices = [];
    abortController = new AbortController();
    constructor(options) {
        this.options = options;
        this.transport = options.transport ?? http_1.requestJson;
        this.now = options.now ?? Date.now;
    }
    blockedForMs(now) {
        return Math.max(0, this.notBefore - now);
    }
    rateBudget() {
        return this.budget;
    }
    deviceListComplete() {
        return this.listComplete;
    }
    emptyAccounts() {
        return this.accountsWithoutDevices;
    }
    abort() {
        this.abortController.abort();
        this.abortController = new AbortController();
    }
    async listDevices() {
        const { accounts, rejected } = (0, parse_1.parseAccounts)((await this.authorized((0, urls_1.accountsUrl)(), 'account list')).body);
        if (accounts.length === 0) {
            // No account id was read, so this is not an empty home. Cached monitors stay.
            this.options.log?.info('Airthings returned no accounts');
            throw new errors_1.NoAccountsError();
        }
        if (rejected > 0) {
            this.options.log?.warn(`${rejected} Airthings account(s) skipped; no usable id`);
        }
        let complete = rejected === 0;
        const devices = [];
        const empty = [];
        let received = 0;
        for (const account of accounts) {
            const parsed = (0, parse_1.parseDevices)((await this.authorized((0, urls_1.devicesUrl)(account.id), 'device list')).body);
            received += parsed.received;
            if (parsed.received === 0) {
                empty.push(account.id);
            }
            for (const serial of parsed.rejected) {
                this.options.log?.warn(rejectedDeviceLine(serial));
                // A record without its serial can be any monitor. One with a serial
                // this plugin does not use is not one that it has an accessory for.
                complete &&= serial !== parse_1.UNREADABLE_DEVICE && serial !== parse_1.MISSING_SERIAL;
            }
            for (const row of parsed.devices) {
                devices.push({
                    accountId: account.id,
                    serialNumber: row.serialNumber,
                    apiSerialNumber: row.apiSerialNumber,
                    name: row.name,
                    type: row.type,
                    productName: row.productName,
                    sensors: row.sensors ?? [],
                    sensorsOmitted: row.sensors === undefined,
                });
            }
        }
        if (received > 0 && devices.length === 0) {
            throw new Error('Airthings device list could not be used');
        }
        this.listComplete = complete;
        this.accountsWithoutDevices = empty;
        return devices;
    }
    async listSamples(accountIds) {
        const readings = new Map();
        const ignored = [];
        for (const accountId of unique(accountIds)) {
            const page = await this.sensorPages(accountId);
            for (const [serial, reading] of page.readings) {
                readings.set(serial, reading);
            }
            ignored.push(...page.ignored);
        }
        return { readings, ignored };
    }
    async listThresholds(accountId, serialNumber) {
        this.assertBudget();
        return (0, parse_1.parseThresholds)((await this.authorized((0, urls_1.thresholdsUrl)(accountId, serialNumber), 'thresholds')).body);
    }
    async sensorPages(accountId) {
        const readings = new Map();
        const ignored = [];
        for (let page = 1; page <= settings_1.MAX_SENSOR_PAGES; page += 1) {
            this.assertBudget();
            const body = (await this.authorized((0, urls_1.sensorsUrl)(accountId, page), `sensors page ${page}`)).body;
            const parsed = (0, parse_1.parseSensors)(body, sample_1.parseRecordedAt);
            for (const record of parsed.results) {
                const normalized = (0, sample_1.normalizeSample)(record, this.now());
                readings.set(record.serialNumber, normalized.reading);
                ignored.push(...normalized.ignored);
            }
            if (!parsed.hasNext) {
                return { readings, ignored };
            }
        }
        this.options.log?.error('Airthings sensor results exceeded the page cap');
        return { readings, ignored };
    }
    assertBudget() {
        const wait = this.blockedForMs(this.now());
        if (wait > 0) {
            throw new errors_1.RateLimitedError(wait);
        }
    }
    /** A GET with the access token. `operation` names the call in an error, never the URL. */
    async authorized(url, operation, allowRetry = true) {
        await this.ensureToken();
        const token = this.token;
        if (token === undefined) {
            throw new errors_1.AuthError();
        }
        try {
            return await this.call({
                method: 'GET',
                url,
                operation,
                headers: { authorization: `${token.type} ${token.value}` },
                tracksBudget: true,
            });
        }
        catch (error) {
            if (allowRetry && error instanceof errors_1.AuthError && this.token !== undefined) {
                this.token = undefined;
                return this.authorized(url, operation, false);
            }
            throw error;
        }
    }
    async ensureToken() {
        const now = this.now();
        if (this.token !== undefined && this.token.expiresAt - 60_000 > now) {
            return;
        }
        const response = await this.requestToken();
        const parsed = (0, parse_1.parseToken)(response.body);
        this.token = {
            value: parsed.token,
            type: parsed.type,
            expiresAt: this.now() + parsed.expiresInSec * 1000,
        };
    }
    /**
     * The documented client-credentials body. Airthings answers an unknown
     * client or a wrong secret with 400, not 401, and this body is otherwise
     * fixed, so a 400 here is the credentials.
     */
    async requestToken() {
        try {
            return await this.call({
                method: 'POST',
                url: settings_1.TOKEN_URL,
                operation: 'token request',
                body: {
                    grant_type: 'client_credentials',
                    client_id: this.options.clientId,
                    client_secret: this.options.clientSecret,
                    scope: [settings_1.TOKEN_SCOPE],
                },
                // The token host is not the consumer API. Its headers say nothing
                // about the consumer API's hourly budget.
                tracksBudget: false,
            });
        }
        catch (error) {
            if (error instanceof errors_1.HttpStatusError && error.status === 400) {
                throw new errors_1.AuthError();
            }
            throw error;
        }
    }
    async call(request) {
        let response;
        try {
            response = await this.transport({
                method: request.method,
                url: request.url,
                body: request.body,
                headers: request.headers,
                connectTimeoutMs: settings_1.CONNECT_TIMEOUT_MS,
                totalTimeoutMs: settings_1.REQUEST_TIMEOUT_MS,
                maxBytes: settings_1.MAX_RESPONSE_BYTES,
                signal: this.abortController.signal,
            });
        }
        catch (error) {
            if (error instanceof errors_1.ConnectionError) {
                throw new errors_1.ConnectionError(request.operation, { cause: error });
            }
            if (error instanceof errors_1.ProtocolError) {
                throw new errors_1.ProtocolError(request.operation, { cause: error });
            }
            throw error;
        }
        if (request.tracksBudget) {
            this.note(response.headers);
        }
        return this.interpret(response, request.operation, request.tracksBudget);
    }
    note(headers) {
        const remaining = headerNumber(headers, 'x-ratelimit-remaining');
        if (remaining !== undefined) {
            const limit = headerNumber(headers, 'x-ratelimit-limit');
            this.budget = limit === undefined ? { remaining } : { remaining, limit };
        }
        const wait = (0, rate_limit_1.rateLimitWaitMs)(headers, this.now());
        if (wait !== undefined) {
            this.notBefore = Math.max(this.notBefore, this.now() + wait);
        }
    }
    interpret(response, operation, tracksBudget) {
        if (response.status === 401 || response.status === 403) {
            throw new errors_1.AuthError();
        }
        if (response.status === 429) {
            // A host outside the budget still says how long to wait for itself.
            const waited = tracksBudget
                ? this.blockedForMs(this.now())
                : (0, rate_limit_1.rateLimitWaitMs)(response.headers, this.now()) ?? 0;
            throw new errors_1.RateLimitedError(waited > 0 ? waited : settings_1.DEFAULT_RATE_LIMIT_WAIT_MS);
        }
        if (response.status < 200 || response.status >= 300) {
            throw new errors_1.HttpStatusError(response.status, operation);
        }
        return response;
    }
}
exports.AirthingsClient = AirthingsClient;
function unique(values) {
    return [...new Set(values)];
}
function rejectedDeviceLine(serial) {
    if (serial === parse_1.UNREADABLE_DEVICE) {
        return 'a device was skipped; its record could not be read';
    }
    if (serial === parse_1.MISSING_SERIAL) {
        return 'a device was skipped; it had no serial number';
    }
    return `device serial "${(0, redact_1.forLog)(serial)}" was skipped; a serial is 4 to 32 letters or digits`;
}
function headerNumber(headers, name) {
    const raw = headers[name];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (value === undefined || !/^\d+$/.test(value.trim())) {
        return undefined;
    }
    return Number(value.trim());
}
