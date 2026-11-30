/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview What is stored on a cached accessory. The serial number is the identity.
 */
import type { PlatformAccessory } from 'homebridge';
import type { AccessoryContext, MonitorSnapshot } from '../types';
export declare function parseAccessoryContext(value: unknown): AccessoryContext | undefined;
export declare function writeContext(accessory: PlatformAccessory, snapshot: MonitorSnapshot, reportsBattery: boolean): void;
