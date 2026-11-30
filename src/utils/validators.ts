/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview Check platform config before any network call.
 */

import {
  DEFAULT_CO2_DETECTED_PPM,
  DEFAULT_REFRESH_SEC,
  MAX_CO2_DETECTED_PPM,
  MAX_DIAGNOSTICS_INTERVAL_SEC,
  MAX_NAME_LENGTH,
  MAX_REFRESH_SEC,
  MIN_CO2_DETECTED_PPM,
  MIN_DIAGNOSTICS_INTERVAL_SEC,
  MIN_REFRESH_SEC,
  DEFAULT_NAME,
} from '../settings'
import type { AirthingsPlatformConfig, ConfigResult, ResolvedConfig } from '../types'
import { truncate } from './names'

/** For `test`. A global pattern would carry `lastIndex` from one call to the next. */
const CONTROL = /[\u0000-\u001F\u007F]/
const CONTROL_ALL = /[\u0000-\u001F\u007F]/g

export function validateConfig(input: unknown): ConfigResult {
  const config = isRecord(input) ? input as AirthingsPlatformConfig : {}
  const errors: string[] = []
  const warnings: string[] = []
  const notes: string[] = []
  const name = readName(config.name, warnings, errors)
  const clientId = credential(config.clientId, 'clientId', 'AIRTHINGS_CLIENT_ID', notes)
  const clientSecret = credential(config.clientSecret, 'clientSecret', 'AIRTHINGS_CLIENT_SECRET', notes)
  if (clientId === undefined && clientSecret === undefined) {
    return { status: 'notConfigured', errors, warnings, notes }
  }
  if (clientId === undefined) {
    errors.push('clientId is missing')
  }
  if (clientSecret === undefined) {
    errors.push('clientSecret is missing')
  }
  if (clientId !== undefined) {
    rejectSecret(clientId, 'clientId', errors)
  }
  if (clientSecret !== undefined) {
    rejectSecret(clientSecret, 'clientSecret', errors)
  }
  const refreshIntervalSec = readRefresh(config.refreshInterval, warnings)
  const co2DetectedPpm = readCo2(config.co2DetectedThreshold, warnings)
  const debug = readDebug(config.debug, warnings)
  const diagnosticsIntervalSec = readDiagnostics(config.diagnosticsInterval, warnings)
  const pagerdutySignals = readFlag(config.pagerdutySignals, 'pagerdutySignals', warnings)
  if (errors.length > 0 || clientId === undefined || clientSecret === undefined) {
    return { status: 'invalid', errors, warnings, notes }
  }
  const resolved: ResolvedConfig = {
    name,
    clientId,
    clientSecret,
    refreshIntervalSec,
    co2DetectedPpm,
    debug,
    diagnosticsIntervalSec,
    pagerdutySignals,
  }
  return { status: 'ok', config: resolved, errors, warnings, notes }
}

function readName(value: unknown, warnings: string[], errors: string[]): string {
  if (value === undefined || value === '') {
    return DEFAULT_NAME
  }
  if (typeof value !== 'string') {
    errors.push('name must be a string')
    return DEFAULT_NAME
  }
  const cleaned = value.replace(CONTROL_ALL, '').trim()
  if (cleaned.length > MAX_NAME_LENGTH) {
    const shortened = truncate(cleaned)
    warnings.push(`platform name is longer than ${MAX_NAME_LENGTH} characters and was shortened to "${shortened}"`)
    return shortened
  }
  return cleaned.length > 0 ? cleaned : DEFAULT_NAME
}

/**
 * The environment variable wins over the config. The log says which one was
 * used, never the value, so a variable left in the service environment is
 * not a silent surprise.
 */
function credential(value: unknown, name: string, envName: string, notes: string[]): string | undefined {
  const fromEnv = process.env[envName]?.trim() ?? ''
  const fromConfig = typeof value === 'string' ? value.trim() : ''
  if (fromEnv.length > 0) {
    notes.push(fromConfig.length > 0
      ? `${name} comes from ${envName}, which overrides the value in the config`
      : `${name} comes from ${envName}`)
    return fromEnv
  }
  return fromConfig.length > 0 ? fromConfig : undefined
}

function rejectSecret(value: string, name: string, errors: string[]): void {
  if (value.length > 256) {
    errors.push(`${name} is longer than 256 characters`)
  }
  if (CONTROL.test(value)) {
    errors.push(`${name} contains a control character`)
  }
}

function readRefresh(value: unknown, warnings: string[]): number {
  return readBounded({ value, name: 'refreshInterval', fallback: DEFAULT_REFRESH_SEC, min: MIN_REFRESH_SEC, max: MAX_REFRESH_SEC, warnings })
}

function readCo2(value: unknown, warnings: string[]): number {
  return readBounded({
    value,
    name: 'co2DetectedThreshold',
    fallback: DEFAULT_CO2_DETECTED_PPM,
    min: MIN_CO2_DETECTED_PPM,
    max: MAX_CO2_DETECTED_PPM,
    warnings,
  })
}

function readDiagnostics(value: unknown, warnings: string[]): number {
  if (value === undefined || value === 0) {
    return 0
  }
  if (typeof value === 'number' && (!Number.isInteger(value) || value < 0)) {
    warnings.push('diagnosticsInterval must be 0 or from 30 to 3600; using 0')
    return 0
  }
  return readBounded({
    value,
    name: 'diagnosticsInterval',
    fallback: 0,
    min: MIN_DIAGNOSTICS_INTERVAL_SEC,
    max: MAX_DIAGNOSTICS_INTERVAL_SEC,
    warnings,
  })
}

function readBounded(input: {
  value: unknown
  name: string
  fallback: number
  min: number
  max: number
  warnings: string[]
}): number {
  const { value, name, fallback, min, max, warnings } = input
  if (value === undefined) {
    return fallback
  }
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    warnings.push(`${name} must be an integer; using ${fallback}`)
    return fallback
  }
  if (value < min) {
    warnings.push(`${name} ${value} is below ${min}; using ${min}`)
    return min
  }
  if (value > max) {
    warnings.push(`${name} ${value} is above ${max}; using ${max}`)
    return max
  }
  return value
}

function readDebug(value: unknown, warnings: string[]): boolean {
  return readFlag(value, 'debug', warnings)
}

function readFlag(value: unknown, name: string, warnings: string[]): boolean {
  if (value === undefined) {
    return false
  }
  if (typeof value !== 'boolean') {
    warnings.push(`${name} must be true or false; using false`)
    return false
  }
  return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
