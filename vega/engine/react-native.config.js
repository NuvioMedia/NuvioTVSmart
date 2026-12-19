module.exports = {
  dependency: {
    platforms: {
      kepler: {
        autolink: {
          NuvioEngine: {
            libraryName: "libNuvioEngine.so",
            linkDynamic: true,
            provider: "application",
            components: [],
            turbomodules: ["NuvioEngine"]
          }
        }
      }
    }
  }
};
