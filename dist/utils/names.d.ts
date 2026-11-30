/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview Names HomeKit will accept, and a model label from the API's device type.
 */
/**
 * A name HomeKit accepts, made from an Airthings name.
 *
 * Characters HomeKit rejects become spaces, and the ends are trimmed to a
 * letter or digit. When nothing is left, the fallback is used the same way.
 */
export declare function homeKitName(value: string, fallback: string): string;
/** Shorten to the HomeKit limit without cutting a character in half. */
export declare function truncate(value: string): string;
/** `VIEW_PLUS` becomes `View Plus`, from the device `type` string. */
export declare function modelLabel(type: string): string;
