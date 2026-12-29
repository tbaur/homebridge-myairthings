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
 * A bad reading always counts. But the tile is only good when every rated sensor
 * of the monitor is known to be, because one that is missing could be the bad one.
 */
import type { AirQualityWord, DeviceThresholds, NormalizedReading, SensorPlan } from '../types';
export declare function airQuality(plan: SensorPlan, reading: NormalizedReading, thresholds?: DeviceThresholds): AirQualityWord;
/**
 * The reading that moved the tile, for a log line: `radon 160 Bq/m³`.
 *
 * When the tile got worse, that is the reading whose own rating changed to the
 * worst one. When it improved, it is one that left the old worst rating.
 */
export declare function qualityCause(reading: NormalizedReading, previous?: NormalizedReading, thresholds?: DeviceThresholds): string | undefined;
