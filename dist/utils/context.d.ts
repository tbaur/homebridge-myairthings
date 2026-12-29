/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview What is stored on a cached accessory. The serial number is the identity.
 */
import type { PlatformAccessory } from 'homebridge';
import type { AccessoryContext, MonitorSnapshot, ReadingTimes } from '../types';
/** Read what an earlier run stored. The cache is data from disk, so every field is checked. */
export declare function parseAccessoryContext(value: unknown): AccessoryContext | undefined;
export declare function writeContext(accessory: PlatformAccessory, snapshot: MonitorSnapshot, reportsBattery: boolean, times: ReadingTimes): void;
