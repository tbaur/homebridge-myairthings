/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview What is stored on a cached accessory. The serial number is the identity.
 */

import type { PlatformAccessory } from 'homebridge'

import { parseStoredThresholds, withDefaultHumidity } from '../readings/thresholds'
import type { AccessoryContext, MonitorSnapshot, ReadingNumbers, ReadingTimes } from '../types'

const THRESHOLDS_VERSION = 2

const READING_FIELDS: readonly (keyof ReadingNumbers)[] = [
  'batteryPercent',
  'temperatureC',
  'humidityPercent',
  'radonShortBq',
  'radonLongBq',
  'co2Ppm',
  'vocPpb',
  'vocMicrograms',
  'pm25Micrograms',
  'pm1Micrograms',
  'pressureHpa',
  'mold',
  'lux',
  'soundDb',
]

/** Read what an earlier run stored. The cache is data from disk, so every field is checked. */
export function parseAccessoryContext(value: unknown): AccessoryContext | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  const { serialNumber, accountId, deviceType, productName, sensors, reportsBattery, recordedAt, reading, times, thresholds, thresholdsVersion } = value
  if (typeof serialNumber !== 'string' || !/^[0-9A-Za-z]{4,32}$/.test(serialNumber)) {
    return undefined
  }
  const ranges = parseStoredThresholds(thresholds)
  return {
    serialNumber,
    accountId: typeof accountId === 'string' ? accountId : undefined,
    deviceType: typeof deviceType === 'string' ? deviceType : '',
    productName: typeof productName === 'string' && productName.length > 0 ? productName : undefined,
    sensors: Array.isArray(sensors) ? sensors.filter((sensor): sensor is string => typeof sensor === 'string') : [],
    reportsBattery: reportsBattery === true,
    recordedAt: finiteNumber(recordedAt),
    reading: isRecord(reading) ? readingNumbers(reading) : undefined,
    times: isRecord(times)
      ? { arrivedAt: finiteNumber(times.arrivedAt), measuredAt: isRecord(times.measuredAt) ? readingNumbers(times.measuredAt) : {} }
      : { measuredAt: {} },
    thresholds: thresholdsVersion === THRESHOLDS_VERSION ? ranges : withDefaultHumidity(ranges),
  }
}

function readingNumbers(value: Readonly<Record<string, unknown>>): ReadingNumbers {
  const numbers: ReadingNumbers = {}
  for (const field of READING_FIELDS) {
    const number = finiteNumber(value[field])
    if (number !== undefined) {
      numbers[field] = number
    }
  }
  return numbers
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function writeContext(
  accessory: PlatformAccessory,
  snapshot: MonitorSnapshot,
  reportsBattery: boolean,
  times: ReadingTimes,
): void {
  const context: AccessoryContext = {
    serialNumber: snapshot.serialNumber,
    accountId: snapshot.accountId,
    deviceType: snapshot.type,
    productName: snapshot.productName,
    sensors: [...snapshot.sensors],
    reportsBattery,
    recordedAt: snapshot.reading.recordedAt,
    reading: readingNumbers({ ...snapshot.reading }),
    times: { arrivedAt: times.arrivedAt, measuredAt: { ...times.measuredAt } },
    thresholds: snapshot.thresholds,
    thresholdsVersion: THRESHOLDS_VERSION,
  }
  accessory.context = context
}
