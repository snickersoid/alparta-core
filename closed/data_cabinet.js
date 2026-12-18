// Closed module "data_cabinet": the full ALPARTA Data cabinet is not part of the open build, see ./README.md
module.exports = function mount(app) {
  app.get('/lk/data/open', (req, res) => res.status(404).send('The ALPARTA Data cabinet is a closed module and is not available in this build.'));
};
