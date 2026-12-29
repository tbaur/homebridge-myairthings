/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * Drives the platform through a stand-in transport and real HAP services.
 */

import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type * as Sqlite from 'node:sqlite'

import { Accessory, Categories, Characteristic, Formats, HAPStatus, HapStatusError, Perms, Service, uuid } from '@homebridge/hap-nodejs'
import type { API, HAP, Logging, PlatformAccessory, PlatformConfig } from 'homebridge'

import type { JsonRequest } from '../../src/api/http'
import { requestJson } from '../../src/api/http'
import {
  AUTH_FAILED_SUMMARY,
  CLOUD_OFFLINE_SUMMARY,
  PAGERDUTY_STARTUP_LOG,
  staleSignalName,
  staleSummary,
} from '../../src/airthings-signals'
import { ensureCustom, PRESSURE, RADON_SHORT, RADON_SHORT_SPEC } from '../../src/devices/eve'
import { AirthingsPlatform } from '../../src/platform'
import { PagerDutySignals } from '../../src/pagerduty-signals'
import { EXPIRED_AFTER_MS, PLUGIN_NAME, readPluginVersion, STALE_AFTER_MS, UUID_PREFIX } from '../../src/settings'
import { fakeClientId, fakeClientSecret } from '../helpers/secrets'

jest.mock('../../src/api/http', () => {
  const actual = jest.requireActual('../../src/api/http') as typeof import('../../src/api/http')
  return { ...actual, requestJson: jest.fn() }
})

const transport = requestJson as jest.MockedFunction<typeof requestJson>
const ACCOUNT = '00000000-0000-0000-0000-000000000001'
const PLUS = '2960000001'
const RADON = '2989000001'
const sqlite = typeof process.getBuiltinModule === 'function'
  ? process.getBuiltinModule('node:sqlite') as typeof Sqlite | undefined
  : undefined
const describeWithSqlite = sqlite ? describe : describe.skip

interface SignalRow {
  plugin: string
  signal: string
  active: number
  severity: string
  summary: string
}

class TestAccessory extends Accessory {
  context: Record<string, unknown> = {}

  updateDisplayName(name: string): void {
    this.displayName = name
  }
}

function sample(serial: string, sensors: unknown[]): unknown {
  return { serialNumber: serial, recorded: new Date().toISOString(), batteryPercentage: 9, sensors }
}

/** Ranges under which the default sample is fair: radon at 40 Bq/m³ is, and CO₂ at 1500 ppm is good. The built-in bands say good and poor. */
const APP_RANGES = [{
  sensorType: 'radonShortTermAvg',
  unit: 'bq',
  ranges: [{ from: null, to: 30, rating: 'GOOD' }, { from: 30, to: 300, rating: 'FAIR' }, { from: 300, to: null, rating: 'POOR' }],
}, {
  sensorType: 'co2',
  unit: 'ppm',
  ranges: [{ from: null, to: 2000, rating: 'GOOD' }, { from: 2000, to: null, rating: 'POOR' }],
}]

describe('AirthingsPlatform', () => {
  const devices: unknown[] = []
  let thresholdRows: unknown[] = []
  const registered: TestAccessory[] = []
  const removed: TestAccessory[] = []
  const lines: string[] = []

  function bridge(storagePath = '/tmp/airthings-test'): API & { emit(event: string): void } {
    const listeners = new Map<string, Array<() => void>>()
    return {
      hap: { Service, Characteristic, Categories: { SENSOR: Categories.SENSOR }, Formats, Perms, uuid, HapStatusError, HAPStatus },
      platformAccessory: TestAccessory,
      user: { storagePath: () => storagePath },
      on: (event: string, listener: () => void) => {
        const list = listeners.get(event) ?? []
        list.push(listener)
        listeners.set(event, list)
      },
      emit: (event: string) => {
        for (const listener of listeners.get(event) ?? []) {
          listener()
        }
      },
      registerPlatformAccessories: (_plugin: string, _platform: string, accessories: TestAccessory[]) => {
        registered.push(...accessories)
      },
      unregisterPlatformAccessories: (_plugin: string, _platform: string, accessories: TestAccessory[]) => {
        removed.push(...accessories)
      },
    } as unknown as API & { emit(event: string): void }
  }

  function log(): Logging {
    return {
      info: (message: string) => lines.push(`info ${message}`),
      warn: (message: string) => lines.push(`warn ${message}`),
      error: (message: string) => lines.push(`error ${message}`),
      debug: (message: string) => lines.push(`debug ${message}`),
    } as unknown as Logging
  }

  beforeEach(() => {
    devices.splice(0, devices.length,
      {
        serialNumber: PLUS,
        name: 'Zone One',
        type: 'VIEW_PLUS',
        sensors: ['radonShortTermAvg', 'temp', 'humidity', 'pressure', 'co2', 'voc', 'pm25', 'pm1'],
      },
      {
        serialNumber: RADON,
        name: 'Zone Two',
        type: 'VIEW_RADON',
        sensors: ['radonShortTermAvg', 'temp', 'humidity'],
      })
    registered.splice(0)
    removed.splice(0)
    lines.splice(0)
    thresholdRows = []
    transport.mockImplementation(async (request: JsonRequest) => {
      if (request.url.endsWith('/token')) {
        return { status: 200, body: JSON.stringify({ access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 }), headers: {} }
      }
      if (request.url.endsWith('/accounts')) {
        return { status: 200, body: JSON.stringify({ accounts: [{ id: ACCOUNT }] }), headers: {} }
      }
      if (request.url.endsWith('/devices')) {
        return { status: 200, body: JSON.stringify({ devices }), headers: {} }
      }
      if (request.url.includes('/thresholds?')) {
        return { status: 200, body: JSON.stringify({ sensorThresholds: thresholdRows }), headers: {} }
      }
      return {
        status: 200,
        headers: {},
        body: JSON.stringify({
          hasNext: false,
          results: [
            sample(PLUS, [
              { sensorType: 'radonShortTermAvg', value: 40, unit: 'bq' },
              { sensorType: 'co2', value: 1500, unit: 'ppm' },
              { sensorType: 'temp', value: 21, unit: 'c' },
              { sensorType: 'humidity', value: 40, unit: 'pct' },
              { sensorType: 'pressure', value: 1013.4, unit: 'hpa' },
              { sensorType: 'voc', value: 100, unit: 'ppb' },
              { sensorType: 'pm25', value: 3, unit: 'ugm3' },
              { sensorType: 'pm1', value: 1, unit: 'ugm3' },
            ]),
            sample(RADON, [
              { sensorType: 'radonShortTermAvg', value: 40, unit: 'bq' },
              { sensorType: 'temp', value: 18, unit: 'c' },
              { sensorType: 'humidity', value: 45, unit: 'pct' },
            ]),
          ],
        }),
      }
    })
  })

  it('publishes both monitors as sensor accessories whose tile is the worst reading', async () => {
    const api = bridge()
    const platform = new AirthingsPlatform(log(), {
      platform: 'MyAirthings',
      name: 'MyAirthings',
      clientId: fakeClientId(),
      clientSecret: fakeClientSecret(),
      debug: true,
    }, api)
    api.emit('didFinishLaunching')
    await platform.settled()

    expect(registered).toHaveLength(2)
    expect(registered.every((accessory) => accessory.category === Categories.SENSOR)).toBe(true)
    const plus = registered.find((accessory) => accessory.displayName === 'Zone One')
    const radon = registered.find((accessory) => accessory.displayName === 'Zone Two')
    if (plus === undefined || radon === undefined) {
      throw new Error(lines.join('\n'))
    }

    const plusAir = plus.getService(Service.AirQualitySensor)
    const radonAir = radon.getService(Service.AirQualitySensor)
    if (plusAir === undefined || radonAir === undefined) {
      throw new Error('missing air quality service')
    }
    // Radon is low on both. CO₂ is high on the first.
    expect(plusAir.getCharacteristic(Characteristic.AirQuality).value).toBe(Characteristic.AirQuality.POOR)
    expect(radonAir.getCharacteristic(Characteristic.AirQuality).value).toBe(Characteristic.AirQuality.GOOD)
    expect(plusAir.getCharacteristic(RADON_SHORT)?.value).toBe(40)
    expect(radonAir.getCharacteristic(RADON_SHORT)?.value).toBe(40)
    expect(plus.getService(Service.CarbonDioxideSensor)).toBeDefined()
    expect(radon.getService(Service.CarbonDioxideSensor)).toBeUndefined()
    const carbon = plus.getService(Service.CarbonDioxideSensor)
    expect(carbon?.getCharacteristic(Characteristic.CarbonDioxideDetected).value)
      .toBe(Characteristic.CarbonDioxideDetected.CO2_LEVELS_ABNORMAL)
    const temperature = plus.getService(Service.TemperatureSensor)
    expect(temperature?.testCharacteristic(PRESSURE)).toBe(true)
    expect(temperature?.testCharacteristic(RADON_SHORT)).toBe(false)
    expect(plus.getService(Service.Battery)?.getCharacteristic(Characteristic.StatusLowBattery).value)
      .toBe(Characteristic.StatusLowBattery.BATTERY_LEVEL_LOW)
    expect(lines).toContain(`info Registering accessory "Zone One" (View Plus ${PLUS})`)
    expect(lines).toContain(
      'info Zone One: Radon 40 Bq/m³, CO2 1500 ppm, VOC 100 ppb, PM2.5 3 µg/m³, PM1 1 µg/m³, 21.0°C, 40%, 1013 hPa, Air poor, Battery 9%, sampled just now (initial)',
    )
    expect(lines).toContain('info Zone One: CO2 at or above 1000 ppm (1500)')
    expect(lines).toContain('info Zone One: battery low (9%)')
    expect(lines).toContainEqual(expect.stringMatching(/^debug Poll ok: 2 monitor\(s\), 2 new sample\(s\), 0 unchanged, 0 without a sample; next in 300s/))
  })

  it('shows Airthings product name as the model, and the type when there is none', async () => {
    devices[1] = { ...devices[1] as Record<string, unknown>, type: 'RAVEN_RADON', productName: 'Corentium Home 2' }
    const api = bridge()
    const platform = new AirthingsPlatform(log(), {
      platform: 'MyAirthings',
      name: 'MyAirthings',
      clientId: fakeClientId(),
      clientSecret: fakeClientSecret(),
    }, api)
    api.emit('didFinishLaunching')
    await platform.settled()

    const model = (name: string) => registered.find((accessory) => accessory.displayName === name)
      ?.getService(Service.AccessoryInformation)?.getCharacteristic(Characteristic.Model).value
    expect(model('Zone One')).toBe('View Plus')
    expect(model('Zone Two')).toBe('Corentium Home 2')
    expect(registered.find((accessory) => accessory.displayName === 'Zone Two')?.context.productName).toBe('Corentium Home 2')
    expect(lines).toContain(`info Registering accessory "Zone Two" (Corentium Home 2 ${RADON})`)
    expect(lines.some((line) => line.includes('Raven Radon'))).toBe(false)
  })

  it('logs startup in the order Homebridge users read it', async () => {
    const api = bridge()
    const cached = new TestAccessory('Zone One', uuid.generate(`${UUID_PREFIX}${PLUS}`))
    cached.context = {
      serialNumber: PLUS,
      deviceType: 'VIEW_PLUS',
      sensors: ['radonShortTermAvg'],
      reportsBattery: false,
      recordedAt: Date.now(),
    }
    const platform = new AirthingsPlatform(log(), {
      platform: 'MyAirthings',
      name: 'My Airthings',
      clientId: fakeClientId(),
      clientSecret: fakeClientSecret(),
    }, api)
    platform.configureAccessory(cached as unknown as PlatformAccessory)
    api.emit('didFinishLaunching')
    await platform.settled()

    // Without the alert lines that follow a monitor's first reading.
    const startup = lines.filter((line) => line.startsWith('info ') && !/: (CO2 at or above|battery low)/.test(line))
    expect(startup).toEqual([
      'info Initializing My Airthings platform',
      'info Loading cached accessory: Zone One',
      `info homebridge-myairthings v${readPluginVersion()} → Airthings cloud, polling every 300s`,
      `info Restored accessory "Zone One" (View Plus ${PLUS})`,
      `info Registering accessory "Zone Two" (View Radon ${RADON})`,
      'info Platform ready',
      expect.stringMatching(/^info Zone One: Radon 40 Bq\/m³, .*, sampled just now \(initial\)$/),
      expect.stringMatching(/^info Zone Two: Radon 40 Bq\/m³, .*, sampled just now \(initial\)$/),
    ])
    expect(registered).toEqual([expect.objectContaining({ displayName: 'Zone Two' })])
    api.emit('shutdown')
  })

  it('names only what changed when a later device list adds, renames or drops a monitor', async () => {
    jest.useFakeTimers()
    try {
      const api = bridge()
      const platform = new AirthingsPlatform(log(), {
        platform: 'MyAirthings',
        name: 'MyAirthings',
        clientId: fakeClientId(),
        clientSecret: fakeClientSecret(),
      }, api)
      api.emit('didFinishLaunching')
      await platform.settled()
      lines.splice(0)

      devices.splice(0, devices.length,
        { ...devices[0] as Record<string, unknown>, name: 'Zone Three' },
        { serialNumber: 'SERIAL0003', name: 'Zone Four', type: 'WAVE_MINI', sensors: ['temp', 'humidity', 'voc'] })
      // The device list is read again on the seventh poll. Serials are logged lowercase, as they are kept.
      // One list that leaves a monitor out can be wrong, so the third in a row removes it.
      await jest.advanceTimersByTimeAsync(300_000 * 6 * 3)
      await platform.settled()

      const accessoryLines = lines.filter((line) => /accessory|Platform ready/.test(line))
      expect(accessoryLines).toEqual([
        'info Renamed accessory "Zone One" → "Zone Three"',
        'info Registering accessory "Zone Four" (Wave Mini serial0003)',
        'info Removing accessory "Zone Two", no longer in the Airthings account',
      ])
      expect(registered.find((accessory) => accessory.displayName === 'Zone Three')).toBeDefined()
      expect(removed.map((accessory) => accessory.displayName)).toEqual(['Zone Two'])
      api.emit('shutdown')
    } finally {
      jest.useRealTimers()
    }
  })

  it('ends startup after a first poll that fails, and names the accessories when Airthings answers', async () => {
    jest.useFakeTimers()
    try {
      const current = transport.getMockImplementation()
      let failing = true
      transport.mockImplementation(async (request) => (
        failing ? { status: 500, body: '', headers: {} } : current?.(request) ?? { status: 500, body: '', headers: {} }
      ))
      const api = bridge()
      const platform = new AirthingsPlatform(log(), {
        platform: 'MyAirthings',
        name: 'MyAirthings',
        clientId: fakeClientId(),
        clientSecret: fakeClientSecret(),
      }, api)
      api.emit('didFinishLaunching')
      await platform.settled()

      const unreachable = lines.findIndex((line) => line.startsWith('warn Airthings is unreachable'))
      expect(unreachable).toBeGreaterThan(0)
      expect(lines[unreachable + 1]).toBe('info Platform ready')

      failing = false
      lines.splice(0)
      await jest.advanceTimersByTimeAsync(300_000)
      await platform.settled()
      expect(lines.filter((line) => /accessory|Platform ready|\(initial\)/.test(line))).toEqual([
        `info Registering accessory "Zone One" (View Plus ${PLUS})`,
        `info Registering accessory "Zone Two" (View Radon ${RADON})`,
        expect.stringMatching(/^info Zone One: .*\(initial\)$/),
        expect.stringMatching(/^info Zone Two: .*\(initial\)$/),
      ])
      api.emit('shutdown')
    } finally {
      jest.useRealTimers()
    }
  })

  it('logs no monitors, and is not ready when shut down during the first poll', async () => {
    devices.splice(0)
    const api = bridge()
    const platform = new AirthingsPlatform(log(), {
      platform: 'MyAirthings',
      name: 'MyAirthings',
      clientId: fakeClientId(),
      clientSecret: fakeClientSecret(),
    }, api)
    api.emit('didFinishLaunching')
    await platform.settled()
    expect(lines.filter((line) => line.startsWith('info ')).slice(-2)).toEqual([
      'info No Airthings monitors to show in HomeKit',
      'info Platform ready',
    ])
    api.emit('shutdown')

    const later = bridge()
    lines.splice(0)
    const stopped = new AirthingsPlatform(log(), {
      platform: 'MyAirthings',
      name: 'MyAirthings',
      clientId: fakeClientId(),
      clientSecret: fakeClientSecret(),
    }, later)
    later.emit('didFinishLaunching')
    later.emit('shutdown')
    await stopped.settled()
    expect(lines.some((line) => line.includes('Platform ready'))).toBe(false)
  })

  it('rates the tile with the ranges from the Airthings app and keeps them on the accessory', async () => {
    thresholdRows = APP_RANGES
    const api = bridge()
    const platform = new AirthingsPlatform(log(), {
      platform: 'MyAirthings',
      name: 'MyAirthings',
      clientId: fakeClientId(),
      clientSecret: fakeClientSecret(),
    }, api)
    api.emit('didFinishLaunching')
    await platform.settled()

    const plus = registered.find((accessory) => accessory.displayName === 'Zone One')
    expect(plus?.getService(Service.AirQualitySensor)?.getCharacteristic(Characteristic.AirQuality).value)
      .toBe(Characteristic.AirQuality.FAIR)
    expect(plus?.context.thresholdsVersion).toBe(2)
    expect(plus?.context.thresholds).toEqual({
      radon: [{ to: 30, rating: 'good' }, { from: 30, to: 300, rating: 'fair' }, { from: 300, rating: 'poor' }],
      co2: [{ to: 2000, rating: 'good' }, { from: 2000, rating: 'poor' }],
    })
    expect(lines).toContainEqual(expect.stringMatching(/^info Zone One: Radon 40 Bq\/m³, .*Air fair/))
    expect(transport.mock.calls.filter(([request]) => request.url.includes('/thresholds?'))).toHaveLength(2)
  })

  it('keeps rating the tile with cached ranges when Airthings cannot send them', async () => {
    transport.mockImplementation(async () => ({ status: 500, body: '', headers: {} }))
    const api = bridge()
    const cached = new TestAccessory('Zone One', uuid.generate('restored-ranges'))
    cached.context = {
      serialNumber: PLUS,
      deviceType: 'VIEW_PLUS',
      sensors: ['radonShortTermAvg'],
      reportsBattery: false,
      recordedAt: Date.now(),
      thresholds: { radon: [{ to: 30, rating: 'good' }, { from: 30, rating: 'fair' }] },
    }
    const air = cached.addService(Service.AirQualitySensor)
    ensureCustom(air, { Characteristic, Formats, Perms } as unknown as HAP, RADON_SHORT_SPEC)
    air.getCharacteristic(RADON_SHORT)?.updateValue(40)
    const platform = new AirthingsPlatform(log(), {
      platform: 'MyAirthings',
      name: 'MyAirthings',
      clientId: fakeClientId(),
      clientSecret: fakeClientSecret(),
    }, api)
    platform.configureAccessory(cached as unknown as PlatformAccessory)
    api.emit('didFinishLaunching')
    await platform.settled()

    expect(air.getCharacteristic(Characteristic.AirQuality).value).toBe(Characteristic.AirQuality.FAIR)
  })

  it('uses the cached ranges after a poll whose ranges request failed', async () => {
    const current = transport.getMockImplementation()
    transport.mockImplementation(async (request) => (
      request.url.includes('/thresholds?')
        ? { status: 500, body: '', headers: {} }
        : current?.(request) ?? { status: 500, body: '', headers: {} }
    ))
    const api = bridge()
    const cached = new TestAccessory('Zone One', uuid.generate(`${PLUGIN_NAME}:${PLUS}`))
    const ranges = { radon: [{ to: 30, rating: 'good' }, { from: 30, rating: 'fair' }], co2: [{ to: 2000, rating: 'good' }] }
    cached.context = {
      serialNumber: PLUS,
      deviceType: 'VIEW_PLUS',
      sensors: ['radonShortTermAvg'],
      reportsBattery: false,
      thresholds: ranges,
      thresholdsVersion: 2,
    }
    const platform = new AirthingsPlatform(log(), {
      platform: 'MyAirthings',
      name: 'MyAirthings',
      clientId: fakeClientId(),
      clientSecret: fakeClientSecret(),
    }, api)
    platform.configureAccessory(cached as unknown as PlatformAccessory)
    api.emit('didFinishLaunching')
    await platform.settled()

    expect(cached.getService(Service.AirQualitySensor)?.getCharacteristic(Characteristic.AirQuality).value)
      .toBe(Characteristic.AirQuality.FAIR)
    expect(cached.context.thresholds).toEqual(ranges)
    expect(lines).toContainEqual(expect.stringMatching(/^warn Zone One: could not read the Airthings rating ranges: /))
  })

  it('keeps the poll line at debug when the debug setting is off', async () => {
    const api = bridge()
    const platform = new AirthingsPlatform(log(), {
      platform: 'MyAirthings',
      name: 'MyAirthings',
      clientId: fakeClientId(),
      clientSecret: fakeClientSecret(),
    }, api)
    api.emit('didFinishLaunching')
    await platform.settled()
    expect(registered).toHaveLength(2)
    expect(lines.some((line) => line.startsWith('debug Poll ok'))).toBe(false)
    expect(lines.some((line) => line.startsWith('info Zone One: Radon'))).toBe(true)
    api.emit('shutdown')
  })

  it('keeps a monitor active when a poll has no sample for it, until its last sample is three hours old', async () => {
    jest.useFakeTimers()
    try {
      const current = transport.getMockImplementation()
      let sensorReads = 0
      transport.mockImplementation(async (request) => {
        if (request.url.includes('/sensors')) {
          sensorReads += 1
          if (sensorReads > 1) {
            return { status: 200, headers: {}, body: JSON.stringify({ hasNext: false, results: [] }) }
          }
        }
        return current?.(request) ?? { status: 500, body: '', headers: {} }
      })
      const api = bridge()
      const platform = new AirthingsPlatform(log(), {
        platform: 'MyAirthings',
        name: 'MyAirthings',
        clientId: fakeClientId(),
        clientSecret: fakeClientSecret(),
        debug: true,
      }, api)
      api.emit('didFinishLaunching')
      await platform.settled()
      await jest.advanceTimersByTimeAsync(300_000)
      await platform.settled()

      expect(lines).toContainEqual(expect.stringMatching(/^debug Poll ok: 2 monitor\(s\), 0 new sample\(s\), 0 unchanged, 2 without a sample;/))
      const air = registered.find((item) => item.displayName === 'Zone One')?.getService(Service.AirQualitySensor)
      expect(air?.getCharacteristic(RADON_SHORT)?.value).toBe(40)
      expect(air?.getCharacteristic(Characteristic.StatusActive).value).toBe(true)
      expect(lines.some((line) => line.includes('inactive'))).toBe(false)

      await jest.advanceTimersByTimeAsync(STALE_AFTER_MS)
      await platform.settled()
      expect(air?.getCharacteristic(RADON_SHORT)?.value).toBe(40)
      expect(air?.getCharacteristic(Characteristic.StatusActive).value).toBe(false)
      expect(lines).toContain('info Zone One inactive: sample older than three hours')
      api.emit('shutdown')
    } finally {
      jest.useRealTimers()
    }
  })

  it('waits the configured interval after a fault in the plugin, not a fixed 30 seconds', async () => {
    jest.useFakeTimers()
    try {
      let sensorReads = 0
      const current = transport.getMockImplementation()
      transport.mockImplementation(async (request) => {
        if (request.url.includes('/sensors')) {
          sensorReads += 1
        }
        return current?.(request) ?? { status: 500, body: '', headers: {} }
      })
      const api = bridge()
      api.registerPlatformAccessories = () => {
        throw new Error('bridge refused')
      }
      const platform = new AirthingsPlatform(log(), {
        platform: 'MyAirthings',
        name: 'MyAirthings',
        clientId: fakeClientId(),
        clientSecret: fakeClientSecret(),
        refreshInterval: 600,
      }, api)
      api.emit('didFinishLaunching')
      await platform.settled()
      expect(lines).toContain('error poll failed: bridge refused')
      expect(sensorReads).toBe(1)

      await jest.advanceTimersByTimeAsync(599_000)
      expect(sensorReads).toBe(1)
      await jest.advanceTimersByTimeAsync(1_000)
      await platform.settled()
      expect(sensorReads).toBe(2)
      api.emit('shutdown')
    } finally {
      jest.useRealTimers()
    }
  })

  it('clears the poll and every stale timer on shutdown', async () => {
    jest.useFakeTimers()
    try {
      const api = bridge()
      const platform = new AirthingsPlatform(log(), {
        platform: 'MyAirthings',
        name: 'MyAirthings',
        clientId: fakeClientId(),
        clientSecret: fakeClientSecret(),
      }, api)
      api.emit('didFinishLaunching')
      await platform.settled()
      const running = jest.getTimerCount()
      api.emit('shutdown')
      // The next poll and one stale timer per monitor. HAP keeps timers of its own.
      expect(running - jest.getTimerCount()).toBe(3)
      const polls = transport.mock.calls.length
      await jest.advanceTimersByTimeAsync(STALE_AFTER_MS)
      expect(transport.mock.calls.length).toBe(polls)
      expect(lines.some((line) => line.includes('inactive'))).toBe(false)
    } finally {
      jest.useRealTimers()
    }
  })

  it('keeps the newer sample when an older one reaches three hours', async () => {
    jest.useFakeTimers()
    try {
      let samples = 0
      transport.mockImplementation(async (request: JsonRequest) => {
        if (request.url.endsWith('/token')) {
          return { status: 200, body: JSON.stringify({ access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 }), headers: {} }
        }
        if (request.url.endsWith('/accounts')) {
          return { status: 200, body: JSON.stringify({ accounts: [{ id: ACCOUNT }] }), headers: {} }
        }
        if (request.url.endsWith('/devices')) {
          return { status: 200, body: JSON.stringify({ devices }), headers: {} }
        }
        const radon = samples === 0 ? 40 : 80
        samples += 1
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({
            hasNext: false,
            results: [{
              serialNumber: PLUS,
              recorded: new Date().toISOString(),
              sensors: [{ sensorType: 'radonShortTermAvg', value: radon, unit: 'bq' }],
            }],
          }),
        }
      })
      const api = bridge()
      const platform = new AirthingsPlatform(log(), {
        platform: 'MyAirthings',
        name: 'MyAirthings',
        clientId: fakeClientId(),
        clientSecret: fakeClientSecret(),
        refreshInterval: 301,
      }, api)
      api.emit('didFinishLaunching')
      await platform.settled()
      await jest.advanceTimersByTimeAsync(STALE_AFTER_MS)
      await platform.settled()

      const plus = registered.find((item) => item.displayName === 'Zone One')
      const air = plus?.getService(Service.AirQualitySensor)
      expect(air?.getCharacteristic(RADON_SHORT)?.value).toBe(80)
      expect(air?.getCharacteristic(Characteristic.StatusActive)?.value).toBe(true)
    } finally {
      jest.useRealTimers()
    }
  })

  it('marks a restored monitor inactive after three unreachable polls', async () => {
    jest.useFakeTimers()
    try {
      transport.mockImplementation(async () => ({ status: 500, body: '', headers: {} }))
      const api = bridge()
      const cached = new TestAccessory('Zone One', uuid.generate('restored'))
      cached.context = {
        serialNumber: PLUS,
        apiName: 'Zone One',
        deviceType: 'VIEW_PLUS',
        sensors: ['radonShortTermAvg'],
        reportsBattery: false,
        recordedAt: Date.now(),
      }
      const air = cached.addService(Service.AirQualitySensor)
      air.setCharacteristic(Characteristic.StatusActive, true)
      const platform = new AirthingsPlatform(log(), {
        platform: 'MyAirthings',
        name: 'MyAirthings',
        clientId: fakeClientId(),
        clientSecret: fakeClientSecret(),
      }, api)
      platform.configureAccessory(cached as unknown as PlatformAccessory)
      api.emit('didFinishLaunching')
      await platform.settled()
      await jest.advanceTimersByTimeAsync(300_000)
      await platform.settled()
      await jest.advanceTimersByTimeAsync(300_000)
      await platform.settled()
      expect(air.getCharacteristic(Characteristic.StatusActive).value).toBe(false)
      expect(lines.some((line) => line.includes('Zone One inactive: three unreachable polls'))).toBe(true)
    } finally {
      jest.useRealTimers()
    }
  })

  it('shows a restored monitor with its cached product name before Airthings answers', async () => {
    transport.mockImplementation(async () => ({ status: 500, body: '', headers: {} }))
    const api = bridge()
    const cached = new TestAccessory('Zone Two', uuid.generate('restored-product'))
    cached.context = {
      serialNumber: RADON,
      deviceType: 'RAVEN_RADON',
      productName: 'Corentium Home 2',
      sensors: ['radonShortTermAvg'],
      reportsBattery: false,
      recordedAt: Date.now(),
    }
    const platform = new AirthingsPlatform(log(), {
      platform: 'MyAirthings',
      name: 'MyAirthings',
      clientId: fakeClientId(),
      clientSecret: fakeClientSecret(),
    }, api)
    platform.configureAccessory(cached as unknown as PlatformAccessory)
    api.emit('didFinishLaunching')
    await platform.settled()

    expect(cached.getService(Service.AccessoryInformation)?.getCharacteristic(Characteristic.Model).value)
      .toBe('Corentium Home 2')
  })

  it('does not remove a monitor whose sensor list becomes empty', async () => {
    jest.useFakeTimers()
    try {
      let deviceLists = 0
      const current = transport.getMockImplementation()
      transport.mockImplementation(async (request) => {
        if (request.url.endsWith('/devices')) {
          deviceLists += 1
          if (deviceLists > 1) {
            return {
              status: 200,
              headers: {},
              body: JSON.stringify({
                devices: devices.map((device) => ({ ...(device as object), sensors: [] })),
              }),
            }
          }
        }
        return current?.(request) ?? { status: 500, body: '', headers: {} }
      })
      const api = bridge()
      const platform = new AirthingsPlatform(log(), {
        platform: 'MyAirthings',
        name: 'MyAirthings',
        clientId: fakeClientId(),
        clientSecret: fakeClientSecret(),
        refreshInterval: 301,
      }, api)
      api.emit('didFinishLaunching')
      await platform.settled()
      await jest.advanceTimersByTimeAsync(301_000 * 6)
      await platform.settled()
      expect(deviceLists).toBeGreaterThan(1)
      expect(removed).toHaveLength(0)
      expect(registered).toHaveLength(2)
    } finally {
      jest.useRealTimers()
    }
  })

  describe('a device list that leaves a monitor out', () => {
    /** Runs one device list per answer, starting with the usual two monitors. Returns a function that reads the next list. */
    async function start(): Promise<{ api: ReturnType<typeof bridge>, nextList: () => Promise<void> }> {
      const api = bridge()
      const platform = new AirthingsPlatform(log(), {
        platform: 'MyAirthings',
        name: 'MyAirthings',
        clientId: fakeClientId(),
        clientSecret: fakeClientSecret(),
      }, api)
      api.emit('didFinishLaunching')
      await platform.settled()
      expect(registered).toHaveLength(2)
      return {
        api,
        nextList: async () => {
          await jest.advanceTimersByTimeAsync(300_000 * 6)
          await platform.settled()
        },
      }
    }

    beforeEach(() => {
      jest.useFakeTimers()
    })

    afterEach(() => {
      jest.useRealTimers()
    })

    it('keeps the accessory until three lists in a row leave it out, and starts again when it returns', async () => {
      const { api, nextList } = await start()
      const both = [...devices]
      devices.splice(1)
      await nextList()
      expect(removed).toHaveLength(0)
      expect(lines).toContain('info "Zone Two" is not in the Airthings device list. It stays until 3 lists in a row leave it out')
      await nextList()
      expect(removed).toHaveLength(0)

      devices.splice(0, devices.length, ...both)
      await nextList()
      devices.splice(1)
      await nextList()
      await nextList()
      expect(removed).toHaveLength(0)
      await nextList()
      expect(removed.map((accessory) => accessory.displayName)).toEqual(['Zone Two'])
      api.emit('shutdown')
    })

    it('never removes an accessory because of an empty list', async () => {
      const { api, nextList } = await start()
      devices.splice(0)
      for (let list = 0; list < 5; list += 1) {
        await nextList()
      }
      expect(removed).toHaveLength(0)
      expect(lines.filter((line) => line.includes('listed no monitors'))).toEqual([
        'warn Airthings listed no monitors. 2 accessory(ies) kept. If the monitors are gone, remove them in the Homebridge settings',
      ])
      api.emit('shutdown')
    })

    it.each([
      ['keeps', 'its list is empty', true, []],
      ['removes', 'it is no longer in the account list', false, ['Zone Two']],
    ])('%s the accessory of a second account when %s', async (_verb, _label, isListed, expected) => {
      const SECOND = '00000000-0000-0000-0000-000000000002'
      const second = { current: devices.splice(1), isListed: true }
      const current = transport.getMockImplementation()
      transport.mockImplementation(async (request) => {
        if (request.url.endsWith('/accounts')) {
          return { status: 200, body: JSON.stringify({ accounts: [{ id: ACCOUNT }, ...second.isListed ? [{ id: SECOND }] : []] }), headers: {} }
        }
        if (request.url.includes(SECOND) && request.url.endsWith('/devices')) {
          return { status: 200, body: JSON.stringify({ devices: second.current }), headers: {} }
        }
        return current?.(request) ?? { status: 500, body: '', headers: {} }
      })
      const { api, nextList } = await start()
      second.current = []
      second.isListed = isListed
      for (let list = 0; list < 5; list += 1) {
        await nextList()
      }
      expect(removed.map((accessory) => accessory.displayName)).toEqual(expected)
      expect(lines.filter((line) => line.includes('listed no monitors'))).toEqual(isListed
        ? ['warn Airthings listed no monitors for one account. 1 accessory(ies) kept. If the monitors are gone, remove them in the Homebridge settings']
        : [])
      api.emit('shutdown')
    })

    it.each([
      ['a record that is not readable', null],
      ['a record with no serial number', { name: 'Zone Two', type: 'VIEW_RADON', sensors: ['temp'] }],
    ])('does not count a list with %s', async (_label, record) => {
      const { api, nextList } = await start()
      devices[1] = record
      for (let list = 0; list < 5; list += 1) {
        await nextList()
      }
      expect(removed).toHaveLength(0)
      api.emit('shutdown')
    })

    it('does not count a list when an account could not be read', async () => {
      const { api, nextList } = await start()
      devices.splice(1)
      const current = transport.getMockImplementation()
      transport.mockImplementation(async (request) => (
        request.url.endsWith('/accounts')
          ? { status: 200, body: JSON.stringify({ accounts: [{ id: ACCOUNT }, { id: null }] }), headers: {} }
          : current?.(request) ?? { status: 500, body: '', headers: {} }
      ))
      for (let list = 0; list < 5; list += 1) {
        await nextList()
      }
      expect(removed).toHaveLength(0)
      api.emit('shutdown')
    })
  })

  describe('a reading the sample does not have', () => {
    const POLLUTION = '2980000001'

    function answerWith(sensors: unknown[]): void {
      const current = transport.getMockImplementation()
      transport.mockImplementation(async (request) => (
        request.url.includes('/sensors')
          ? { status: 200, headers: {}, body: JSON.stringify({ hasNext: false, results: [sample(POLLUTION, sensors)] }) }
          : current?.(request) ?? { status: 500, body: '', headers: {} }
      ))
    }

    function start(cached?: TestAccessory): { api: ReturnType<typeof bridge>, platform: AirthingsPlatform } {
      const api = bridge()
      const platform = new AirthingsPlatform(log(), {
        platform: 'MyAirthings',
        name: 'MyAirthings',
        clientId: fakeClientId(),
        clientSecret: fakeClientSecret(),
      }, api)
      if (cached !== undefined) {
        platform.configureAccessory(cached as unknown as PlatformAccessory)
      }
      api.emit('didFinishLaunching')
      return { api, platform }
    }

    beforeEach(() => {
      devices.splice(0, devices.length, {
        serialNumber: POLLUTION,
        name: 'Zone Three',
        type: 'VIEW_POLLUTION',
        sensors: ['temp', 'humidity', 'co2', 'voc', 'pm25', 'light', 'pm1'],
      })
    })

    it('is not shown as zero or normal on a new accessory, and appears with its first value', async () => {
      jest.useFakeTimers()
      try {
        answerWith([{ sensorType: 'humidity', value: 40, unit: 'pct' }, { sensorType: 'co2', value: null, unit: 'ppm' }])
        const { api, platform } = start()
        await platform.settled()
        const accessory = registered[0]
        const air = accessory?.getService(Service.AirQualitySensor)
        expect(accessory?.getService(Service.HumiditySensor)?.getCharacteristic(Characteristic.CurrentRelativeHumidity).value).toBe(40)
        expect(accessory?.getService(Service.TemperatureSensor)).toBeUndefined()
        expect(accessory?.getService(Service.CarbonDioxideSensor)).toBeUndefined()
        expect(accessory?.getService(Service.LightSensor)).toBeUndefined()
        for (const name of ['PM2.5 Density', 'VOC Density', 'VOC', 'PM1 Density']) {
          expect({ name, shown: air?.testCharacteristic(name) }).toEqual({ name, shown: false })
        }

        answerWith([{ sensorType: 'co2', value: 1500, unit: 'ppm' }, { sensorType: 'voc', value: 5000, unit: 'ppb' }])
        await jest.advanceTimersByTimeAsync(300_000)
        await platform.settled()
        const carbon = accessory?.getService(Service.CarbonDioxideSensor)
        expect(carbon?.getCharacteristic(Characteristic.CarbonDioxideDetected).value)
          .toBe(Characteristic.CarbonDioxideDetected.CO2_LEVELS_ABNORMAL)
        // Above HAP's own limit of 1000 µg/m³ for this characteristic.
        expect(air?.getCharacteristic(Characteristic.VOCDensity).value).toBeGreaterThan(10_000)
        api.emit('shutdown')
      } finally {
        jest.useRealTimers()
      }
    })

    it('does not become a live reading after a restart', async () => {
      jest.useFakeTimers()
      try {
        answerWith([{ sensorType: 'temp', value: 21, unit: 'c' }, { sensorType: 'pm25', value: 30, unit: 'ugm3' }])
        const first = start()
        await first.platform.settled()
        answerWith([{ sensorType: 'humidity', value: 40, unit: 'pct' }])
        await jest.advanceTimersByTimeAsync(300_000)
        await first.platform.settled()
        first.api.emit('shutdown')
        const cached = registered[0]
        if (cached === undefined) {
          throw new Error(lines.join('\n'))
        }
        cached.context = JSON.parse(JSON.stringify(cached.context)) as Record<string, unknown>

        transport.mockImplementation(async () => ({ status: 500, body: '', headers: {} }))
        const second = start(cached)
        await second.platform.settled()

        const active = (service: Service | undefined) => service?.getCharacteristic(Characteristic.StatusActive).value
        expect(active(cached.getService(Service.HumiditySensor))).toBe(true)
        expect(active(cached.getService(Service.TemperatureSensor))).toBe(false)
        const air = cached.getService(Service.AirQualitySensor)
        expect(air?.getCharacteristic(Characteristic.AirQuality).value).toBe(Characteristic.AirQuality.UNKNOWN)
        expect(active(air)).toBe(false)
        second.api.emit('shutdown')
      } finally {
        jest.useRealTimers()
      }
    })

    it('shows No Response after a restart too, once it is older than 24 hours', async () => {
      jest.useFakeTimers()
      try {
        answerWith([{ sensorType: 'temp', value: 21, unit: 'c' }, { sensorType: 'humidity', value: 40, unit: 'pct' }])
        const first = start()
        await first.platform.settled()
        answerWith([{ sensorType: 'humidity', value: 40, unit: 'pct' }])
        await jest.advanceTimersByTimeAsync(EXPIRED_AFTER_MS + 300_000)
        await first.platform.settled()
        first.api.emit('shutdown')
        const cached = registered[0]!
        cached.context = JSON.parse(JSON.stringify(cached.context)) as Record<string, unknown>

        transport.mockImplementation(async () => ({ status: 500, body: '', headers: {} }))
        const second = start(cached)
        await second.platform.settled()

        await expect(cached.getService(Service.TemperatureSensor)?.getCharacteristic(Characteristic.CurrentTemperature).handleGetRequest())
          .rejects.toBe(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
        await expect(cached.getService(Service.HumiditySensor)?.getCharacteristic(Characteristic.CurrentRelativeHumidity).handleGetRequest())
          .resolves.toBe(40)
        second.api.emit('shutdown')
      } finally {
        jest.useRealTimers()
      }
    })

    it('is not taken from a service that an earlier version had marked inactive', async () => {
      transport.mockImplementation(async () => ({ status: 500, body: '', headers: {} }))
      const cached = new TestAccessory('Zone Three', uuid.generate(`${UUID_PREFIX}${POLLUTION}`))
      cached.context = {
        serialNumber: POLLUTION,
        deviceType: 'VIEW_POLLUTION',
        sensors: ['temp', 'humidity'],
        reportsBattery: false,
        recordedAt: Date.now(),
      }
      cached.addService(Service.AirQualitySensor).updateCharacteristic(Characteristic.StatusActive, true)
      const temperature = cached.addService(Service.TemperatureSensor)
      temperature.updateCharacteristic(Characteristic.CurrentTemperature, 21).updateCharacteristic(Characteristic.StatusActive, false)
      const humidity = cached.addService(Service.HumiditySensor)
      humidity.updateCharacteristic(Characteristic.CurrentRelativeHumidity, 40).updateCharacteristic(Characteristic.StatusActive, true)
      const { api, platform } = start(cached)
      await platform.settled()

      await expect(temperature.getCharacteristic(Characteristic.CurrentTemperature).handleGetRequest())
        .rejects.toBe(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
      await expect(humidity.getCharacteristic(Characteristic.CurrentRelativeHumidity).handleGetRequest()).resolves.toBe(40)
      api.emit('shutdown')
    })

    it('is not read from the zeros that an accessory of an earlier version holds', async () => {
      transport.mockImplementation(async () => ({ status: 500, body: '', headers: {} }))
      const cached = new TestAccessory('Zone Three', uuid.generate(`${UUID_PREFIX}${POLLUTION}`))
      cached.context = {
        serialNumber: POLLUTION,
        deviceType: 'VIEW_POLLUTION',
        sensors: ['temp', 'humidity', 'co2', 'pm25'],
        reportsBattery: false,
        recordedAt: Date.now(),
      }
      cached.addService(Service.AirQualitySensor).getCharacteristic(Characteristic.PM2_5Density)
      cached.addService(Service.TemperatureSensor)
      cached.addService(Service.CarbonDioxideSensor).getCharacteristic(Characteristic.CarbonDioxideLevel)
      cached.addService(Service.HumiditySensor).updateCharacteristic(Characteristic.CurrentRelativeHumidity, 40)
      const { api, platform } = start(cached)
      await platform.settled()

      const active = (service: Service | undefined) => service?.getCharacteristic(Characteristic.StatusActive).value
      expect(active(cached.getService(Service.HumiditySensor))).toBe(true)
      expect(active(cached.getService(Service.TemperatureSensor))).toBe(false)
      expect(active(cached.getService(Service.CarbonDioxideSensor))).toBe(false)
      expect(cached.getService(Service.AirQualitySensor)?.getCharacteristic(Characteristic.AirQuality).value)
        .toBe(Characteristic.AirQuality.UNKNOWN)
      api.emit('shutdown')
    })
  })

  describe('a cached accessory whose stored details cannot be read', () => {
    function cachedAccessory(context: Record<string, unknown>): TestAccessory {
      const cached = new TestAccessory('Zone One', uuid.generate(`${UUID_PREFIX}${PLUS}`))
      cached.context = context
      cached.addService(Service.AirQualitySensor).updateCharacteristic(Characteristic.AirQuality, Characteristic.AirQuality.EXCELLENT)
      cached.addService(Service.CarbonDioxideSensor)
      cached.addService(Service.TemperatureSensor).updateCharacteristic(Characteristic.CurrentTemperature, 21)
      return cached
    }

    it.each([
      ['no serial number', {}],
      ['no sensor list', { serialNumber: PLUS, deviceType: 'VIEW_PLUS', recordedAt: Date.now() }],
    ])('keeps its services and answers No Response with %s, until Airthings lists it', async (_label, context) => {
      jest.useFakeTimers()
      try {
        const current = transport.getMockImplementation()
        transport.mockImplementation(async () => ({ status: 500, body: '', headers: {} }))
        const api = bridge()
        const cached = cachedAccessory(context)
        const platform = new AirthingsPlatform(log(), {
          platform: 'MyAirthings',
          name: 'MyAirthings',
          clientId: fakeClientId(),
          clientSecret: fakeClientSecret(),
        }, api)
        platform.configureAccessory(cached as unknown as PlatformAccessory)
        api.emit('didFinishLaunching')
        await platform.settled()

        const carbon = cached.getService(Service.CarbonDioxideSensor)
        const temperature = cached.getService(Service.TemperatureSensor)?.getCharacteristic(Characteristic.CurrentTemperature)
        const quality = cached.getService(Service.AirQualitySensor)?.getCharacteristic(Characteristic.AirQuality)
        expect(carbon).toBeDefined()
        await expect(quality?.handleGetRequest()).rejects.toBe(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
        await expect(temperature?.handleGetRequest()).rejects.toBe(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
        expect(lines).toContain('warn "Zone One" shows No Response until Airthings answers: what was stored for it cannot be read')

        transport.mockImplementation(async (request) => current?.(request) ?? { status: 500, body: '', headers: {} })
        await jest.advanceTimersByTimeAsync(300_000)
        await platform.settled()
        await expect(quality?.handleGetRequest()).resolves.toBe(Characteristic.AirQuality.POOR)
        // The same 21 °C as before, so nothing is pushed that would clear the failed read.
        await expect(temperature?.handleGetRequest()).resolves.toBe(21)
        expect(cached.getService(Service.CarbonDioxideSensor)).toBe(carbon)
        expect(removed).toHaveLength(0)
        api.emit('shutdown')
      } finally {
        jest.useRealTimers()
      }
    })
  })

  it('shows a restored monitor with no sample time as inactive', async () => {
    const api = bridge()
    const cached = new TestAccessory('Zone One', uuid.generate('restored-no-time'))
    cached.context = {
      serialNumber: PLUS,
      apiName: 'Zone One',
      deviceType: 'VIEW_PLUS',
      sensors: ['radonShortTermAvg'],
      reportsBattery: false,
    }
    const air = cached.addService(Service.AirQualitySensor)
    air.setCharacteristic(Characteristic.StatusActive, true)
    const platform = new AirthingsPlatform(log(), {
      platform: 'MyAirthings',
      name: 'MyAirthings',
      clientId: fakeClientId(),
      clientSecret: fakeClientSecret(),
    }, api)
    platform.configureAccessory(cached as unknown as PlatformAccessory)
    api.emit('didFinishLaunching')
    expect(air.getCharacteristic(Characteristic.StatusActive).value).toBe(false)
    expect(lines.some((line) => line.includes('Zone One inactive: timestamp missing'))).toBe(true)
    await platform.settled()
  })

  it('does not start when credentials are missing', () => {
    const api = bridge()
    const cached = new TestAccessory('Zone One', uuid.generate('cached'))
    const platform = new AirthingsPlatform(log(), { platform: 'MyAirthings', name: 'MyAirthings' }, api)
    platform.configureAccessory(cached as unknown as PlatformAccessory)
    api.emit('didFinishLaunching')

    expect(registered).toHaveLength(0)
    expect(lines.some((line) => line.includes('not started'))).toBe(true)
    expect(lines.some((line) => line.includes('inactive'))).toBe(true)
  })

  it('refuses a second platform and a config that is not usable', () => {
    const api = bridge()
    const creds = {
      platform: 'MyAirthings',
      name: 'MyAirthings',
      clientId: fakeClientId(),
      clientSecret: fakeClientSecret(),
      diagnosticsInterval: 30,
    }
    const first = new AirthingsPlatform(log(), creds, api)
    new AirthingsPlatform(log(), creds, api)
    expect(first).toBeInstanceOf(AirthingsPlatform)
    api.emit('didFinishLaunching')
    expect(lines.some((line) => line.includes('platform name "MyAirthings" is disabled'))).toBe(true)
    expect(lines.some((line) => line.includes('Diagnostics start: healthy | devices 0/0 | rest connecting'))).toBe(true)

    const bad = bridge()
    lines.splice(0)
    new AirthingsPlatform(log(), { platform: 'MyAirthings', name: 1, clientId: 'id', clientSecret: 'secret' } as unknown as PlatformConfig, bad)
    bad.emit('didFinishLaunching')
    expect(lines.some((line) => line.includes('name must be a string'))).toBe(true)
    expect(lines.some((line) => line.includes('platform disabled'))).toBe(true)
    expect(lines.some((line) => /Initializing|Platform ready|homebridge-myairthings v/.test(line))).toBe(false)
  })

  it('does not log or create a signal store when the setting is off', async () => {
    const storagePath = mkdtempSync(join(tmpdir(), 'airthings-signals-'))
    try {
      const api = bridge(storagePath)
      const platform = new AirthingsPlatform(log(), {
        platform: 'MyAirthings',
        name: 'MyAirthings',
        clientId: fakeClientId(),
        clientSecret: fakeClientSecret(),
      }, api)
      api.emit('didFinishLaunching')
      await platform.settled()
      expect(lines.some((line) => line.includes('homebridge-pagerduty'))).toBe(false)
      expect(existsSync(join(storagePath, 'homebridge-pagerduty'))).toBe(false)
      api.emit('shutdown')
    } finally {
      rmSync(storagePath, { recursive: true, force: true })
    }
  })

  it('does not log signals when the config cannot be used', () => {
    const storagePath = mkdtempSync(join(tmpdir(), 'airthings-signals-'))
    try {
      const api = bridge(storagePath)
      new AirthingsPlatform(log(), {
        platform: 'MyAirthings',
        name: 1,
        clientId: 'id',
        clientSecret: 'secret',
        pagerdutySignals: true,
      } as unknown as PlatformConfig, api)
      api.emit('didFinishLaunching')
      expect(lines.some((line) => line.includes('homebridge-pagerduty'))).toBe(false)
      expect(existsSync(join(storagePath, 'homebridge-pagerduty'))).toBe(false)
    } finally {
      rmSync(storagePath, { recursive: true, force: true })
    }
  })

  it('logs pagerduty before a rate limit and does not touch the store', async () => {
    const storagePath = mkdtempSync(join(tmpdir(), 'airthings-signals-'))
    transport.mockImplementation(async () => ({ status: 429, body: '', headers: {} }))
    try {
      const api = bridge(storagePath)
      const platform = new AirthingsPlatform(log(), {
        platform: 'MyAirthings',
        name: 'MyAirthings',
        clientId: fakeClientId(),
        clientSecret: fakeClientSecret(),
        pagerdutySignals: true,
      }, api)
      expect(lines).toEqual(['info Initializing MyAirthings platform', `info ${PAGERDUTY_STARTUP_LOG}`])
      api.emit('didFinishLaunching')
      await platform.settled()
      expect(existsSync(join(storagePath, 'homebridge-pagerduty'))).toBe(false)
      api.emit('shutdown')
    } finally {
      rmSync(storagePath, { recursive: true, force: true })
    }
  })

  describeWithSqlite('signal store', () => {
    function readRows(storagePath: string): SignalRow[] {
      const file = join(storagePath, 'homebridge-pagerduty', 'signals-2026-10-24', 'signals.sqlite')
      const db = new sqlite!.DatabaseSync(file)
      try {
        return db.prepare('SELECT plugin, signal, active, severity, summary FROM signals ORDER BY signal').all() as unknown as SignalRow[]
      } finally {
        db.close()
      }
    }

    it('writes every signal once the account answers, and shutdown leaves the rows', async () => {
      const storagePath = mkdtempSync(join(tmpdir(), 'airthings-signals-'))
      try {
        const api = bridge(storagePath)
        const platform = new AirthingsPlatform(log(), {
          platform: 'MyAirthings',
          name: 'MyAirthings',
          clientId: fakeClientId(),
          clientSecret: fakeClientSecret(),
          pagerdutySignals: true,
        }, api)
        api.emit('didFinishLaunching')
        api.emit('didFinishLaunching')
        await platform.settled()

        expect(lines.filter((line) => line.includes(PAGERDUTY_STARTUP_LOG))).toHaveLength(1)
        expect(readRows(storagePath)).toEqual([
          { plugin: PLUGIN_NAME, signal: 'auth-failed', active: 0, severity: 'error', summary: AUTH_FAILED_SUMMARY },
          { plugin: PLUGIN_NAME, signal: 'cloud-offline', active: 0, severity: 'error', summary: CLOUD_OFFLINE_SUMMARY },
          {
            plugin: PLUGIN_NAME,
            signal: staleSignalName(PLUS),
            active: 0,
            severity: 'warning',
            summary: staleSummary('Zone One', PLUS),
          },
          {
            plugin: PLUGIN_NAME,
            signal: staleSignalName(RADON),
            active: 0,
            severity: 'warning',
            summary: staleSummary('Zone Two', RADON),
          },
        ])
        api.emit('shutdown')
        expect(readRows(storagePath).map((row) => row.signal)).toEqual([
          'auth-failed',
          'cloud-offline',
          staleSignalName(PLUS),
          staleSignalName(RADON),
        ])
      } finally {
        rmSync(storagePath, { recursive: true, force: true })
      }
    })

    it('resolves a stale row that a previous run left for a monitor no longer listed', async () => {
      const storagePath = mkdtempSync(join(tmpdir(), 'airthings-signals-'))
      const removed = '2960000099'
      try {
        const previousRun = new PagerDutySignals({ plugin: PLUGIN_NAME, storagePath, log: { warn: jest.fn() } })
        previousRun.write(staleSignalName(removed), {
          active: true,
          severity: 'warning',
          summary: staleSummary('Zone Three', removed),
        })
        previousRun.close()

        const api = bridge(storagePath)
        const platform = new AirthingsPlatform(log(), {
          platform: 'MyAirthings',
          name: 'MyAirthings',
          clientId: fakeClientId(),
          clientSecret: fakeClientSecret(),
          pagerdutySignals: true,
        }, api)
        api.emit('didFinishLaunching')
        await platform.settled()

        const active = (serial: string) => readRows(storagePath).find((row) => row.signal === staleSignalName(serial))?.active
        expect(active(removed)).toBe(0)
        expect(active(PLUS)).toBe(0)
        api.emit('shutdown')
      } finally {
        rmSync(storagePath, { recursive: true, force: true })
      }
    })

    it.each([
      ['its accessory is removed', 1, [1, 1, 0]],
      ['it reports again, when the list is empty', 0, [1, 1, 1]],
    ])('keeps the page of a stale monitor that a list leaves out until %s', async (_label, left, expected) => {
      jest.useFakeTimers()
      const storagePath = mkdtempSync(join(tmpdir(), 'airthings-signals-'))
      try {
        const old = new Date(Date.now() - STALE_AFTER_MS - 1).toISOString()
        const current = transport.getMockImplementation()
        transport.mockImplementation(async (request) => {
          const answer = await current?.(request) ?? { status: 500, body: '', headers: {} }
          if (!request.url.includes('/sensors')) {
            return answer
          }
          const page = JSON.parse(answer.body) as { results: Array<{ serialNumber: string, recorded: string }> }
          for (const result of page.results.filter((item) => item.serialNumber === RADON)) {
            result.recorded = old
          }
          return { ...answer, body: JSON.stringify(page) }
        })
        const api = bridge(storagePath)
        const platform = new AirthingsPlatform(log(), {
          platform: 'MyAirthings',
          name: 'MyAirthings',
          clientId: fakeClientId(),
          clientSecret: fakeClientSecret(),
          pagerdutySignals: true,
        }, api)
        api.emit('didFinishLaunching')
        await platform.settled()
        const page = () => readRows(storagePath).find((row) => row.signal === staleSignalName(RADON))?.active
        expect(page()).toBe(1)

        devices.splice(left)
        const pages: unknown[] = []
        for (let list = 0; list < 3; list += 1) {
          await jest.advanceTimersByTimeAsync(300_000 * 6)
          await platform.settled()
          pages.push(page())
        }
        expect(pages).toEqual(expected)
        api.emit('shutdown')
      } finally {
        jest.useRealTimers()
        rmSync(storagePath, { recursive: true, force: true })
      }
    })

    it('does not page a monitor when one poll has no sample for it', async () => {
      jest.useFakeTimers()
      const storagePath = mkdtempSync(join(tmpdir(), 'airthings-signals-'))
      try {
        const current = transport.getMockImplementation()
        let sensorReads = 0
        transport.mockImplementation(async (request) => {
          if (request.url.includes('/sensors')) {
            sensorReads += 1
            if (sensorReads > 1) {
              return { status: 200, headers: {}, body: JSON.stringify({ hasNext: false, results: [] }) }
            }
          }
          return current?.(request) ?? { status: 500, body: '', headers: {} }
        })
        const api = bridge(storagePath)
        const platform = new AirthingsPlatform(log(), {
          platform: 'MyAirthings',
          name: 'MyAirthings',
          clientId: fakeClientId(),
          clientSecret: fakeClientSecret(),
          pagerdutySignals: true,
        }, api)
        api.emit('didFinishLaunching')
        await platform.settled()
        await jest.advanceTimersByTimeAsync(300_000)
        await platform.settled()
        expect(sensorReads).toBe(2)
        const stale = (serial: string) => readRows(storagePath).find((row) => row.signal === staleSignalName(serial))?.active
        expect(stale(PLUS)).toBe(0)
        expect(stale(RADON)).toBe(0)

        await jest.advanceTimersByTimeAsync(STALE_AFTER_MS)
        await platform.settled()
        expect(stale(PLUS)).toBe(1)
        expect(stale(RADON)).toBe(1)
        api.emit('shutdown')
      } finally {
        jest.useRealTimers()
        rmSync(storagePath, { recursive: true, force: true })
      }
    })

    it('pages a rejected client and leaves the cloud and the monitors alone', async () => {
      const storagePath = mkdtempSync(join(tmpdir(), 'airthings-signals-'))
      transport.mockImplementation(async () => ({ status: 401, body: '', headers: {} }))
      try {
        const api = bridge(storagePath)
        const platform = new AirthingsPlatform(log(), {
          platform: 'MyAirthings',
          name: 'MyAirthings',
          clientId: fakeClientId(),
          clientSecret: fakeClientSecret(),
          pagerdutySignals: true,
        }, api)
        api.emit('didFinishLaunching')
        await platform.settled()

        const enabled = lines.findIndex((line) => line.includes(PAGERDUTY_STARTUP_LOG))
        const rejected = lines.findIndex((line) => line.includes('rejected the client credentials'))
        expect(enabled).toBeGreaterThanOrEqual(0)
        expect(rejected).toBeGreaterThan(enabled)
        expect(readRows(storagePath)).toEqual([
          { plugin: PLUGIN_NAME, signal: 'auth-failed', active: 1, severity: 'error', summary: AUTH_FAILED_SUMMARY },
          { plugin: PLUGIN_NAME, signal: 'cloud-offline', active: 0, severity: 'error', summary: CLOUD_OFFLINE_SUMMARY },
        ])
        api.emit('shutdown')
      } finally {
        rmSync(storagePath, { recursive: true, force: true })
      }
    })
  })
})
