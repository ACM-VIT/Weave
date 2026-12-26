const { repositoryLinkHost, validatedBackendUrl } = require('./scripts/release-origins.cjs');

// Keep native repository links and the shared URL on the same build-time origin.
// The website must independently authorize both signed apps in /.well-known/.
module.exports = ({ config }) => {
  const host = repositoryLinkHost(process.env.EXPO_PUBLIC_WEB_URL);
  if (process.env.EAS_BUILD_PROFILE === 'production') {
    if (!host) throw new Error('A public HTTPS EXPO_PUBLIC_WEB_URL is required for production links.');
    validatedBackendUrl(process.env.EXPO_PUBLIC_BACKEND_URL ?? '');
  }
  if (!host) return config;

  return {
    ...config,
    android: {
      ...config.android,
      intentFilters: [
        ...(config.android?.intentFilters ?? []),
        {
          action: 'VIEW',
          autoVerify: true,
          category: ['BROWSABLE', 'DEFAULT'],
          data: [{ scheme: 'https', host, pathPrefix: '/repository/' }],
        },
      ],
    },
    ios: {
      ...config.ios,
      associatedDomains: [...(config.ios?.associatedDomains ?? []), `applinks:${host}`],
    },
  };
};
