const { createHash } = require("node:crypto");
const { getSentryExpoConfig } = require("@sentry/react-native/metro");
const { withNativeWind } = require("nativewind/metro");

module.exports = (() => {
  const config = getSentryExpoConfig(__dirname);

  // Metro inlines these values into production JS. Never reuse transformed
  // modules from a different deployment or activity storage namespace.
  const publicEnv = Object.keys(process.env)
    .filter((key) => key.startsWith("EXPO_PUBLIC_"))
    .sort()
    .map((key) => [key, process.env[key]]);
  const environmentHash = createHash("sha256").update(JSON.stringify(publicEnv)).digest("hex");
  config.cacheVersion = `${config.cacheVersion}-${environmentHash}`;

  const { transformer, resolver } = config;

  config.transformer = {
    ...transformer,
    babelTransformerPath: require.resolve("react-native-svg-transformer/expo"),
  };

  config.resolver = {
    ...resolver,
    assetExts: resolver.assetExts.filter((ext) => ext !== "svg"),
    sourceExts: [...resolver.sourceExts, "svg"],
  };

  return withNativeWind(config, { input: "./src/global.css" });
})();
