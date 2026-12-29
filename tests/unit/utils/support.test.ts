/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 */

import { DiagnosticsCollector } from '../../../src/diagnostics/collector'
import { DEFAULT_RANGES } from '../../../src/readings/thresholds'
import { parseAccessoryContext } from '../../../src/utils/context'
import { AuthError, describeError, RateLimitedError } from '../../../src/utils/errors'
import { homeKitName, modelLabel } from '../../../src/utils/names'
import { forLog, redactSecrets } from '../../../src/utils/redact'
import { describeMonitor, versionLine } from '../../../src/utils/startup-report'
import { validateConfig } from '../../../src/utils/validators'

describe('redaction and errors', () => {
  it('removes tokens and keeps a log line on one line', () => {
    const dirty = 'authorization: Bearer abc.def.ghi client_secret=super-secret\nnext'
    expect(redactSecrets(dirty)).not.toContain('super-secret')
    const token = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxIn0', 'signature'].join('.')
    expect(redactSecrets(token)).toContain('[redacted]')
    expect(forLog(`hello\n${'x'.repeat(200)}`)).not.toContain('\n')
    expect(forLog('short')).toBe('short')
  })

  it('redacts credentials but keeps ordinary words after Bearer or Basic', () => {
    expect(forLog('Basic Sensor')).toBe('Basic Sensor')
    expect(forLog('Bearer Sensor')).toBe('Bearer Sensor')
    expect(redactSecrets('basic auth missing for host')).toBe('basic auth missing for host')
    expect(redactSecrets(`Bearer ${'a'.repeat(40)}`)).toBe('[redacted]')
    expect(redactSecrets(`Basic ${'QWxhZGRpbjpvcGVuIHNlc2FtZQ'}==`)).toBe('[redacted]')
    expect(redactSecrets('authorization: Bearer abc.def.ghi')).toBe('authorization: [redacted]')
    expect(redactSecrets('invalid token Bearer abc123def')).toBe('invalid token [redacted]')
    expect(redactSecrets('Bearer test-token was refused')).toBe('[redacted] was refused')
    expect(redactSecrets('{"Authorization":"Basic short"}')).toBe('{"Authorization":[redacted]}')
  })

  it('describes a cause chain without the token', () => {
    const error = new AuthError()
    error.cause = new Error('access_token=test-token')
    expect(describeError(error)).not.toContain('test-token')
    expect(new RateLimitedError(1500).message).toContain('Retry in 2s')
  })
})

describe('names and context', () => {
  it('labels a device type without a serial table', () => {
    expect(modelLabel('VIEW_PLUS')).toBe('View Plus')
    expect(modelLabel('')).toBe('Airthings')
  })

  it('prefers the product name Airthings sends over the type code name', () => {
    expect(modelLabel('RAVEN_RADON', 'Corentium Home 2')).toBe('Corentium Home 2')
    expect(modelLabel('VIEW_PLUS', undefined)).toBe('View Plus')
    expect(modelLabel('VIEW_PLUS', '\u{1F33F}')).toBe('View Plus')
    expect(modelLabel('', '#')).toBe('Airthings')
  })

  it.each([
    [' Zone One\n', 'Zone One'],
    ['Zone #2', 'Zone 2'],
    ['Zone One!', 'Zone One'],
    ['"Zone One"', 'Zone One'],
    ['Zone One \u{1F33F}', 'Zone One'],
    ['(Zone One)', 'Zone One'],
    ["Player A's Zone", "Player A's Zone"],
    ['Zone One, Two & Three', 'Zone One, Two & Three'],
    ['Cafe\u0301', 'Caf\u00e9'],
    ['\u0e42\u0e0b\u0e19\u0e2b\u0e19\u0e36\u0e48\u0e07', '\u0e42\u0e0b\u0e19\u0e2b\u0e19\u0e36\u0e48\u0e07'],
    ['\u091c\u093c\u094b\u0928 \u090f\u0915', '\u091c\u093c\u094b\u0928 \u090f\u0915'],
    ['\u{1F33F}\u{1F33F}', 'SERIAL0001'],
    ['', 'SERIAL0001'],
  ])('turns %j into the HomeKit name %j', (input, expected) => {
    expect(homeKitName(input, 'SERIAL0001')).toBe(expected)
  })

  it('gives HomeKit a name it accepts, at most 64 characters, without a split character', () => {
    const hap = /^[\p{L}\p{N}](?:[\p{L}\p{N}\p{Zs}\u2019'&!._:;()/,-]*[\p{L}\p{N}])?$/u
    for (const input of ['x'.repeat(80), `${'x'.repeat(62)} y`, `${'x'.repeat(63)}\u{1D400}`, '#', '---']) {
      const name = homeKitName(input, 'SERIAL0001')
      expect({ input, valid: hap.test(name) }).toEqual({ input, valid: true })
      expect(name.length).toBeLessThanOrEqual(64)
      // A lone surrogate makes encodeURIComponent throw.
      expect(() => encodeURIComponent(name)).not.toThrow()
    }
  })

  it('reads a cached context and refuses a bad serial', () => {
    expect(parseAccessoryContext({ serialNumber: '2960000001', sensors: ['temp', 1] })?.sensors).toEqual(['temp'])
    expect(parseAccessoryContext({ serialNumber: '**' })).toBeUndefined()
    expect(parseAccessoryContext({ serialNumber: '2960000001', productName: 'Corentium Home 2' })?.productName).toBe('Corentium Home 2')
    expect(parseAccessoryContext({ serialNumber: '2960000001', productName: 7 })?.productName).toBeUndefined()
    expect(parseAccessoryContext({ serialNumber: '2960000001', productName: '' })?.productName).toBeUndefined()
    expect(parseAccessoryContext({ serialNumber: '2960000001' })?.reading).toBeUndefined()
    expect(parseAccessoryContext({ serialNumber: '2960000001', reading: { co2Ppm: 0, temperatureC: '21', lux: null, other: 1 } })?.reading)
      .toEqual({ co2Ppm: 0 })
    expect(parseAccessoryContext({ serialNumber: '2960000001', accountId: 7, times: { arrivedAt: '1', measuredAt: { co2Ppm: 5, lux: null, other: 1 } } }))
      .toMatchObject({ accountId: undefined, times: { arrivedAt: undefined, measuredAt: { co2Ppm: 5 } } })
    for (const times of [undefined, null, 'x', { measuredAt: [] }]) {
      expect(parseAccessoryContext({ serialNumber: '2960000001', times })?.times.measuredAt).toEqual({})
    }
  })

  it('adds the default humidity ranges to ranges that an earlier version stored without them', () => {
    const co2 = [{ to: 900, rating: 'good' }]
    const stored = (thresholdsVersion?: number) => parseAccessoryContext({ serialNumber: '2960000001', thresholds: { co2 }, thresholdsVersion })?.thresholds
    expect(stored()).toEqual({ co2, humidity: DEFAULT_RANGES.humidity })
    expect(stored(2)).toEqual({ co2 })
    expect(parseAccessoryContext({ serialNumber: '2960000001' })?.thresholds).toBeUndefined()
  })
})

describe('config', () => {
  it('stays idle without credentials and clamps a fast refresh', () => {
    expect(validateConfig({ name: 'MyAirthings' }).status).toBe('notConfigured')
    const fast = validateConfig({ name: 'MyAirthings', clientId: 'id', clientSecret: 'secret', refreshInterval: 1 })
    expect(fast.status).toBe('ok')
    expect(fast.config?.refreshIntervalSec).toBe(60)
    expect(fast.config?.pagerdutySignals).toBe(false)
    expect(fast.warnings.length).toBeGreaterThan(0)
    expect(validateConfig({ name: 'MyAirthings', clientId: 'id' }).status).toBe('invalid')
    const messy = validateConfig({
      name: `${'n'.repeat(80)}\n`,
      clientId: 'id',
      clientSecret: 'secret',
      refreshInterval: 99_999,
      co2DetectedThreshold: 1.5,
      debug: 'yes',
      diagnosticsInterval: 1,
      pagerdutySignals: 'yes',
    })
    expect(messy.status).toBe('ok')
    expect(messy.config?.name.length).toBeLessThanOrEqual(64)
    expect(messy.config?.debug).toBe(false)
    expect(messy.config?.pagerdutySignals).toBe(false)
    expect(messy.warnings.some((warning) => warning.includes('pagerdutySignals'))).toBe(true)
    expect(messy.config?.diagnosticsIntervalSec).toBe(30)
    expect(validateConfig({ name: 1, clientId: 'id', clientSecret: 'secret' }).errors).toContain('name must be a string')
    expect(validateConfig({ name: 'MyAirthings', clientId: 'bad\nid', clientSecret: 'secret' }).errors)
      .toContain('clientId contains a control character')
    expect(validateConfig({ name: 'MyAirthings', clientId: 'x'.repeat(257), clientSecret: 'secret' }).errors)
      .toContain('clientId is longer than 256 characters')
  })

  it('removes every control character from the platform name', () => {
    const result = validateConfig({ name: 'Zone\nOne\nTwo', clientId: 'id', clientSecret: 'secret' })
    expect(result.config?.name).toBe('ZoneOneTwo')
  })

  it('shortens a long platform name without cutting a character in half', () => {
    const result = validateConfig({ name: `${'x'.repeat(63)}\u{1D400}`, clientId: 'id', clientSecret: 'secret' })
    expect(result.config?.name).toBe('x'.repeat(63))
  })

  it('caps the refresh interval at one hour, so a sample cannot go stale between polls', () => {
    const slow = validateConfig({ name: 'MyAirthings', clientId: 'id', clientSecret: 'secret', refreshInterval: 7_200 })
    expect(slow.config?.refreshIntervalSec).toBe(3_600)
    expect(slow.warnings).toContain('refreshInterval 7200 is above 3600; using 3600')
  })

  it('lets the environment override the config values', () => {
    process.env.AIRTHINGS_CLIENT_ID = 'from-env-id'
    process.env.AIRTHINGS_CLIENT_SECRET = 'from-env-secret'
    try {
      const result = validateConfig({ name: 'MyAirthings', clientId: 'file-id', clientSecret: 'file-secret' })
      expect(result.config?.clientId).toBe('from-env-id')
      expect(result.config?.clientSecret).toBe('from-env-secret')
      expect(result.notes).toEqual([
        'clientId comes from AIRTHINGS_CLIENT_ID, which overrides the value in the config',
        'clientSecret comes from AIRTHINGS_CLIENT_SECRET, which overrides the value in the config',
      ])
      expect(result.notes.join(' ')).not.toContain('from-env')
      expect(validateConfig({ name: 'MyAirthings' }).notes).toEqual([
        'clientId comes from AIRTHINGS_CLIENT_ID',
        'clientSecret comes from AIRTHINGS_CLIENT_SECRET',
      ])
    } finally {
      delete process.env.AIRTHINGS_CLIENT_ID
      delete process.env.AIRTHINGS_CLIENT_SECRET
    }
  })
})

describe('startup and diagnostics', () => {
  it('names the build and each monitor, and counts polls', () => {
    expect(versionLine('0.1.0', 300)).toBe('homebridge-myairthings v0.1.0 \u2192 Airthings cloud, polling every 300s')
    const monitor = {
      accountId: '00000000-0000-0000-0000-000000000001',
      serialNumber: 'SERIAL-0001',
      name: 'Zone One',
      type: 'VIEW_PLUS',
      sensors: [],
      samplePresent: true,
      reading: { active: true },
    }
    expect(describeMonitor(monitor)).toBe('"Zone One" (View Plus SERIAL-0001)')
    expect(describeMonitor({ ...monitor, productName: 'Corentium Home 2' })).toBe('"Zone One" (Corentium Home 2 SERIAL-0001)')
    // The name is the one HomeKit shows, so a character HomeKit rejects is gone.
    expect(describeMonitor({ ...monitor, name: 'Zone\nOne' })).toBe('"Zone One" (View Plus SERIAL-0001)')
    expect(describeMonitor({ ...monitor, serialNumber: 'SERIAL\n0001' })).toBe('"Zone One" (View Plus SERIAL\uFFFD0001)')
    expect(homeKitName('x'.repeat(80), 'fallback').length).toBe(64)

    const diagnostics = new DiagnosticsCollector()
    diagnostics.apiRequest(10, 'ok')
    diagnostics.apiRequest(30, 'error')
    expect(diagnostics.line({
      msg: 'health',
      devicesOnline: 1,
      devicesTotal: 1,
      restState: 'running',
    })).toBe('Health: healthy | devices 1/1 | rest live | api p50 10ms p95 30ms (req 2, err 1)')
    expect(diagnostics.line({
      msg: 'diagnostics.start',
      devicesOnline: 0,
      devicesTotal: 1,
      restState: 'running',
    })).toBe('Diagnostics start: degraded [devicesInactive] | devices 0/1 | rest live | api p50 10ms p95 30ms (req 2, err 1)')
    expect(diagnostics.line({
      msg: 'diagnostics.start',
      devicesOnline: 1,
      devicesTotal: 1,
      restState: 'auth-failed',
    })).toBe('Diagnostics start: degraded [authFailed] | devices 1/1 | rest auth-failed | api p50 10ms p95 30ms (req 2, err 1)')
    expect(diagnostics.line({
      msg: 'diagnostics.start',
      devicesOnline: 0,
      devicesTotal: 0,
      restState: 'connecting',
    })).toBe('Diagnostics start: healthy | devices 0/0 | rest connecting | api p50 10ms p95 30ms (req 2, err 1)')
    expect(diagnostics.line({
      msg: 'diagnostics.stop',
      devicesOnline: 1,
      devicesTotal: 1,
      restState: 'stopped',
    })).toBe('Diagnostics stop: healthy | devices 1/1 | rest stopped | api p50 10ms p95 30ms (req 2, err 1)')
  })
})
