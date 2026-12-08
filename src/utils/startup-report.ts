/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview The startup lines that name this build and each monitor's accessory.
 */

import { PLUGIN_NAME } from '../settings'
import type { MonitorSnapshot } from '../types'
import { forLog } from './redact'
import { homeKitName, modelLabel } from './names'

/**
 * Which build is running and how often it asks Airthings. It is logged before
 * the first poll, so a bug report has it even when Airthings cannot be reached.
 */
export function versionLine(version: string, refreshIntervalSec: number): string {
  return `${PLUGIN_NAME} v${version} → Airthings cloud, polling every ${refreshIntervalSec}s`
}

/** `"Zone One" (View Plus 2960000001)`: the HomeKit name, then the model and the serial number. */
export function describeMonitor(snapshot: MonitorSnapshot): string {
  const name = homeKitName(snapshot.name, snapshot.serialNumber)
  const model = modelLabel(snapshot.type, snapshot.productName)
  return `"${forLog(name)}" (${forLog(model)} ${forLog(snapshot.serialNumber)})`
}
