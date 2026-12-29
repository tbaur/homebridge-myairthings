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
import type { SensorRecord, SensorThresholds } from '../types';
export interface AccessToken {
    token: string;
    type: string;
    expiresInSec: number;
}
export interface AccountRow {
    id: string;
}
export interface ParsedAccountList {
    accounts: AccountRow[];
    /** How many accounts had no usable id. Their monitors are in no device list. */
    rejected: number;
}
export interface DeviceRow {
    serialNumber: string;
    /** The serial as sent, for a URL. `serialNumber` is lowercase. */
    apiSerialNumber: string;
    name: string;
    type: string;
    /** Airthings' name for the model, such as `Corentium Home 2`. Undefined when not sent. */
    productName?: string;
    /** Undefined when the payload omitted `sensors`. An empty array was present. */
    sensors?: string[];
}
/** Stands in for the serial of a device record that could not be read. */
export declare const UNREADABLE_DEVICE = "(unreadable)";
/** Stands in for the serial of a device record that had none. */
export declare const MISSING_SERIAL = "(missing serial)";
export interface ParsedDeviceList {
    devices: DeviceRow[];
    /** The serial of each device that was skipped, or one of the two stand-ins above. */
    rejected: string[];
    received: number;
}
export interface SensorPage {
    results: SensorRecord[];
    hasNext: boolean;
}
export declare function parseToken(body: string): AccessToken;
export declare function parseAccounts(body: string): ParsedAccountList;
export declare function parseDevices(body: string): ParsedDeviceList;
export declare function parseSensors(body: string, recordedAt: (value: string) => number | undefined): SensorPage;
/**
 * The ranges of each sensor. An entry or a range that is not the documented
 * shape is skipped, so the rest still rate the tile.
 */
export declare function parseThresholds(body: string): SensorThresholds[];
