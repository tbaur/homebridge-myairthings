/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview One Airthings monitor.
 *
 * Reads return the last published value. A poll pushes changes. Nothing here
 * waits on the network.
 */
import type { HAP, PlatformAccessory } from 'homebridge';
import type { DeviceThresholds, NormalizedReading, ReadingTimes } from '../types';
import { BaseAccessory, type MonitorInit } from './base-accessory';
export interface MonitorUpdate {
    sensors: readonly string[];
    battery: boolean;
    reading: NormalizedReading;
    /** The reading is a sample from this poll, and not one that was held or restored. */
    sampled?: boolean;
    /** The Airthings app's ranges. Without them the tile uses the built-in bands. */
    thresholds?: DeviceThresholds;
}
/** HomeKit accessory for a single monitor. */
export declare class MonitorAccessory extends BaseAccessory {
    private plan;
    private reading;
    private sampled;
    /** Numbers that were published in this run. Any other 0 can be the value HomeKit starts at. */
    private readonly given;
    private thresholds?;
    private services?;
    readonly serialNumber: string;
    private staleTimer?;
    private inactiveLogged;
    private expiredLogged;
    private readonly times;
    /** The number that a service is there for, for the services with one such number. */
    private readonly mainNumber;
    constructor(init: MonitorInit & {
        times?: ReadingTimes;
    });
    /** Rebuild services to match the sensor list, then publish the reading. */
    sync(update: MonitorUpdate): void;
    /** Stop the stale timer. The accessory is about to be removed or replaced. */
    release(): void;
    /** Keep the last numbers and mark every service inactive. */
    markStale(reason?: string): void;
    /** The last reading, judged by its own age. A poll that had no sample for this monitor does not change it. */
    heldReading(now: number): NormalizedReading;
    /** How old the numbers are, for the accessory cache. */
    readingTimes(): ReadingTimes;
    /** True when the latest sample is still inside the freshness window. */
    isLive(): boolean;
    private armStale;
    private noteInactive;
    private noteExpired;
    /** When the latest sample was measured, or when it arrived if it does not say. */
    private sampleTime;
    /** A number whose age is not known counts as expired: it can be one that no sample gave. */
    private isExpired;
    /**
     * Remember how old a service's number is. It keeps its age while later
     * samples come without it, such as after one sensor failed, and through a
     * restart.
     */
    private noteMeasured;
    private clearStaleTimer;
    private publishAll;
    /**
     * The tile and the numbers on it. The service is inactive while one of
     * those numbers is from an earlier sample, such as after a sensor failed.
     */
    private publishAir;
    private publishTemperature;
    private publishHumidity;
    private publishCarbonDioxide;
    private publishLight;
    private publishBattery;
    /** False when the pressure on show is from an earlier sample. */
    private publishPressure;
    /**
     * Publish a number that its service can be without. It is added with its
     * first value. Returns false when a number from an earlier sample is still
     * on show, because this reading does not have it.
     */
    private publishNumber;
    /** When what a service shows was measured. */
    private shownSince;
    private qualityValue;
    /**
     * No Response while unavailable or once the reading has expired, and
     * otherwise the last published value.
     *
     * Decided on each read, so an outage of any length needs no timer. The last
     * case also replaces the handler, and with the next read the failed status,
     * of an accessory that was unavailable earlier in this run.
     */
    private answerReads;
}
/**
 * Numbers already on an accessory that an earlier version cached without its
 * last reading, so a restart does not invent one.
 */
export declare function readingFromAccessory(accessory: PlatformAccessory, hap: HAP): Partial<NormalizedReading>;
