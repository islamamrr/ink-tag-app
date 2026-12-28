// Screenshots only: the app's metro config plus an in-memory expo-file-system on web.
/* global __dirname */
const path = require('path');
const config = require('../../metro.config.real.js');
const shim = path.join(__dirname, 'expo-file-system.web-shim.js');
const orig = config.resolver.resolveRequest;
config.resolver.resolveRequest = (ctx, name, platform) => {
  if (platform === 'web' && name === 'expo-file-system') return { type: 'sourceFile', filePath: shim };
  return (orig || ctx.resolveRequest)(ctx, name, platform);
};
module.exports = config;
