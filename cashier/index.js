'use strict';

const {initializeApp} = require('firebase-admin/app');
const {getFirestore} = require('firebase-admin/firestore');
const {onCall, HttpsError} = require('firebase-functions/v2/https');
const {createCashier} = require('./transfer');

initializeApp();
exports.rkCashierTransfer = onCall({maxInstances:5}, createCashier(getFirestore(), HttpsError));
