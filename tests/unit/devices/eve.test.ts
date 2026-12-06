/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview The custom characteristics take their format and permissions
 * from the HAP object Homebridge passes in.
 */

import * as hapNodejs from '@homebridge/hap-nodejs'
import type { HAP } from 'homebridge'

import { ensureCustom, MOLD, MOLD_SPEC, PM1, PM1_SPEC, RADON_SHORT, RADON_SHORT_SPEC } from '../../../src/devices/eve'

const { Formats, Perms, Service } = hapNodejs
const hap: HAP = hapNodejs

describe('ensureCustom', () => {
  it.each([
    [RADON_SHORT, RADON_SHORT_SPEC, Formats.UINT16],
    [PM1, PM1_SPEC, Formats.FLOAT],
    [MOLD, MOLD_SPEC, Formats.UINT8],
  ])('adds %s with its HAP format, readable and with notifications', (name, spec, format) => {
    const service = new Service.AirQualitySensor('Zone One')
    ensureCustom(service, hap, spec)

    const props = service.getCharacteristic(name)?.props
    expect(props?.format).toBe(format)
    expect(props?.perms).toEqual([Perms.PAIRED_READ, Perms.NOTIFY])
  })

  it('adds a characteristic once', () => {
    const service = new Service.AirQualitySensor('Zone One')
    ensureCustom(service, hap, PM1_SPEC)
    ensureCustom(service, hap, PM1_SPEC)

    expect(service.characteristics.filter((characteristic) => characteristic.displayName === PM1)).toHaveLength(1)
  })
})
