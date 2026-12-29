/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview Build the services for one monitor.
 *
 * Air Quality is the primary service, and the others are linked to it, so
 * Home shows one tile. Extra services follow the sensors on that device.
 *
 * A service or a number is added with its first value. HomeKit starts a new
 * one at 0, which would read as freezing, dark, or clean air.
 */

import type { HAP, PlatformAccessory, Service, WithUUID } from 'homebridge'

import type { NormalizedReading, SensorPlan } from '../types'
import { MOLD, PM1, PRESSURE, PRESSURE_SPEC, RADON_LONG, RADON_SHORT, SOUND, VOC_PPB, ensureCustom } from './eve'

/**
 * A HAP service class, such as `Service.AirQualitySensor`. HAP's lookup takes
 * any subclass of Service; constructing one needs the subclass constructor,
 * which takes only a name. Every concrete HAP service class is both.
 */
type ServiceClass = WithUUID<typeof Service> & (new (displayName?: string, subtype?: string) => Service)

export interface ArrangedServices {
  air: Service
  temperature?: Service
  humidity?: Service
  carbonDioxide?: Service
  light?: Service
  battery?: Service
  /** Where the Eve pressure characteristic lives. */
  pressure?: Service
}

export function arrangeServices(input: {
  hap: HAP
  accessory: PlatformAccessory
  plan: SensorPlan
  battery: boolean
  reading: NormalizedReading
}): ArrangedServices {
  const { hap, accessory, plan, reading } = input
  const air = requireService(accessory, hap.Service.AirQualitySensor, 'Air Quality')
  air.setPrimaryService(true)
  const temperature = optional(accessory, hap.Service.TemperatureSensor, 'Temperature', { wanted: plan.temperature, value: reading.temperatureC })
  const humidity = optional(accessory, hap.Service.HumiditySensor, 'Humidity', { wanted: plan.humidity, value: reading.humidityPercent })
  const carbonDioxide = optional(accessory, hap.Service.CarbonDioxideSensor, 'Carbon Dioxide', { wanted: plan.carbonDioxide, value: reading.co2Ppm })
  const light = optional(accessory, hap.Service.LightSensor, 'Light', { wanted: plan.light, value: reading.lux })
  const battery = optional(accessory, hap.Service.Battery, 'Battery', { wanted: input.battery, value: reading.batteryPercent })
  forgetUnplanned(air, plan)
  const pressure = pressureService({ hap, accessory, air, temperature, wanted: plan.pressure })
  for (const service of [temperature, humidity, carbonDioxide, light, battery]) {
    if (service !== undefined) {
      link(air, service)
    }
  }
  dropUnused(hap, accessory, [air, temperature, humidity, carbonDioxide, light, battery])
  return { air, temperature, humidity, carbonDioxide, light, battery, pressure }
}

/** Take the numbers of sensors that the monitor no longer lists off the tile. */
function forgetUnplanned(air: Service, plan: SensorPlan): void {
  if (!plan.pm25) {
    forget(air, 'PM2.5 Density')
  }
  if (!plan.voc) {
    forget(air, 'VOC Density')
    forget(air, VOC_PPB)
  }
  if (!plan.radonShort) {
    forget(air, RADON_SHORT)
  }
  if (!plan.radonLong) {
    forget(air, RADON_LONG)
  }
  if (!plan.pm1) {
    forget(air, PM1)
  }
  if (!plan.mold) {
    forget(air, MOLD)
  }
  if (!plan.sound) {
    forget(air, SOUND)
  }
}

function pressureService(input: {
  hap: HAP
  accessory: PlatformAccessory
  air: Service
  temperature: Service | undefined
  wanted: boolean
}): Service | undefined {
  const { hap, accessory, air, temperature, wanted } = input
  const existingTemperature = accessory.getService(hap.Service.TemperatureSensor)
  if (!wanted) {
    forget(air, PRESSURE)
    if (existingTemperature !== undefined) {
      forget(existingTemperature, PRESSURE)
    }
    return undefined
  }
  return temperature ?? air
}

/** Move pressure onto the service that should show it, once a real value exists. */
export function placePressure(hap: HAP, air: Service, host: Service, temperature: Service | undefined): void {
  if (host === air) {
    if (temperature !== undefined) {
      forget(temperature, PRESSURE)
    }
  } else {
    forget(air, PRESSURE)
  }
  ensureCustom(host, hap, PRESSURE_SPEC)
}

function optional(
  accessory: PlatformAccessory,
  type: ServiceClass,
  name: string,
  { wanted, value }: { wanted: boolean, value: number | undefined },
): Service | undefined {
  if (!wanted || (value === undefined && accessory.getService(type) === undefined)) {
    return undefined
  }
  return requireService(accessory, type, name)
}

function requireService(accessory: PlatformAccessory, type: ServiceClass, name: string): Service {
  const existing = accessory.getService(type)
  if (existing !== undefined) {
    return existing
  }
  return accessory.addService(new type(name))
}

function forget(service: Service, characteristic: string): void {
  if (!service.testCharacteristic(characteristic)) {
    return
  }
  const current = service.getCharacteristic(characteristic)
  if (current !== undefined) {
    service.removeCharacteristic(current)
  }
}

function link(primary: Service, child: Service): void {
  if (!primary.linkedServices.includes(child)) {
    primary.addLinkedService(child)
  }
}

function dropUnused(hap: HAP, accessory: PlatformAccessory, keep: readonly (Service | undefined)[]): void {
  const managed = new Set([
    hap.Service.AirQualitySensor.UUID,
    hap.Service.TemperatureSensor.UUID,
    hap.Service.HumiditySensor.UUID,
    hap.Service.CarbonDioxideSensor.UUID,
    hap.Service.LightSensor.UUID,
    hap.Service.Battery.UUID,
  ])
  const kept = new Set(keep.flatMap((service) => service === undefined ? [] : [service.UUID]))
  for (const service of [...accessory.services]) {
    if (managed.has(service.UUID) && !kept.has(service.UUID)) {
      accessory.removeService(service)
    }
  }
}
