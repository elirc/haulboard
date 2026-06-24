/** Jest does not read CSS. `styles.anything` becomes the class name "anything". */
module.exports = new Proxy({}, { get: (_, name) => (name === '__esModule' ? false : name) });
