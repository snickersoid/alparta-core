# closed/

Stubs for modules that are **not part of the open-source release**.

ALPARTA is developed as a larger platform. Some modules depend on private data
sources, private infrastructure, bank integrations or customer data, so they are
published here only as empty stand-ins with the same mount signature
(`module.exports = function (app, deps) { ... }`). The core server starts and
runs without them; the features they provide (site analytics, bank
reconciliation, the full ALPARTA Data cabinet, internal admin tabs) are simply
absent in the open build.

Each stub is a "closed module": it registers no routes, logs one line at
startup and returns harmless empty values. To plug in your own implementation,
replace the file with a module that exports the same function.
