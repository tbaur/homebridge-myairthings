/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * One monitor, with real HAP services and no network.
 */

import { Accessory, Characteristic, Formats, HAPStatus, HapStatusError, Perms, Service, uuid } from '@homebridge/hap-nodejs'
import type { API, HAP, Logging, PlatformAccessory } from 'homebridge'

import { ensureCustom, MOLD, PM1, PRESSURE, RADON_LONG, RADON_SHORT, SOUND, VOC_PPB, VOC_PPB_SPEC } from '../../../src/devices/eve'
import type { AccessoryHost } from '../../../src/devices/host'
import { MonitorAccessory } from '../../../src/devices/monitor'
import { EXPIRED_AFTER_MS, STALE_AFTER_MS } from '../../../src/settings'
import type { NormalizedReading, ReadingTimes } from '../../../src/types'

const SERIAL = '2960000001'

function reading(overrides: Partial<NormalizedReading> = {}): NormalizedReading {
  return {
    active: true,
    recordedAt: Date.now() - STALE_AFTER_MS + 1_000,
    radonShortBq: 40,
    radonLongBq: 30,
    temperatureC: 21,
    humidityPercent: 40,
    pressureHpa: 1013,
    co2Ppm: 500,
    vocPpb: 10,
    vocMicrograms: 20,
    pm25Micrograms: 3,
    pm1Micrograms: 1,
    mold: 2,
    soundDb: 30,
    lux: 10,
    batteryPercent: 9,
    ...overrides,
  }
}

function host(expired: string[], lines: string[] = []): AccessoryHost {
  const hap = { Service, Characteristic, Formats, Perms, uuid } as unknown as HAP
  return {
    api: { hap } as unknown as API,
    hap,
    log: {
      info: (message: string) => { lines.push(`info ${message}`) },
      warn: () => undefined,
      error: () => undefined,
      debug: () => undefined,
    } as unknown as Logging,
    pluginVersion: '0.0.0',
    co2DetectedPpm: 1000,
    noteSampleExpired: (serialNumber: string) => {
      expired.push(serialNumber)
    },
  }
}

function accessory(): PlatformAccessory {
  return new Accessory('Zone One', uuid.generate(`homebridge-myairthings:${SERIAL}`)) as unknown as PlatformAccessory
}

describe('MonitorAccessory', () => {
  const expired: string[] = []

  it('answers every read with No Response while the plugin is disabled', async () => {
    const hap = { Service, Characteristic, Formats, Perms, uuid, HapStatusError, HAPStatus } as unknown as HAP
    const target = accessory()
    target.addService(Service.AirQualitySensor)
    new MonitorAccessory({
      host: { ...host([]), hap, api: { hap } as unknown as API },
      accessory: target,
      displayName: 'Zone One',
      model: 'View Plus',
      serialNumber: SERIAL,
      unavailable: true,
    })
    const quality = target.getService(Service.AirQualitySensor)?.getCharacteristic(Characteristic.AirQuality)
    await expect(quality?.handleGetRequest()).rejects.toBe(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
  })

  beforeEach(() => {
    expired.splice(0)
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('removes a characteristic the monitor stops reporting', () => {
    const device = accessory()
    const monitor = new MonitorAccessory({
      host: host(expired),
      accessory: device,
      displayName: 'Zone One',
      model: 'View Plus',
      serialNumber: SERIAL,
      unavailable: false,
    })
    const sensors = ['radonShortTermAvg', 'radonLongTermAvg', 'temp', 'humidity', 'pressure', 'co2', 'voc', 'pm25', 'pm1', 'mold', 'sla', 'lux']
    monitor.sync({ sensors, battery: true, reading: reading() })
    const air = device.getService(Service.AirQualitySensor)
    const temperature = device.getService(Service.TemperatureSensor)
    expect(air?.testCharacteristic('PM2.5 Density')).toBe(true)
    expect(air?.testCharacteristic(VOC_PPB)).toBe(true)
    expect(air?.testCharacteristic(RADON_SHORT)).toBe(true)
    expect(air?.testCharacteristic(RADON_LONG)).toBe(true)
    expect(air?.testCharacteristic(PM1)).toBe(true)
    expect(air?.testCharacteristic(MOLD)).toBe(true)
    expect(air?.testCharacteristic(SOUND)).toBe(true)
    expect(temperature?.testCharacteristic(PRESSURE)).toBe(true)
    expect(monitor.isLive()).toBe(true)

    monitor.sync({ sensors: ['temp'], battery: false, reading: reading({ radonShortBq: undefined, pm25Micrograms: undefined }) })

    expect(air?.testCharacteristic('PM2.5 Density')).toBe(false)
    expect(air?.testCharacteristic('VOC Density')).toBe(false)
    expect(air?.testCharacteristic(VOC_PPB)).toBe(false)
    expect(air?.testCharacteristic(RADON_SHORT)).toBe(false)
    expect(air?.testCharacteristic(RADON_LONG)).toBe(false)
    expect(air?.testCharacteristic(PM1)).toBe(false)
    expect(air?.testCharacteristic(MOLD)).toBe(false)
    expect(air?.testCharacteristic(SOUND)).toBe(false)
    expect(temperature?.testCharacteristic(PRESSURE)).toBe(false)
    expect(air?.testCharacteristic(PRESSURE)).toBe(false)
  })

  it('does not publish radon until a sample includes it', () => {
    const device = accessory()
    const lines: string[] = []
    const monitor = new MonitorAccessory({
      host: host(expired, lines),
      accessory: device,
      displayName: 'Zone One',
      model: 'View Plus',
      serialNumber: SERIAL,
      unavailable: false,
    })
    monitor.sync({
      sensors: ['radonShortTermAvg'],
      battery: false,
      reading: reading({ radonShortBq: undefined, active: true }),
    })
    const air = device.getService(Service.AirQualitySensor)
    expect(air?.testCharacteristic(RADON_SHORT)).toBe(false)

    monitor.sync({
      sensors: ['radonShortTermAvg'],
      battery: false,
      reading: reading({ radonShortBq: 40 }),
    })
    expect(air?.getCharacteristic(RADON_SHORT)?.value).toBe(40)

    monitor.sync({
      sensors: ['radonShortTermAvg'],
      battery: false,
      sampled: true,
      reading: reading({ radonShortBq: undefined, active: false, recordedAt: undefined }),
    })
    expect(air?.getCharacteristic(RADON_SHORT)?.value).toBe(40)
    expect(lines).toEqual(['info Zone One inactive: timestamp missing'])
  })

  it('marks a service inactive while it shows a number the latest sample did not have', () => {
    const device = accessory()
    const monitor = new MonitorAccessory({
      host: host(expired),
      accessory: device,
      displayName: 'Zone One',
      model: 'View Plus',
      serialNumber: SERIAL,
      unavailable: false,
    })
    const sensors = ['radonShortTermAvg', 'temp', 'pressure', 'voc', 'pm25']
    const active = (service: Service | undefined) => service?.getCharacteristic(Characteristic.StatusActive).value
    monitor.sync({ sensors, battery: false, reading: reading({ pm25Micrograms: 0 }) })
    const air = device.getService(Service.AirQualitySensor)
    const temperature = device.getService(Service.TemperatureSensor)
    expect(active(air)).toBe(true)
    expect(active(temperature)).toBe(true)

    // The particle sensor stops. Its last 0 µg/m³ must not pass for clean air.
    monitor.sync({ sensors, battery: false, reading: reading({ pm25Micrograms: undefined }) })
    expect(air?.getCharacteristic(Characteristic.PM2_5Density).value).toBe(0)
    expect(air?.getCharacteristic(Characteristic.AirQuality).value).toBe(Characteristic.AirQuality.UNKNOWN)
    expect(active(air)).toBe(false)
    expect(active(temperature)).toBe(true)
    expect(monitor.isLive()).toBe(true)

    monitor.sync({ sensors, battery: false, reading: reading({ pressureHpa: undefined }) })
    expect(active(air)).toBe(true)
    expect(active(temperature)).toBe(false)

    monitor.sync({ sensors, battery: false, reading: reading() })
    expect(active(air)).toBe(true)
    expect(active(temperature)).toBe(true)
  })

  it('takes a zero that no sample gave off the tile', () => {
    const device = accessory()
    const air = device.addService(Service.AirQualitySensor)
    // An earlier version added these with HAP's starting value of 0.
    air.getCharacteristic(Characteristic.PM2_5Density)
    air.getCharacteristic(Characteristic.VOCDensity).updateValue(20)
    const monitor = new MonitorAccessory({
      host: host(expired),
      accessory: device,
      displayName: 'Zone One',
      model: 'View Plus',
      serialNumber: SERIAL,
      unavailable: false,
    })
    const sensors = ['radonShortTermAvg', 'voc', 'pm25']
    const partial = reading({ pm25Micrograms: undefined, vocMicrograms: undefined, vocPpb: undefined })

    // Restored from the cache: no sample has said yet whether the 0 is real.
    monitor.sync({ sensors, battery: false, reading: partial })
    expect(air.testCharacteristic(Characteristic.PM2_5Density)).toBe(true)

    monitor.sync({ sensors, battery: false, reading: partial, sampled: true })
    expect(air.testCharacteristic(Characteristic.PM2_5Density)).toBe(false)
    expect(air.getCharacteristic(Characteristic.VOCDensity).value).toBe(20)
    expect(air.getCharacteristic(Characteristic.StatusActive).value).toBe(false)
  })

  it('stays active beside an Eve number that never had a value, and takes it off', () => {
    const device = accessory()
    const air = device.addService(Service.AirQualitySensor)
    // An earlier version added it as soon as the device list named the sensor.
    ensureCustom(air, host(expired).hap, VOC_PPB_SPEC)
    expect(air.getCharacteristic(VOC_PPB)?.value).toBeNull()
    const monitor = new MonitorAccessory({
      host: host(expired),
      accessory: device,
      displayName: 'Zone One',
      model: 'View Plus',
      serialNumber: SERIAL,
      unavailable: false,
    })
    const sensors = ['radonShortTermAvg', 'voc']
    const partial = reading({ vocMicrograms: undefined, vocPpb: undefined })

    monitor.sync({ sensors, battery: false, reading: partial })
    expect(air.getCharacteristic(Characteristic.StatusActive).value).toBe(true)

    monitor.sync({ sensors, battery: false, reading: partial, sampled: true })
    expect(air.getCharacteristic(Characteristic.StatusActive).value).toBe(true)
    expect(air.testCharacteristic(VOC_PPB)).toBe(false)
  })

  it('does not publish pressure until a sample includes it', () => {
    const device = accessory()
    const monitor = new MonitorAccessory({
      host: host(expired),
      accessory: device,
      displayName: 'Zone One',
      model: 'View Plus',
      serialNumber: SERIAL,
      unavailable: false,
    })
    monitor.sync({ sensors: ['pressure'], battery: false, reading: reading({ pressureHpa: undefined }) })
    const air = device.getService(Service.AirQualitySensor)
    expect(air?.testCharacteristic(PRESSURE)).toBe(false)
    monitor.sync({ sensors: ['pressure'], battery: false, reading: reading({ pressureHpa: 1000 }) })
    expect(air?.getCharacteristic(PRESSURE)?.value).toBe(1000)
  })

  it('moves pressure off air quality when a temperature service appears', () => {
    const device = accessory()
    const monitor = new MonitorAccessory({
      host: host(expired),
      accessory: device,
      displayName: 'Zone One',
      model: 'View Plus',
      serialNumber: SERIAL,
      unavailable: false,
    })
    monitor.sync({ sensors: ['pressure'], battery: false, reading: reading({ pressureHpa: 1000 }) })
    const air = device.getService(Service.AirQualitySensor)
    expect(air?.testCharacteristic(PRESSURE)).toBe(true)

    monitor.sync({ sensors: ['temp', 'pressure'], battery: false, reading: reading({ pressureHpa: 1010 }) })
    const temperature = device.getService(Service.TemperatureSensor)
    expect(air?.testCharacteristic(PRESSURE)).toBe(false)
    expect(temperature?.testCharacteristic(PRESSURE)).toBe(true)
    const pressure = temperature?.getCharacteristic(PRESSURE)
    expect(pressure?.value).toBe(1010)
  })

  it('goes inactive when the sample crosses three hours', () => {
    const device = accessory()
    const monitor = new MonitorAccessory({
      host: host(expired),
      accessory: device,
      displayName: 'Zone One',
      model: 'View Plus',
      serialNumber: SERIAL,
      unavailable: false,
    })
    monitor.sync({
      sensors: ['radonShortTermAvg', 'temp'],
      battery: false,
      reading: reading(),
    })
    const air = device.getService(Service.AirQualitySensor)
    expect(air?.getCharacteristic(Characteristic.StatusActive).value).toBe(true)

    jest.advanceTimersByTime(1_000)

    expect(air?.getCharacteristic(Characteristic.StatusActive).value).toBe(false)
    expect(expired).toEqual([SERIAL])
    expect(monitor.isLive()).toBe(false)
  })

  it('marks an already old sample inactive without waiting', () => {
    const device = accessory()
    const monitor = new MonitorAccessory({
      host: host(expired),
      accessory: device,
      displayName: 'Zone One',
      model: 'View Plus',
      serialNumber: SERIAL,
      unavailable: false,
    })
    monitor.sync({
      sensors: ['temp'],
      battery: true,
      reading: reading({ recordedAt: Date.now() - STALE_AFTER_MS - 1, batteryPercent: 9 }),
    })
    const air = device.getService(Service.AirQualitySensor)
    expect(air?.getCharacteristic(Characteristic.StatusActive).value).toBe(false)
    expect(expired).toEqual([])
    const battery = device.getService(Service.Battery)
    expect(battery?.getCharacteristic(Characteristic.StatusLowBattery).value)
      .toBe(Characteristic.StatusLowBattery.BATTERY_LEVEL_LOW)
  })

  describe('a reading older than 24 hours', () => {
    const sensors = ['radonShortTermAvg', 'temp', 'co2']
    let device: PlatformAccessory
    let lines: string[]

    function build(times?: ReadingTimes): MonitorAccessory {
      const hap = { Service, Characteristic, Formats, Perms, uuid, HapStatusError, HAPStatus } as unknown as HAP
      // A restart keeps the accessory and what HomeKit last held.
      device = times === undefined ? accessory() : device
      lines = []
      return new MonitorAccessory({
        host: { ...host(expired, lines), hap, api: { hap } as unknown as API },
        accessory: device,
        displayName: 'Zone One',
        model: 'View Plus',
        serialNumber: SERIAL,
        unavailable: false,
        times,
      })
    }

    /** What HomeKit gets for the tile's rating, the temperature, the CO2 state and the battery. */
    async function reads(): Promise<unknown[]> {
      const asked = [
        device.getService(Service.AirQualitySensor)?.getCharacteristic(Characteristic.AirQuality),
        device.getService(Service.TemperatureSensor)?.getCharacteristic(Characteristic.CurrentTemperature),
        device.getService(Service.CarbonDioxideSensor)?.getCharacteristic(Characteristic.CarbonDioxideDetected),
        device.getService(Service.Battery)?.getCharacteristic(Characteristic.BatteryLevel),
      ]
      return Promise.all(asked.map(async (one) => one?.handleGetRequest().catch((status: unknown) => status)))
    }

    const live = [Characteristic.AirQuality.GOOD, 21, Characteristic.CarbonDioxideDetected.CO2_LEVELS_NORMAL, 9]
    const none = Array.from({ length: 4 }, () => HAPStatus.SERVICE_COMMUNICATION_FAILURE)

    it('answers with No Response, and keeps the last numbers until then', async () => {
      const recordedAt = Date.now()
      build().sync({ sensors, battery: true, sampled: true, reading: reading({ recordedAt }) })
      const outdated = await reads()

      jest.setSystemTime(recordedAt + EXPIRED_AFTER_MS)
      expect(await reads()).toEqual(outdated)
      jest.setSystemTime(recordedAt + EXPIRED_AFTER_MS + 1)
      expect(await reads()).toEqual(none)
    })

    it('answers again as soon as a new sample arrives', async () => {
      const monitor = build()
      monitor.sync({ sensors, battery: true, reading: reading({ active: false, recordedAt: Date.now() - EXPIRED_AFTER_MS - 1 }) })
      expect(await reads()).toEqual(none)

      monitor.sync({ sensors, battery: true, sampled: true, reading: reading({ recordedAt: Date.now() }) })
      expect(await reads()).toEqual(live)
    })

    it('says so in the log once', () => {
      const monitor = build()
      const old = reading({ active: false, recordedAt: Date.now() - EXPIRED_AFTER_MS - 1 })
      monitor.sync({ sensors, battery: true, reading: old })
      monitor.markStale()
      monitor.sync({ sensors, battery: true, reading: old })
      expect(lines.filter((line) => line.includes('No Response'))).toEqual([
        'info Zone One shows No Response: no sample from the last 24 hours',
      ])
    })

    it.each<[string, number | undefined]>([
      ['no timestamp', undefined],
      ['a timestamp ahead of this clock', 7 * EXPIRED_AFTER_MS],
    ])('counts from when the sample arrived when it has %s', async (_label, ahead) => {
      const arrived = Date.now()
      build().sync({
        sensors,
        battery: true,
        sampled: true,
        reading: reading({ active: false, recordedAt: ahead === undefined ? undefined : arrived + ahead }),
      })
      expect(await reads()).not.toEqual(none)
      jest.setSystemTime(arrived + EXPIRED_AFTER_MS + 1)
      expect(await reads()).toEqual(none)
    })

    it('applies to one sensor that stopped while the others still report', async () => {
      const monitor = build()
      const started = Date.now()
      monitor.sync({ sensors, battery: true, sampled: true, reading: reading({ recordedAt: started }) })

      jest.setSystemTime(started + EXPIRED_AFTER_MS + 1)
      monitor.sync({ sensors, battery: true, sampled: true, reading: reading({ recordedAt: Date.now(), temperatureC: undefined }) })

      const [quality, temperature, carbonDioxide, battery] = await reads()
      expect(temperature).toBe(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
      expect([quality, carbonDioxide, battery]).toEqual([live[0], live[2], live[3]])
    })

    it('keeps the age of a stopped sensor through a restart', async () => {
      const first = build()
      const started = Date.now()
      first.sync({ sensors, battery: true, sampled: true, reading: reading({ recordedAt: started }) })
      jest.setSystemTime(started + EXPIRED_AFTER_MS + 1)
      const partial = reading({ recordedAt: Date.now(), temperatureC: undefined })
      first.sync({ sensors, battery: true, sampled: true, reading: partial })
      first.release()

      build(first.readingTimes()).sync({ sensors, battery: true, reading: partial })

      const [quality, temperature, carbonDioxide, battery] = await reads()
      expect(temperature).toBe(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
      expect([quality, carbonDioxide, battery]).toEqual([live[0], live[2], live[3]])
    })

    it('keeps the age of a sample with no timestamp through a restart', async () => {
      const first = build()
      const arrived = Date.now()
      const undated = reading({ active: false, recordedAt: undefined })
      first.sync({ sensors, battery: true, sampled: true, reading: undated })

      jest.setSystemTime(arrived + EXPIRED_AFTER_MS)
      build(first.readingTimes()).sync({ sensors, battery: true, reading: undated })
      expect(await reads()).not.toContain(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
      jest.setSystemTime(arrived + EXPIRED_AFTER_MS + 1)
      expect(await reads()).toEqual(none)
    })

    it('is not made up for a CO2 state that no sample gave', async () => {
      const monitor = build()
      device.addService(Service.CarbonDioxideSensor)
      monitor.sync({ sensors, battery: true, reading: reading({ co2Ppm: undefined }) })

      const [, temperature, carbonDioxide] = await reads()
      expect(carbonDioxide).toBe(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
      expect(temperature).toBe(21)

      // A sample without it settles that it never had a value.
      monitor.sync({ sensors, battery: true, sampled: true, reading: reading({ co2Ppm: undefined }) })
      expect(device.getService(Service.CarbonDioxideSensor)).toBeUndefined()
      monitor.sync({ sensors, battery: true, sampled: true, reading: reading() })
      expect(device.getService(Service.CarbonDioxideSensor)).toBeDefined()
    })

    it.each([21, 0])('keeps a temperature of %i whose age is not known', async (celsius) => {
      const monitor = build()
      device.addService(Service.TemperatureSensor).updateCharacteristic(Characteristic.CurrentTemperature, celsius)
      monitor.sync({ sensors, battery: true, sampled: true, reading: reading({ temperatureC: undefined }) })

      const [, temperature] = await reads()
      expect(temperature).toBe(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
    })

    it('does not touch the name, model or serial number', async () => {
      build().sync({ sensors, battery: true, reading: reading({ active: false, recordedAt: Date.now() - EXPIRED_AFTER_MS - 1 }) })
      const information = device.getService(Service.AccessoryInformation)
      await expect(information?.getCharacteristic(Characteristic.SerialNumber).handleGetRequest()).resolves.toBe(SERIAL)
      await expect(information?.getCharacteristic(Characteristic.Name).handleGetRequest()).resolves.toBe('Zone One')
    })
  })
})
