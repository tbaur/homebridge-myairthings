/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview The startup lines that name this build and each monitor's accessory.
 */
import type { MonitorSnapshot } from '../types';
/**
 * Which build is running and how often it asks Airthings. It is logged before
 * the first poll, so a bug report has it even when Airthings cannot be reached.
 */
export declare function versionLine(version: string, refreshIntervalSec: number): string;
/** `"Zone One" (View Plus 2960000001)`: the HomeKit name, then the model and the serial number. */
export declare function describeMonitor(snapshot: MonitorSnapshot): string;
