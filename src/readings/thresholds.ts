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

import type {
  AirQualityWord,
  DeviceThresholds,
  NormalizedReading,
  RatedSensor,
  RatingRange,
  SensorThresholds,
} from '../types'
import { convertSensor } from './units'

/** The sensor types that count for the tile, and the reading each one converts to. */
const RATED: Readonly<Record<string, { sensor: RatedSensor, field: keyof NormalizedReading }>> = {
  radonShortTermAvg: { sensor: 'radon', field: 'radonShortBq' },
  co2: { sensor: 'co2', field: 'co2Ppm' },
  pm25: { sensor: 'pm25', field: 'pm25Micrograms' },
  pm1: { sensor: 'pm1', field: 'pm1Micrograms' },
  voc: { sensor: 'voc', field: 'vocPpb' },
  humidity: { sensor: 'humidity', field: 'humidityPercent' },
}

/** Airthings' published defaults, for a monitor whose own ranges have not been read. It publishes none for PM1. */
export const DEFAULT_RANGES: DeviceThresholds = {
  radon: [{ to: 100, rating: 'good' }, { from: 100, to: 150, rating: 'fair' }, { from: 150, rating: 'poor' }],
  co2: [{ to: 800, rating: 'good' }, { from: 800, to: 1000, rating: 'fair' }, { from: 1000, rating: 'poor' }],
  pm25: [{ to: 10, rating: 'good' }, { from: 10, to: 25, rating: 'fair' }, { from: 25, rating: 'poor' }],
  voc: [{ to: 250, rating: 'good' }, { from: 250, to: 2000, rating: 'fair' }, { from: 2000, rating: 'poor' }],
  humidity: [
    { to: 25, rating: 'poor' },
    { from: 25, to: 30, rating: 'fair' },
    { from: 30, to: 60, rating: 'good' },
    { from: 60, to: 70, rating: 'fair' },
    { from: 70, rating: 'poor' },
  ],
}

const RATINGS: Readonly<Record<string, AirQualityWord>> = {
  GOOD: 'good',
  FAIR: 'fair',
  POOR: 'poor',
  UNKNOWN: 'unknown',
}

const SENSORS: readonly RatedSensor[] = ['radon', 'co2', 'pm25', 'pm1', 'voc', 'humidity']

/**
 * The ranges for the sensors that count for the tile, in this plugin's units.
 *
 * A sensor in a unit that is not converted gets the default ranges, or it would
 * not count at all.
 */
export function deviceThresholds(rows: readonly SensorThresholds[]): DeviceThresholds {
  const result: DeviceThresholds = {}
  for (const row of rows) {
    const rated = RATED[row.sensorType]
    if (rated === undefined) {
      continue
    }
    const ranges: RatingRange[] = []
    let convertible = true
    for (const range of row.ranges) {
      const rating = RATINGS[range.rating.toUpperCase()] ?? 'unknown'
      const from = bound(row, range.from, rated.field)
      const to = bound(row, range.to, rated.field)
      if (from === null || to === null) {
        convertible = false
        break
      }
      ranges.push(withBounds(rating, from, to))
    }
    const known = convertible ? ranges : DEFAULT_RANGES[rated.sensor]
    if (known !== undefined && known.length > 0) {
      result[rated.sensor] = known
    }
  }
  return result
}

/** The rating of a value, or undefined when no range holds it. */
export function rateWith(ranges: readonly RatingRange[] | undefined, value: number): AirQualityWord | undefined {
  return ranges?.find((range) => (range.from === undefined || value >= range.from)
    && (range.to === undefined || value < range.to))?.rating
}

/** The sensors these ranges cover, for a log line. */
export function ratedSensors(thresholds: DeviceThresholds | undefined): RatedSensor[] {
  return SENSORS.filter((sensor) => (thresholds?.[sensor]?.length ?? 0) > 0)
}

/** True when two sets of ranges are the same, range for range. */
export function sameThresholds(a: DeviceThresholds | undefined, b: DeviceThresholds | undefined): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))
}

/** Ranges stored on a cached accessory. The cache is data from disk, so every field is checked. */
export function parseStoredThresholds(value: unknown): DeviceThresholds | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  const result: DeviceThresholds = {}
  for (const sensor of SENSORS) {
    const stored = value[sensor]
    if (!Array.isArray(stored)) {
      continue
    }
    const ranges = stored.flatMap(storedRange)
    if (ranges.length > 0) {
      result[sensor] = ranges
    }
  }
  return ratedSensors(result).length > 0 ? result : undefined
}

/** Adds what a version before 1.4.0 did not read. PM1 has no defaults. */
export function withDefaultHumidity(stored: DeviceThresholds | undefined): DeviceThresholds | undefined {
  return stored && { humidity: DEFAULT_RANGES.humidity, ...stored }
}

/**
 * One bound in this plugin's unit. Undefined is no bound. Null means the
 * unit is not converted, so the whole sensor is left out.
 */
function bound(row: SensorThresholds, value: number | undefined, field: keyof NormalizedReading): number | undefined | null {
  if (value === undefined) {
    return undefined
  }
  const converted = convertSensor({ sensorType: row.sensorType, value, unit: row.unit })?.[field]
  return typeof converted === 'number' ? converted : null
}

function storedRange(value: unknown): RatingRange[] {
  if (!isRecord(value)) {
    return []
  }
  const rating = typeof value.rating === 'string' ? RATINGS[value.rating.toUpperCase()] : undefined
  const from = finite(value.from)
  const to = finite(value.to)
  if (rating === undefined || from === null || to === null) {
    return []
  }
  return [withBounds(rating, from, to)]
}

/** Undefined when absent, null when present but not a finite number. */
function finite(value: unknown): number | undefined | null {
  if (value === undefined || value === null) {
    return undefined
  }
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function withBounds(rating: AirQualityWord, from: number | undefined, to: number | undefined): RatingRange {
  const range: RatingRange = { rating }
  if (from !== undefined) {
    range.from = from
  }
  if (to !== undefined) {
    range.to = to
  }
  return range
}

/** The ranges as plain tuples in sensor order, so key order cannot make two equal sets differ. */
function canonical(thresholds: DeviceThresholds | undefined): unknown[] {
  return ratedSensors(thresholds).map((sensor) => [
    sensor,
    (thresholds?.[sensor] ?? []).map((range) => [range.from ?? null, range.to ?? null, range.rating]),
  ])
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
