/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 */

import { airQuality } from '../../../src/readings/quality'
import { hasPublishableSensor, planFor, unknownSensorNames } from '../../../src/readings/plan'
import { isFresh, normalizeSample, parseRecordedAt, sampleAge } from '../../../src/readings/sample'
import { convertSensor, microgramsToPpb, ppbToMicrograms } from '../../../src/readings/units'
import { FUTURE_SKEW_MS, STALE_AFTER_MS } from '../../../src/settings'
import type { SensorPlan } from '../../../src/types'

const NOW = Date.parse('2026-01-01T00:00:00Z')

function plan(sensors: string[]): SensorPlan {
  return planFor(sensors)
}

describe('sensor plan', () => {
  it('gives View Plus and View Radon the same radon tile and only Plus the extra pollutants', () => {
    const plus = plan(['radonShortTermAvg', 'temp', 'humidity', 'pressure', 'co2', 'voc', 'pm1', 'pm25'])
    const radon = plan(['radonShortTermAvg', 'temp', 'humidity'])

    expect(plus.radonShort).toBe(true)
    expect(radon.radonShort).toBe(true)
    expect(plus.carbonDioxide).toBe(true)
    expect(plus.pm25).toBe(true)
    expect(plus.voc).toBe(true)
    expect(plus.pressure).toBe(true)
    expect(radon.carbonDioxide).toBe(false)
    expect(radon.pm25).toBe(false)
    expect(hasPublishableSensor(plan([]))).toBe(false)
  })

  it('names sensors it does not map', () => {
    expect(unknownSensorNames(['temp', 'virusRisk'])).toEqual(['virusRisk'])
  })
})

describe('air quality', () => {
  const plus = plan(['radonShortTermAvg', 'co2', 'voc', 'pm25', 'humidity', 'temp'])
  const clean = { active: true, radonShortBq: 40, co2Ppm: 500, pm25Micrograms: 3, vocPpb: 100, humidityPercent: 45, temperatureC: 21 }

  it('is the worst rating of all readings, whichever sensor it comes from', () => {
    expect(airQuality(plus, clean)).toBe('good')
    expect(airQuality(plus, { ...clean, pm25Micrograms: 180 })).toBe('poor')
    expect(airQuality(plus, { ...clean, co2Ppm: 900 })).toBe('fair')
    expect(airQuality(plus, { ...clean, vocPpb: 3000 })).toBe('poor')
    expect(airQuality(plus, { ...clean, radonShortBq: 120 })).toBe('fair')
    expect(airQuality(plus, { ...clean, radonShortBq: 150 })).toBe('poor')
    expect(airQuality(plus, { ...clean, radonShortBq: undefined, radonLongBq: 150 })).toBe('poor')
  })

  it.each([
    ['radonShortBq', 99, 'good'], ['radonShortBq', 100, 'fair'], ['radonShortBq', 149, 'fair'], ['radonShortBq', 150, 'poor'],
    ['co2Ppm', 799, 'good'], ['co2Ppm', 800, 'fair'], ['co2Ppm', 999, 'fair'], ['co2Ppm', 1000, 'poor'],
    ['pm25Micrograms', 9, 'good'], ['pm25Micrograms', 10, 'fair'], ['pm25Micrograms', 24, 'fair'], ['pm25Micrograms', 25, 'poor'],
    ['vocPpb', 249, 'good'], ['vocPpb', 250, 'fair'], ['vocPpb', 1999, 'fair'], ['vocPpb', 2000, 'poor'],
  ] as const)('rates %s at %d as %s by default', (field, value, level) => {
    expect(airQuality(plus, { ...clean, [field]: value })).toBe(level)
  })

  it.each([[24, 'poor'], [25, 'fair'], [30, 'good'], [59, 'good'], [60, 'fair'], [70, 'poor']])('rates %d%% humidity as %s', (humidityPercent, level) => {
    expect(airQuality(plus, { ...clean, humidityPercent })).toBe(level)
  })

  it('leaves temperature, light, and sound out, as Airthings does', () => {
    expect(airQuality(plus, { ...clean, temperatureC: 35, lux: 5000, soundDb: 100 })).toBe('good')
    expect(airQuality(plus, { active: true, temperatureC: 21, lux: 50, soundDb: 30 })).toBe('unknown')
  })

  it.each(['radonShortBq', 'co2Ppm', 'pm25Micrograms', 'vocPpb', 'humidityPercent'] as const)('is not good while the monitor does not report %s', (field) => {
    expect(airQuality(plus, { ...clean, [field]: undefined })).toBe('unknown')
  })

  it('does not wait for a sensor that has no rating, and counts a bad reading at once', () => {
    expect(airQuality(plus, { ...clean, temperatureC: undefined })).toBe('good')
    expect(airQuality(plus, { active: true, co2Ppm: 900 })).toBe('fair')
    expect(airQuality(plus, { active: true, humidityPercent: 20 })).toBe('poor')
  })

  it('rates a monitor by the sensors it has', () => {
    expect(airQuality(plan(['co2', 'voc']), { active: true, co2Ppm: 500, vocPpb: 100 })).toBe('good')
    expect(airQuality(plan(['radonShortTermAvg', 'temp']), { active: true, radonShortBq: 40, temperatureC: 21 })).toBe('good')
    expect(airQuality(plan(['temp']), { active: true, temperatureC: 21 })).toBe('unknown')
  })
})

describe('units', () => {
  it('converts the units the API actually sends', () => {
    expect(convertSensor({ sensorType: 'temp', value: 68, unit: 'f' })?.temperatureC).toBeCloseTo(20)
    expect(convertSensor({ sensorType: 'temp', value: 21, unit: 'c' })?.temperatureC).toBe(21)
    expect(convertSensor({ sensorType: 'humidity', value: 40, unit: '%' })?.humidityPercent).toBe(40)
    expect(convertSensor({ sensorType: 'radonShortTermAvg', value: 2, unit: 'pci' })?.radonShortBq).toBe(74)
    expect(convertSensor({ sensorType: 'radonLongTermAvg', value: 10, unit: 'bq' })?.radonLongBq).toBe(10)
    expect(convertSensor({ sensorType: 'co2', value: 400, unit: 'ppm' })?.co2Ppm).toBe(400)
    expect(convertSensor({ sensorType: 'pressure', value: 101325, unit: 'pa' })?.pressureHpa).toBeCloseTo(1013.25)
    expect(convertSensor({ sensorType: 'pressure', value: 29.9, unit: 'inhg' })?.pressureHpa).toBeGreaterThan(1000)
    expect(convertSensor({ sensorType: 'pressure', value: 1013, unit: 'mbar' })?.pressureHpa).toBe(1013)
    expect(convertSensor({ sensorType: 'voc', value: 250, unit: 'ppb' })?.vocPpb).toBe(250)
    expect(convertSensor({ sensorType: 'voc', value: 250, unit: 'ppb' })?.vocMicrograms).toBeCloseTo(ppbToMicrograms(250))
    expect(convertSensor({ sensorType: 'voc', value: 12, unit: 'ugm3' })?.vocMicrograms).toBe(12)
    expect(convertSensor({ sensorType: 'voc', value: 12, unit: 'ugm3' })?.vocPpb).toBeCloseTo(microgramsToPpb(12))
    expect(convertSensor({ sensorType: 'voc', value: 12, unit: 'ppm' })).toBeUndefined()
    expect(convertSensor({ sensorType: 'radonShortTermAvg', value: 1, unit: 'ppm' })).toBeUndefined()
    expect(convertSensor({ sensorType: 'mold', value: 1, unit: 'count' })).toBeUndefined()
    expect(convertSensor({ sensorType: 'pm25', value: 3, unit: 'mgpc' })?.pm25Micrograms).toBe(3)
    expect(convertSensor({ sensorType: 'pm1', value: 1, unit: 'ug/m3' })?.pm1Micrograms).toBe(1)
    expect(convertSensor({ sensorType: 'mold', value: 2, unit: '' })?.mold).toBe(2)
    expect(convertSensor({ sensorType: 'lux', value: 10, unit: 'lux' })?.lux).toBe(10)
    expect(convertSensor({ sensorType: 'sla', value: 35, unit: 'db' })?.soundDb).toBe(35)
    expect(convertSensor({ sensorType: 'temp', value: 1, unit: 'k' })).toBeUndefined()
    expect(convertSensor({ sensorType: 'pm25', value: 1, unit: 'ppm' })).toBeUndefined()
  })
})

describe('samples', () => {
  it('treats a timestamp without a zone as UTC and marks an old sample inactive', () => {
    expect(parseRecordedAt('2026-01-01T00:00:00')).toBe(NOW)
    const fresh = normalizeSample({
      serialNumber: '2960000001',
      recordedAt: NOW,
      batteryPercent: 80,
      sensors: [{ sensorType: 'temp', value: 21, unit: 'c' }, { sensorType: 'mystery', value: 1, unit: 'x' }],
    }, NOW)
    expect(fresh.reading.active).toBe(true)
    expect(fresh.reading.temperatureC).toBe(21)
    expect(fresh.ignored).toEqual(['2960000001\tmystery\tx'])

    expect(isFresh(NOW - STALE_AFTER_MS, NOW)).toBe(true)
    expect(isFresh(NOW - STALE_AFTER_MS - 1, NOW)).toBe(false)
    expect(isFresh(NOW + FUTURE_SKEW_MS, NOW)).toBe(true)
    expect(isFresh(NOW + FUTURE_SKEW_MS + 1, NOW)).toBe(false)
  })

  it('leaves out a value that Airthings repeats from an older sample', () => {
    const of = (recordedAt: number | undefined) => normalizeSample({
      serialNumber: '2960000001',
      recordedAt: NOW,
      sensors: [{ sensorType: 'pm25', value: 3, unit: 'ugm3', recordedAt }, { sensorType: 'temp', value: 21, unit: 'c', recordedAt: NOW }],
    }, NOW)
    expect(of(NOW - STALE_AFTER_MS - 1).reading).toEqual({ active: true, recordedAt: NOW, temperatureC: 21 })
    expect(of(NOW - STALE_AFTER_MS).reading.pm25Micrograms).toBe(3)
    expect(of(undefined).reading.pm25Micrograms).toBe(3)
    expect(of(NOW - STALE_AFTER_MS - 1).ignored).toEqual([])
  })

  it('keeps the values of a monitor that is offline as a whole', () => {
    const recordedAt = NOW - 10 * STALE_AFTER_MS
    const { reading } = normalizeSample({ serialNumber: '2960000001', recordedAt, sensors: [{ sensorType: 'pm25', value: 3, unit: 'ugm3', recordedAt }] }, NOW)
    expect(reading).toEqual({ active: false, recordedAt, pm25Micrograms: 3 })
  })

  it('writes a sample age a person can read', () => {
    expect(sampleAge(undefined, NOW)).toBe('-')
    expect(sampleAge(NOW + 90_000, NOW)).toBe('0m')
    expect(sampleAge(NOW - 59_999, NOW)).toBe('0m')
    expect(sampleAge(NOW - 10 * 60_000, NOW)).toBe('10m')
    expect(sampleAge(NOW - 192 * 60_000, NOW)).toBe('3h12m')
  })
})
