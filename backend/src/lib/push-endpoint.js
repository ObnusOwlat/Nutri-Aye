// Web Push endpoints. The browser gives us a URL and we make a request to it later, so it must not be
// an address of our network (SSRF). Accepted: https, no user or password in the URL, the default port,
// and the host of a known push service (compared on the parsed hostname, never on the text).
// At send time the host must also resolve only to public addresses.
const dns = require('dns').promises;
const https = require('https');
const net = require('net');

const PUSH_HOSTS = new Set(['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com']);
const PUSH_SUFFIXES = ['.notify.windows.com']; // Windows (WNS): the hosts look like db5p.notify.windows.com
const MAX_LENGTH = 1024;

// The parsed URL when the endpoint is one we accept, otherwise null. The endpoint must be written in one
// unambiguous form: the same host for WHATWG (new URL) and for the legacy parser that web-push uses (url.parse).
// Returns the normalized href: that is what we store and send.
function parseEndpoint(raw) {
    if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_LENGTH) return null;
    if (!raw.startsWith('https://') || /[^\x21-\x7e]/.test(raw)) return null; // ASCII only, no ":0443", no "https:host"
    const authority = raw.slice('https://'.length).split(/[/?#]/, 1)[0];
    let url;
    let legacy;
    try {
        url = new URL(raw);
        legacy = require('url').parse(raw);
    } catch { return null; }
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    // the port may only be the default one, written as such
    if (authority.includes('@') || !(authority === url.hostname || authority === `${url.hostname}:443`)) return null;
    const host = url.hostname.toLowerCase();
    if (!/^[a-z0-9.-]+$/.test(host) || legacy.hostname !== host) return null;
    const known = PUSH_HOSTS.has(host) || PUSH_SUFFIXES.some(suffix => host.endsWith(suffix) && host.length > suffix.length);
    return known ? url : null;
}

// Only addresses of the public internet. net.BlockList (native): private, loopback, link-local, shared, documentation,
// benchmark, multicast and reserved ranges, and the IPv6 forms that carry an IPv4 address (mapped, compatible, NAT64, 6to4).
// Two lists: a BlockList matches IPv4 and IPv6 in one numeric space, so each family has its own.
const BLOCKED_V4 = new net.BlockList();
for (const [address, prefix] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
    ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
    ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
]) BLOCKED_V4.addSubnet(address, prefix, 'ipv4');
const BLOCKED_V6 = new net.BlockList();
for (const [address, prefix] of [
    ['::', 128], ['::1', 128], ['::', 96], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32],
    ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]
]) BLOCKED_V6.addSubnet(address, prefix, 'ipv6');

function isPublicAddress(ip) {
    if (net.isIPv4(ip)) return !BLOCKED_V4.check(ip, 'ipv4');
    if (net.isIPv6(ip)) return !BLOCKED_V6.check(ip, 'ipv6');
    return false;
}

// Resolves the host now and returns the address we will connect to. Refused (throws) when any answer is
// not public: a host that answers with a private address is never used.
async function publicAddressOf(url) {
    const addresses = await dns.lookup(url.hostname, { all: true });
    if (!addresses.length || !addresses.every(a => isPublicAddress(a.address))) {
        throw new Error('push endpoint resolves to a non-public address');
    }
    return addresses[0].address;
}

// An agent that connects only to the address checked above. A DNS answer that changes later (rebinding)
// changes nothing: the lookup returns the checked address. TLS still uses the host name for the certificate.
function pinnedAgent(url, address) {
    if (!net.isIP(address) || !isPublicAddress(address)) throw new Error('refusing to pin a non-public address');
    const family = net.isIPv6(address) ? 6 : 4;
    return new https.Agent({
        keepAlive: false,
        servername: url.hostname,
        lookup: (hostname, options, callback) => {
            if (options && options.all) return callback(null, [{ address, family }]);
            return callback(null, address, family);
        }
    });
}

module.exports = { parseEndpoint, isPublicAddress, publicAddressOf, pinnedAgent, PUSH_HOSTS };
