"use strict";

const {onSchedule} = require("firebase-functions/v2/scheduler");
const {createTableClock} = require("./tableClockRunner");
const {tableClockDependencies} = require("./index");
const {runSweep} = createTableClock(tableClockDependencies);

exports.rkTableClock = onSchedule({
  schedule:"* * * * *", timeoutSeconds:75, maxInstances:1, concurrency:1, retryCount:0,
}, runSweep);
