"use strict";
/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview What is stored on a cached accessory. The serial number is the identity.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseAccessoryContext = parseAccessoryContext;
exports.writeContext = writeContext;
function parseAccessoryContext(value) {
    if (typeof value !== 'object' || value === null) {
        return undefined;
    }
    const record = value;
    if (typeof record.serialNumber !== 'string' || !/^[0-9A-Za-z]{4,32}$/.test(record.serialNumber)) {
        return undefined;
    }
    return {
        serialNumber: record.serialNumber,
        deviceType: typeof record.deviceType === 'string' ? record.deviceType : '',
        sensors: Array.isArray(record.sensors) ? record.sensors.filter((sensor) => typeof sensor === 'string') : [],
        reportsBattery: record.reportsBattery === true,
        recordedAt: typeof record.recordedAt === 'number' && Number.isFinite(record.recordedAt) ? record.recordedAt : undefined,
    };
}
function writeContext(accessory, snapshot, reportsBattery) {
    const context = {
        serialNumber: snapshot.serialNumber,
        deviceType: snapshot.type,
        sensors: [...snapshot.sensors],
        reportsBattery,
        recordedAt: snapshot.reading.recordedAt,
    };
    accessory.context = context;
}
