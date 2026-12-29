/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview The platform. It owns which accessories exist, and nothing else.
 *
 * A monitor's identity is its serial number. Adopting a cached accessory keeps
 * the room and the automations. A bad config leaves those accessories
 * registered and answering No Response. A failed poll does not remove one.
 * A monitor is removed only after several complete device lists in a row that
 * omitted it, and never because a list was empty.
 */
import type { API, DynamicPlatformPlugin, Logging, PlatformAccessory, PlatformConfig } from 'homebridge';
import type { AccessoryHost } from './devices/host';
import type { PluginLogger } from './types';
/** Homebridge's dynamic platform for an Airthings account. */
export declare class AirthingsPlatform implements DynamicPlatformPlugin, AccessoryHost {
    readonly api: API;
    readonly log: Logging;
    readonly pluginVersion: string;
    private readonly restored;
    private readonly handlers;
    /** Complete device lists in a row that left each accessory out. */
    private readonly omissions;
    private emptyListLogged;
    private readonly diagnostics;
    private config?;
    private session?;
    private client?;
    private readonly reporter;
    /** When the next poll runs, for the poll summary line. */
    private nextWaitMs;
    private timer?;
    private diagnosticsTimer?;
    private signals?;
    /** The last completed poll was a rejected client. */
    private authFailed;
    private cloudOffline;
    private launched;
    private stopped;
    /** A device list has been applied, so each accessory has had its startup line. */
    private listed;
    /** `Platform ready` has been logged. */
    private ready;
    private cyclePromise;
    constructor(log: Logging, platformConfig: PlatformConfig, api: API);
    get hap(): API['hap'];
    get co2DetectedPpm(): number;
    /** Resolves when the current poll has finished. */
    settled(): Promise<void>;
    configureAccessory(accessory: PlatformAccessory): void;
    /** Handlers for accessories Homebridge restored, so an outage can mark them inactive before the next good poll. */
    private attachRestored;
    noteSampleExpired(serialNumber: string): void;
    private cycle;
    private applyOutcome;
    private noteSignals;
    private applyView;
    /** Once, when the first poll has finished. */
    private markReady;
    /**
     * Until this run has read a monitor's ranges, the ones cached on its
     * accessory rate the tile, so a restart or a failed read does not flip it.
     */
    private withCachedThresholds;
    private uuidDisplayName;
    private createAccessory;
    /**
     * The Home app keeps a rename made there to itself, so the name published
     * here is always the one from Airthings.
     */
    private rename;
    private adopt;
    /** Remove each accessory that enough complete device lists in a row have left out. */
    private removeMissing;
    /** A line per monitor when its sample is new or something about it changed, then one debug line for the poll. */
    private logReadings;
    private keepRestoredUnavailable;
    /** Answer every read of a cached accessory with No Response. */
    private refuseReads;
    private markStale;
    private schedule;
    private startDiagnostics;
    private diagnosticsLine;
    private restState;
    private stop;
    private uuid;
}
export type { PluginLogger };
