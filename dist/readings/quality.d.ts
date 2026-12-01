/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview The Home tile.
 *
 * When a monitor reports radon, the Good / Fair / Poor value is that radon reading.
 * CO₂, particles, and VOC stay on their own services.
 *
 * A monitor with no radon uses the worst of CO₂, PM2.5, and VOC.
 * Humidity stays on the humidity service.
 *
 * Each value is rated with the monitor's ranges from the Airthings app when
 * they rate it, and otherwise with the built-in bands, which are Airthings'
 * published defaults.
 */
import type { AirQualityWord, DeviceThresholds, NormalizedReading, SensorPlan } from '../types';
export declare function airQuality(plan: SensorPlan, reading: NormalizedReading, thresholds?: DeviceThresholds): AirQualityWord;
/**
 * The reading that set the tile's level, for a log line: `radon 160 Bq/m³`.
 *
 * Without radon, several sensors can share the worst band. Given the previous
 * reading, the one whose own band changed is named, since that is the one
 * that moved the tile.
 */
export declare function qualityCause(plan: SensorPlan, reading: NormalizedReading, previous?: NormalizedReading, thresholds?: DeviceThresholds): string | undefined;
