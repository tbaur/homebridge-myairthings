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
  const level = worst(READINGS.map((rated) => rate(rated, reading, thresholds)))
  const ranges = rangesFor(thresholds)
  const isIncomplete = READINGS.some((rated) => (
    rated.isListed(plan) && ranges[rated.sensor] !== undefined && rated.value(reading) === undefined
  ))
  return level === 'good' && isIncomplete ? 'unknown' : level
}

/**
 * The reading that set the tile's level, for a log line: `radon 160 Bq/m³`.
 *
 * Several readings can share the worst rating. Given the previous sample, the
 * one whose own rating changed is named, since that is the one that moved the tile.
 */
export function qualityCause(
  reading: NormalizedReading,
  previous?: NormalizedReading,
  thresholds?: DeviceThresholds,
): string | undefined {
  const candidates = READINGS.flatMap((rated) => {
    const value = rated.value(reading)
    const level = rate(rated, reading, thresholds)
    if (value === undefined || level === 'unknown') {
      return []
    }
    const changed = previous === undefined || rate(rated, previous, thresholds) !== level
    return [{ level, changed, text: rated.text(value) }]
  })
  const level = worst(candidates.map((candidate) => candidate.level))
  const atWorst = candidates.filter((candidate) => candidate.level === level)
  const changedAtWorst = atWorst.find((candidate) => candidate.changed)
  if (changedAtWorst !== undefined) {
    return changedAtWorst.text
  }
  // Every reading at the worst level held still, so the tile improved: name the one that dropped.
  return (candidates.find((candidate) => candidate.changed) ?? atWorst[0])?.text
}

/** The app's rating of one reading. Unknown when the sample does not have it, or no range holds it. */
function rate(rated: RatedReading, reading: NormalizedReading, thresholds: DeviceThresholds | undefined): AirQualityWord {
  const value = rated.value(reading)
  return value === undefined ? 'unknown' : rateWith(rangesFor(thresholds)[rated.sensor], value) ?? 'unknown'
}

/** The ranges from the app, or Airthings' defaults until those have been read. */
function rangesFor(thresholds: DeviceThresholds | undefined): DeviceThresholds {
  return thresholds !== undefined && ratedSensors(thresholds).length > 0 ? thresholds : DEFAULT_RANGES
}

function worst(levels: readonly AirQualityWord[]): AirQualityWord {
  return levels.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), 'unknown')
}
