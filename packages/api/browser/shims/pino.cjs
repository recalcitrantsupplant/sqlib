// A console logger with the parts of pino's API that sqlib and Fastify use.
const values = { trace: 10, debug: 20, info: 30, warn: 40, error: 50, fatal: 60, silent: Infinity };
const consoleOf = { trace: 'debug', debug: 'debug', info: 'info', warn: 'warn', error: 'error', fatal: 'error' };
const serializersSym = Symbol.for('pino.serializers');
const symbols = { serializersSym, chindingsSym: Symbol.for('pino.chindings'), streamSym: Symbol.for('pino.stream') };

function errSerializer(err) {
  if (!(err instanceof Error)) return err;
  return { type: err.name, message: err.message, stack: err.stack, ...(err.code ? { code: err.code } : {}) };
}

// Applies the logger's serializers, as pino does, so a line carries what they
// pick from a request or reply (method, URL, status) and not the whole object.
function serialize(obj, serializers) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = { ...obj };
  for (const key of Object.keys(out)) {
    const fn = serializers[key] ?? (key === 'err' ? errSerializer : undefined);
    if (fn && out[key] !== undefined) out[key] = fn(out[key]);
  }
  return out;
}

function make(levelName, bindings, serializers) {
  const logger = {
    levels: { values, labels: Object.fromEntries(Object.entries(values).map(([k, v]) => [v, k])) },
    [serializersSym]: serializers,
    get level() { return levelName; },
    set level(l) { levelName = l; },
    get levelVal() { return values[levelName]; },
    isLevelEnabled: l => values[l] >= (values[levelName] ?? values.info),
    bindings: () => ({ ...bindings }),
    setBindings: b => Object.assign(bindings, b),
    child(childBindings = {}, options = {}) {
      return make(options.level || levelName, { ...bindings, ...childBindings }, { ...serializers, ...(options.serializers ?? {}) });
    },
    flush() {},
    on() { return logger; },
  };
  for (const name of Object.keys(consoleOf)) {
    logger[name] = (obj, ...rest) => {
      if (!(values[name] >= (values[levelName] ?? values.info))) return;
      const fn = console[consoleOf[name]];
      if (typeof obj === 'string') fn('[sqlib]', obj, ...rest);
      else if (obj instanceof Error) fn('[sqlib]', ...rest, obj);
      else {
        const o = serialize(obj, serializers);
        let text;
        try { text = JSON.stringify(o); } catch { text = String(o); }
        fn('[sqlib]', ...rest, text);
      }
    };
  }
  logger.silent = () => {};
  return logger;
}

// In the browser build LOG_LEVEL (warn, from build.mjs) sets the level of
// every logger. Fastify passes level info when its options name none, and a
// console line for each request slows the page and fills the console.
function pino(opts = {}) {
  const asked = typeof opts === 'object' && opts?.level ? opts.level : 'info';
  const level = globalThis.process?.env?.LOG_LEVEL || asked;
  return make(level, { ...(opts?.base ?? {}), ...(opts?.name ? { name: opts.name } : {}) }, { ...(opts?.serializers ?? {}) });
}
pino.symbols = symbols;
pino.stdSerializers = {
  err: errSerializer,
  req: r => ({ method: r?.method, url: r?.url }),
  res: r => ({ statusCode: r?.statusCode }),
};
pino.stdTimeFunctions = { epochTime: () => `,"time":${Date.now()}`, isoTime: () => `,"time":"${new Date().toISOString()}"`, nullTime: () => '' };
pino.destination = () => ({ write() {} });
pino.multistream = () => ({ write() {} });
pino.levels = { values };
pino.pino = pino;
pino.default = pino;
module.exports = pino;
