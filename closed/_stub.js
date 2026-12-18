// Factory for "closed module" stand-ins (see ./README.md).
module.exports = function closedModule(name) {
  const fn = function () { console.log('[closed] module "' + name + '" is not included in the open build'); return {}; };
  fn.card = () => '';
  return fn;
};
