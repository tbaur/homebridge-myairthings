"use strict";
/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview The startup lines that name this build and each monitor's accessory.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.versionLine = versionLine;
exports.describeMonitor = describeMonitor;
const settings_1 = require("../settings");
const redact_1 = require("./redact");
const names_1 = require("./names");
/**
 * Which build is running and how often it asks Airthings. It is logged before
 * the first poll, so a bug report has it even when Airthings cannot be reached.
 */
function versionLine(version, refreshIntervalSec) {
    return `${settings_1.PLUGIN_NAME} v${version} → Airthings cloud, polling every ${refreshIntervalSec}s`;
}
/** `"Zone One" (View Plus 2960000001)`: the HomeKit name, then the model and the serial number. */
function describeMonitor(snapshot) {
    const name = (0, names_1.homeKitName)(snapshot.name, snapshot.serialNumber);
    const model = (0, names_1.modelLabel)(snapshot.type, snapshot.productName);
    return `"${(0, redact_1.forLog)(name)}" (${(0, redact_1.forLog)(model)} ${(0, redact_1.forLog)(snapshot.serialNumber)})`;
}
