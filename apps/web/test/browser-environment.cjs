const { TestEnvironment } = require('jest-environment-jsdom');

/** jsdom without the web APIs that Node already has and React Router needs. */
module.exports = class BrowserEnvironment extends TestEnvironment {
  constructor(config, context) {
    super(config, context);
    Object.assign(this.global, {
      AbortController,
      AbortSignal,
      Headers,
      Request,
      Response,
      TextDecoder,
      TextEncoder,
    });
  }
};
