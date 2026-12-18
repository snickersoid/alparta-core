// Site metrics for the owner's daily digest (sent by the Telegram bot). Local requests only, protected by the bot secret.
module.exports = function mount(app, { db }) {
  app.get('/api/internal/stats', (req, res) => {
    if (!/^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress) || !process.env.BOT_LINK_SECRET || req.get('x-link-secret') !== process.env.BOT_LINK_SECRET) return res.status(403).json({ ok: false });
    const n = (sql, ...a) => { try { return db.prepare(sql).get(...a).n; } catch { return 0; } };
    const since = "datetime('now','-1 day')";
    res.json({ ok: true,
      users: n('SELECT count(*) n FROM users'), usersNew: n(`SELECT count(*) n FROM users WHERE created_at > ${since}`),
      tgAccounts: n("SELECT count(*) n FROM users WHERE tg_id IS NOT NULL"),
      extLinked: n(`SELECT count(*) n FROM ext_links WHERE linked_at > ${since}`), extLinkedAll: n('SELECT count(*) n FROM users WHERE ext_linked=1'),
      leads: n(`SELECT count(*) n FROM leads WHERE created_at > ${since}`), extWait: n(`SELECT count(*) n FROM leads WHERE product='extension' AND created_at > ${since}`),
      requests: n(`SELECT count(*) n FROM requests WHERE created_at > ${since}`), openRequests: n("SELECT count(*) n FROM requests WHERE status IN ('new','work')"),
      procenka: n(`SELECT count(*) n FROM procenka_jobs WHERE created_at > ${since}`), demo: n(`SELECT count(*) n FROM demo_log WHERE created_at > ${since} AND ip <> '127.0.0.9'`),
    });
  });
};
