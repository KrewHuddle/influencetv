const path = require("path");
const { getDefaultConfig, mergeConfig } = require("@react-native/metro-config");

// pnpm workspace: packages are symlinked into the repo-root store
// (../../node_modules/.pnpm), which Metro only follows if it watches the root.
const workspaceRoot = path.resolve(__dirname, "../..");

/** @type {import('metro-config').MetroConfig} */
const config = {
  watchFolders: [workspaceRoot],
  resolver: {
    nodeModulesPaths: [
      path.resolve(__dirname, "node_modules"),
      path.resolve(workspaceRoot, "node_modules"),
    ],
  },
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
