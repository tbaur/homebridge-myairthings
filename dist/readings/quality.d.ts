/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview The Home tile.
 *
 * The tile is good, fair, or poor when an Airthings monitor is green, yellow, or
 * red: the worst rating of its readings, with the ranges of the Airthings app.
 * Temperature, light, and sound do not count there, so they do not count here.
 *
 * A bad reading always counts. But the tile is only good when no rated sensor of
 * the monitor is missing from the sample, because that one could be the bad one.
 */
import type { AirQualityWord, DeviceThresholds, NormalizedReading, SensorPlan } from '../types';
export declare function airQuality(plan: SensorPlan, reading: NormalizedReading, thresholds?: DeviceThresholds): AirQualityWord;
/**
 * The reading that set the tile's level, for a log line: `radon 160 Bq/m³`.
 *
 * Several readings can share the worst rating. Given the previous sample, the
 * one whose own rating changed is named, since that is the one that moved the tile.
 */
export declare function qualityCause(reading: NormalizedReading, previous?: NormalizedReading, thresholds?: DeviceThresholds): string | undefined;
