/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview What every monitor accessory shares.
 *
 * Unavailable means No Response. A cloud blip does not use that path: the
 * sensor stays up and StatusActive goes false, so the last reading remains.
 */
import type { Characteristic, CharacteristicValue, PlatformAccessory, Service, WithUUID } from 'homebridge';
import type { AccessoryHost } from './host';
/**
 * A HAP characteristic class, such as `Characteristic.AirQuality`, or a
 * custom characteristic's display name. HAP types its lookups two ways: some
 * take any subclass of Characteristic, others a class with a no-argument
 * constructor. Every concrete HAP class is both.
 */
export type CharacteristicKey = string | (WithUUID<typeof Characteristic> & WithUUID<new () => Characteristic>);
export interface MonitorInit {
    host: AccessoryHost;
    accessory: PlatformAccessory;
    displayName: string;
    model: string;
    serialNumber: string;
    unavailable: boolean;
}
export declare abstract class BaseAccessory {
    protected readonly host: AccessoryHost;
    protected readonly accessory: PlatformAccessory;
    displayName: string;
    protected readonly unavailable: boolean;
    constructor(init: MonitorInit);
    /** Refresh Accessory Information after a later poll renames the monitor. */
    updateIdentity(input: {
        displayName: string;
        model: string;
        serialNumber: string;
    }): void;
    /** Answer a read with No Response. */
    protected noResponse(): never;
    protected publish(service: Service, characteristic: CharacteristicKey, value: CharacteristicValue): void;
    private configureInformation;
}
