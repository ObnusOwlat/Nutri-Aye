// Sends one Web Push message with the reference library (web-push, version fixed in package.json).
// Tests replace the sender with setSenderForTests, as google-oidc does for Google.
const webpush = require('web-push');
const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = require('../config');

const isConfigured = () => !!(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY && VAPID_SUBJECT);

let vapidReady = false;
const realSend = async (subscription, payload, options) => {
    if (!vapidReady) {
        webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
        vapidReady = true;
    }
    return webpush.sendNotification(subscription, JSON.stringify(payload), options);
};

let sender = realSend;
const send = (subscription, payload, options) => sender(subscription, payload, options);
const setSenderForTests = (fn) => { sender = fn ?? realSend; };

module.exports = { isConfigured, send, setSenderForTests, publicKey: () => VAPID_PUBLIC_KEY };
