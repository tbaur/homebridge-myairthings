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
const thresholds_1 = require("../readings/thresholds");
const READING_FIELDS = [
    'batteryPercent',
    'temperatureC',
    'humidityPercent',
    'radonShortBq',
    'radonLongBq',
    'co2Ppm',
    'vocPpb',
    'vocMicrograms',
    'pm25Micrograms',
    'pm1Micrograms',
    'pressureHpa',
    'mold',
    'lux',
    'soundDb',
];
/** Read what an earlier run stored. The cache is data from disk, so every field is checked. */
function parseAccessoryContext(value) {
    if (!isRecord(value)) {
        return undefined;
    }
    const { serialNumber, deviceType, productName, sensors, reportsBattery, recordedAt, reading, thresholds } = value;
    if (typeof serialNumber !== 'string' || !/^[0-9A-Za-z]{4,32}$/.test(serialNumber)) {
        return undefined;
    }
    return {
        serialNumber,
        deviceType: typeof deviceType === 'string' ? deviceType : '',
        productName: typeof productName === 'string' && productName.length > 0 ? productName : undefined,
        sensors: Array.isArray(sensors) ? sensors.filter((sensor) => typeof sensor === 'string') : [],
        reportsBattery: reportsBattery === true,
        recordedAt: typeof recordedAt === 'number' && Number.isFinite(recordedAt) ? recordedAt : undefined,
        reading: isRecord(reading) ? readingNumbers(reading) : undefined,
        thresholds: (0, thresholds_1.parseStoredThresholds)(thresholds),
    };
}
function readingNumbers(value) {
    const numbers = {};
    for (const field of READING_FIELDS) {
        const number = value[field];
        if (typeof number === 'number' && Number.isFinite(number)) {
            numbers[field] = number;
        }
    }
    return numbers;
}
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function writeContext(accessory, snapshot, reportsBattery) {
    const context = {
        serialNumber: snapshot.serialNumber,
        deviceType: snapshot.type,
        productName: snapshot.productName,
        sensors: [...snapshot.sensors],
        reportsBattery,
        recordedAt: snapshot.reading.recordedAt,
        reading: readingNumbers({ ...snapshot.reading }),
        thresholds: snapshot.thresholds,
    };
    accessory.context = context;
}
