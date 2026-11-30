/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview What is stored on a cached accessory. The serial number is the identity.
 */

import type { PlatformAccessory } from 'homebridge'

import type { AccessoryContext, MonitorSnapshot } from '../types'

export function parseAccessoryContext(value: unknown): AccessoryContext | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined
  }
  const record = value as Partial<AccessoryContext>
  if (typeof record.serialNumber !== 'string' || !/^[0-9A-Za-z]{4,32}$/.test(record.serialNumber)) {
    return undefined
  }
  return {
    serialNumber: record.serialNumber,
    deviceType: typeof record.deviceType === 'string' ? record.deviceType : '',
    sensors: Array.isArray(record.sensors) ? record.sensors.filter((sensor) => typeof sensor === 'string') : [],
    reportsBattery: record.reportsBattery === true,
    recordedAt: typeof record.recordedAt === 'number' && Number.isFinite(record.recordedAt) ? record.recordedAt : undefined,
  }
}

export function writeContext(accessory: PlatformAccessory, snapshot: MonitorSnapshot, reportsBattery: boolean): void {
  const context: AccessoryContext = {
    serialNumber: snapshot.serialNumber,
    deviceType: snapshot.type,
    sensors: [...snapshot.sensors],
    reportsBattery,
    recordedAt: snapshot.reading.recordedAt,
  }
  accessory.context = context
}
