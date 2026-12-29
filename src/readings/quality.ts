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

import type { AirQualityWord, DeviceThresholds, NormalizedReading, RatedSensor, SensorPlan } from '../types'
import { DEFAULT_RANGES, ratedSensors, rateWith } from './thresholds'

const RANK: Record<AirQualityWord, number> = {
  unknown: 0,
  good: 1,
  fair: 2,
  poor: 3,
}

interface RatedReading {
  sensor: RatedSensor
  isListed: (plan: SensorPlan) => boolean
  value: (reading: NormalizedReading) => number | undefined
  text: (value: number) => string
}

const READINGS: readonly RatedReading[] = [
  // The long-term average stands in when the sample has no short-term one.
  {
    sensor: 'radon',
    isListed: (plan) => plan.radonShort || plan.radonLong,
    value: (reading) => reading.radonShortBq ?? reading.radonLongBq,
    text: (value) => `radon ${Math.round(value)} Bq/m³`,
  },
  { sensor: 'co2', isListed: (plan) => plan.carbonDioxide, value: (reading) => reading.co2Ppm, text: (value) => `CO2 ${Math.round(value)} ppm` },
  { sensor: 'pm25', isListed: (plan) => plan.pm25, value: (reading) => reading.pm25Micrograms, text: (value) => `PM2.5 ${Math.round(value)} µg/m³` },
  { sensor: 'pm1', isListed: (plan) => plan.pm1, value: (reading) => reading.pm1Micrograms, text: (value) => `PM1 ${Math.round(value)} µg/m³` },
  { sensor: 'voc', isListed: (plan) => plan.voc, value: (reading) => reading.vocPpb, text: (value) => `VOC ${Math.round(value)} ppb` },
  { sensor: 'humidity', isListed: (plan) => plan.humidity, value: (reading) => reading.humidityPercent, text: (value) => `humidity ${Math.round(value)}%` },
]

export function airQuality(plan: SensorPlan, reading: NormalizedReading, thresholds?: DeviceThresholds): AirQualityWord {
  const ranges = rangesFor(thresholds)
  const levels = READINGS.map((rated) => {
    const isMissing = rated.isListed(plan) && ranges[rated.sensor] !== undefined && rated.value(reading) === undefined
    return isMissing ? 'unknown' : rate(rated, reading, thresholds)
  })
  const level = worst(levels)
  return level === 'good' && levels.includes('unknown') ? 'unknown' : level
}

/**
 * The reading that moved the tile, for a log line: `radon 160 Bq/m³`.
 *
 * When the tile got worse, that is the reading whose own rating changed to the
 * worst one. When it improved, it is one that left the old worst rating.
 */
export function qualityCause(
  reading: NormalizedReading,
  previous?: NormalizedReading,
  thresholds?: DeviceThresholds,
): string | undefined {
  const candidates = READINGS.flatMap((rated) => {
    const value = rated.value(reading)
    const level = rate(rated, reading, thresholds)
    return value === undefined || level === undefined || level === 'unknown'
      ? []
      : [{ level, before: previous && rate(rated, previous, thresholds), text: rated.text(value) }]
  })
  const level = worst(candidates.map((candidate) => candidate.level))
  const before = previous === undefined ? 'unknown' : worst(READINGS.map((rated) => rate(rated, previous, thresholds)))
  const moved = RANK[level] < RANK[before]
    ? candidates.find((candidate) => candidate.before === before)
    : candidates.find((candidate) => candidate.level === level && candidate.before !== level)
  return (moved ?? candidates.find((candidate) => candidate.level === level))?.text
}

/** The app's rating of one reading. Undefined when it has none, so it does not count. */
function rate(rated: RatedReading, reading: NormalizedReading, thresholds: DeviceThresholds | undefined): AirQualityWord | undefined {
  const value = rated.value(reading)
  return value === undefined ? undefined : rateWith(rangesFor(thresholds)[rated.sensor], value)
}

/** The ranges from the app, or Airthings' defaults until those have been read. */
function rangesFor(thresholds: DeviceThresholds | undefined): DeviceThresholds {
  return thresholds !== undefined && ratedSensors(thresholds).length > 0 ? thresholds : DEFAULT_RANGES
}

function worst(levels: readonly (AirQualityWord | undefined)[]): AirQualityWord {
  return levels.reduce<AirQualityWord>((a, b) => (b !== undefined && RANK[b] > RANK[a] ? b : a), 'unknown')
}
