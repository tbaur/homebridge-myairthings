/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview Shared types. No I/O.
 */
/** Logger surface. Homebridge's `Logging` satisfies it. */
export interface PluginLogger {
    info(message: string): void;
    warn(message: string): void;
    error(message: string): void;
    debug(message: string): void;
}
/** What `config.json` may contain before validation. */
export interface AirthingsPlatformConfig {
    name?: unknown;
    clientId?: unknown;
    clientSecret?: unknown;
    refreshInterval?: unknown;
    co2DetectedThreshold?: unknown;
    debug?: unknown;
    diagnosticsInterval?: unknown;
    pagerdutySignals?: unknown;
}
/** Config the platform is willing to run with. */
export interface ResolvedConfig {
    name: string;
    clientId: string;
    clientSecret: string;
    refreshIntervalSec: number;
    co2DetectedPpm: number;
    debug: boolean;
    diagnosticsIntervalSec: number;
    pagerdutySignals: boolean;
}
export type ConfigStatus = 'ok' | 'notConfigured' | 'invalid';
export interface ConfigResult {
    status: ConfigStatus;
    config?: ResolvedConfig;
    errors: string[];
    warnings: string[];
    /** Facts about the config worth one info line, such as where a credential came from. */
    notes: string[];
}
/** One monitor as the device list describes it. */
export interface ListedDevice {
    accountId: string;
    serialNumber: string;
    /** The serial as Airthings sent it, for a URL. `serialNumber` is lowercase. */
    apiSerialNumber: string;
    name: string;
    type: string;
    /** Airthings' name for the model. Shown instead of `type` when present. */
    productName?: string;
    sensors: readonly string[];
    /** The payload omitted `sensors`. The session may keep the previous list. */
    sensorsOmitted?: boolean;
}
/** One sensor value from a sample payload. */
export interface SensorValue {
    sensorType: string;
    value: number;
    unit: string;
    /** When this value was measured. Airthings repeats an older one for a sensor that the latest sample does not have. */
    recordedAt?: number;
}
/** One sensor's rating ranges, as the thresholds endpoint sends them. */
export interface SensorThresholds {
    sensorType: string;
    unit: string;
    ranges: readonly RawRatingRange[];
}
/** `from` is inclusive and `to` exclusive. Undefined is no bound. */
export interface RawRatingRange {
    from?: number;
    to?: number;
    rating: string;
}
/** One device's latest sample. */
export interface SensorRecord {
    serialNumber: string;
    sensors: readonly SensorValue[];
    recordedAt?: number;
    batteryPercent?: number;
}
/**
 * Readings in the units HomeKit and Eve want.
 *
 * Absent fields were not in the sample. `active` is false when the sample is
 * missing or older than the freshness window.
 */
export interface NormalizedReading {
    active: boolean;
    /** When the sample was recorded, so a later poll is not required to go stale. */
    recordedAt?: number;
    batteryPercent?: number;
    temperatureC?: number;
    humidityPercent?: number;
    radonShortBq?: number;
    radonLongBq?: number;
    co2Ppm?: number;
    vocPpb?: number;
    vocMicrograms?: number;
    pm25Micrograms?: number;
    pm1Micrograms?: number;
    pressureHpa?: number;
    mold?: number;
    lux?: number;
    soundDb?: number;
}
/** The numbers of a reading, without its time. */
export type ReadingNumbers = Omit<NormalizedReading, 'active' | 'recordedAt'>;
/** How old the numbers on an accessory are. Kept with it, so a restart does not make one look newer. */
export interface ReadingTimes {
    /** When the latest sample arrived. Stands in for a sample time that is missing or ahead of this clock. */
    arrivedAt?: number;
    /** When each number was measured that a service is there for. One that is not here has no known age. */
    measuredAt: ReadingNumbers;
}
/** A monitor the platform can publish, with its latest reading if we have one. */
export interface MonitorSnapshot {
    accountId: string;
    serialNumber: string;
    name: string;
    type: string;
    productName?: string;
    sensors: readonly string[];
    reading: NormalizedReading;
    /** The monitor's ranges from the Airthings app. Undefined until they have been read. */
    thresholds?: DeviceThresholds;
    /** False when this poll had no sample for the serial. The last reading stays. */
    samplePresent: boolean;
}
/** Result of one poll. `view` is set only when the device list and samples were read. */
export interface PollOutcome {
    waitMs: number;
    unreachable: boolean;
    /** The client id or secret was rejected. This is not an unreachable cloud. */
    authFailed: boolean;
    /** Three unreachable polls in a row. A rejected client does not count. */
    cloudOffline: boolean;
    /**
     * The account signals have a known state this poll.
     * A rate limit and an unclassified error leave the last rows alone.
     */
    reportSignals: boolean;
    /** Whether this poll is a completed request, a failure, or a deliberate wait. */
    countAs: 'ok' | 'error' | 'wait';
    view?: CloudView;
}
export interface CloudView {
    monitors: readonly MonitorSnapshot[];
    /** Every serial in the device list, including ones this plugin does not publish. */
    listedSerials: readonly string[];
    /** Every account whose device list was empty. */
    emptyAccounts: readonly string[];
    /** True when this poll refreshed the device list and could read all of it, so a monitor that is absent was left out. */
    deviceListFresh: boolean;
    ignored: readonly string[];
}
/** Cached on the Homebridge accessory. The serial number is the identity. */
export interface AccessoryContext {
    serialNumber: string;
    /** Undefined on an accessory stored by an earlier version. */
    accountId?: string;
    deviceType: string;
    /** So a restart shows the same model before the first poll. */
    productName?: string;
    sensors: string[];
    reportsBattery: boolean;
    /** Sample time from the last poll, so a restart can still go inactive at three hours. */
    recordedAt?: number;
    /**
     * The numbers of that sample. HomeKit's own values cannot say which of them
     * a sample gave: they start at 0, and they keep a number the latest sample
     * did not have. Undefined on an accessory stored by an earlier version.
     */
    reading?: ReadingNumbers;
    times: ReadingTimes;
    /** The last ranges read, so a restart rates the tile the same way before the first poll. */
    thresholds?: DeviceThresholds;
    /** 2 when humidity and PM1 were read too. Undefined on an accessory stored by an earlier version. */
    thresholdsVersion?: number;
}
/** Which HomeKit and Eve services a sensor list needs. */
export interface SensorPlan {
    radonShort: boolean;
    radonLong: boolean;
    temperature: boolean;
    humidity: boolean;
    carbonDioxide: boolean;
    voc: boolean;
    pm25: boolean;
    pm1: boolean;
    pressure: boolean;
    mold: boolean;
    light: boolean;
    sound: boolean;
}
/** HomeKit Air Quality words. Excellent and Inferior are unused: Airthings has three bands. */
export type AirQualityWord = 'unknown' | 'good' | 'fair' | 'poor';
/** The readings that count for the tile. Airthings leaves temperature, light, and sound out of a monitor's color. */
export type RatedSensor = 'radon' | 'co2' | 'pm25' | 'pm1' | 'voc' | 'humidity';
/** One range in this plugin's units: Bq/m³, ppm, µg/m³, ppb, and percent. `from` is inclusive and `to` exclusive. */
export interface RatingRange {
    from?: number;
    to?: number;
    /** Unknown for a rating that Airthings added after this version. */
    rating: AirQualityWord;
}
/**
 * The ranges the Airthings app rates a monitor's readings with. As in the app,
 * a sensor with no entry, or a value outside every range, has no rating.
 */
export type DeviceThresholds = Partial<Record<RatedSensor, readonly RatingRange[]>>;
