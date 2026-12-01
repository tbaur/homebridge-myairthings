/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview The ranges the Airthings app rates a monitor's readings with.
 *
 * The thresholds endpoint sends each sensor's ranges in the units the sensor
 * endpoint uses. They are converted once, with the same code as a sample, so
 * a range and a reading are always compared in the same unit.
 */
import type { DeviceThresholds, RatedSensor, Rating, RatingRange, SensorThresholds } from '../types';
/**
 * The ranges for the sensors that can set the tile, in this plugin's units.
 *
 * A sensor in a unit that is not converted is left out, and so is a range
 * with a rating other than good, fair, or poor. A value they would have
 * rated uses the built-in bands.
 */
export declare function deviceThresholds(rows: readonly SensorThresholds[]): DeviceThresholds;
/** The rating of a value, or undefined when no range holds it. */
export declare function rateWith(ranges: readonly RatingRange[] | undefined, value: number): Rating | undefined;
/** The sensors these ranges cover, for a log line. */
export declare function ratedSensors(thresholds: DeviceThresholds | undefined): RatedSensor[];
/** True when two sets of ranges are the same, range for range. */
export declare function sameThresholds(a: DeviceThresholds | undefined, b: DeviceThresholds | undefined): boolean;
/** Ranges stored on a cached accessory. The cache is data from disk, so every field is checked. */
export declare function parseStoredThresholds(value: unknown): DeviceThresholds | undefined;
