"use strict";
/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview One Airthings monitor.
 *
 * Reads return the last published value. A poll pushes changes. Nothing here
 * waits on the network.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.MonitorAccessory = void 0;
exports.readingFromAccessory = readingFromAccessory;
const quality_1 = require("../readings/quality");
const sample_1 = require("../readings/sample");
const settings_1 = require("../settings");
const base_accessory_1 = require("./base-accessory");
const eve_1 = require("./eve");
const layout_1 = require("./layout");
const redact_1 = require("../utils/redact");
const plan_1 = require("../readings/plan");
/** The lowest light level that HomeKit accepts, and the one it starts at. */
const DARKEST_LUX = 0.0001;
/**
 * Numbers that are never really 0, so a 0 on an accessory says that no sample
 * gave it one. A dark room, 0 °C and an empty battery are real, and removing
 * the service for one would cost the user its automations.
 */
const NEVER_ZERO = new Set(['co2Ppm', 'humidityPercent']);
/** HomeKit accessory for a single monitor. */
class MonitorAccessory extends base_accessory_1.BaseAccessory {
    plan = (0, plan_1.planFor)([]);
    reading = { active: false };
    sampled = false;
    /** Numbers that were published in this run. Any other 0 can be the value HomeKit starts at. */
    given = new Set();
    thresholds;
    services;
    serialNumber;
    staleTimer;
    inactiveLogged = false;
    expiredLogged = false;
    times;
    /** The number that a service is there for, for the services with one such number. */
    mainNumber = new Map();
    constructor(init) {
        super(init);
        this.serialNumber = init.serialNumber;
        this.times = init.times ?? { measuredAt: {} };
        this.answerReads();
    }
    /** Rebuild services to match the sensor list, then publish the reading. */
    sync(update) {
        this.plan = (0, plan_1.planFor)(update.sensors);
        this.reading = update.reading;
        this.sampled = update.sampled === true;
        if (this.sampled) {
            this.times.arrivedAt = Date.now();
        }
        this.thresholds = update.thresholds;
        this.services = (0, layout_1.arrangeServices)({
            hap: this.host.hap,
            accessory: this.accessory,
            plan: this.plan,
            battery: update.battery || update.reading.batteryPercent !== undefined,
            reading: update.reading,
        });
        if (!this.unavailable) {
            this.publishAll();
        }
        this.armStale();
        if (this.reading.active) {
            this.inactiveLogged = false;
        }
        else {
            this.noteInactive((0, sample_1.inactiveReason)(this.reading.recordedAt, Date.now()) ?? 'sample older than three hours');
        }
        this.noteExpired();
    }
    /** Stop the stale timer. The accessory is about to be removed or replaced. */
    release() {
        this.clearStaleTimer();
    }
    /** Keep the last numbers and mark every service inactive. */
    markStale(reason = 'three unreachable polls') {
        this.clearStaleTimer();
        this.reading = { ...this.reading, active: false };
        if (!this.unavailable) {
            this.publishAll();
        }
        this.noteInactive(reason);
        this.noteExpired();
    }
    /** The last reading, judged by its own age. A poll that had no sample for this monitor does not change it. */
    heldReading(now) {
        return { ...this.reading, active: (0, sample_1.isFresh)(this.reading.recordedAt, now) };
    }
    /** How old the numbers are, for the accessory cache. */
    readingTimes() {
        return this.times;
    }
    /** True when the latest sample is still inside the freshness window. */
    isLive() {
        return !this.unavailable && this.reading.active;
    }
    armStale() {
        this.clearStaleTimer();
        const recordedAt = this.reading.recordedAt;
        if (recordedAt === undefined || !this.reading.active || this.unavailable) {
            return;
        }
        const delay = recordedAt + settings_1.STALE_AFTER_MS - Date.now();
        if (delay <= 0) {
            this.markStale('sample older than three hours');
            return;
        }
        this.staleTimer = setTimeout(() => {
            this.staleTimer = undefined;
            this.reading = { ...this.reading, active: false };
            if (!this.unavailable) {
                this.publishAll();
            }
            this.host.noteSampleExpired?.(this.serialNumber);
            this.noteInactive('sample older than three hours');
        }, delay);
        this.staleTimer.unref();
    }
    noteInactive(reason) {
        if (this.inactiveLogged) {
            return;
        }
        this.inactiveLogged = true;
        this.host.log.info(`${(0, redact_1.forLog)(this.displayName)} inactive: ${reason}`);
    }
    noteExpired() {
        if (!this.isExpired(this.sampleTime())) {
            this.expiredLogged = false;
        }
        else if (!this.expiredLogged) {
            this.expiredLogged = true;
            this.host.log.info(`${(0, redact_1.forLog)(this.displayName)} shows No Response: no sample from the last 24 hours`);
        }
    }
    /** When the latest sample was measured, or when it arrived if it does not say. */
    sampleTime() {
        const { recordedAt } = this.reading;
        const { arrivedAt } = this.times;
        return recordedAt === undefined ? arrivedAt : Math.min(recordedAt, arrivedAt ?? recordedAt);
    }
    /** A number whose age is not known counts as expired: it can be one that no sample gave. */
    isExpired(measuredAt) {
        return measuredAt === undefined || Date.now() - measuredAt > settings_1.EXPIRED_AFTER_MS;
    }
    /**
     * Remember how old a service's number is. It keeps its age while later
     * samples come without it, such as after one sensor failed, and through a
     * restart.
     */
    noteMeasured(service, field, characteristic) {
        this.mainNumber.set(service, field);
        if (this.reading[field] !== undefined) {
            this.times.measuredAt[field] = this.sampleTime();
        }
        else if (this.sampled
            && NEVER_ZERO.has(field)
            && this.times.measuredAt[field] === undefined
            && readNumber(service, characteristic) === undefined) {
            // No sample ever gave it a number. An earlier version added the service
            // as soon as the device list named the sensor. It comes back with a value.
            this.accessory.removeService(service);
        }
    }
    clearStaleTimer() {
        if (this.staleTimer !== undefined) {
            clearTimeout(this.staleTimer);
            this.staleTimer = undefined;
        }
    }
    publishAll() {
        const services = this.services;
        if (services === undefined) {
            return;
        }
        const pressureCurrent = this.publishPressure(services);
        this.publishAir(services.air, services.pressure !== services.air || pressureCurrent);
        this.publishTemperature(services.temperature, services.pressure !== services.temperature || pressureCurrent);
        this.publishHumidity(services.humidity);
        this.publishCarbonDioxide(services.carbonDioxide);
        this.publishLight(services.light);
        this.publishBattery(services.battery);
        // Again, because a service or a number may have been added just now.
        this.answerReads();
    }
    /**
     * The tile and the numbers on it. The service is inactive while one of
     * those numbers is from an earlier sample, such as after a sensor failed.
     */
    publishAir(service, pressureCurrent) {
        const { Characteristic } = this.host.hap;
        this.publish(service, Characteristic.AirQuality, this.qualityValue((0, quality_1.airQuality)(this.plan, this.reading, this.thresholds)));
        const current = [pressureCurrent];
        if (this.plan.pm25) {
            current.push(this.publishNumber({ service, characteristic: Characteristic.PM2_5Density, value: this.reading.pm25Micrograms, min: 0, max: 1000 }));
        }
        if (this.plan.voc) {
            current.push(this.publishNumber({ service, characteristic: Characteristic.VOCDensity, value: this.reading.vocMicrograms, min: 0, max: 100_000 }));
            current.push(this.publishNumber({ service, characteristic: eve_1.VOC_PPB, value: this.reading.vocPpb, min: 0, max: 65535, round: true, spec: eve_1.VOC_PPB_SPEC }));
        }
        if (this.plan.radonShort) {
            current.push(this.publishNumber({ service, characteristic: eve_1.RADON_SHORT, value: this.reading.radonShortBq, min: 0, max: 20000, round: true, spec: eve_1.RADON_SHORT_SPEC }));
        }
        if (this.plan.radonLong) {
            current.push(this.publishNumber({ service, characteristic: eve_1.RADON_LONG, value: this.reading.radonLongBq, min: 0, max: 20000, round: true, spec: eve_1.RADON_LONG_SPEC }));
        }
        if (this.plan.pm1) {
            current.push(this.publishNumber({ service, characteristic: eve_1.PM1, value: this.reading.pm1Micrograms, min: 0, max: 1000, spec: eve_1.PM1_SPEC }));
        }
        if (this.plan.mold) {
            current.push(this.publishNumber({ service, characteristic: eve_1.MOLD, value: this.reading.mold, min: 0, max: 10, round: true, spec: eve_1.MOLD_SPEC }));
        }
        if (this.plan.sound) {
            current.push(this.publishNumber({ service, characteristic: eve_1.SOUND, value: this.reading.soundDb, min: 0, max: 120, spec: eve_1.SOUND_SPEC }));
        }
        this.publish(service, Characteristic.StatusActive, this.reading.active && !current.includes(false));
    }
    publishTemperature(service, pressureCurrent) {
        if (service === undefined) {
            return;
        }
        const { Characteristic } = this.host.hap;
        const celsius = this.reading.temperatureC;
        if (celsius !== undefined) {
            this.publish(service, Characteristic.CurrentTemperature, clamp(celsius, -270, 100));
        }
        this.noteMeasured(service, 'temperatureC', Characteristic.CurrentTemperature);
        this.publish(service, Characteristic.StatusActive, this.reading.active && celsius !== undefined && pressureCurrent);
    }
    publishHumidity(service) {
        if (service === undefined) {
            return;
        }
        const { Characteristic } = this.host.hap;
        const percent = this.reading.humidityPercent;
        if (percent !== undefined) {
            this.publish(service, Characteristic.CurrentRelativeHumidity, clamp(percent, 0, 100));
        }
        this.noteMeasured(service, 'humidityPercent', Characteristic.CurrentRelativeHumidity);
        this.publish(service, Characteristic.StatusActive, this.reading.active && percent !== undefined);
    }
    publishCarbonDioxide(service) {
        if (service === undefined) {
            return;
        }
        const { Characteristic } = this.host.hap;
        const ppm = this.reading.co2Ppm;
        if (ppm !== undefined) {
            const detected = ppm >= this.host.co2DetectedPpm
                ? Characteristic.CarbonDioxideDetected.CO2_LEVELS_ABNORMAL
                : Characteristic.CarbonDioxideDetected.CO2_LEVELS_NORMAL;
            this.publish(service, Characteristic.CarbonDioxideDetected, detected);
            this.publish(service, Characteristic.CarbonDioxideLevel, clamp(ppm, 0, 100_000));
        }
        this.noteMeasured(service, 'co2Ppm', Characteristic.CarbonDioxideLevel);
        this.publish(service, Characteristic.StatusActive, this.reading.active && ppm !== undefined);
    }
    publishLight(service) {
        if (service === undefined) {
            return;
        }
        const { Characteristic } = this.host.hap;
        const lux = this.reading.lux;
        if (lux !== undefined) {
            this.publish(service, Characteristic.CurrentAmbientLightLevel, clamp(lux, DARKEST_LUX, 100_000));
        }
        this.noteMeasured(service, 'lux', Characteristic.CurrentAmbientLightLevel);
        this.publish(service, Characteristic.StatusActive, this.reading.active && lux !== undefined);
    }
    publishBattery(service) {
        if (service === undefined) {
            return;
        }
        const { Characteristic } = this.host.hap;
        this.noteMeasured(service, 'batteryPercent', Characteristic.BatteryLevel);
        if (this.reading.batteryPercent === undefined) {
            return;
        }
        const level = Math.round(clamp(this.reading.batteryPercent, 0, 100));
        this.publish(service, Characteristic.BatteryLevel, level);
        this.publish(service, Characteristic.StatusLowBattery, level <= settings_1.LOW_BATTERY_PERCENT
            ? Characteristic.StatusLowBattery.BATTERY_LEVEL_LOW
            : Characteristic.StatusLowBattery.BATTERY_LEVEL_NORMAL);
        this.publish(service, Characteristic.ChargingState, Characteristic.ChargingState.NOT_CHARGING);
    }
    /** False when the pressure on show is from an earlier sample. */
    publishPressure(services) {
        const host = services.pressure;
        if (host === undefined) {
            return true;
        }
        if (this.reading.pressureHpa !== undefined) {
            (0, layout_1.placePressure)(this.host.hap, services.air, host, services.temperature);
        }
        return this.publishNumber({ service: host, characteristic: eve_1.PRESSURE, value: this.reading.pressureHpa, min: 500, max: 1200, round: true, spec: eve_1.PRESSURE_SPEC });
    }
    /**
     * Publish a number that its service can be without. It is added with its
     * first value. Returns false when a number from an earlier sample is still
     * on show, because this reading does not have it.
     */
    publishNumber(input) {
        const { service, characteristic, value, min, max, round = false, spec } = input;
        if (value === undefined) {
            const shown = service.testCharacteristic(characteristic) ? service.getCharacteristic(characteristic) : undefined;
            if (shown === undefined) {
                return true;
            }
            if ((shown.value !== 0 && shown.value !== null) || this.given.has(characteristic)) {
                return false;
            }
            // No sample gave this. An earlier version added the number before it had
            // a value: HomeKit's own then start at 0, and Eve's hold null.
            if (this.sampled) {
                service.removeCharacteristic(shown);
            }
            return true;
        }
        if (spec !== undefined) {
            (0, eve_1.ensureCustom)(service, this.host.hap, spec);
        }
        else {
            service.getCharacteristic(characteristic)?.setProps({ minValue: min, maxValue: max, minStep: 1 });
        }
        const next = round ? Math.round(clamp(value, min, max)) : clamp(value, min, max);
        this.publish(service, characteristic, next);
        this.given.add(characteristic);
        return true;
    }
    /** When what a service shows was measured. */
    shownSince(service) {
        const field = this.mainNumber.get(service);
        return field === undefined ? this.sampleTime() : this.times.measuredAt[field];
    }
    qualityValue(word) {
        const air = this.host.hap.Characteristic.AirQuality;
        switch (word) {
            case 'good':
                return air.GOOD;
            case 'fair':
                return air.FAIR;
            case 'poor':
                return air.POOR;
            default:
                return air.UNKNOWN;
        }
    }
    /**
     * No Response while unavailable or once the reading has expired, and
     * otherwise the last published value.
     *
     * Decided on each read, so an outage of any length needs no timer. The last
     * case also replaces the handler, and with the next read the failed status,
     * of an accessory that was unavailable earlier in this run.
     */
    answerReads() {
        const information = this.host.hap.Service.AccessoryInformation.UUID;
        for (const service of this.accessory.services) {
            const isReading = service.UUID !== information;
            for (const characteristic of service.characteristics) {
                characteristic.onGet(() => {
                    const isOld = isReading && this.isExpired(this.shownSince(service));
                    return this.unavailable || isOld ? this.noResponse() : characteristic.value;
                });
            }
        }
    }
}
exports.MonitorAccessory = MonitorAccessory;
function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}
/**
 * Numbers already on an accessory that an earlier version cached without its
 * last reading, so a restart does not invent one.
 */
function readingFromAccessory(accessory, hap) {
    const air = accessory.getService(hap.Service.AirQualitySensor);
    const isActive = (service) => service?.getCharacteristic(hap.Characteristic.StatusActive).value === true;
    // A service that was inactive while the monitor was not shows a number that
    // the last sample did not have.
    const inLastSample = (service) => isActive(air) && !isActive(service) ? undefined : service;
    const temperature = accessory.getService(hap.Service.TemperatureSensor);
    const humidity = inLastSample(accessory.getService(hap.Service.HumiditySensor));
    const carbon = inLastSample(accessory.getService(hap.Service.CarbonDioxideSensor));
    const light = inLastSample(accessory.getService(hap.Service.LightSensor));
    const battery = accessory.getService(hap.Service.Battery);
    return {
        radonShortBq: readNumber(air, eve_1.RADON_SHORT),
        radonLongBq: readNumber(air, eve_1.RADON_LONG),
        vocPpb: readNumber(air, eve_1.VOC_PPB),
        pm1Micrograms: readNumber(air, eve_1.PM1),
        mold: readNumber(air, eve_1.MOLD),
        soundDb: readNumber(air, eve_1.SOUND),
        pm25Micrograms: readNumber(air, hap.Characteristic.PM2_5Density),
        vocMicrograms: readNumber(air, hap.Characteristic.VOCDensity),
        pressureHpa: readNumber(temperature, eve_1.PRESSURE) ?? readNumber(air, eve_1.PRESSURE),
        temperatureC: readNumber(inLastSample(temperature), hap.Characteristic.CurrentTemperature),
        humidityPercent: readNumber(humidity, hap.Characteristic.CurrentRelativeHumidity),
        co2Ppm: readNumber(carbon, hap.Characteristic.CarbonDioxideLevel),
        lux: readNumber(light, hap.Characteristic.CurrentAmbientLightLevel),
        batteryPercent: readNumber(battery, hap.Characteristic.BatteryLevel),
    };
}
function readNumber(service, characteristic) {
    if (service === undefined || !service.testCharacteristic(characteristic)) {
        return undefined;
    }
    const value = service.getCharacteristic(characteristic)?.value;
    // HomeKit starts a number at 0, and light at 0.0001. Neither says that a sample gave it.
    return typeof value === 'number' && value !== 0 && value !== DARKEST_LUX ? value : undefined;
}
