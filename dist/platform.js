"use strict";
/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview The platform. It owns which accessories exist, and nothing else.
 *
 * A monitor's identity is its serial number. Adopting a cached accessory keeps
 * the room and the automations. A bad config leaves those accessories
 * registered and answering No Response. A failed poll does not remove one.
 * A monitor is removed only after several complete device lists in a row that
 * omitted it, and never because a list was empty.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.AirthingsPlatform = void 0;
const client_1 = require("./api/client");
const airthings_signals_1 = require("./airthings-signals");
const collector_1 = require("./diagnostics/collector");
const format_1 = require("./diagnostics/format");
const monitor_1 = require("./devices/monitor");
const session_1 = require("./session");
const settings_1 = require("./settings");
const context_1 = require("./utils/context");
const plan_1 = require("./readings/plan");
const report_1 = require("./readings/report");
const sample_1 = require("./readings/sample");
const errors_1 = require("./utils/errors");
const names_1 = require("./utils/names");
const redact_1 = require("./utils/redact");
const startup_report_1 = require("./utils/startup-report");
const validators_1 = require("./utils/validators");
const running = new WeakSet();
/** Homebridge's dynamic platform for an Airthings account. */
class AirthingsPlatform {
    api;
    log;
    pluginVersion;
    restored = new Map();
    handlers = new Map();
    /** Complete device lists in a row that left each accessory out. */
    omissions = new Map();
    emptyListLogged = false;
    diagnostics = new collector_1.DiagnosticsCollector();
    config;
    session;
    client;
    reporter = new report_1.ReadingReporter();
    /** When the next poll runs, for the poll summary line. */
    nextWaitMs = 0;
    timer;
    diagnosticsTimer;
    signals;
    /** The last completed poll was a rejected client. */
    authFailed = false;
    cloudOffline = false;
    launched = false;
    stopped = false;
    /** A device list has been applied, so each accessory has had its startup line. */
    listed = false;
    /** `Platform ready` has been logged. */
    ready = false;
    cyclePromise = Promise.resolve();
    constructor(log, platformConfig, api) {
        this.log = log;
        this.api = api;
        this.pluginVersion = (0, settings_1.readPluginVersion)(log);
        if (running.has(api)) {
            const blockName = configuredBlockName(platformConfig);
            this.log.error(`platform name "${(0, redact_1.forLog)(blockName)}" is disabled. Another ${settings_1.PLATFORM_NAME} block is already running`);
            api.on('didFinishLaunching', () => this.keepRestoredUnavailable());
            return;
        }
        running.add(api);
        const result = (0, validators_1.validateConfig)(platformConfig);
        if (result.status === 'ok' && result.config !== undefined) {
            this.log.info(`Initializing ${(0, redact_1.forLog)(result.config.name)} platform`);
        }
        for (const note of result.notes) {
            this.log.info(note);
        }
        for (const warning of result.warnings) {
            this.log.warn(warning);
        }
        if (result.status !== 'ok' || result.config === undefined) {
            if (result.status === 'notConfigured') {
                for (const error of result.errors) {
                    this.log.error(error);
                }
                this.log.info(`no client credentials set; ${settings_1.DEFAULT_NAME} is not started`);
            }
            else {
                for (const error of result.errors) {
                    this.log.error(error);
                }
                this.log.error('platform disabled; cached accessories kept');
            }
            api.on('didFinishLaunching', () => this.keepRestoredUnavailable());
            return;
        }
        const config = result.config;
        this.config = config;
        if (config.pagerdutySignals) {
            this.signals = (0, airthings_signals_1.createAirthingsSignals)({
                plugin: settings_1.PLUGIN_NAME,
                storagePath: this.api.user.storagePath(),
                log: this.log,
            });
            this.log.info(airthings_signals_1.PAGERDUTY_STARTUP_LOG);
        }
        api.on('didFinishLaunching', () => {
            if (this.launched) {
                return;
            }
            this.launched = true;
            this.log.info((0, startup_report_1.versionLine)(this.pluginVersion, config.refreshIntervalSec));
            this.attachRestored();
            this.cyclePromise = this.cycle();
            this.startDiagnostics();
        });
        api.on('shutdown', () => {
            this.stop();
        });
    }
    get hap() {
        return this.api.hap;
    }
    get co2DetectedPpm() {
        return this.config?.co2DetectedPpm ?? settings_1.DEFAULT_CO2_DETECTED_PPM;
    }
    /** Resolves when the current poll has finished. */
    settled() {
        return this.cyclePromise;
    }
    configureAccessory(accessory) {
        this.log.info(`Loading cached accessory: ${(0, redact_1.forLog)(accessory.displayName)}`);
        this.restored.set(accessory.UUID, accessory);
    }
    /** Handlers for accessories Homebridge restored, so an outage can mark them inactive before the next good poll. */
    attachRestored() {
        for (const accessory of this.restored.values()) {
            if (this.handlers.has(accessory.UUID)) {
                continue;
            }
            const context = (0, context_1.parseAccessoryContext)(accessory.context);
            // Without a sensor list, every service but the tile would be removed.
            if (context === undefined || !(0, plan_1.hasPublishableSensor)((0, plan_1.planFor)(context.sensors))) {
                this.refuseReads(accessory);
                this.log.warn(`"${(0, redact_1.forLog)(accessory.displayName)}" shows No Response until Airthings answers: what was stored for it cannot be read`);
                continue;
            }
            const handler = new monitor_1.MonitorAccessory({
                host: this,
                accessory,
                displayName: accessory.displayName,
                model: (0, names_1.modelLabel)(context.deviceType, context.productName),
                serialNumber: context.serialNumber,
                unavailable: false,
                times: context.times,
            });
            const recordedAt = context.recordedAt;
            handler.sync({
                sensors: context.sensors,
                battery: context.reportsBattery,
                reading: {
                    active: (0, sample_1.isFresh)(recordedAt, Date.now()),
                    recordedAt,
                    ...(context.reading ?? (0, monitor_1.readingFromAccessory)(accessory, this.hap)),
                },
                thresholds: context.thresholds,
            });
            this.handlers.set(accessory.UUID, handler);
        }
    }
    noteSampleExpired(serialNumber) {
        if (this.stopped || this.authFailed || this.cloudOffline) {
            return;
        }
        this.signals?.expire(serialNumber);
    }
    async cycle() {
        if (this.stopped || this.config === undefined) {
            return;
        }
        this.client ??= new client_1.AirthingsClient({
            clientId: this.config.clientId,
            clientSecret: this.config.clientSecret,
            log: this.log,
        });
        this.session ??= new session_1.CloudSession({
            client: this.client,
            log: this.log,
            intervalMs: this.config.refreshIntervalSec * 1000,
            storedSensors: (serialNumber) => (0, context_1.parseAccessoryContext)(this.restored.get(this.uuid(serialNumber))?.context)?.sensors,
        });
        const started = Date.now();
        // A fault in this plugin is not a reason to poll faster than configured.
        let waitMs = this.config.refreshIntervalSec * 1000;
        try {
            const outcome = await this.session.poll();
            this.diagnostics.apiRequest(Date.now() - started, outcome.countAs);
            waitMs = outcome.waitMs;
            if (this.stopped) {
                return;
            }
            this.nextWaitMs = waitMs;
            this.applyOutcome(outcome);
        }
        catch (error) {
            this.log.error(`poll failed: ${(0, errors_1.describeError)(error)}`);
            this.markStale('poll failed');
        }
        // A first poll that got no device list still ends startup. The lines before
        // this one say why, and the accessories are named when a later poll gets it.
        this.markReady();
        this.schedule(waitMs);
    }
    applyOutcome(outcome) {
        if (outcome.reportSignals) {
            this.authFailed = outcome.authFailed;
            this.cloudOffline = outcome.cloudOffline;
        }
        if (outcome.view !== undefined) {
            this.applyView(outcome.view);
        }
        this.noteSignals(outcome);
        if (outcome.unreachable) {
            this.markStale();
        }
    }
    noteSignals(outcome) {
        if (this.signals === undefined) {
            return;
        }
        // A rate-limit wait, or an error we do not classify, leaves the last rows
        // alone. Writing "clear" there would resolve a real page.
        if (!outcome.reportSignals) {
            return;
        }
        const { view } = outcome;
        const listed = new Set(view?.listedSerials);
        const handlers = [...this.handlers.values()];
        this.signals.record({
            authFailed: outcome.authFailed,
            cloudOffline: outcome.cloudOffline,
            monitors: view && handlers
                .filter((handler) => listed.has(handler.serialNumber))
                .map((handler) => ({ serialNumber: handler.serialNumber, name: handler.displayName, fresh: handler.isLive() })),
            unlisted: handlers.map((handler) => handler.serialNumber).filter((serial) => !listed.has(serial)),
            deviceListFresh: view?.deviceListFresh ?? false,
        });
    }
    applyView(view) {
        const monitors = view.monitors.map((monitor) => this.withCachedThresholds(monitor));
        const wanted = new Map(monitors.map((monitor) => [this.uuid(monitor.serialNumber), monitor]));
        const listed = new Set(view.listedSerials.map((serial) => this.uuid(serial)));
        for (const uuid of listed) {
            this.omissions.delete(uuid);
        }
        if (view.deviceListFresh) {
            this.removeMissing(listed, new Set(view.emptyAccounts));
        }
        // The first device list names every accessory. After it, only a monitor
        // that joins the account is named.
        const first = !this.listed;
        this.listed = true;
        if (first && monitors.length === 0) {
            this.log.info('No Airthings monitors to show in HomeKit');
        }
        const created = [];
        for (const [uuid, snapshot] of wanted) {
            const existing = this.restored.get(uuid);
            if (existing === undefined) {
                this.log.info(`Registering accessory ${(0, startup_report_1.describeMonitor)(snapshot)}`);
                const accessory = this.createAccessory(snapshot, uuid);
                created.push(accessory);
                this.adopt(accessory, snapshot);
                continue;
            }
            this.rename(existing, snapshot);
            if (first) {
                this.log.info(`Restored accessory ${(0, startup_report_1.describeMonitor)(snapshot)}`);
            }
            this.adopt(existing, snapshot);
        }
        if (created.length > 0) {
            this.api.registerPlatformAccessories(settings_1.PLUGIN_NAME, settings_1.PLATFORM_NAME, created);
        }
        // Before the readings, so each monitor's first one, marked `(initial)`, follows it.
        this.markReady();
        this.logReadings(monitors);
    }
    /** Once, when the first poll has finished. */
    markReady() {
        if (this.ready || this.stopped) {
            return;
        }
        this.ready = true;
        this.log.info('Platform ready');
    }
    /**
     * Until this run has read a monitor's ranges, the ones cached on its
     * accessory rate the tile, so a restart or a failed read does not flip it.
     */
    withCachedThresholds(monitor) {
        if (monitor.thresholds !== undefined) {
            return monitor;
        }
        const cached = (0, context_1.parseAccessoryContext)(this.restored.get(this.uuid(monitor.serialNumber))?.context)?.thresholds;
        return cached === undefined ? monitor : { ...monitor, thresholds: cached };
    }
    uuidDisplayName(serialNumber, fallback) {
        return this.restored.get(this.uuid(serialNumber))?.displayName ?? fallback;
    }
    createAccessory(snapshot, uuid) {
        const name = (0, names_1.homeKitName)(snapshot.name, snapshot.serialNumber);
        return new this.api.platformAccessory(name, uuid, this.api.hap.Categories.SENSOR);
    }
    /**
     * The Home app keeps a rename made there to itself, so the name published
     * here is always the one from Airthings.
     */
    rename(accessory, snapshot) {
        const display = (0, names_1.homeKitName)(snapshot.name, snapshot.serialNumber);
        if (accessory.displayName === display) {
            return;
        }
        this.log.info(`Renamed accessory "${(0, redact_1.forLog)(accessory.displayName)}" → "${(0, redact_1.forLog)(display)}"`);
        accessory.updateDisplayName(display);
    }
    adopt(accessory, snapshot) {
        const previous = (0, context_1.parseAccessoryContext)(accessory.context);
        accessory.category = this.api.hap.Categories.SENSOR;
        const existing = this.handlers.get(accessory.UUID);
        // A poll with no sample for this monitor says nothing new about it. The
        // last sample stays, and its own age decides whether the monitor is live.
        const reading = snapshot.samplePresent || existing === undefined
            ? snapshot.reading
            : existing.heldReading(Date.now());
        const battery = previous?.reportsBattery === true || reading.batteryPercent !== undefined;
        this.restored.set(accessory.UUID, accessory);
        const handler = existing ?? new monitor_1.MonitorAccessory({
            host: this,
            accessory,
            displayName: accessory.displayName,
            model: (0, names_1.modelLabel)(snapshot.type, snapshot.productName),
            serialNumber: snapshot.serialNumber,
            unavailable: false,
            times: previous?.times,
        });
        handler.updateIdentity({
            displayName: accessory.displayName,
            model: (0, names_1.modelLabel)(snapshot.type, snapshot.productName),
            serialNumber: snapshot.serialNumber,
        });
        handler.sync({ sensors: snapshot.sensors, battery, reading, sampled: snapshot.samplePresent, thresholds: snapshot.thresholds });
        (0, context_1.writeContext)(accessory, { ...snapshot, reading }, battery, handler.readingTimes());
        this.handlers.set(accessory.UUID, handler);
    }
    /** Remove each accessory that enough complete device lists in a row have left out. */
    removeMissing(keep, emptyAccounts) {
        const missing = [...this.restored].filter(([uuid]) => !keep.has(uuid));
        // An empty list is not proof that every monitor is gone, for one account
        // or for all of them, and it would remove every accessory it has.
        const kept = missing.filter(([, accessory]) => {
            const accountId = (0, context_1.parseAccessoryContext)(accessory.context)?.accountId;
            return keep.size === 0 || (accountId !== undefined && emptyAccounts.has(accountId));
        });
        if (kept.length > 0 && !this.emptyListLogged) {
            this.log.warn(`Airthings listed no monitors${keep.size === 0 ? '' : ' for one account'}. ${kept.length} accessory(ies) kept. If the monitors are gone, remove them in the Homebridge settings`);
        }
        this.emptyListLogged = kept.length > 0;
        const stale = [];
        for (const [uuid, accessory] of missing.filter((entry) => !kept.includes(entry))) {
            const omitted = (this.omissions.get(uuid) ?? 0) + 1;
            if (omitted < settings_1.LISTS_BEFORE_REMOVAL) {
                this.omissions.set(uuid, omitted);
                if (omitted === 1) {
                    this.log.info(`"${(0, redact_1.forLog)(accessory.displayName)}" is not in the Airthings device list. It stays until ${settings_1.LISTS_BEFORE_REMOVAL} lists in a row leave it out`);
                }
                continue;
            }
            this.omissions.delete(uuid);
            this.log.info(`Removing accessory "${(0, redact_1.forLog)(accessory.displayName)}", no longer in the Airthings account`);
            const serialNumber = (0, context_1.parseAccessoryContext)(accessory.context)?.serialNumber;
            if (serialNumber !== undefined) {
                this.reporter.forget(serialNumber);
            }
            stale.push(accessory);
            this.handlers.get(uuid)?.release();
            this.restored.delete(uuid);
            this.handlers.delete(uuid);
        }
        if (stale.length > 0) {
            this.api.unregisterPlatformAccessories(settings_1.PLUGIN_NAME, settings_1.PLATFORM_NAME, stale);
        }
    }
    /** A line per monitor when its sample is new or something about it changed, then one debug line for the poll. */
    logReadings(monitors) {
        const now = Date.now();
        let fresh = 0;
        let unchanged = 0;
        let missing = 0;
        for (const monitor of monitors) {
            if (!monitor.samplePresent) {
                missing += 1;
                continue;
            }
            const result = this.reporter.observe({
                serialNumber: monitor.serialNumber,
                name: this.uuidDisplayName(monitor.serialNumber, monitor.name),
                plan: (0, plan_1.planFor)(monitor.sensors),
                reading: monitor.reading,
                thresholds: monitor.thresholds,
                co2AlertPpm: this.co2DetectedPpm,
                pollIntervalMs: (this.config?.refreshIntervalSec ?? 0) * 1000,
                now,
            });
            for (const line of result.lines) {
                this.log.info(line);
            }
            if (result.sample === 'new') {
                fresh += 1;
            }
            else if (result.sample === 'unchanged') {
                unchanged += 1;
            }
            else {
                missing += 1;
            }
        }
        if (this.config?.debug !== true) {
            return;
        }
        const budget = this.client?.rateBudget();
        const budgetText = budget === undefined
            ? ''
            : ` (rate budget ${budget.remaining}${budget.limit === undefined ? '' : `/${budget.limit}`})`;
        this.log.debug(`Poll ok: ${monitors.length} monitor(s), ${fresh} new sample(s), ${unchanged} unchanged, ${missing} without a sample; `
            + `next in ${Math.round(this.nextWaitMs / 1000)}s${budgetText}`);
    }
    keepRestoredUnavailable() {
        for (const accessory of this.restored.values()) {
            this.refuseReads(accessory);
        }
        if (this.restored.size > 0) {
            this.log.warn(`${this.restored.size} cached accessory(ies) inactive`);
        }
    }
    /** Answer every read of a cached accessory with No Response. */
    refuseReads(accessory) {
        const context = (0, context_1.parseAccessoryContext)(accessory.context);
        new monitor_1.MonitorAccessory({
            host: this,
            accessory,
            displayName: accessory.displayName,
            model: (0, names_1.modelLabel)(context?.deviceType ?? '', context?.productName),
            serialNumber: context?.serialNumber ?? accessory.UUID,
            unavailable: true,
        });
    }
    markStale(reason = 'three unreachable polls') {
        for (const handler of this.handlers.values()) {
            handler.markStale(reason);
        }
    }
    schedule(waitMs) {
        if (this.stopped) {
            return;
        }
        if (this.timer !== undefined) {
            clearTimeout(this.timer);
        }
        this.timer = setTimeout(() => {
            this.cyclePromise = this.cycle();
        }, waitMs);
        this.timer.unref();
    }
    startDiagnostics() {
        const seconds = this.config?.diagnosticsIntervalSec ?? 0;
        if (seconds <= 0) {
            return;
        }
        this.log.info(this.diagnosticsLine('diagnostics.start'));
        this.diagnosticsTimer = setInterval(() => {
            this.log.info(this.diagnosticsLine('health'));
        }, seconds * 1000);
        this.diagnosticsTimer.unref();
    }
    diagnosticsLine(msg) {
        let online = 0;
        for (const handler of this.handlers.values()) {
            if (handler.isLive()) {
                online += 1;
            }
        }
        return this.diagnostics.line({
            msg,
            devicesOnline: online,
            devicesTotal: this.handlers.size,
            restState: this.restState(),
        });
    }
    restState() {
        return (0, format_1.resolveRestTransportState)({
            stopped: this.stopped,
            authFailed: this.authFailed,
            pollingArmed: this.timer !== undefined,
        });
    }
    stop() {
        this.stopped = true;
        this.session?.abort();
        if (this.timer !== undefined) {
            clearTimeout(this.timer);
        }
        for (const handler of this.handlers.values()) {
            handler.release();
        }
        if (this.diagnosticsTimer !== undefined) {
            this.log.info(this.diagnosticsLine('diagnostics.stop'));
            clearInterval(this.diagnosticsTimer);
        }
        this.signals?.close();
    }
    uuid(serialNumber) {
        return this.api.hap.uuid.generate(`${settings_1.UUID_PREFIX}${serialNumber}`);
    }
}
exports.AirthingsPlatform = AirthingsPlatform;
function configuredBlockName(config) {
    const name = config.name;
    if (typeof name === 'string' && name.trim().length > 0) {
        return name.trim();
    }
    return settings_1.DEFAULT_NAME;
}
