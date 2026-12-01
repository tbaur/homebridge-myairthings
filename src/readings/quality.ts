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

import type { AirQualityWord, DeviceThresholds, NormalizedReading, RatedSensor, SensorPlan } from '../types'
import { rateWith } from './thresholds'

const RADON_FAIR_BQ = 100
const RADON_POOR_BQ = 150
const PM_FAIR = 10
const PM_POOR = 25
const VOC_FAIR_PPB = 250
const VOC_POOR_PPB = 2000
const CO2_FAIR_PPM = 800
const CO2_POOR_PPM = 1000

const RANK: Record<AirQualityWord, number> = {
  unknown: 0,
  good: 1,
  fair: 2,
  poor: 3,
}

interface Pollutant {
  sensor: RatedSensor
  value: (reading: NormalizedReading) => number | undefined
  fair: number
  poor: number
  text: (value: number) => string
}

/** The radon value the tile uses: short term, or long term when the sample has no short-term value. */
const RADON: Pollutant = {
  sensor: 'radon',
  value: (reading) => reading.radonShortBq ?? reading.radonLongBq,
  fair: RADON_FAIR_BQ,
  poor: RADON_POOR_BQ,
  text: (value) => `radon ${Math.round(value)} Bq/m³`,
}

const POLLUTANTS: readonly Pollutant[] = [
  { sensor: 'co2', value: (reading) => reading.co2Ppm, fair: CO2_FAIR_PPM, poor: CO2_POOR_PPM, text: (value) => `CO2 ${Math.round(value)} ppm` },
  { sensor: 'pm25', value: (reading) => reading.pm25Micrograms, fair: PM_FAIR, poor: PM_POOR, text: (value) => `PM2.5 ${Math.round(value)} µg/m³` },
  { sensor: 'voc', value: (reading) => reading.vocPpb, fair: VOC_FAIR_PPB, poor: VOC_POOR_PPB, text: (value) => `VOC ${Math.round(value)} ppb` },
]

export function airQuality(plan: SensorPlan, reading: NormalizedReading, thresholds?: DeviceThresholds): AirQualityWord {
  if (plan.radonShort || plan.radonLong) {
    const becquerels = RADON.value(reading)
    return becquerels === undefined ? 'unknown' : rate(RADON, becquerels, thresholds)
  }
  return worse(POLLUTANTS.map((pollutant) => {
    const value = pollutant.value(reading)
    return value === undefined ? undefined : rate(pollutant, value, thresholds)
  }))
}

/**
 * The reading that set the tile's level, for a log line: `radon 160 Bq/m³`.
 *
 * Without radon, several sensors can share the worst band. Given the previous
 * reading, the one whose own band changed is named, since that is the one
 * that moved the tile.
 */
export function qualityCause(
  plan: SensorPlan,
  reading: NormalizedReading,
  previous?: NormalizedReading,
  thresholds?: DeviceThresholds,
): string | undefined {
  if (plan.radonShort || plan.radonLong) {
    const becquerels = RADON.value(reading)
    return becquerels === undefined ? undefined : RADON.text(becquerels)
  }
  const candidates: { level: AirQualityWord, changed: boolean, text: string }[] = []
  for (const pollutant of POLLUTANTS) {
    const value = pollutant.value(reading)
    if (value === undefined) {
      continue
    }
    const level = rate(pollutant, value, thresholds)
    const before = previous === undefined ? undefined : pollutant.value(previous)
    const changed = before === undefined || rate(pollutant, before, thresholds) !== level
    candidates.push({ level, changed, text: pollutant.text(value) })
  }
  let worst: AirQualityWord = 'unknown'
  for (const candidate of candidates) {
    if (RANK[candidate.level] > RANK[worst]) {
      worst = candidate.level
    }
  }
  const atWorst = candidates.filter((candidate) => candidate.level === worst)
  const changedAtWorst = atWorst.find((candidate) => candidate.changed)
  if (changedAtWorst !== undefined) {
    return changedAtWorst.text
  }
  // Every sensor at the worst level held still, so the tile improved: name the one that dropped.
  return (candidates.find((candidate) => candidate.changed) ?? atWorst[0])?.text
}

/** The Airthings app's rating for the value when its ranges hold it, and the built-in band otherwise. */
function rate(pollutant: Pollutant, value: number, thresholds: DeviceThresholds | undefined): AirQualityWord {
  return rateWith(thresholds?.[pollutant.sensor], value) ?? band(value, pollutant.fair, pollutant.poor)
}

function band(value: number, fairAt: number, poorAt: number): AirQualityWord {
  if (value >= poorAt) {
    return 'poor'
  }
  if (value >= fairAt) {
    return 'fair'
  }
  return 'good'
}

function worse(levels: readonly (AirQualityWord | undefined)[]): AirQualityWord {
  let current: AirQualityWord = 'unknown'
  for (const level of levels) {
    if (level !== undefined && RANK[level] > RANK[current]) {
      current = level
    }
  }
  return current
}
