/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview Names HomeKit will accept, and the model label for a device.
 */

import { MAX_NAME_LENGTH } from '../settings'

/**
 * Characters HomeKit does not accept in a name: everything except letters,
 * digits, spaces, and a little punctuation. This follows the rule HAP-NodeJS
 * checks, with one difference: combining marks are kept. Thai, Hindi, and
 * many other scripts write vowels as marks, and dropping them breaks the word.
 */
const NOT_ALLOWED = /[^\p{L}\p{M}\p{N}\p{Zs}\u2019'&!._:;()/,-]+/gu
const SPACES = /\p{Zs}+/gu
/** A name starts with a letter or digit, and ends with one or with its marks. */
const LOOSE_ENDS = /^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu

/**
 * A name HomeKit accepts, made from an Airthings name.
 *
 * Characters HomeKit rejects become spaces, and the ends are trimmed to a
 * letter or digit. When nothing is left, the fallback is used the same way.
 */
export function homeKitName(value: string, fallback: string): string {
  return clean(value) || clean(fallback) || 'Airthings'
}

function clean(value: string): string {
  const spaced = value.normalize('NFC').replace(NOT_ALLOWED, ' ').replace(SPACES, ' ')
  return truncate(spaced.replace(LOOSE_ENDS, '')).replace(LOOSE_ENDS, '')
}

/** Shorten to the HomeKit limit without cutting a character in half. */
export function truncate(value: string): string {
  let result = ''
  for (const character of value) {
    if (result.length + character.length > MAX_NAME_LENGTH) {
      break
    }
    result += character
  }
  return result
}

/**
 * The model shown in HomeKit: Airthings' `productName`, such as `Corentium Home 2`,
 * when it sent one. Otherwise the device `type`, where `VIEW_PLUS` becomes
 * `View Plus`. Some types are internal code names, so `productName` wins.
 */
export function modelLabel(type: string, productName?: string): string {
  const fromType = typeLabel(type)
  return productName === undefined ? fromType : homeKitName(productName, fromType)
}

function typeLabel(type: string): string {
  const words = type.trim().split(/[^A-Za-z0-9]+/).filter((word) => word.length > 0)
  if (words.length === 0) {
    return 'Airthings'
  }
  const label = words.map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`).join(' ')
  return homeKitName(label, 'Airthings')
}
