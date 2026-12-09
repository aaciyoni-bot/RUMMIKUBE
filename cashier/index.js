'use strict';

const {initializeApp} = require('firebase-admin/app');
const {getFirestore, FieldValue} = require('firebase-admin/firestore');
const {onCall, HttpsError} = require('firebase-functions/v2/https');
const {createMembershipDecision} = require('./membership');
const {createCashier} = require('./transfer');

const {createSummary} = require('./playerSummary');
const {createHash} = require('node:crypto');

// The same two verified owner identities used by rkOwnerEntryRake.
const ownerKeys = new Set([
  "7a31302939ef54104ffa7347179d43cde1da08e1bd3ebbced2b17ac5738cef64",
  "527adf3f14c726448e9ed32c49be9e09c17c62b10beb9f98ec74759c991a6bf4"
]);
const isSummaryOwner = email => ownerKeys.has(createHash('sha256').update(email).digest('hex'));
initializeApp();
const redealHistory = require('./redealHistory').createRedealHistory(getFirestore(), HttpsError, isSummaryOwner);
const transfer = createCashier(getFirestore(), HttpsError);
const summary = createSummary(getFirestore(), HttpsError, isSummaryOwner, () => FieldValue.serverTimestamp());
const decideMembership = createMembershipDecision(getFirestore(), HttpsError, email =>
  createHash('sha256').update(email).digest('hex') === "7a31302939ef54104ffa7347179d43cde1da08e1bd3ebbced2b17ac5738cef64");
exports.rkCashierTransfer = onCall({maxInstances:5}, request => {
  if (request.data?.op === 'redealHistory') return redealHistory(request);
  if (request.data?.op === 'decideMembership') return decideMembership(request);
  return ['playerSummary','closePlayerCycle','closePlayerCycleWithReset','report'].includes(request.data?.op) ? summary(request) : transfer(request);
});
