/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 */

import { planFor } from '../../../src/readings/plan'
import { airQuality, qualityCause } from '../../../src/readings/quality'
import { ReadingReporter } from '../../../src/readings/report'
import {
  DEFAULT_RANGES,
  deviceThresholds,
  parseStoredThresholds,
  ratedSensors,
  rateWith,
  sameThresholds,
} from '../../../src/readings/thresholds'
import type { DeviceThresholds, NormalizedReading, SensorThresholds } from '../../../src/types'

/** A monitor without a sensor list, so no sensor counts as missing. */
const NO_PLAN = planFor([])

/** Ranges a user might set in the Airthings app: radon is poor from 200, not from the built-in 150. */
const RELAXED: DeviceThresholds = {
  radon: [
    { to: 150, rating: 'good' },
    { from: 150, to: 200, rating: 'fair' },
    { from: 200, rating: 'poor' },
  ],
  co2: [
    { to: 1200, rating: 'good' },
    { from: 1200, rating: 'poor' },
  ],
}

function reading(values: Partial<NormalizedReading>): NormalizedReading {
  return { active: true, ...values }
}

describe('device thresholds', () => {
  it('converts the ranges of the sensors that can set the tile into this plugin units', () => {
    const rows: SensorThresholds[] = [
      {
        sensorType: 'radonShortTermAvg',
        unit: 'pci',
        ranges: [{ to: 2.7, rating: 'GOOD' }, { from: 2.7, to: 4, rating: 'FAIR' }, { from: 4, rating: 'POOR' }],
      },
      { sensorType: 'co2', unit: 'ppm', ranges: [{ to: 800, rating: 'GOOD' }, { from: 800, rating: 'POOR' }] },
      { sensorType: 'temp', unit: 'c', ranges: [{ from: 18, to: 25, rating: 'GOOD' }] },
    ]

    const thresholds = deviceThresholds(rows)

    expect(thresholds.radon?.map((range) => [range.from, range.to, range.rating])).toEqual([
      [undefined, expect.closeTo(99.9, 5), 'good'],
      [expect.closeTo(99.9, 5), 148, 'fair'],
      [148, undefined, 'poor'],
    ])
    expect(thresholds.co2).toEqual([{ to: 800, rating: 'good' }, { from: 800, rating: 'poor' }])
    expect(ratedSensors(thresholds)).toEqual(['radon', 'co2'])
  })

  it('uses the defaults for a sensor in a unit it cannot convert, and keeps a rating it does not know as unknown', () => {
    const thresholds = deviceThresholds([
      { sensorType: 'radonShortTermAvg', unit: 'furlongs', ranges: [{ to: 100, rating: 'GOOD' }] },
      { sensorType: 'pm25', unit: 'ugm3', ranges: [{ to: 10, rating: 'GOOD' }, { from: 10, rating: 'TERRIBLE' }] },
      { sensorType: 'voc', unit: 'ppb', ranges: [{ from: 0, rating: 'EXCELLENT' }] },
    ])

    expect(thresholds).toEqual({
      radon: DEFAULT_RANGES.radon,
      pm25: [{ to: 10, rating: 'good' }, { from: 10, rating: 'unknown' }],
      voc: [{ from: 0, rating: 'unknown' }],
    })
  })

  it('rates a value with the range that holds it: from inclusive, to exclusive', () => {
    const ranges = RELAXED.radon
    expect(rateWith(ranges, 0)).toBe('good')
    expect(rateWith(ranges, 149.9)).toBe('good')
    expect(rateWith(ranges, 150)).toBe('fair')
    expect(rateWith(ranges, 200)).toBe('poor')
    expect(rateWith([{ from: 10, to: 20, rating: 'fair' }], 5)).toBeUndefined()
    expect(rateWith(undefined, 5)).toBeUndefined()
  })

  it('reads back what it stored on an accessory, and refuses anything else', () => {
    const stored = JSON.parse(JSON.stringify(RELAXED)) as unknown
    expect(parseStoredThresholds(stored)).toEqual(RELAXED)
    expect(sameThresholds(parseStoredThresholds(stored), RELAXED)).toBe(true)
    expect(parseStoredThresholds({
      radon: [{ to: 'high', rating: 'good' }, { from: 100, rating: 'awful' }, 'x', { from: 100, rating: 'POOR' }],
      mold: [{ rating: 'good' }],
    })).toEqual({ radon: [{ from: 100, rating: 'poor' }] })
    expect(parseStoredThresholds({ radon: [] })).toBeUndefined()
    expect(parseStoredThresholds([])).toBeUndefined()
    expect(parseStoredThresholds(undefined)).toBeUndefined()
  })

  it('tells changed ranges from the same ones', () => {
    expect(sameThresholds(RELAXED, { ...RELAXED })).toBe(true)
    expect(sameThresholds(RELAXED, { radon: RELAXED.radon })).toBe(false)
    expect(sameThresholds(undefined, {})).toBe(true)
  })
})

describe('air quality with the Airthings app ranges', () => {
  it('rates radon with the app ranges instead of the built-in bands', () => {
    expect(airQuality(NO_PLAN, reading({ radonShortBq: 160 }))).toBe('poor')
    expect(airQuality(NO_PLAN, reading({ radonShortBq: 160 }), RELAXED)).toBe('fair')
    expect(airQuality(NO_PLAN, reading({ radonLongBq: 120 }), RELAXED)).toBe('good')
  })

  it('gives a value outside every range, and a sensor the app does not rate, no rating', () => {
    const gap: DeviceThresholds = { radon: [{ to: 50, rating: 'good' }] }
    expect(airQuality(NO_PLAN, reading({ radonShortBq: 160 }), gap)).toBe('unknown')
    expect(airQuality(NO_PLAN, reading({ radonShortBq: 40, co2Ppm: 5000 }), gap)).toBe('good')
    expect(airQuality(NO_PLAN, reading({ co2Ppm: 1100, pm25Micrograms: 3 }), RELAXED)).toBe('good')
  })

  it('uses the Airthings defaults until the ranges have been read', () => {
    expect(airQuality(NO_PLAN, reading({ co2Ppm: 1100, pm25Micrograms: 3 }))).toBe('poor')
    expect(airQuality(NO_PLAN, reading({ co2Ppm: 1100, pm25Micrograms: 3 }), {})).toBe('poor')
  })

  it('waits for a sensor the app rates, and not for one that it does not', () => {
    const sensors = planFor(['co2', 'pm1', 'humidity'])
    const app: DeviceThresholds = { co2: [{ to: 800, rating: 'good' }], pm1: [{ to: 10, rating: 'good' }] }
    expect(airQuality(sensors, reading({ co2Ppm: 500, pm1Micrograms: 2 }), app)).toBe('good')
    expect(airQuality(sensors, reading({ co2Ppm: 500 }), app)).toBe('unknown')
  })

  it('does not call the air good when Airthings gives a value a rating this version does not know', () => {
    const app = deviceThresholds([
      { sensorType: 'co2', unit: 'ppm', ranges: [{ to: 800, rating: 'GOOD' }, { from: 800, to: 2000, rating: 'POOR' }, { from: 2000, rating: 'VERY_POOR' }] },
      { sensorType: 'pm25', unit: 'ugm3', ranges: [{ to: 10, rating: 'GOOD' }, { from: 10, rating: 'FAIR' }] },
    ])
    expect(airQuality(NO_PLAN, reading({ co2Ppm: 500, pm25Micrograms: 3 }), app)).toBe('good')
    expect(airQuality(NO_PLAN, reading({ co2Ppm: 5000, pm25Micrograms: 3 }), app)).toBe('unknown')
    expect(airQuality(NO_PLAN, reading({ co2Ppm: 5000, pm25Micrograms: 30 }), app)).toBe('fair')
    expect(parseStoredThresholds(JSON.parse(JSON.stringify(app)))).toEqual(app)
  })

  it('counts humidity and PM1 with the ranges from the app', () => {
    const app = deviceThresholds([
      { sensorType: 'humidity', unit: 'pct', ranges: [{ to: 20, rating: 'POOR' }, { from: 20, to: 35, rating: 'FAIR' }, { from: 35, rating: 'GOOD' }] },
      { sensorType: 'pm1', unit: 'ugm3', ranges: [{ to: 10, rating: 'GOOD' }, { from: 10, rating: 'POOR' }] },
    ])
    expect(airQuality(NO_PLAN, reading({ humidityPercent: 40, pm1Micrograms: 2 }), app)).toBe('good')
    expect(airQuality(NO_PLAN, reading({ humidityPercent: 30, pm1Micrograms: 2 }), app)).toBe('fair')
    expect(airQuality(NO_PLAN, reading({ humidityPercent: 40, pm1Micrograms: 60 }), app)).toBe('poor')
    expect(qualityCause(reading({ humidityPercent: 30, pm1Micrograms: 2 }), undefined, app)).toBe('humidity 30%')
  })

  it('names the pollutant whose app rating moved the tile', () => {
    const particles: DeviceThresholds = { pm25: [{ to: 50, rating: 'good' }, { from: 50, rating: 'poor' }] }
    const before = reading({ co2Ppm: 1250, pm25Micrograms: 40 })
    const after = reading({ co2Ppm: 1250, pm25Micrograms: 60 })
    expect(qualityCause(after, before, particles)).toBe('PM2.5 60 µg/m³')
    expect(qualityCause(after, before)).toBe('CO2 1250 ppm')
  })

  it('does not report a change of ranges in the app as a change in the air', () => {
    const now = Date.parse('2026-01-01T00:00:00Z')
    const reporter = new ReadingReporter()
    const observe = (minutes: number, radonShortBq: number, thresholds?: DeviceThresholds) => reporter.observe({
      serialNumber: '2960000001',
      name: 'Zone One',
      plan: NO_PLAN,
      reading: reading({ recordedAt: now + minutes * 60_000, radonShortBq }),
      thresholds,
      co2AlertPpm: 1000,
      pollIntervalMs: 300_000,
      now: now + minutes * 60_000,
    }).lines

    observe(0, 160)
    const rerated = observe(60, 160, RELAXED)
    const moved = observe(120, 210, RELAXED)

    expect(rerated.some((line) => line.includes('Air '))).toBe(false)
    expect(moved).toContain('Zone One: Air fair → poor (radon 210 Bq/m³)')
  })

  it('writes the app rating in the reading line', () => {
    const now = Date.parse('2026-01-01T00:00:00Z')
    const lines = new ReadingReporter().observe({
      serialNumber: '2960000001',
      name: 'Zone One',
      plan: NO_PLAN,
      reading: reading({ recordedAt: now, radonShortBq: 160 }),
      thresholds: RELAXED,
      co2AlertPpm: 1000,
      pollIntervalMs: 300_000,
      now,
    }).lines

    expect(lines).toEqual(['Zone One: Radon 160 Bq/m³, Air fair, sampled just now (initial)'])
  })
})
