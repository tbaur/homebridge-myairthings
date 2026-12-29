"use strict";
/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview Turn consumer API JSON into the fields this plugin uses.
 *
 * A bad payload throws. It does not throw the payload: the body can echo a
 * token, and the message would end up in a log.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.MISSING_SERIAL = exports.UNREADABLE_DEVICE = void 0;
exports.parseToken = parseToken;
exports.parseAccounts = parseAccounts;
exports.parseDevices = parseDevices;
exports.parseSensors = parseSensors;
exports.parseThresholds = parseThresholds;
const errors_1 = require("../utils/errors");
/** Stands in for the serial of a device record that could not be read. */
exports.UNREADABLE_DEVICE = '(unreadable)';
/** Stands in for the serial of a device record that had none. */
exports.MISSING_SERIAL = '(missing serial)';
function parseToken(body) {
    const record = object(body, 'token response');
    const token = text(record, 'access_token');
    const type = text(record, 'token_type') ?? 'Bearer';
    const expires = number(record, 'expires_in');
    if (token === undefined || expires === undefined || expires <= 0 || !headerToken(token) || !headerToken(type)) {
        throw new errors_1.ProtocolError('Airthings returned a token response this plugin could not use');
    }
    return { token, type, expiresInSec: expires };
}
function parseAccounts(body) {
    const record = object(body, 'account list');
    const accounts = record.accounts;
    if (!Array.isArray(accounts)) {
        throw new errors_1.ProtocolError('Airthings returned an account list this plugin could not use');
    }
    const parsed = accounts.flatMap((entry) => {
        if (!isRecord(entry)) {
            return [];
        }
        const id = text(entry, 'id');
        return id === undefined ? [] : [{ id }];
    });
    return { accounts: parsed, rejected: accounts.length - parsed.length };
}
function parseDevices(body) {
    const record = object(body, 'device list');
    const devices = record.devices;
    if (!Array.isArray(devices)) {
        throw new errors_1.ProtocolError('Airthings returned a device list this plugin could not use');
    }
    const parsed = [];
    const rejected = [];
    for (const entry of devices) {
        if (!isRecord(entry)) {
            rejected.push(exports.UNREADABLE_DEVICE);
            continue;
        }
        const serialNumber = text(entry, 'serialNumber');
        if (serialNumber === undefined || !/^[0-9A-Za-z]{4,32}$/.test(serialNumber)) {
            rejected.push(serialNumber ?? exports.MISSING_SERIAL);
            continue;
        }
        const sensors = Array.isArray(entry.sensors)
            ? entry.sensors.filter((sensor) => typeof sensor === 'string')
            : undefined;
        parsed.push({
            serialNumber: serialNumber.toLowerCase(),
            apiSerialNumber: serialNumber,
            name: text(entry, 'name') ?? '',
            type: text(entry, 'type') ?? '',
            productName: text(entry, 'productName'),
            sensors,
        });
    }
    return { devices: parsed, rejected, received: devices.length };
}
function parseSensors(body, recordedAt) {
    const record = object(body, 'sensor results');
    const results = record.results;
    if (!Array.isArray(results)) {
        throw new errors_1.ProtocolError('Airthings returned sensor results this plugin could not use');
    }
    return {
        hasNext: record.hasNext === true,
        results: results.flatMap((entry) => parseOneSample(entry, recordedAt)),
    };
}
/**
 * The ranges of each sensor. An entry or a range that is not the documented
 * shape is skipped, so the rest still rate the tile.
 */
function parseThresholds(body) {
    const record = object(body, 'threshold list');
    const entries = record.sensorThresholds;
    if (!Array.isArray(entries)) {
        throw new errors_1.ProtocolError('Airthings returned a threshold list this plugin could not use');
    }
    return entries.flatMap((entry) => {
        if (!isRecord(entry) || !Array.isArray(entry.ranges)) {
            return [];
        }
        const sensorType = text(entry, 'sensorType');
        if (sensorType === undefined) {
            return [];
        }
        return [{ sensorType, unit: text(entry, 'unit') ?? '', ranges: entry.ranges.flatMap(parseRange) }];
    });
}
function parseRange(entry) {
    if (!isRecord(entry)) {
        return [];
    }
    const rating = text(entry, 'rating');
    const from = bound(entry, 'from');
    const to = bound(entry, 'to');
    if (rating === undefined || from === null || to === null) {
        return [];
    }
    const range = { rating };
    if (from !== undefined) {
        range.from = from;
    }
    if (to !== undefined) {
        range.to = to;
    }
    return [range];
}
/** A range bound: a number, undefined for none (`null` or absent), or null when it is not a number. */
function bound(record, key) {
    const value = record[key];
    if (value === null || value === undefined) {
        return undefined;
    }
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
function parseOneSample(entry, recordedAt) {
    if (!isRecord(entry)) {
        return [];
    }
    const serialNumber = text(entry, 'serialNumber');
    if (serialNumber === undefined || !/^[0-9A-Za-z]{4,32}$/.test(serialNumber)) {
        return [];
    }
    const sensors = Array.isArray(entry.sensors) ? entry.sensors.flatMap((sensor) => parseSensor(sensor, recordedAt)) : [];
    const battery = number(entry, 'batteryPercentage');
    return [{
            serialNumber: serialNumber.toLowerCase(),
            sensors,
            // `recordedAt` carries its time zone. `recorded` is deprecated, has no
            // zone, and is read only when `recordedAt` is missing or unreadable.
            recordedAt: time(entry, 'recordedAt', recordedAt) ?? time(entry, 'recorded', recordedAt),
            batteryPercent: battery === undefined ? undefined : clamp(battery, 0, 100),
        }];
}
function time(record, key, read) {
    const value = text(record, key);
    return value === undefined ? undefined : read(value);
}
function parseSensor(entry, recordedAt) {
    if (!isRecord(entry)) {
        return [];
    }
    const sensorType = text(entry, 'sensorType');
    const value = number(entry, 'value');
    const unit = text(entry, 'unit') ?? '';
    if (sensorType === undefined || value === undefined) {
        return [];
    }
    return [{ sensorType, value, unit, recordedAt: time(entry, 'recordedAt', recordedAt) }];
}
function object(body, what) {
    let parsed;
    try {
        parsed = JSON.parse(body);
    }
    catch {
        throw new errors_1.ProtocolError(`Airthings returned a ${what} that was not JSON`);
    }
    if (!isRecord(parsed)) {
        throw new errors_1.ProtocolError(`Airthings returned a ${what} this plugin could not use`);
    }
    return parsed;
}
function headerToken(value) {
    return /^[\x21-\x7E]+$/.test(value);
}
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function text(record, key) {
    const value = record[key];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}
function number(record, key) {
    const value = record[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}
