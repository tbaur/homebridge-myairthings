/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview Consumer API client.
 *
 * One logical operation is a device list or a sensor page. The session, not
 * this class, decides whether an error is an outage.
 */
import type { HttpResponse, JsonRequest } from './http';
import type { ListedDevice, NormalizedReading, PluginLogger, SensorThresholds } from '../types';
export interface SampleBatch {
    readings: ReadonlyMap<string, NormalizedReading>;
    ignored: readonly string[];
}
/** The hourly request budget from the last response that reported it. */
export interface RateBudget {
    remaining: number;
    limit?: number;
}
/** What the session needs from the API. */
export interface CloudClient {
    blockedForMs(now: number): number;
    rateBudget?(): RateBudget | undefined;
    listDevices(): Promise<ListedDevice[]>;
    /** False when the last device list had an account or a device that could not be identified. */
    deviceListComplete?(): boolean;
    /** The accounts that the last device list had no monitor for. */
    emptyAccounts?(): readonly string[];
    listSamples(accountIds: readonly string[]): Promise<SampleBatch>;
    /** One monitor's rating ranges. `serialNumber` is the serial as Airthings sent it. */
    listThresholds(accountId: string, serialNumber: string): Promise<SensorThresholds[]>;
    abort(): void;
}
interface ClientOptions {
    clientId: string;
    clientSecret: string;
    transport?: (request: JsonRequest) => Promise<HttpResponse>;
    now?: () => number;
    log?: PluginLogger;
}
/** Talks to the consumer API. Holds the access token and the rate-limit clock. */
export declare class AirthingsClient implements CloudClient {
    private readonly options;
    private readonly transport;
    private readonly now;
    private token?;
    private notBefore;
    private budget?;
    private listComplete;
    private accountsWithoutDevices;
    private abortController;
    constructor(options: ClientOptions);
    blockedForMs(now: number): number;
    rateBudget(): RateBudget | undefined;
    deviceListComplete(): boolean;
    emptyAccounts(): readonly string[];
    abort(): void;
    listDevices(): Promise<ListedDevice[]>;
    listSamples(accountIds: readonly string[]): Promise<SampleBatch>;
    listThresholds(accountId: string, serialNumber: string): Promise<SensorThresholds[]>;
    private sensorPages;
    private assertBudget;
    /** A GET with the access token. `operation` names the call in an error, never the URL. */
    private authorized;
    private ensureToken;
    /**
     * The documented client-credentials body. Airthings answers an unknown
     * client or a wrong secret with 400, not 401, and this body is otherwise
     * fixed, so a 400 here is the credentials.
     */
    private requestToken;
    private call;
    private note;
    private interpret;
}
export {};
