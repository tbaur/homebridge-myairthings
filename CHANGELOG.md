# Changelog

## [1.4.2](https://github.com/tbaur/homebridge-myairthings/compare/v1.4.1...v1.4.2) (2026-12-29)


### Bug Fixes

* run on every Node 22 release, not only 22.13 and later ([#65](https://github.com/tbaur/homebridge-myairthings/issues/65)) ([5596404](https://github.com/tbaur/homebridge-myairthings/commit/5596404f3ef7ed00dec639cc869d984d7c2d520e))

## [1.4.1](https://github.com/tbaur/homebridge-myairthings/compare/v1.4.0...v1.4.1) (2026-12-29)


### Documentation

* show the Certified by Homebridge badge ([#63](https://github.com/tbaur/homebridge-myairthings/issues/63)) ([33a5a56](https://github.com/tbaur/homebridge-myairthings/commit/33a5a56294de299adbb23eb8fc82ff373339e41c))

## [1.4.0](https://github.com/tbaur/homebridge-myairthings/compare/v1.3.3...v1.4.0) (2026-12-29)


### Features

* match the air quality tile to the color of the Airthings monitor ([#61](https://github.com/tbaur/homebridge-myairthings/issues/61)) ([ef4bbd8](https://github.com/tbaur/homebridge-myairthings/commit/ef4bbd8d8bc0e40d316ee91bfc558f90540e06cb))


### Bug Fixes

* do not show a stopped sensor's last value as current ([ef4bbd8](https://github.com/tbaur/homebridge-myairthings/commit/ef4bbd8d8bc0e40d316ee91bfc558f90540e06cb))

## [1.3.3](https://github.com/tbaur/homebridge-myairthings/compare/v1.3.2...v1.3.3) (2026-12-29)


### Bug Fixes

* do not page for a removed monitor when polls are far apart ([#55](https://github.com/tbaur/homebridge-myairthings/issues/55)) ([2fa1ed6](https://github.com/tbaur/homebridge-myairthings/commit/2fa1ed62ce814168bdc4e6744277ac613f84f7c5))

## [1.3.2](https://github.com/tbaur/homebridge-myairthings/compare/v1.3.1...v1.3.2) (2026-12-29)


### Bug Fixes

* do not show a reading that Airthings never sent as 0, normal or good ([9cc6962](https://github.com/tbaur/homebridge-myairthings/commit/9cc69624add787846366fd72986d1a4d1b9da251))
* keep accessories when one device list leaves a monitor out ([9cc6962](https://github.com/tbaur/homebridge-myairthings/commit/9cc69624add787846366fd72986d1a4d1b9da251))
* keep the accessories of an account whose device list is empty ([9cc6962](https://github.com/tbaur/homebridge-myairthings/commit/9cc69624add787846366fd72986d1a4d1b9da251))
* keep updating a monitor that Airthings lists without its sensors ([9cc6962](https://github.com/tbaur/homebridge-myairthings/commit/9cc69624add787846366fd72986d1a4d1b9da251))
* mark a service inactive while it shows a number that the latest sample did not have ([9cc6962](https://github.com/tbaur/homebridge-myairthings/commit/9cc69624add787846366fd72986d1a4d1b9da251))
* show No Response for a reading older than 24 hours ([#53](https://github.com/tbaur/homebridge-myairthings/issues/53)) ([9cc6962](https://github.com/tbaur/homebridge-myairthings/commit/9cc69624add787846366fd72986d1a4d1b9da251))
* show No Response, and keep every service, when what was stored for an accessory cannot be read ([9cc6962](https://github.com/tbaur/homebridge-myairthings/commit/9cc69624add787846366fd72986d1a4d1b9da251))

## [1.3.1](https://github.com/tbaur/homebridge-myairthings/compare/v1.3.0...v1.3.1) (2026-12-20)


### Bug Fixes

* keep lint and test tools away from the published package ([9534b2c](https://github.com/tbaur/homebridge-myairthings/commit/9534b2cde7aa283f7d6f016e95589ba876ac7003))

## [1.3.0](https://github.com/tbaur/homebridge-myairthings/compare/v1.2.1...v1.3.0) (2026-12-08)


### Features

* log startup accessories and Platform ready ([#42](https://github.com/tbaur/homebridge-myairthings/issues/42)) ([2125310](https://github.com/tbaur/homebridge-myairthings/commit/21253102162ab460c40623e36b61df1b1eab0d60))

## [1.2.1](https://github.com/tbaur/homebridge-myairthings/compare/v1.2.0...v1.2.1) (2026-12-06)


### Bug Fixes

* resolve a PagerDuty page for an Airthings monitor that was removed ([#38](https://github.com/tbaur/homebridge-myairthings/issues/38)) ([60e78fa](https://github.com/tbaur/homebridge-myairthings/commit/60e78fada47ade048d5d59c9efcb1535506fdbf2))

## [1.2.0](https://github.com/tbaur/homebridge-myairthings/compare/v1.1.3...v1.2.0) (2026-12-01)


### Features

* rate the air quality tile with the Airthings app thresholds ([#35](https://github.com/tbaur/homebridge-myairthings/issues/35)) ([549d091](https://github.com/tbaur/homebridge-myairthings/commit/549d091ebb48607e14cb591d5b27fb2cbdc4079f))


### Bug Fixes

* read the sample time from recordedAt ([#32](https://github.com/tbaur/homebridge-myairthings/issues/32)) ([3820244](https://github.com/tbaur/homebridge-myairthings/commit/3820244c56f94e0a5123134b421a7c9dba5a99e2))
* show the Airthings product name as the model ([#33](https://github.com/tbaur/homebridge-myairthings/issues/33)) ([9cd3bff](https://github.com/tbaur/homebridge-myairthings/commit/9cd3bffaf276b60b5ae7cfc5f39f8c44cea7a9b4))

## [1.1.3](https://github.com/tbaur/homebridge-myairthings/compare/v1.1.2...v1.1.3) (2026-11-30)


### Bug Fixes

* give monitors names that the Home app accepts ([#27](https://github.com/tbaur/homebridge-myairthings/issues/27)) ([b366d97](https://github.com/tbaur/homebridge-myairthings/commit/b366d97f37f09913afac630dfc216c62308ee43d))
* keep monitors active between polls unless their sample is old ([#25](https://github.com/tbaur/homebridge-myairthings/issues/25)) ([dd73335](https://github.com/tbaur/homebridge-myairthings/commit/dd733358e000f067d2f0f33ec272f32df3cb5594))
* name the failing Airthings call and stop redacting plain words ([#29](https://github.com/tbaur/homebridge-myairthings/issues/29)) ([f7879df](https://github.com/tbaur/homebridge-myairthings/commit/f7879df385c3d9b649a2c311f8e2b50558d1b546))
* stop extra Airthings requests during outages and rejected logins ([#28](https://github.com/tbaur/homebridge-myairthings/issues/28)) ([cbc0126](https://github.com/tbaur/homebridge-myairthings/commit/cbc0126364eb3b115ae2287073a33445d3c0e2bb))

## [1.1.2](https://github.com/tbaur/homebridge-myairthings/compare/v1.1.1...v1.1.2) (2026-11-23)


### Bug Fixes

* log a reading only when it moves past its threshold ([b3d57f5](https://github.com/tbaur/homebridge-myairthings/commit/b3d57f5ad9fc45e883b95c6320ef3ed91b316009))

## [1.1.1](https://github.com/tbaur/homebridge-myairthings/compare/v1.1.0...v1.1.1) (2026-11-23)


### Bug Fixes

* log readings only when they change, and battery every 5% drop ([7d0b533](https://github.com/tbaur/homebridge-myairthings/commit/7d0b5330eaa94d6ffc9f98688b9d571b26c597b3))

## [1.1.0](https://github.com/tbaur/homebridge-myairthings/compare/v1.0.2...v1.1.0) (2026-11-23)


### Features

* log each new sample and changes in air quality, CO2, battery and sample age ([a32a614](https://github.com/tbaur/homebridge-myairthings/commit/a32a6142c5740111e5a694615d6eb7d27f3c44de))

## [1.0.2](https://github.com/tbaur/homebridge-myairthings/compare/v1.0.1...v1.0.2) (2026-10-30)


### Bug Fixes

* log per-poll readings at debug level with the sample age ([#4](https://github.com/tbaur/homebridge-myairthings/issues/4)) ([1d11d17](https://github.com/tbaur/homebridge-myairthings/commit/1d11d171961d3bc80e63702b9a935d32e1d1740d))

## [1.0.1](https://github.com/tbaur/homebridge-myairthings/compare/v1.0.0...v1.0.1) (2026-10-30)


### Bug Fixes

* show the diagnostics interval field in the Homebridge UI ([#2](https://github.com/tbaur/homebridge-myairthings/issues/2)) ([618ba39](https://github.com/tbaur/homebridge-myairthings/commit/618ba396cebd40ffdf088500f73dc2b3a6f36607))

## 1.0.0 (2026-10-30)


### Features

* add Homebridge My Airthings plugin for Airthings monitors ([1846279](https://github.com/tbaur/homebridge-myairthings/commit/1846279c2f20c28dc136767fc32422aed48cec9d))
