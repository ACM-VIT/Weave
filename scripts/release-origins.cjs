const { isIP } = require('node:net');

function isPrivateArtifactHostname(rawHostname) {
  const hostname = rawHostname.trim().toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  if (!hostname || /\.(example|invalid|test)$/.test(hostname)) return true;
  if (
    hostname === 'localhost'
    || hostname.endsWith('.localhost')
    || hostname.endsWith('.local')
    || hostname.endsWith('.internal')
    || hostname.endsWith('.home.arpa')
  ) return true;

  const ipVersion = isIP(hostname);
  if (ipVersion === 4) {
    const [first, second] = hostname.split('.').map(Number);
    return first === 0
      || first === 10
      || first === 127
      || (first === 100 && second >= 64 && second <= 127)
      || (first === 169 && second === 254)
      || (first === 172 && second >= 16 && second <= 31)
      || (first === 192 && second === 168);
  }
  if (ipVersion === 6) {
    return hostname === '::'
      || hostname === '::1'
      || /^f[cd]/.test(hostname)
      || /^fe[89ab]/.test(hostname)
      || hostname.startsWith('::ffff:');
  }
  return !hostname.includes('.') || hostname.length > 253
    || hostname.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

function validatedBackendUrl(value) {
  const candidate = value.trim();
  if (!candidate || /MISSING_CONFIG/i.test(candidate)) {
    throw new Error('Artifact backend URL must be configured and cannot contain MISSING_CONFIG.');
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Artifact backend URL must be a valid absolute URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Artifact backend URL must use HTTPS; cleartext HTTP is rejected.');
  }
  if (!parsed.hostname || parsed.username || parsed.password
    || isPrivateArtifactHostname(parsed.hostname)) {
    throw new Error(
      'Artifact backend URL must have a public hostname and cannot contain credentials.',
    );
  }
  if (parsed.search || parsed.hash) {
    throw new Error('Artifact backend URL cannot contain query parameters or a fragment.');
  }

  parsed.pathname = parsed.pathname.replace(/\/+$/, '');
  if (!parsed.pathname.endsWith('/api')) {
    throw new Error('Artifact backend URL must end in /api.');
  }

  return parsed.toString().replace(/\/$/, '');
}

// Android and iOS verify a DNS host, not a path prefix or a custom port.
function repositoryLinkHost(value) {
  try {
    const url = new URL(value);
    const host = url.hostname;
    if (url.protocol !== 'https:' || url.username || url.password || url.port
      || url.pathname !== '/' || url.search || url.hash
      || isPrivateArtifactHostname(host) || isIP(host.replace(/^\[|\]$/g, ''))
      || host.endsWith('.')) return null;
    return host;
  } catch {
    return null;
  }
}

module.exports = { validatedBackendUrl, repositoryLinkHost };
